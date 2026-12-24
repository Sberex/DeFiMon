import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { parseAbi, zeroAddress } from 'viem';
import { minimumPoolUsd } from '../src/app-config.js';
import type { NetworkId } from '../src/types.js';
import { protocolDescriptions } from '../server/protocol-descriptions.js';
import { networks } from '../server/networks.js';
import { dexResolverAbi } from '../server/abis/fluid.js';
import { walkBins } from '../server/liquidity/bins.js';
import { listPairs } from '../server/liquidity/pair-list.js';
import { parsePoolCatalog, POOL_CATALOG_PATH, type BinPool, type CatalogNetwork, type CatalogShare, type PoolCatalog, type StakeKind } from '../server/liquidity/catalog.js';
import { reader, readAll } from '../server/liquidity/reads.js';
import { makeClient } from '../server/rpc.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Builds analysis/pool-catalog.json: the pools of every exchange with at least `liquidityPools.minimumPoolUsd`
 * (config/config.json), their coins and the places where their shares can be staked. Runs daily in GitHub Actions
 * (pool-catalog.yml). An exchange or network that can't be read keeps its previous entries.
 * Usage: npm run refresh:pool-catalog [-- exchange ...]
 */
const json = async <T>(url: string): Promise<T> => { const r = await fetch(url, { signal: AbortSignal.timeout(90_000), headers: { accept: 'application/json' } }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return await r.json() as T; };
const lc = (a: string) => a.toLowerCase(), isAddress = (a: unknown): a is string => typeof a === 'string' && /^0x[\da-f]{40}$/i.test(a) && !/^0x0{40}$/.test(a);
type FoundShare = { network: NetworkId; share: CatalogShare; coins: CatalogNetwork['coins'] };
type Found = FoundShare | { network: NetworkId; range: { exchange: string; id: string } } | { network: NetworkId; gauge: { of: string; at: string } } | { network: NetworkId; bin: { of: string; pool: BinPool }; coins: CatalogNetwork['coins'] };

/** Curve publishes no pool as large as this. A few entries carry a broken price and claim more. */
const ABSURD = 2e10;
/** Free nodes stand behind one address and some are a few blocks late, so the newest block is not asked. */
const steadyBlock = async (client: ReturnType<typeof makeClient>) => await client.getBlockNumber() - 10n;
const curveNetworks: Partial<Record<string, NetworkId>> = { ethereum: 'ethereum', arbitrum: 'arbitrum', base: 'base', optimism: 'optimism', polygon: 'polygon', avalanche: 'avalanche', bsc: 'bsc', hyperliquid: 'hyperevm', plasma: 'plasma', monad: 'monad', robinhood: 'robinhood' };
interface CurvePool { address: string; lpTokenAddress?: string; blockchainId: string; usdTotal?: number; gaugeAddress?: string | null; isMetaPool?: boolean; basePoolAddress?: string; coins: { address: string; symbol: string; decimals: string | number }[] }
const booster = parseAbi(['function poolLength() view returns(uint256)', 'function poolInfo(uint256) view returns(address,address,address,address,address,bool)']);
const CONVEX = '0xF403C135812408BFbE8713b5A23a04b3D48AAE31';
/** Lending coins whose interest reaches the pool together with its trading fees. */
const LENT = /^(c|y|yc)(DAI|USDC|USDT|BUSD|TUSD)$/;
async function curve(): Promise<FoundShare[]> {
  const main = await json<{ data: { poolData: CurvePool[] } }>('https://api.curve.finance/v1/getPools/all'), pools = main.data.poolData;
  // The common list leaves out the newest networks.
  for (const id of ['plasma', 'monad', 'robinhood']) { const own = await json<{ data: { poolData?: CurvePool[] } }>(`https://api-core.curve.finance/v1/getPools/all/${id}`); pools.push(...(own.data.poolData ?? []).map(p => ({ ...p, blockchainId: id }))); }
  const stakes = new Map<string, [StakeKind, string][]>(), stake = (network: string, gauge: string, kind: StakeKind, at: string) => { const key = `${network}:${lc(gauge)}`; stakes.set(key, [...(stakes.get(key) ?? []), [kind, lc(at)]]); };
  const ethereum = makeClient('ethereum'), block = await steadyBlock(ethereum), ask = reader(booster);
  const [length] = await readAll(ethereum, [ask(CONVEX, 'poolLength')], block) as [bigint | null];
  if (length === null) throw new Error('Convex did not answer');
  for (const row of await readAll(ethereum, Array.from({ length: Number(length) }, (_, i) => ask(CONVEX, 'poolInfo', [BigInt(i)])), block) as (readonly [string, string, string, string, string, boolean] | null)[]) if (row) stake('ethereum', row[2], 'convex', row[3]);
  const chains: Record<number, string> = { 1: 'ethereum', 42161: 'arbitrum', 8453: 'base', 10: 'optimism' };
  const newer = await json<{ chainId: number; vault: string; gaugeAddress: string }[]>('https://api.stakedao.org/api/strategies/v2/curve/index.json');
  for (const v of newer) if (chains[v.chainId] && isAddress(v.vault) && isAddress(v.gaugeAddress)) stake(chains[v.chainId], v.gaugeAddress, 'stakedao-v2', v.vault);
  const older = await json<{ deployed: { chainId: number; gaugeAddress: string; sdGauge?: { address?: string } }[] }>('https://api.stakedao.org/api/strategies/curve/index.json');
  for (const v of older.deployed) if (chains[v.chainId] && isAddress(v.sdGauge?.address) && isAddress(v.gaugeAddress)) stake(chains[v.chainId], v.gaugeAddress, 'stakedao-v1', v.sdGauge!.address!);
  const all = new Map(pools.map(p => [`${p.blockchainId}:${lc(p.address)}`, p])), native = (a: string) => /^0xe{40}$/i.test(a) ? zeroAddress : lc(a), found: FoundShare[] = [];
  for (const p of pools) {
    const network = curveNetworks[p.blockchainId]; if (!network || !isAddress(p.address) || !(typeof p.usdTotal === 'number' && p.usdTotal >= minimumPoolUsd && p.usdTotal < ABSURD)) continue;
    const list = p.coins.filter(c => isAddress(c.address)), coins: CatalogNetwork['coins'] = {}, add = (from: CurvePool['coins']) => from.map(c => { const a = native(c.address); coins[a] = [String(c.symbol).slice(0, 40), Number(c.decimals)]; return a; });
    const share: CatalogShare = { exchange: 'curve', name: 'Curve', kind: 'curve', pool: lc(p.address), ...(isAddress(p.lpTokenAddress) && lc(p.lpTokenAddress) !== lc(p.address) ? { lp: lc(p.lpTokenAddress) } : {}), coins: add(list), ...(list.some(c => LENT.test(c.symbol)) ? { mixed: true as const } : {}) };
    const under = p.isMetaPool && p.basePoolAddress ? all.get(`${p.blockchainId}:${lc(p.basePoolAddress)}`) : undefined;
    if (under && isAddress(under.lpTokenAddress) && share.coins.includes(lc(under.lpTokenAddress))) share.base = { pool: lc(under.address), lp: lc(under.lpTokenAddress), coins: add(under.coins.filter(c => isAddress(c.address))) };
    if (isAddress(p.gaugeAddress)) share.stakes = [['curve-gauge', lc(p.gaugeAddress)], ...(stakes.get(`${p.blockchainId}:${lc(p.gaugeAddress)}`) ?? [])];
    found.push({ network, share, coins });
  }
  // The first pools take the number of a coin as int128.
  const unsigned = parseAbi(['function balances(uint256) view returns(uint256)']), signed = parseAbi(['function balances(int128) view returns(uint256)']), byNew = reader(unsigned), byOld = reader(signed);
  for (const network of new Set(found.map(f => f.network))) {
    const client = network === 'ethereum' ? ethereum : makeClient(network), rows = found.filter(f => f.network === network), at = await steadyBlock(client), parts = rows.flatMap(f => [f.share, ...(f.share.base ? [f.share.base] : [])]);
    const answers = await readAll(client, parts.flatMap(s => [byNew(s.pool, 'balances', [0n]), byOld(s.pool, 'balances', [0n])]), at);
    parts.forEach((s, i) => { if (answers[i * 2] === null && answers[i * 2 + 1] !== null) s.signed = true; });
    const dead = new Set(parts.filter((_, i) => answers[i * 2] === null && answers[i * 2 + 1] === null).map(s => s.pool));
    for (let i = found.length - 1; i >= 0; i--) if (found[i].network === network && (dead.has(found[i].share.pool) || found[i].share.base && dead.has(found[i].share.base!.pool))) found.splice(i, 1);
  }
  return found;
}

/** PancakeSwap's own list, the largest pools first. */
interface PancakePool { id: string; tvlUSD: string; feeTier: number; token0: PancakeCoin; token1: PancakeCoin }
interface PancakeCoin { id: string; symbol: string; decimals: number }
const PANCAKE_PAGES = 400;
async function pancakePools(protocol: string, chain: string): Promise<PancakePool[]> {
  const out: PancakePool[] = []; let after: string | null = null;
  for (let page = 0; page < PANCAKE_PAGES; page++) {
    const d: { rows: PancakePool[]; hasNextPage: boolean; endCursor: string } = await json(`https://explorer.pancakeswap.com/api/cached/pools/list?orderBy=tvlUSD&limit=100&protocols=${protocol}&chains=${chain}${after ? `&after=${after}` : ''}`);
    const large = d.rows.filter(p => Number(p.tvlUSD) >= minimumPoolUsd && Number(p.tvlUSD) < ABSURD); out.push(...large);
    if (!d.hasNextPage || !d.rows.length || Number(d.rows.at(-1)!.tvlUSD) < minimumPoolUsd) return out;
    after = d.endCursor;
  }
  throw new Error('The list of pools does not end');
}
const stablePool = parseAbi(['function token() view returns(address)', 'function balances(uint256) view returns(uint256)', 'function fee() view returns(uint256)']), pairPool = parseAbi(['function getReserves() view returns(uint112,uint112,uint32)', 'function token0() view returns(address)', 'function token1() view returns(address)']);
async function pancakeswap(): Promise<Found[]> {
  const found: Found[] = [], chainIds: Partial<Record<NetworkId, number>> = { bsc: 56, ethereum: 1, arbitrum: 42161, base: 8453 };
  for (const network of ['bsc', 'ethereum', 'arbitrum', 'base', 'robinhood'] as NetworkId[]) {
    const client = makeClient(network), block = await steadyBlock(client), farms = new Map<string, string>();
    for (const protocol of chainIds[network] ? ['v2', 'stable'] : []) for (const f of await json<{ lpAddress: string; bCakeWrapperAddress?: string }[]>(`https://configs.pancakeswap.com/api/data/cached/farms?chainId=${chainIds[network]}&protocol=${protocol}`)) if (isAddress(f.lpAddress) && isAddress(f.bCakeWrapperAddress)) farms.set(lc(f.lpAddress), lc(f.bCakeWrapperAddress));
    const add = (p: PancakePool, name: string, kind: CatalogShare['kind'], fee: number, lp?: string) => { const token = lp ?? lc(p.id), farm = farms.get(token), list = [p.token0, p.token1]; found.push({ network, coins: Object.fromEntries(list.map(c => [lc(c.id), [String(c.symbol).slice(0, 40), Number(c.decimals)] as [string, number]])), share: { exchange: 'pancakeswap', name, kind, pool: lc(p.id), ...(lp ? { lp } : {}), coins: list.map(c => lc(c.id)), fee, ...(farm ? { stakes: [['pancake-farm', farm] as [StakeKind, string]] } : {}) } }); };
    const pairs = await pancakePools('v2', network), askPair = reader(pairPool), pairRows = await readAll(client, pairs.flatMap(p => [askPair(p.id, 'getReserves'), askPair(p.id, 'token0'), askPair(p.id, 'token1')]), block);
    pairs.forEach((p, i) => { const [reserves, a, b] = pairRows.slice(i * 3, i * 3 + 3); if (reserves && typeof a === 'string' && typeof b === 'string' && lc(a) === lc(p.token0.id) && lc(b) === lc(p.token1.id)) add(p, 'PancakeSwap v2', 'pair', p.feeTier); });
    const stables = await pancakePools('stable', network), askStable = reader(stablePool), stableRows = await readAll(client, stables.flatMap(p => [askStable(p.id, 'token'), askStable(p.id, 'balances', [0n]), askStable(p.id, 'fee')]), block);
    stables.forEach((p, i) => { const [lp, balance, fee] = stableRows.slice(i * 3, i * 3 + 3); if (isAddress(lp) && balance !== null) add(p, 'PancakeSwap StableSwap', 'curve', Number(fee ?? 0n) / 1e4, lc(lp)); });
  }
  for (const network of ['bsc', 'base', 'robinhood'] as NetworkId[]) for (const p of await pancakePools('infinityCl', network)) found.push({ network, range: { exchange: 'pancakeswap', id: lc(p.id) } });
  return found;
}

/** DeFiLlama's names of the networks whose pools are valued here. */
const llamaChain: Partial<Record<NetworkId, string>> = { ethereum: 'ethereum', arbitrum: 'arbitrum', base: 'base', optimism: 'optimism', robinhood: 'robinhood', arc: 'arc', avalanche: 'avax', polygon: 'polygon', plasma: 'plasma', hyperevm: 'hyperliquid', monad: 'monad' };
/** Prices of the coins DeFiMon knows on a network. A pool of two other coins is not listed: nobody can say what is inside. */
async function knownPrices(network: NetworkId): Promise<Map<string, { price: number; decimals: number }>> {
  const matches = JSON.parse(await readFile('config/token-matches.json', 'utf8')) as Record<string, Record<string, unknown>>, out = new Map<string, { price: number; decimals: number }>();
  const list = [...new Set([networks[network].wrappedNative, ...Object.values(matches).map(m => m?.[network])].filter(isAddress).map(lc))];
  for (let i = 0; i < list.length; i += 60) for (const [key, c] of Object.entries((await json<{ coins: Record<string, { price?: number; decimals?: number; confidence?: number }> }>(`https://coins.llama.fi/prices/current/${list.slice(i, i + 60).map(a => `${llamaChain[network]}:${a}`).join(',')}`)).coins)) if (typeof c.price === 'number' && c.price > 0 && Number.isInteger(c.decimals) && (c.confidence ?? 1) >= 0.9) out.set(lc(key.split(':')[1]), { price: c.price, decimals: c.decimals! });
  if (!out.size) throw new Error(`No prices on ${network}`);
  return out;
}
const factoryAbi = parseAbi(['function allPoolsLength() view returns(uint256)', 'function allPools(uint256) view returns(address)']), solidly = parseAbi(['function token0() view returns(address)', 'function token1() view returns(address)', 'function getReserves() view returns(uint256,uint256,uint256)', 'function gauge() view returns(address)']);
const coinAbi = parseAbi(['function balanceOf(address) view returns(uint256)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)']), voters = parseAbi(['function gauges(address) view returns(address)', 'function targetToGauge(address) view returns(address)']);
/** Aero and the two exchanges it grew from. They publish no list, so every pool is read from their factories and valued by what it holds. */
const aeroLike = (exchange: string) => async (): Promise<Found[]> => {
  const kinds = protocolDescriptions.find(d => d.protocol === exchange)!.pools!, found: Found[] = [], askFactory = reader(factoryAbi), askPool = reader(solidly), askCoin = reader(coinAbi), askVoter = reader(voters);
  for (const network of [...new Set(kinds.flatMap(k => k.networks))]) {
    const client = makeClient(network), block = await steadyBlock(client), prices = await knownPrices(network);
    const run = async (reads: ReturnType<typeof askPool>[]) => { const out: unknown[] = []; for (let i = 0; i < reads.length; i += 4000) out.push(...await readAll(client, reads.slice(i, i + 4000), block)); return out; };
    /** Large enough by its coins with a price. With one such coin, it must hold half of the threshold. */
    const large = (coins: string[], amounts: unknown[]) => { const worth = coins.map((c, i) => { const p = prices.get(c); return p && typeof amounts[i] === 'bigint' ? Number(amounts[i]) / 10 ** p.decimals * p.price : null; }), known = worth.filter((v): v is number => v !== null), sum = known.reduce((s, v) => s + v, 0); return known.length > 0 && sum < ABSURD && sum >= minimumPoolUsd / (3 - known.length); };
    for (const kind of kinds.filter(k => k.networks.includes(network))) {
      const at = (part: string) => kind.contracts?.[part]?.[network], range = kind.family === 'price-range', factories = (range ? ['factory'] : ['factory', 'volatile', 'stable']).map(at).filter(isAddress);
      const lengths = await run(factories.map(f => askFactory(f, 'allPoolsLength'))) as (bigint | null)[]; if (lengths.includes(null)) throw new Error(`${kind.name} did not say how many pools it has`);
      const pools = (await run(factories.flatMap((f, i) => Array.from({ length: Number(lengths[i]) }, (_, n) => askFactory(f, 'allPools', [BigInt(n)]))))).filter(isAddress).map(lc);
      const rows = await run(pools.flatMap(p => [askPool(p, 'token0'), askPool(p, 'token1'), ...(range ? [] : [askPool(p, 'getReserves')])])), size = range ? 2 : 3;
      let listed = pools.flatMap((pool, i) => { const [a, b, reserves] = rows.slice(i * size, i * size + size); return isAddress(a) && isAddress(b) && (prices.has(lc(a)) || prices.has(lc(b))) ? [{ pool, coins: [lc(a), lc(b)], amounts: (reserves as bigint[] | null | undefined)?.slice(0, 2) ?? [] as unknown[] }] : []; });
      if (range) { const held = await run(listed.flatMap(p => p.coins.map(c => askCoin(c, 'balanceOf', [p.pool])))); listed.forEach((p, i) => { p.amounts = held.slice(i * 2, i * 2 + 2); }); }
      listed = listed.filter(p => large(p.coins, p.amounts));
      const registry = at('registry'), voter = at('voter'), gauges = await run(listed.map(p => range ? askPool(p.pool, 'gauge') : registry ? askVoter(registry, 'targetToGauge', [p.pool]) : askVoter(voter!, 'gauges', [p.pool])));
      if (range) { gauges.filter(isAddress).forEach(g => found.push({ network, gauge: { of: `${exchange}:${kind.id}`, at: lc(g) } })); continue; }
      const names = [...new Set(listed.flatMap(p => p.coins))], facts = await run(names.flatMap(c => [askCoin(c, 'symbol'), askCoin(c, 'decimals')])), coin = new Map(names.map((c, i) => [c, facts.slice(i * 2, i * 2 + 2)]));
      listed.forEach((p, i) => { const list = p.coins.map(c => coin.get(c)!); if (list.some(([, d]) => typeof d !== 'number' || d > 36)) return; const gauge = gauges[i]; found.push({ network, coins: Object.fromEntries(p.coins.map((c, j) => [c, [String(list[j][0] ?? '?').slice(0, 40), list[j][1] as number] as [string, number]])), share: { exchange, name: kind.name, kind: 'solidly', pool: p.pool, coins: p.coins, ...(isAddress(gauge) ? { stakes: [[registry ? 'aero-gauge' : 'solidly-gauge', lc(gauge)] as [StakeKind, string]] } : {}) } }); });
    }
  }
  return found;
};

const amount = (v: unknown, coin?: { price: number; decimals: number }) => coin && typeof v === 'bigint' ? Number(v) / 10 ** coin.decimals * coin.price : null;
/** Enough inside by the coins with a price; with only one such coin, half of the threshold. */
const enough = (worth: (number | null)[]) => { const known = worth.filter((v): v is number => v !== null), sum = known.reduce((s, v) => s + v, 0); return known.length > 0 && sum < ABSURD && sum >= minimumPoolUsd / (1 + worth.length - known.length); };
const lbFactory = parseAbi(['function getNumberOfLBPairs() view returns(uint256)', 'function getLBPairAtIndex(uint256) view returns(address)']), lbPair = parseAbi(['function getTokenX() view returns(address)', 'function getTokenY() view returns(address)', 'function getReserves() view returns(uint128,uint128)', 'function getBinStep() view returns(uint16)']);
/** Liquidity Book: every pool of the factories, and how many bins the large ones have, so that a wallet check can plan its requests. */
const liquidityBook = (exchange: string) => async (): Promise<Found[]> => {
  const kinds = protocolDescriptions.find(d => d.protocol === exchange)!.pools!, found: Found[] = [], askFactory = reader(lbFactory), askPair = reader(lbPair), askCoin = reader(coinAbi);
  for (const network of [...new Set(kinds.flatMap(k => k.networks))]) {
    const client = makeClient(network), block = await steadyBlock(client), prices = await knownPrices(network);
    const run = async (reads: ReturnType<typeof askPair>[]) => { const out: unknown[] = []; for (let i = 0; i < reads.length; i += 4000) out.push(...await readAll(client, reads.slice(i, i + 4000), block)); return out; };
    for (const kind of kinds.filter(k => k.networks.includes(network))) {
      const factory = kind.contracts!.factory![network]!, [length] = await run([askFactory(factory, 'getNumberOfLBPairs')]); if (typeof length !== 'bigint') throw new Error(`${kind.name} did not say how many pools it has`);
      const pools = (await run(Array.from({ length: Number(length) }, (_, i) => askFactory(factory, 'getLBPairAtIndex', [BigInt(i)])))).filter(isAddress).map(lc), rows = await run(pools.flatMap(p => [askPair(p, 'getTokenX'), askPair(p, 'getTokenY'), askPair(p, 'getReserves')]));
      const listed = pools.flatMap((pool, i) => { const [x, y, held] = rows.slice(i * 3, i * 3 + 3); return isAddress(x) && isAddress(y) && Array.isArray(held) && enough([amount(held[0], prices.get(lc(x))), amount(held[1], prices.get(lc(y)))]) ? [{ pool, coins: [lc(x), lc(y)] }] : []; });
      const facts = await run(listed.flatMap(p => [askPair(p.pool, 'getBinStep'), ...p.coins.flatMap(c => [askCoin(c, 'symbol'), askCoin(c, 'decimals')])]));
      for (const [i, p] of listed.entries()) {
        const [step, ...names] = facts.slice(i * 5, i * 5 + 5), [walk] = await walkBins(client, '0x000000000000000000000000000000000000dEaD', [{ pool: p.pool, bins: 1 }], block); if (!walk) throw new Error(`The bins of ${p.pool} could not be counted`);
        if (typeof step !== 'number' || [names[1], names[3]].some(d => typeof d !== 'number' || d > 36)) continue;
        found.push({ network, coins: Object.fromEntries(p.coins.map((c, j) => [c, [String(names[j * 2] ?? '?').slice(0, 40), names[j * 2 + 1] as number] as [string, number]])), bin: { of: `${exchange}:${kind.id}`, pool: [p.pool, p.coins[0], p.coins[1], step, Math.max(1, walk.bins)] } });
      }
    }
  }
  return found;
};
const pairFactory = parseAbi(['function allPairsLength() view returns(uint256)']);
/** Copies of Uniswap v2. Their factories list every pair; the ones with enough inside are kept. */
const v2Copies = (exchange: string) => async (): Promise<Found[]> => {
  const kind = protocolDescriptions.find(d => d.protocol === exchange)!.pools!.find(k => k.family === 'equal-worth')!, found: Found[] = [], askFactory = reader(pairFactory), askCoin = reader(coinAbi);
  for (const network of kind.networks) {
    const client = makeClient(network), block = await steadyBlock(client), prices = await knownPrices(network), factory = kind.contracts!.factory![network]!;
    const [length] = await readAll(client, [askFactory(factory, 'allPairsLength')], block); if (typeof length !== 'bigint') throw new Error(`${kind.name} did not say how many pools it has`);
    const listed = (await listPairs(client, factory, Number(length), block)).filter(p => enough(p.coins.map((c, i) => amount(p.reserves[i], prices.get(c)))));
    const names = [...new Set(listed.flatMap(p => p.coins))], facts = await readAll(client, names.flatMap(c => [askCoin(c, 'symbol'), askCoin(c, 'decimals')]), block), coin = new Map(names.map((c, i) => [c, facts.slice(i * 2, i * 2 + 2)]));
    for (const p of listed) { const list = p.coins.map(c => coin.get(c)!); if (list.some(([, d]) => typeof d !== 'number' || d > 36)) continue; found.push({ network, coins: Object.fromEntries(p.coins.map((c, i) => [c, [String(list[i][0] ?? '?').slice(0, 40), list[i][1] as number] as [string, number]])), share: { exchange, name: kind.name, kind: 'pair', pool: p.pool, coins: p.coins, fee: 3000 } }); }
  }
  return found;
};
const balancerVaults = parseAbi(['function getPoolTokens(bytes32) view returns(address[],uint256[],uint256)', 'function getPoolTokenInfo(address) view returns(address[],(uint8,address,bool)[],uint256[],uint256[])']);
/** Balancer has closed: no pool can grow any more. scripts/balancer-pools.json holds those that were large enough on 24 December 2026. */
async function balancer(): Promise<Found[]> {
  const kinds = protocolDescriptions.find(d => d.protocol === 'balancer')!.pools!, found: Found[] = [], askVault = reader(balancerVaults), askCoin = reader(coinAbi);
  const { networks: lists } = JSON.parse(await readFile('scripts/balancer-pools.json', 'utf8')) as { networks: Partial<Record<NetworkId, { v2?: string[]; v3?: string[]; gauges?: [string, string][] }>> };
  for (const [network, list] of Object.entries(lists) as [NetworkId, NonNullable<typeof lists[NetworkId]>][]) {
    const client = makeClient(network), block = await steadyBlock(client), run = (reads: ReturnType<typeof askVault>[]) => readAll(client, reads, block), gauges = new Map<string, [StakeKind, string][]>();
    for (const [at, pool] of list.gauges ?? []) gauges.set(pool, [...gauges.get(pool) ?? [], ['balancer-gauge', at]]);
    const pools = [...(list.v2 ?? []).map(id => ({ kind: 'v2', id, pool: id.slice(0, 42) })), ...(list.v3 ?? []).map(pool => ({ kind: 'v3', id: undefined, pool }))], vault = (kind: string) => kinds.find(k => k.id === kind)!.contracts!.vault![network]!;
    const rows = (await run(pools.map(p => p.id ? askVault(vault('v2'), 'getPoolTokens', [p.id]) : askVault(vault('v3'), 'getPoolTokenInfo', [p.pool])))) as (readonly unknown[] | null)[]; if (rows.includes(null)) throw new Error('Balancer did not say what its pools hold');
    // Some pools list their own LP token among the coins. Nobody owns those.
    const inside = pools.map((p, i) => { const own = (rows[i]![0] as string[]).map((c, j) => ({ coin: lc(c), balance: (rows[i]![p.id ? 1 : 2] as bigint[])[j] })); return own.filter(c => c.coin !== p.pool && c.balance > 0n); });
    const names = [...new Set(inside.flat().map(c => c.coin))], facts = await run(names.flatMap(c => [askCoin(c, 'symbol'), askCoin(c, 'decimals')])), coin = new Map(names.map((c, i) => [c, facts.slice(i * 2, i * 2 + 2)])), prices = new Map<string, number>();
    for (let i = 0; i < names.length; i += 60) for (const [key, c] of Object.entries((await json<{ coins: Record<string, { price?: number }> }>(`https://coins.llama.fi/prices/current/${names.slice(i, i + 60).map(a => `${llamaChain[network]}:${a}`).join(',')}`)).coins)) if (typeof c.price === 'number') prices.set(lc(key.split(':')[1]), c.price);
    pools.forEach((p, i) => {
      const list = inside[i].map(c => ({ ...c, symbol: String(coin.get(c.coin)![0] ?? '?').slice(0, 40), decimals: coin.get(c.coin)![1] })); if (!list.length || list.some(c => typeof c.decimals !== 'number' || c.decimals > 36)) return;
      if (!enough(list.map(c => { const price = prices.get(c.coin); return amount(c.balance, price === undefined ? undefined : { price, decimals: c.decimals as number }); }))) return;
      const stakes = gauges.get(p.pool);
      found.push({ network, coins: Object.fromEntries(list.map(c => [c.coin, [c.symbol, c.decimals as number] as [string, number]])), share: { exchange: 'balancer', name: kinds.find(k => k.id === p.kind)!.name, kind: 'balancer', pool: p.pool, ...(p.id ? { id: p.id } : {}), coins: list.map(c => c.coin), ...(stakes ? { stakes } : {}) } });
    });
  }
  return found;
}
const smartFactory = parseAbi(['function allTokens() view returns(address[])']), smart = parseAbi(['function TOKEN0() view returns(address)', 'function TOKEN1() view returns(address)', 'function DEX() view returns(address)']), FLUID_NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
/** Fluid: the pools whose shares can be held outside a vault, as a token. The rest of a pool belongs to vaults and counts as well. */
async function fluid(): Promise<Found[]> {
  const kind = protocolDescriptions.find(d => d.protocol === 'fluid')!.pools![0], found: Found[] = [], askFactory = reader(smartFactory), askSmart = reader(smart), askCoin = reader(coinAbi), askDex = reader(dexResolverAbi);
  for (const network of kind.networks) {
    const client = makeClient(network), block = await steadyBlock(client), run = (reads: ReturnType<typeof askSmart>[]) => readAll(client, reads, block);
    const [tokens] = await run([askFactory(kind.contracts!.factory![network]!, 'allTokens')]); if (!Array.isArray(tokens)) throw new Error('Fluid did not list its pool tokens');
    const list = (tokens as string[]).map(lc), rows = await run(list.flatMap(t => [askSmart(t, 'TOKEN0'), askSmart(t, 'TOKEN1'), askSmart(t, 'DEX')])), pools = list.map((lp, i) => ({ lp, coins: rows.slice(i * 3, i * 3 + 2).map(a => lc(a as string) === FLUID_NATIVE ? zeroAddress as string : lc(a as string)), dex: lc(rows[i * 3 + 2] as string) }));
    const coins = [...new Set(pools.flatMap(p => p.coins))], [facts, states] = [await run(coins.filter(c => c !== zeroAddress).flatMap(c => [askCoin(c, 'symbol'), askCoin(c, 'decimals')])), await run(pools.map(p => askDex(networks[network].fluid.dex, 'getDexState', [p.dex])))];
    const named = coins.filter(c => c !== zeroAddress), coin = new Map<string, unknown[]>([[zeroAddress, [networks[network].nativeSymbol, 18]], ...named.map((c, i) => [c, facts.slice(i * 2, i * 2 + 2)] as [string, unknown[]])]), key = (c: string) => `${llamaChain[network]}:${c === zeroAddress ? lc(networks[network].wrappedNative) : c}`;
    const { coins: prices } = await json<{ coins: Record<string, { price?: number }> }>(`https://coins.llama.fi/prices/current/${coins.map(key).join(',')}`);
    pools.forEach((p, i) => {
      const state = states[i] as { totalSupplyShares: bigint; token0PerSupplyShare: bigint; token1PerSupplyShare: bigint } | null, info = p.coins.map(c => coin.get(c)!); if (!state || info.some(([, d]) => typeof d !== 'number')) return;
      const worth = [state.token0PerSupplyShare, state.token1PerSupplyShare].map((per, j) => { const price = prices[key(p.coins[j])]?.price; return amount(state.totalSupplyShares * per / 10n ** 18n, price ? { price, decimals: info[j][1] as number } : undefined); });
      if (enough(worth)) found.push({ network, coins: Object.fromEntries(p.coins.map((c, j) => [c, [String(info[j][0] ?? '?').slice(0, 40), info[j][1] as number] as [string, number]])), share: { exchange: 'fluid', name: kind.name, kind: 'fluid', pool: p.dex, lp: p.lp, coins: p.coins, mixed: true } });
    });
  }
  return found;
}

const sources: Record<string, () => Promise<Found[]>> = { curve, pancakeswap, aero: aeroLike('aero'), aerodrome: aeroLike('aerodrome'), velodrome: aeroLike('velodrome'), fluid, lfj: liquidityBook('lfj'), pharaoh: liquidityBook('pharaoh'), sushiswap: v2Copies('sushiswap'), quickswap: v2Copies('quickswap'), hyperswap: v2Copies('hyperswap'), balancer };
const only = process.argv.slice(2);
let previous: PoolCatalog | null = null;
try { previous = parsePoolCatalog(JSON.parse(await readFile(POOL_CATALOG_PATH, 'utf8'))); } catch { previous = null; }
const next: PoolCatalog = { version: 1, updatedAt: new Date().toISOString(), minimumPoolUsd, networks: {} };
/** Curve lists some pools in two of its registries. */
const put = (f: Found) => {
  const n = next.networks[f.network] ??= { coins: {}, shares: [] };
  if ('range' in f) ((n.ranges ??= {})[f.range.exchange] ??= []).push(f.range.id);
  else if ('gauge' in f) ((n.gauges ??= {})[f.gauge.of] ??= []).push(f.gauge.at);
  else if ('bin' in f) { ((n.bins ??= {})[f.bin.of] ??= []).push(f.bin.pool); Object.assign(n.coins, f.coins); }
  else { const token = f.share.lp ?? f.share.pool; if (n.shares.some(s => (s.lp ?? s.pool) === token)) return; n.shares.push(f.share); Object.assign(n.coins, f.coins); }
};
/** The entries of an exchange in the previous list. */
function putPrevious(exchange: string) {
  for (const [network, n] of Object.entries(previous?.networks ?? {}) as [NetworkId, CatalogNetwork][]) {
    const named = (list: string[]) => Object.fromEntries(list.map(c => [c, n.coins[c]])), of = <T>(lists: Record<string, T[]> | undefined) => Object.entries(lists ?? {}).filter(([key]) => key.startsWith(`${exchange}:`)).flatMap(([key, list]) => list.map(item => ({ of: key, item })));
    for (const share of n.shares) if (share.exchange === exchange) put({ network, share, coins: named([...share.coins, ...(share.base?.coins ?? [])]) });
    for (const id of n.ranges?.[exchange] ?? []) put({ network, range: { exchange, id } });
    for (const g of of(n.gauges)) put({ network, gauge: { of: g.of, at: g.item } });
    for (const b of of(n.bins)) put({ network, bin: { of: b.of, pool: b.item }, coins: named([b.item[1], b.item[2]]) });
  }
}
let failed = 0;
for (const [exchange, read] of Object.entries(sources)) {
  if (only.length && !only.includes(exchange)) { putPrevious(exchange); continue; }
  try { const found = await read(); if (!found.length) throw new Error('No pools'); found.forEach(put); console.log(`${exchange}: ${found.length} pools of at least $${minimumPoolUsd.toLocaleString('en-US')}`); }
  catch (error) { failed++; putPrevious(exchange); console.error(`${exchange}: not read (${error instanceof Error ? error.message.slice(0, 120) : 'error'}); previous list kept`); }
}
for (const n of Object.values(next.networks)) n!.shares.sort((a, b) => a.exchange.localeCompare(b.exchange) || a.pool.localeCompare(b.pool));
/** One line for each pool and coin, so that a change of the list can be read. */
const lines = (items: string[]) => items.join(',\n'), text = (id: string, n: CatalogNetwork) => `${JSON.stringify(id)}:{"coins":{\n${lines(Object.entries(n.coins).sort(([a], [b]) => a.localeCompare(b)).map(([a, c]) => `${JSON.stringify(a)}:${JSON.stringify(c)}`))}},\n"shares":[\n${lines(n.shares.map(s => JSON.stringify(s)))}]${(['ranges', 'gauges', 'bins'] as const).map(part => n[part] ? `,\n"${part}":${JSON.stringify(n[part])}` : '').join('')}}`;
await writeFile(POOL_CATALOG_PATH, `{"version":1,"updatedAt":${JSON.stringify(next.updatedAt)},"minimumPoolUsd":${minimumPoolUsd},"networks":{\n${lines(Object.entries(parsePoolCatalog(next).networks).map(([id, n]) => text(id, n!)))}}}\n`);
if (failed) process.exitCode = 1;
