import parameters from '../config/config.json' with { type: 'json' };
import { isAddress, parseAbi, type Address } from 'viem';
import type { IntrinsicRate, NetworkId, RateNetworkId, ProtocolResult } from '../src/types.js';
import { rateNetworkNames, rateNetworkOrder, isNetworkId } from '../src/networks.js';
import { networks } from './networks.js';
import { configuredSavingsGroup, isSavingsAsset, configuredTokenRegistry, type TokenRegistry } from './token-registry.js';
import { makeClient, type ChainClient } from './rpc.js';
import type { IntrinsicOracle } from './intrinsic-oracles.js';
import { feedValue, readVaultRedemption } from './erc4626-rate.js';
import { readAvantPriceStorage } from './avant-rates.js';
import { readOracleRoundRate } from './oracle-rounds.js';
const DAY = 86400n, WINDOW = 30n * DAY;
// Public Ethereum archive service; used only when no explicit archive RPC is set
// and the normal provider reports pruned historical state. No wallet is sent.
export const ETHEREUM_SAVINGS_ARCHIVE_FALLBACK = 'https://eth.drpc.org';
const historicalStateUnavailable = (error: unknown) => /archive|missing trie|historical state|state.*pruned/i.test(error instanceof Error ? String(error) : '');
const zero = /^0x0{40}$/i;
const chainlinkAbi = parseAbi(['function decimals() view returns(uint8)', 'function description() view returns(string)', 'function latestRoundData() view returns(uint80,int256,uint256,uint256,uint80)', 'function receiptToken() view returns(address)', 'function token() view returns(address)', 'function ROYCO_TRANCHE() view returns(address)']);
const accountantAbi = parseAbi([
  'function vault() view returns(address)', 'function base() view returns(address)',
  'function decimals() view returns(uint8)', 'function getRateSafe() view returns(uint256)',
  'function accountantState() view returns(address,uint256,uint256,uint256,uint256,uint256,uint256,uint256,bool,uint256,uint256,uint256)',
]);
const vaultAbi = parseAbi(['function asset() view returns(address)', 'function decimals() view returns(uint8)', 'function convertToAssets(uint256) view returns(uint256)']);
const compactAccountantAbi = parseAbi([
  'function accountantState() view returns(address,uint256,uint256,uint256,uint256,uint256,uint256,bool,uint256,uint256)',
]);
const stakedShareAbi = parseAbi([
  'function exLST(address manager) view returns(address)',
  'function exLstToTokenOut(address manager, address tokenOut, uint256 sharesIn) view returns(uint256)',
  'function getUnderlyingByWrapped(uint256 shares) view returns(uint256)',
  'function convertStMaticToMatic(uint256 shares) view returns(uint256)',
  'function sPOLController() view returns(address)',
  'function convertSPOLtoPOL(uint256 shares) view returns(uint256)',
  'function getRate() view returns(uint256)', 'function decimals() view returns(uint8)',
  'function getPooledAvaxByShares(uint256 shares) view returns(uint256)', 'function convertToTokens(uint256 shares) view returns(uint256)']), priceBookAbi = parseAbi(['function getAssetPrice(address token) view returns(uint256)']);
const providerAbi = parseAbi(['function getPriceOracle() view returns(address)', 'function getSourceOfAsset(address) view returns(address)']);
const morphoAbi = parseAbi(['function idToMarketParams(bytes32) view returns(address loanToken,address collateralToken,address oracle,address irm,uint256 lltv)', 'function BASE_FEED_1() view returns(address)', 'function BASE_FEED_2() view returns(address)', 'function BASE_VAULT() view returns(address)']);
export type SavingsSource = IntrinsicOracle;
export type Snapshot = { client: ChainClient; end: { number: bigint; timestamp: bigint }; start: { number: bigint; timestamp: bigint } };
type Context = { network: RateNetworkId; protocol?: string; position?: string; address?: string };
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
export function savingsApr(start: bigint, end: bigint): number | null {
  if (start <= 0n || end <= 0n) return null;
  const result = Number(end - start) / Number(start) * 365 / 30;
  return Number.isFinite(result) ? result : null;
}
/** Find the last actual block at or before the exact 30-day boundary. */
export async function savingsSnapshot(client: ChainClient, network: RateNetworkId, now = Date.now): Promise<Snapshot> {
  if (await client.getChainId() !== (network === 'avalanche' ? 43114 : networks[network].id)) throw new Error('Wrong savings source network');
  const number = await client.getBlockNumber(), last = await client.getBlock({ blockNumber: number });
  const end = { number, timestamp: last.timestamp }, target = end.timestamp - WINDOW;
  if (target <= 0n) throw new Error('Insufficient oracle history');
  return {client, start: await blockAt(client, target, network, now, end), end};
}
export async function blockAt(client: ChainClient, target: bigint, network: RateNetworkId = 'ethereum', now = Date.now, head?: Snapshot['end']) {
  const deadline = now() + 45000;
  const number = head?.number ?? await client.getBlockNumber();
  const end = head ?? {number, timestamp:(await client.getBlock({blockNumber:number})).timestamp};
  if (end.timestamp < target) throw Error('Target is in the future');
  if (end.timestamp === target) return end;
  const cache = new Map<string, { number: bigint; timestamp: bigint }>([[String(number), end]]);
  const read = async (n: bigint) => {
    if (now() > deadline) throw new Error('Historical block search timed out');
    if (!cache.has(String(n))) { const b = await client.getBlock({ blockNumber: n }); cache.set(String(n), { number: n, timestamp: b.timestamp }); }
    return cache.get(String(n))!;
  };
  const estimate = network === 'ethereum' ? 12n : 2n;
  const guess = number > (end.timestamp - target) / estimate ? number - (end.timestamp - target) / estimate : 0n;
  let low = await read(guess), high = low;
  // As many blocks as the pace since then puts between this block and the boundary, and a few more to pass it.
  const away = target > low.timestamp ? target - low.timestamp : low.timestamp - target, passed = end.timestamp - low.timestamp;
  let step = 128n + (passed > 0n ? away * (number - low.number) * 21n / (passed * 20n) : 0n);
  if (low.timestamp <= target) {
    for (let i = 0; i < 16; i++) { const n = low.number + step < number ? low.number + step : number; high = await read(n); if (high.timestamp > target) break; low = high; step *= 4n; }
  } else {
    for (let i = 0; i < 16; i++) { const n = high.number > step ? high.number - step : 0n; low = await read(n); if (low.timestamp <= target) break; high = low; step *= 4n; }
  }
  if (low.timestamp > target || high.timestamp <= target) throw new Error('Missing historical boundary');
  // Blocks come at a steady pace, so the times at both ends say where the boundary is. When the same end moves twice in a row, the
  // next block is taken further away each time. Halving takes over where that does not end soon.
  let moved: 'low' | 'high' | null = null, ahead = 1n;
  for (let i = 0; high.number - low.number > 1n && i < 60; i++) {
    const span = high.number - low.number;
    let n = i < 20 ? low.number + span * (target - low.timestamp) / (high.timestamp - low.timestamp) : low.number + span / 2n;
    if (i < 20 && moved === 'low' && n < low.number + ahead) n = low.number + ahead;
    if (i < 20 && moved === 'high' && n > high.number - ahead) n = high.number - ahead;
    const next = await read(n <= low.number ? low.number + 1n : n >= high.number ? high.number - 1n : n), side = next.timestamp <= target ? 'low' as const : 'high' as const;
    if (side === 'low') low = next; else high = next;
    ahead = side === moved ? ahead * 4n : 1n; moved = side;
  }
  if (high.number - low.number !== 1n || target - low.timestamp > 3600n) throw new Error('Unverified historical boundary');
  return low;
}
export function savingsFailureReason(error: unknown): string {
  // Inspect errors internally; never return provider URLs, keys or raw responses.
  const message = error instanceof Error ? String(error) : '';
  if (/Ambiguous configured savings-rate sources/.test(message)) return 'Multiple configured rate sources match this asset’s chain and contract. Keep one verified source.';
  if (historicalStateUnavailable(error)) return 'The rate-source provider cannot read the required historical state. Configure an archive RPC for the source network on the server.';
  if (/No verified savings rate source|No canonical token/.test(message)) return 'No verified on-chain savings-rate source is configured for this asset.';
  if (/Invalid oracle observation|changed unit|unit changed|Wrong savings vault underlying/.test(message)) return 'The oracle observations failed the freshness or asset-identity checks.';
  return 'The provider could not supply verified current and 30-day-old observations. An archive-capable provider may be required.';
}
function unavailable(group: string, network: RateNetworkId, address = '', reason = ''): IntrinsicRate {
  return { apr: null, estimated: true, note: `${group} is a savings asset. Its current and 30-day-old on-chain rate could not both be verified. ${reason} Intrinsic earnings are unknown, not zero.`, source: { chain: rateNetworkNames[network], oracle: address, kind: 'unavailable', label: `${group} rate history unavailable` } };
}
export function createSavingsRateService(options: { clientFor?: (network: RateNetworkId) => ChainClient; archiveFallbackFor?: (network: RateNetworkId) => ChainClient | undefined; registry?: TokenRegistry; sources?: Record<string, SavingsSource>; now?: () => number } = {}) {
  const clientFor = options.clientFor ?? ((network: RateNetworkId) => makeClient(network, process.env[`${network.toUpperCase()}_ARCHIVE_RPC_URL`], undefined, { retryCount: 2 })), registry = options.registry ?? configuredTokenRegistry, sources = options.sources, now = options.now ?? Date.now;
  const archiveFallbackFor = options.archiveFallbackFor ?? (options.clientFor ? () => undefined : (network: RateNetworkId) => network === 'ethereum' && !process.env.ETHEREUM_ARCHIVE_RPC_URL ? makeClient(network, ETHEREUM_SAVINGS_ARCHIVE_FALLBACK, undefined, { retryCount: 2 }) : undefined);
  const snapshots = new Map<string, { expires: number; promise: Promise<Snapshot> }>();
  const quotes = new Map<string, { expires: number; promise: Promise<IntrinsicRate> }>();
  async function snapshot(network: RateNetworkId, fallback = false) {
    const key = `${network}:${fallback ? 'archive-fallback' : 'configured'}`;
    const cached = snapshots.get(key); if (cached && cached.expires > now()) return cached.promise;
    const entry = { expires: now() + parameters.savingsRates.cacheMinutes * 60_000, promise: savingsSnapshot(fallback ? archiveFallbackFor(network)! : clientFor(network), network, now) };
    snapshots.set(key, entry);
    entry.promise.catch(() => { if (snapshots.get(key) === entry) snapshots.delete(key); });
    return entry.promise;
  }
  async function discover(group: string, context: Context, fallback = false, sourceIndex = 0): Promise<SavingsSource> {
    const token = registry[group];
    if (!token || !isSavingsAsset(token)) throw new Error('Not a configured savings asset');
    // Group names and tickers are editable labels, never asset identities.
    // A source belongs to this asset only when its exact chain/token pair is
    // present in the token-matches group resolved from the held contract.
    const matches = sources ? Object.values(sources).filter(source => rateNetworkOrder.includes(source.network) && same(token.addresses[source.network] ?? '', source.token)) : token.intrinsicOracles ?? [];
    if (sources && matches.length > 1) throw new Error('Ambiguous configured savings-rate sources');
    if (matches.length) {
      const source = matches[sourceIndex];
      if (!source) throw new Error('No configured oracle remains');
      if (!rateNetworkOrder.includes(source.network) || !isAddress(source.address, { strict: false }) || zero.test(source.address) || !same(token.addresses[source.network] ?? '', source.token)) throw new Error('Savings source identity mismatch');
      if (source.computed && (source.kind !== 'chainlink' || !source.tokenGetter || !['receiptToken', 'token', 'ROYCO_TRANCHE'].includes(source.tokenGetter) || !source.description || source.decimals === undefined)) throw new Error('Unverified computed oracle');
      if (source.computedTimestamp !== undefined && (!source.computed || !['block','none'].includes(source.computedTimestamp))) throw new Error('Unverified computed oracle');
      if (source.kind !== 'chainlink' && source.kind !== 'erc4626' && source.kind !== 'boring-accountant' && source.kind !== 'avant-price-storage' && source.kind !== 'staked-share') throw new Error('Unknown savings adapter');
      if (source.kind === 'erc4626' && !same(source.address, source.token)) throw new Error('Redemption source is not the canonical token');
      return source;
    }
    const network = token.addresses.ethereum ? 'ethereum' : context.network;
    const address = token.addresses[network] as Address | undefined;
    if (!address) throw new Error('No canonical token');
    if (!isNetworkId(network)) throw new Error('No verified savings rate source');
    const { client, end } = await snapshot(network, fallback);
    // A canonical ERC-4626 share rate is intrinsic yield, independent of a USD peg.
    try {
      const underlying = await client.readContract({ address, abi: vaultAbi, functionName: 'asset', blockNumber: end.number });
      if (Object.values(registry).some(t => t.category === 'Stablecoin' && same(t.addresses[network] ?? '', underlying))) {
        return { network, kind: 'erc4626', address, token: address, underlying, label: `${group} on-chain redemption rate` };
      }
    } catch { /* A different savings asset may have a feed instead of ERC-4626. */ }
    try {
      const oracle = await client.readContract({ address: networks[network].aaveProvider, abi: providerAbi, functionName: 'getPriceOracle', blockNumber: end.number });
      const feed = await client.readContract({ address: oracle, abi: providerAbi, functionName: 'getSourceOfAsset', args: [address], blockNumber: end.number });
      if (!zero.test(feed)) return { network, kind: 'chainlink', address: feed, token: address, label: `${group} asset oracle` };
    } catch { /* Aave need not list this asset. */ }
    // A single direct base feed in an actually held Morpho market is attributable
    // to its exact collateral. Composite feeds/vaults are not guessed or flattened.
    if (isNetworkId(context.network) && context.protocol === 'morpho' && context.position?.startsWith('morpho-market-')) {
      const id = context.position.slice('morpho-market-'.length) as `0x${string}`;
      if (/^0x[0-9a-f]{64}$/i.test(id) && networks[context.network].morphoBlue) {
        const s = await snapshot(context.network, fallback);
        const params = await s.client.readContract({ address: networks[context.network].morphoBlue!, abi: morphoAbi, functionName: 'idToMarketParams', args: [id], blockNumber: s.end.number });
        if (same(params[1], token.addresses[context.network] ?? '')) {
          const [feed, second, vault] = await Promise.all(['BASE_FEED_1', 'BASE_FEED_2', 'BASE_VAULT'].map(functionName => s.client.readContract({ address: params[2], abi: morphoAbi, functionName: functionName as 'BASE_FEED_1', blockNumber: s.end.number })));
          if (!zero.test(feed) && zero.test(second) && zero.test(vault)) return { network: context.network, kind: 'chainlink', address: feed, token: params[1], label: `${group} collateral oracle base feed` };
        }
      }
    }
    throw new Error('No verified savings rate source');
  }
  async function load(group: string, context: Context, fallback = false, sourceIndex = 0): Promise<IntrinsicRate> {
    let source: SavingsSource | undefined;
    try {
      source = await discover(group, context, fallback, sourceIndex);
      if (source.history === 'rounds') {
        const client = clientFor(source.network);
        const result = await readOracleRoundRate(client, await client.getBlockNumber(), source);
        if (result.apr === null) throw new Error('Configured oracle round history unavailable');
        return result;
      }
      const s = await snapshot(source.network, fallback);
      const { start, end, decimals } = await readPair(s, source);
      const apr = savingsApr(start, end); if (apr === null) throw new Error('Invalid savings APR');
      return { apr, estimated: true, note: `Past-month ${group} intrinsic APR: (current on-chain rate − rate 30 days ago) × 365 ÷ (30 × rate 30 days ago). Simple annualization, not compounded APY. Uses ${source.label}; market prices, lending interest and incentives are separate. Past growth is not a promised future return.${source.note ? ` ${source.note}` : ''}`, source: { chain: rateNetworkNames[source.network], oracle: source.address, kind: source.kind, label: source.label, blockNumber: String(s.end.number), startBlockNumber: String(s.start.number), startTimestamp: Number(s.start.timestamp), endTimestamp: Number(s.end.timestamp), startRate: Number(start) / 10 ** decimals, endRate: Number(end) / 10 ** decimals, windowDays: 30 } };
    } catch (error) {
      const network = source?.network ?? context.network;
      if (!fallback && historicalStateUnavailable(error) && archiveFallbackFor(network)) return load(group, context, true, sourceIndex);
      if (!sources && sourceIndex + 1 < (registry[group]?.intrinsicOracles?.length ?? 0)) return load(group, context, false, sourceIndex + 1);
      return unavailable(group, network, source?.address, savingsFailureReason(error));
    }
  }
  function quote(group: string, context: Context): Promise<IntrinsicRate> {
    const cached = quotes.get(group); if (cached && cached.expires > now()) return cached.promise;
    if (quotes.size >= 256) quotes.delete(quotes.keys().next().value!);
    const entry = { expires: now() + parameters.savingsRates.cacheMinutes * 60_000, promise: Promise.resolve().then(() => load(group, context)) };
    quotes.set(group, entry);
    entry.promise = entry.promise.then(result => { entry.expires = now() + (result.apr === null ? parameters.savingsRates.retryMinutes : parameters.savingsRates.cacheMinutes) * 60_000; return result.apr !== null ? { ...result, verifiedAt: new Date(now()).toISOString() } : result; });
    return entry.promise;
  }
  return { quote, /** The last block and the one 30 days before it, found once for all who ask. */ snapshot };
}
export const savingsRateService = createSavingsRateService();
export function savingsGroup(network: NetworkId, address: string, registry = configuredTokenRegistry) {
  if (registry === configuredTokenRegistry) return configuredSavingsGroup(network, address);
  return Object.entries(registry).find(([, token]) => isSavingsAsset(token) && same(token.addresses[network] ?? '', address))?.[0];
}

async function readPair(s: Snapshot, source: SavingsSource) {
  let start: bigint, end: bigint, decimals: number;
  if (source.kind === 'chainlink') {
    const read = async (blockNumber: bigint, timestamp: bigint) => {
      const [round, precision, description] = await Promise.all([
        s.client.readContract({ address: source!.address, abi: chainlinkAbi, functionName: 'latestRoundData', blockNumber }),
        s.client.readContract({ address: source!.address, abi: chainlinkAbi, functionName: 'decimals', blockNumber }),
        s.client.readContract({ address: source!.address, abi: chainlinkAbi, functionName: 'description', blockNumber }),
      ]);
      // Computed NAV adapters must explicitly pin their metadata and canonical token getter.
      // InfiniFi uses the queried block timestamp; Aladdin's token.nav() adapter returns zero timestamps.
      // Only the configured computed mode may replace a missing timestamp with the pinned observation block.
      if (source!.tokenGetter) {
        const token = await s.client.readContract({ address: source!.address, abi: chainlinkAbi, functionName: source!.tokenGetter, blockNumber });
        if (!same(token, source!.token)) throw new Error('Invalid oracle observation');
      }
      const validStart = source!.computed
        ? round[0] === 0n && round[2] === 0n && round[3] === (source!.computedTimestamp === 'none' ? 0n : timestamp) && round[4] === 0n
        : round[2] > 0n;
      const observedAt = source!.computed && source!.computedTimestamp === 'none' ? timestamp : round[3];
      if (!validStart || round[1] <= 0n || round[3] < round[2] || observedAt > timestamp || timestamp - observedAt > BigInt(source!.maxAgeSeconds ?? parameters.savingsRates.oldestOracleDays * 86_400) || round[4] < round[0] || precision > 36 || !description || (source!.description && description !== source!.description) || (source!.decimals !== undefined && precision !== source!.decimals)) throw new Error('Invalid oracle observation');
      return { value: round[1], decimals: precision, description };
    };
    const [a, b] = await pair(s, b => read(b.number, b.timestamp));
    if (a.decimals !== b.decimals || a.description !== b.description) throw new Error('Oracle changed unit or identity');
    start = a.value; end = b.value; decimals = a.decimals;
  } else if (source.kind === 'boring-accountant') {
    const accountant = source;
    const read = async (block: Snapshot['end']) => {
      const args = { address: accountant.address, abi: accountantAbi, blockNumber: block.number };
      const [vault, base, precision, rate, state] = await Promise.all([
        s.client.readContract({ ...args, functionName: 'vault' }),
        s.client.readContract({ ...args, functionName: 'base' }),
        s.client.readContract({ ...args, functionName: 'decimals' }),
        s.client.readContract({ ...args, functionName: 'getRateSafe' }),
        accountant.accountantLayout === 'compact'
          ? s.client.readContract({ ...args, abi: compactAccountantAbi, functionName: 'accountantState' })
          : s.client.readContract({ ...args, functionName: 'accountantState' }),
      ]);
      // The compact accountant omits the high-water mark before the exchange rate.
      const [recorded, updated, paused] = state.length === 10
        ? [state[3], state[6], state[7]] : [state[4], state[7], state[8]];
      if (!same(vault, accountant.token) || !same(base, accountant.underlying!) || precision !== accountant.decimals ||
          rate <= 0n || recorded !== rate || paused || updated > block.timestamp || block.timestamp - updated > 3n * DAY)
        throw Error('Invalid oracle observation: vault accountant');
      return rate;
    };
    [start, end] = await pair(s, read);
    decimals = accountant.decimals!;
  } else if (source.kind === 'avant-price-storage') {
    const [a, b] = await pair(s, b => readAvantPriceStorage(s.client, source, b));
    start = a; end = b; decimals = 18;
  } else if (source.kind === 'staked-share') {
    const { address, token, read, underlyingOracle: feed } = source;
    [start, end] = await pair(s, async ({ number: blockNumber }) => {
      if (read === 'exLstToTokenOut') {
        const args = { address, abi: stakedShareAbi, blockNumber }, manager = source.manager!;
        const listed = await s.client.readContract({ ...args, functionName: 'exLST', args: [manager] });
        if (!same(listed, token)) throw Error('Kinetiq share identity changed');
        const native = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
        const value = await s.client.readContract({ ...args, functionName: read, args: [manager, native, 10n ** 18n] });
        if (value <= 0n) throw Error('Invalid native redemption rate');
        return value;
      }
      if (read === 'getRate') {
        const args = { address, abi: stakedShareAbi, blockNumber };
        const [rate, precision] = await Promise.all([
          s.client.readContract({ ...args, functionName: 'getRate' }),
          s.client.readContract({ ...args, functionName: 'decimals' }),
        ]);
        if (precision !== source.decimals || rate <= 0n) throw Error('Invalid vault rate');
        return rate;
      }
      if (read === 'convertSPOLtoPOL') {
        const controller = await s.client.readContract({ address: token, abi: stakedShareAbi, functionName: 'sPOLController', blockNumber });
        if (!same(controller, address)) throw Error('Staking controller changed');
      }
      const value = read === 'getAssetPrice' ? await s.client.readContract({ address, abi: priceBookAbi, functionName: read, args: [token], blockNumber }) : await s.client.readContract({ address, abi: stakedShareAbi, functionName: read!, args: [10n ** 18n], blockNumber });
      // asBNB stands for slisBNB, which grows against BNB by itself.
      return feed ? feedValue(s.client, feed, value, 18, blockNumber) : value;
    });
    decimals = source.decimals!;
  } else {
    const [a, b] = await pair(s, b => readVaultRedemption(s.client, source, b.number));
    if (a.decimals !== b.decimals || a.shares !== b.shares || a.units !== b.units) throw new Error('Redemption unit changed');
    start = a.value; end = b.value; decimals = a.decimals;
  }
  return { start, end, decimals };
}
function pair<T>(s:Snapshot, read:(block:Snapshot['end'])=>Promise<T>) {
  const first=read(s.start);
  return Promise.all([first,s.start===s.end ? first : read(s.end)]);
}
export async function readSource(client:ChainClient, source:SavingsSource, block:Snapshot['end']) {
  const {end,decimals}=await readPair({client,start:block,end:block},source);
  if(end<=0n) throw Error('Invalid source');
  return Number(end)/10**decimals;
}
