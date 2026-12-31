import { createCurveReader } from './curve-llamalend.js';
import { decodeFunctionResult, encodeFunctionData, encodeFunctionResult, parseAbi, type Address, type Hex } from 'viem';
import type { Position, NetworkId } from '../src/types.js';
import { roomToTarget } from '../src/loan-rate.js';
import type { MarketLiquidity } from '../src/market-comparison.js';
import type { ChainClient } from './rpc.js';
import { makeClient } from './rpc.js';
import { networks } from './networks.js';
import { rayApr } from './rates.js';
import { accruedMorphoMarket, createMorphoRates } from './morpho-rates.js';
import { morphoCoreAbi } from './abis/morpho.js';
import { LIDO_LEND } from './deployments/lido-lend.js';
import { midnightContracts } from './deployments/midnight.js';
import { aaveLiquidity, compoundLiquidity, liquidityQuote, liquidityTokenAbi, remaining, tokenMetadata, v4Liquidity } from './market-liquidity.js';
import { fluidMarketLiquidity } from './fluid-market-liquidity.js';
import { createFluidLoanRates } from './loan-rate-models.js';
import { normalizeMarketToken } from './market-tokens.js';
import { vaultResolverAbi } from './abis/fluid.js';
import { fluidLegacyLendingRatesAbi } from './abis/fluid-rates.js';
import { createEulerReader } from './euler.js';
import { readEuler } from './adapters/euler.js';
import { readAave } from './adapters/aave.js';
import { readCompound } from './adapters/compound.js';
import { readAaveV4 } from './adapters/aave-v4.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { aavePoolOf } from './deployments/aave-pools.js';
import { readCTokenLender } from './adapters/ctokens.js';
import { readCTokens } from './ctokens.js';
import { ctokenLender } from './deployments/ctoken-lenders.js';
import { listaDeployments } from './deployments/lista.js';
import { readPools, withPools } from './position-pools.js';
/**
 * Free money: what can be borrowed from the market of a loan, or taken out of the market of a deposit, right now. A borrowing cap limits
 * the first and not the second, so a deposit is read without it. For a loan it is also read how far its market is from the use where the
 * rate begins to climb steeply, the target.
 */
export interface FreeMoneyWatch { address: string; network: NetworkId; protocol: string; positionId: string; ruleUpdatedAt: string;
  /** "Free money in your market" is watched unless this is false. */ changes?: boolean; /** "You can borrow more" is watched. */ borrowMore?: boolean }
/** What can be borrowed before the market is at its target. Shares and rates as fractions, `amount` in whole coins. */
export interface BorrowRoom { target: number; use: number; amount: number; /** Less is free than the target leaves, for instance under a borrowing cap. */ limited: boolean; /** What the loan costs once they are borrowed. */ apr: number | null }
export interface FreeMoneyReading { market: string; marketAddress: string; label: string; token: string; symbol: string; decimals: number; rawAmount: string; note: string; borrowApr?: number | null;
  /** What the wallet has here, in whole coins: its deposit, or its loan. Null when not known. */ side: 'lent' | 'borrowed'; own: number | null;
  /** Only read for a loan with the alert "You can borrow more". Null when the market has no target, or its rate could not be worked out. */ room?: BorrowRoom | null }
export interface FreeMoneyObservation { watch: FreeMoneyWatch; checkedAt: string; blockNumber: string; status: 'ok' | 'error' | 'inactive' | 'unsupported'; readings: FreeMoneyReading[]; message?: string }
const abi = parseAbi([
 'function getPool() view returns(address)', 'function getPoolDataProvider() view returns(address)',
 'function getConfiguration(address) view returns((uint256 data))',
 'function getReserveData(address) view returns(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40)',
 'function asset() view returns(address)', 'function balanceOf(address) view returns(uint256)', 'function convertToAssets(uint256) view returns(uint256)', 'function midnight() view returns(address)', 'function getAssetLiquidity(uint256) view returns(uint256)',
 'function withdrawQueueLength() view returns(uint256)', 'function withdrawQueue(uint256) view returns(bytes32)',
 'function adaptersLength() view returns(uint256)', 'function adapters(uint256) view returns(address)',
 'function parentVault() view returns(address)', 'function realAssets() view returns(uint256)', 'function morphoVaultV1() view returns(address)',
 'function morpho() view returns(address)', 'function marketIdsLength() view returns(uint256)', 'function marketIds(uint256) view returns(bytes32)', 'function expectedSupplyAssets(bytes32) view returns(uint256)',
 'function MORPHO() view returns(address)', 'function MOOLAH() view returns(address)',
 'function getUserReserveData(address,address) view returns(uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40,bool)',
]);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const address = (value: string): Address => { if (!/^0x[\da-f]{40}$/i.test(value)) throw Error('Invalid market address'); return value as Address; };
const owes = (p: Position) => p.assets.some(a => a.borrowed > 0), activeAssets = (p: Position) => p.assets.filter(a => owes(p) ? a.borrowed > 0 : a.supplied > 0);
const least = (a: bigint, b: bigint) => a < b ? a : b, inCoins = (raw: bigint, decimals: number) => Number(raw) / 10 ** decimals;
const NOT_BORROWED = 'Coins in this market that nobody has borrowed. Lenders can take them out now.';
type Own = Pick<FreeMoneyReading, 'side' | 'own'>;
/** A loan in the shape that the pool reader knows from a wallet check. */
const loanOf = (id: string, tokens: string[], more: Partial<Position> = {}): Position => ({ id, label: '', suppliedUsd: null, debtUsd: null, healthFactor: null, risk: 'unknown', notes: [], assets: tokens.map(address => ({ address, symbol: '', supplied: 0, borrowed: 1, priceUsd: null, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null })), ...more });
function quote(market: string, marketAddress: string, label: string, q: MarketLiquidity | null, borrowApr: number | null, own: Own): FreeMoneyReading {
  if (!q || q.rawAmount === undefined || q.decimals === undefined) throw Error('Unavailable exact liquidity');
  return { market: market.toLowerCase(), marketAddress: marketAddress.toLowerCase(), label, token: q.token.toLowerCase(), symbol: q.symbol, decimals: q.decimals, rawAmount: q.rawAmount, note: q.note, borrowApr: borrowApr !== null && Number.isFinite(borrowApr) ? borrowApr : null, ...own };
}
export function createFreeMoneyReader(clientFor: (n: NetworkId) => ChainClient = n => makeClient(n, process.env[`${n.toUpperCase()}_RPC_URL`] || (n === 'ethereum' ? 'https://eth.drpc.org' : undefined)), now = Date.now) {
  const snapshots = new Map<NetworkId, Promise<{ client: ChainClient; block: bigint }>>();
  const marketReads = new Map<string, Promise<{ reading: Omit<FreeMoneyReading, keyof Own>; state: Awaited<ReturnType<typeof accruedMorphoMarket>>['state'] }>>();
  /** Shares in coins, as Morpho counts them. */
  const supplied = (shares: bigint, m: { totalSupplyAssets: bigint; totalSupplyShares: bigint }) => shares * (m.totalSupplyAssets + 1n) / (m.totalSupplyShares + 1_000_000n), borrowed = (shares: bigint, m: { totalBorrowAssets: bigint; totalBorrowShares: bigint }) => shares * (m.totalBorrowAssets + 1n) / (m.totalBorrowShares + 1_000_000n);
  /** A deposit that is held as shares of a vault. */
  async function held(client: ChainClient, block: bigint, vault: Address, wallet: Address) {
    const shares = await client.readContract({ address: vault, abi, functionName: 'balanceOf', args: [wallet], blockNumber: block });
    return shares === 0n ? 0n : client.readContract({ address: vault, abi, functionName: 'convertToAssets', args: [shares], blockNumber: block });
  }
  function snapshot(network: NetworkId) {
    if (!snapshots.has(network)) snapshots.set(network, (async () => { const client = clientFor(network); if (await client.getChainId() !== networks[network].id) throw Error('Wrong network'); return { client, block: await client.getBlockNumber() }; })());
    return snapshots.get(network)!;
  }
  async function morpho(client: ChainClient, network: NetworkId, block: bigint, core: Address, id: Hex) {
    const key = `${network}:${core}:${id}`;
    if (!marketReads.has(key)) marketReads.set(key, (async () => {
      const { params, state } = await accruedMorphoMarket(client, core, id, block), info = await tokenMetadata(client, params.loanToken, block);
      if (state.totalSupplyAssets < state.totalBorrowAssets) throw Error('Negative market liquidity');
      let collateral = 'No collateral';
      if (!/^0x0{40}$/i.test(params.collateralToken)) {
        try {
          const symbol = await client.readContract({ address: params.collateralToken, abi: liquidityTokenAbi, functionName: 'symbol', blockNumber: block });
          collateral = typeof symbol === 'string' && symbol.trim() && symbol.length <= 128 ? symbol.replace(/\s+/g, ' ').trim() : 'Unknown collateral';
        } catch { collateral = 'Unknown collateral'; }
      }
      const interest = await createMorphoRates(client, block, core).market(params, state);
      const { side: _side, own: _own, ...reading } = quote(id, core, `${collateral} / ${info.symbol}`, liquidityQuote(state.totalSupplyAssets - state.totalBorrowAssets, info.decimals, info.symbol, params.loanToken, NOT_BORROWED), interest.borrowRate.apr, { side: 'lent', own: null });
      return { reading, state };
    })());
    return marketReads.get(key)!;
  }
  /** Loans of Morpho Midnight end on a fixed day, so nothing of them can be taken out before. */
  const lendsUntilADate = async (client: ChainClient, network: NetworkId, block: bigint, adapter: Address) => {
    try { return same(await client.readContract({ address: adapter, abi, functionName: 'midnight', blockNumber: block }), midnightContracts[network] ?? ''); } catch { return false; }
  };
  /** What a vault could pay out now: its idle coins, and from each market no more than it lent there and no more than is free there. */
  async function vaultFree(client: ChainClient, network: NetworkId, block: bigint, core: Address, vault: Address, depth = 0): Promise<{ token: Address; raw: bigint }> {
    if (depth > 3) throw Error('Nested vault limit');
    const token = await client.readContract({ address: vault, abi, functionName: 'asset', blockNumber: block }), lentTo = new Map<Hex, bigint>();
    let raw = await client.readContract({ address: token, abi, functionName: 'balanceOf', args: [vault], blockNumber: block });
    let length: bigint | undefined;
    try { length = await client.readContract({ address: vault, abi, functionName: 'withdrawQueueLength', blockNumber: block }); } catch { /* Try V2 adapter allocations. */ }
    if (length !== undefined) {
      const actual = await client.readContract({ address: vault, abi, functionName: core === listaDeployments[network]?.core ? 'MOOLAH' : 'MORPHO', blockNumber: block });
      if (!same(actual, core) || length > 64n) throw Error('Vault identity unavailable');
      for (let i = 0n; i < length; i++) {
        const id = await client.readContract({ address: vault, abi, functionName: 'withdrawQueue', args: [i], blockNumber: block });
        const { supplyShares } = await client.readContract({ address: core, abi: morphoCoreAbi, functionName: 'position', args: [id, vault], blockNumber: block });
        if (supplyShares > 0n) lentTo.set(id, supplied(supplyShares, (await morpho(client, network, block, core, id)).state));
      }
    } else {
      const count = await client.readContract({ address: vault, abi, functionName: 'adaptersLength', blockNumber: block });
      if (count > 64n) throw Error('Adapter limit');
      for (let i = 0n; i < count; i++) {
        const adapter = await client.readContract({ address: vault, abi, functionName: 'adapters', args: [i], blockNumber: block });
        const [parent, assets] = await Promise.all([client.readContract({ address: adapter, abi, functionName: 'parentVault', blockNumber: block }), client.readContract({ address: adapter, abi, functionName: 'realAssets', blockNumber: block })]);
        if (!same(parent, vault)) throw Error('Wrong adapter'); if (BigInt(assets) === 0n) continue;
        let nested: Address | undefined;
        try { nested = await client.readContract({ address: adapter, abi, functionName: 'morphoVaultV1', blockNumber: block }); } catch { /* Direct-market adapter. */ }
        if (nested) { const inner = await vaultFree(client, network, block, core, nested, depth + 1); if (!same(inner.token, token)) throw Error('Wrong nested asset'); raw += least(BigInt(assets), inner.raw); }
        else if (await lendsUntilADate(client, network, block, adapter)) continue;
        else {
          const [actual, asset, n] = await Promise.all([
            client.readContract({ address: adapter, abi, functionName: 'morpho', blockNumber: block }), client.readContract({ address: adapter, abi, functionName: 'asset', blockNumber: block }), client.readContract({ address: adapter, abi, functionName: 'marketIdsLength', blockNumber: block }),
          ]);
          if (!same(actual, core) || !same(asset, token) || n > 64n) throw Error('Unsupported adapter');
          for (let j = 0n; j < n; j++) { const id = await client.readContract({ address: adapter, abi, functionName: 'marketIds', args: [j], blockNumber: block }), allocated = await client.readContract({ address: adapter, abi, functionName: 'expectedSupplyAssets', args: [id], blockNumber: block }); if (allocated > 0n) lentTo.set(id, (lentTo.get(id) ?? 0n) + allocated); }
        }
      }
    }
    for (const [id, amount] of lentTo) { const { reading } = await morpho(client, network, block, core, id); if (!same(reading.token, token)) throw Error('Wrong vault asset'); raw += least(amount, BigInt(reading.rawAmount)); }
    return { token, raw };
  }
  /** Adds how much can be borrowed before the pool of each loan is at its target. Every lender's rate is worked out as on the website. */
  async function withRoom(client: ChainClient, network: NetworkId, block: bigint, protocol: string, position: Position, readings: FreeMoneyReading[]): Promise<FreeMoneyReading[]> {
    const lender = { id: protocol, name: '', status: 'ok' as const, coverage: '', positions: [position] }, { assets } = withPools(lender, await readPools(client, network, block, [lender], null)).positions[0]!;
    return readings.map(q => {
      const model = assets.find(a => a.borrowed > 0 && same(normalizeMarketToken(a.address, network), q.token))?.loanRate, room = model && roomToTarget(model), free = inCoins(BigInt(q.rawAmount), q.decimals);
      // Aave v4 adds a part for the collateral to the rate of the pool.
      const own = model && q.borrowApr != null && model.today > 0 ? q.borrowApr / model.today : 1;
      return q.side === 'lent' ? q : { ...q, room: room ? { target: room.target, use: room.use, amount: Math.min(free, room.coins), limited: free < room.coins * (1 - 1e-6), apr: room.aprAtTarget === null ? null : room.aprAtTarget * own } : null };
    });
  }
  return async function read(watch: FreeMoneyWatch): Promise<FreeMoneyObservation> {
    const checkedAt = new Date(now()).toISOString(); let block = 0n;
    const result = (status: FreeMoneyObservation['status'], readings: FreeMoneyReading[] = [], message?: string): FreeMoneyObservation => { if (status === 'ok' && !readings.length) { status = 'error'; message = 'No verified liquidity readings; the last successful reading is retained.'; } return { watch, checkedAt, blockNumber: String(block), status, readings: [...new Map(readings.map(q => [`${q.market}:${q.token}`, q])).values()], ...(message ? { message } : {}) }; };
    if (!networks[watch.network].protocolIds.includes(watch.protocol)) return result('unsupported', [], 'This protocol has no supported deployment on this network.');
    try {
      const s = await snapshot(watch.network), client = s.client; block = s.block;
      const wallet = address(watch.address), network = watch.network, id = watch.positionId;
      const loans = async (readings: FreeMoneyReading[], position: () => Position, protocol = watch.protocol) => result('ok', watch.borrowMore && readings.some(q => q.side === 'borrowed') ? await withRoom(client, network, block, protocol, position(), readings) : readings);
      const direct = id.match(/^(?:morpho|lista|lido-lend)-market-(0x[\da-f]{64})$/i);
      if (direct && ['morpho', 'spark', 'lista', 'lido-lend'].includes(watch.protocol)) {
        // Lido Lend runs its own Morpho-style core (not the main Morpho Blue), with one pinned market on Ethereum.
        const core = watch.protocol === 'lista' ? listaDeployments[network]?.core : watch.protocol === 'lido-lend' ? (network === 'ethereum' && same(direct[1]!, LIDO_LEND.id) ? LIDO_LEND.core : undefined) : networks[network].morphoBlue;
        if (!core) throw Error('Unsupported core');
        const p = await client.readContract({ address: core, abi: morphoCoreAbi, functionName: 'position', args: [direct[1] as Hex, wallet], blockNumber: block });
        if (p.supplyShares === 0n && p.borrowShares === 0n && p.collateral === 0n) return result('inactive');
        const { reading, state } = await morpho(client, network, block, core, direct[1] as Hex), lent = p.supplyShares > 0n && p.borrowShares === 0n, raw = lent ? supplied(p.supplyShares, state) : p.borrowShares > 0n ? borrowed(p.borrowShares, state) : null;
        return loans([{ ...reading, side: lent ? 'lent' : 'borrowed', own: raw === null ? null : inCoins(raw, reading.decimals) }], () => loanOf(id, [reading.token]), watch.protocol === 'spark' ? 'morpho' : watch.protocol);
      }
      const lidoVault = watch.protocol === 'lido-lend' ? id.match(/^lido-lend-vault-(0x[\da-f]{40})$/i) : null;
      if (lidoVault) {
        // Lido Lend's WETH vault lends into its one pinned market: that market's liquidity is what the vault can pay out.
        if (network !== 'ethereum' || !same(lidoVault[1]!, LIDO_LEND.vault)) throw Error('Unknown Lido Lend vault');
        const own = await held(client, block, LIDO_LEND.vault, wallet); if (own === 0n) return result('inactive');
        const { reading } = await morpho(client, network, block, LIDO_LEND.core, LIDO_LEND.id);
        return result('ok', [{ ...reading, side: 'lent', own: inCoins(own, reading.decimals) }]);
      }
      const vault = id.match(/^(?:morpho|lista)-vault-(0x[\da-f]{40})$/i) ?? (watch.protocol === 'spark' ? id.match(/^spark-vault-(0x[\da-f]{40})$/i) : null);
      if (vault) {
        const v = address(vault[1]), own = await held(client, block, v, wallet); if (own === 0n) return result('inactive');
        const core = watch.protocol === 'lista' ? listaDeployments[network]?.core : networks[network].morphoBlue;
        if (!core) throw Error('Unsupported core');
        if (watch.protocol === 'spark' && id.startsWith('spark-vault-')) return result('unsupported', [], 'This savings vault has no supported borrowing-liquidity metric.');
        const { token, raw } = await vaultFree(client, network, block, core, v), [m, shares] = await Promise.all([tokenMetadata(client, token, block), tokenMetadata(client, v, block)]);
        return result('ok', [quote(v, v, `${shares.symbol} vault`, liquidityQuote(raw, m.decimals, m.symbol, token, 'Coins that this vault could pay out now.'), null, { side: 'lent', own: inCoins(own, m.decimals) })]);
      }
      const aave = aavePoolOf(network, id);
      if (aave?.protocol === watch.protocol) {
        const { provider, copy } = aave, p = (await readAave(client, aave.account ?? wallet, block, network, copy)).positions[0]; if (!p) return result('inactive');
        const [data, pool] = await Promise.all(['getPoolDataProvider', 'getPool'].map(functionName => client.readContract({ address: provider, abi, functionName: functionName as 'getPool', blockNumber: block })));
        const readings = await Promise.all(activeAssets(p).map(async a => {
          const token = address(a.address), metadata = await tokenMetadata(client, token, block);
          const [config, state] = await Promise.all([client.readContract({ address: pool, abi, functionName: 'getConfiguration', args: [token], blockNumber: block }), client.readContract({ address: data, abi, functionName: 'getReserveData', args: [token], blockNumber: block })]);
          const lent = !owes(p), enabled = lent ? (config.data & (1n << 56n)) !== 0n && (config.data & (1n << 60n)) === 0n : (config.data & (1n << 56n)) !== 0n && (config.data & (1n << 58n)) !== 0n && (config.data & ((1n << 57n) | (1n << 60n))) === 0n;
          return quote(pool, pool, p.label, enabled ? await aaveLiquidity(client, data, pool, token, lent ? config.data & ~(((1n << 36n) - 1n) << 80n) : config.data, metadata.decimals, state[3] + state[4], block, !copy?.legacyEMode) : liquidityQuote(0n, metadata.decimals, metadata.symbol, token, lent ? 'This reserve is paused.' : 'Borrowing is disabled, paused or frozen for this reserve.'), typeof state[6] === 'bigint' ? rayApr(state[6]) : null, { side: lent ? 'lent' : 'borrowed', own: lent ? a.supplied : a.borrowed });
        }));
        return loans(readings, () => p);
      }
      const ctokens = ctokenLender(watch.protocol, network);
      if (ctokens) {
        if (id !== `${watch.protocol}-main`) throw Error('Unknown position');
        const p = (await readCTokenLender(client, wallet, block, network, watch.protocol)).positions[0]; if (!p) return result('inactive');
        const debt = owes(p), mine = activeAssets(p).flatMap(a => (a.ctokens ?? []).filter(m => debt ? m.borrowed > 0 : m.supplied > 0)), used = mine.map(m => address(m.market));
        // Venus's own dollar coin is not lent from a market.
        if (!used.length) return result('unsupported', [], 'This loan does not come from a market with lenders.');
        const { markets } = await readCTokens(client, ctokens, used, block);
        return loans(markets.map(m => {
          const room = m.caps.borrow === null ? m.cash : [m.cash, remaining(m.caps.borrow, m.borrowed)].reduce((a, b) => a < b ? a : b), free = !debt ? m.cash : m.open.borrow ? room : 0n, own = mine.find(x => same(x.market, m.market));
          return quote(m.market, m.market, p.label, liquidityQuote(free, m.decimals, m.symbol, m.token, !debt ? 'Coins in this market that lenders can take back now.' : m.open.borrow ? 'Coins in this market that nobody has borrowed, limited by its borrow cap.' : 'Borrowing is closed in this market.'), m.borrowApr, { side: debt ? 'borrowed' : 'lent', own: own ? debt ? own.borrowed : own.supplied : null });
        }), () => p);
      }
      if (watch.protocol === 'curve-llamalend') {
        const match = id.match(/^curve-(loan|vault)-(0x[\da-f]{40})$/i);
        if (!match) throw Error('Unknown Curve position');
        const reader = createCurveReader(client, network, block), catalog = await reader.catalog();
        const market = catalog.markets.find(m => same(m.controller, match[2]));
        if (!market) { if (!catalog.complete) throw Error('Incomplete Curve catalog'); return result('inactive'); }
        const owned = await reader.ownership(market, wallet);
        if (match[1] === 'loan' ? !owned.loan : owned.shares + owned.staked === 0n) return result('inactive');
        const q = await reader.quote(market);
        const lent = match[1] !== 'loan', own = lent ? inCoins(await client.readContract({ address: market.vault, abi, functionName: 'convertToAssets', args: [owned.shares + owned.staked], blockNumber: block }), q.loan.decimals) : null;
        return loans([quote(market.controller, market.controller, q.label, q.liquidity, q.borrowRate.apr, { side: lent ? 'lent' : 'borrowed', own })], () => loanOf(id, [market.borrowed]));
      }
      if (watch.protocol === 'compound') {
        const portfolio = await readCompound(client, wallet, block, network), p = portfolio.positions.find(p => same(p.id, id)); if (!p) { if (portfolio.status !== 'ok') throw Error('Incomplete positions'); return result('inactive'); }
        const market = address(p.marketAddress ?? p.id); const base = await client.readContract({ address: market, abi: parseAbi(['function baseToken() view returns(address)']), functionName: 'baseToken', blockNumber: block });
        const coin = p.assets.find(a => same(a.address, base)), lent = !owes(p) && !!coin && coin.supplied > 0;
        return loans([quote(market, market, p.label, await compoundLiquidity(client, market, base, block), coin?.borrowRate?.apr ?? null, { side: lent ? 'lent' : 'borrowed', own: coin ? lent ? coin.supplied : coin.borrowed : null })], () => p);
      }
      if (watch.protocol === 'euler') {
        const portfolio = await readEuler(client, wallet, block, network), p = portfolio.positions.find(p => same(p.id, id)); if (!p) { if (portfolio.status !== 'ok') throw Error('Incomplete positions'); return result('inactive'); }
        const reader = createEulerReader(client, network, block), debt = owes(p), vaults = debt ? [p.marketAddress!] : p.receiptTokens ?? [p.marketAddress!], mine = p.assets.flatMap(a => a.eulerVaults ?? []);
        return loans(await Promise.all(vaults.map(async v => {
          const [info, interest] = await Promise.all([reader.vault(address(v)), reader.interest(address(v))]), own = mine.find(x => same(x.address, v));
          const free = debt ? await reader.liquidity(address(v)) : interest.cash === null ? null : liquidityQuote(interest.cash, info.decimals, info.symbol, info.asset, NOT_BORROWED);
          return quote(v, v, p.label, free, interest.borrowRate.apr, { side: debt ? 'borrowed' : 'lent', own: own ? debt ? own.borrowed : own.supplied : null });
        })), () => p);
      }
      if (watch.protocol === 'aave-v4' && networks[network].protocolIds.includes('aave-v4')) {
        const deployment = aaveV4Deployment(network);
        const market = address(id.replace(/^aave-v4-/, ''));
        const p = (await readAaveV4(client, wallet, block, { spokes: deployment.spokes.filter(s => same(s.address, market)), tokenizations: deployment.tokenizations.filter(s => same(s.address, market)) })).positions.find(p => same(p.id, id)); if (!p) return result('inactive');
        const readings: FreeMoneyReading[] = [];
        for (const a of activeAssets(p)) for (const r of a.v4Reserves ?? []) {
          if (a.borrowed > 0 ? r.borrowed <= 0 : r.supplied <= 0) continue;
          const apr = a.v4Reserves?.length === 1 ? a.borrowRate?.apr ?? null : null, own: Own = owes(p) ? { side: 'borrowed', own: r.borrowed } : { side: 'lent', own: r.supplied };
          if (!owes(p)) {
            const raw = await client.readContract({ address: address(r.hub), abi, functionName: 'getAssetLiquidity', args: [BigInt(r.assetId)], blockNumber: block });
            const m = await tokenMetadata(client, address(a.address), block);
            readings.push(quote(`${r.hub}:${r.assetId}`, r.hub, p.label, liquidityQuote(raw, m.decimals, m.symbol, a.address, 'Coins of this hub that nobody has borrowed.'), apr, own));
          } else readings.push(quote(`${market}:${r.hub}:${r.assetId}`, market, p.label, await v4Liquidity(client, address(r.hub), BigInt(r.assetId), market, address(a.address), block), apr, own));
        }
        return loans(readings, () => p);
      }
      if (watch.protocol === 'fluid') {
        const nft = id.match(/^fluid-nft-(\d+)$/);
        if (nft) {
          const [p, v] = await client.readContract({ address: networks[network].fluid.vault, abi: vaultResolverAbi, functionName: 'positionByNftId', args: [BigInt(nft[1])], blockNumber: block });
          if (!same(p.owner, wallet) || p.supply === 0n && p.borrow === 0n) return result('inactive');
          if (p.borrow === 0n) {
            // A deposit without a loan: what is free of the coins that the vault lends out.
            const c = v.constantVariables, pools = createFluidLoanRates(client, network, block), coins = [c.supplyToken.token0, ...(v.isSmartCol ? [c.supplyToken.token1] : [])].map(t => address(normalizeMarketToken(t, network)));
            return result('ok', await Promise.all(coins.map(async token => {
              const [pool, m] = await Promise.all([pools.pool(token), tokenMetadata(client, token, block)]); if (!pool) throw Error('Fluid pool unavailable');
              const free = BigInt(Math.floor(Math.max(0, pool.supplied - pool.borrowed) * 1e6)) * 10n ** BigInt(m.decimals) / 1_000_000n;
              return quote(`${v.vault}:${token}`, v.vault, `Fluid Vault ${c.vaultId}`, liquidityQuote(free, m.decimals, m.symbol, token, NOT_BORROWED), null, { side: 'lent', own: v.isSmartCol ? null : inCoins(p.supply, m.decimals) });
            })));
          }
          const readings = await fluidMarketLiquidity(client, network, block, v); if (readings.size !== (v.isSmartDebt ? 2 : 1)) throw Error('Incomplete Fluid liquidity');
          const { token0, token1 } = v.constantVariables.borrowToken;
          return loans([...readings.values()].map(q => quote(v.vault, v.vault, `Fluid Vault ${v.constantVariables.vaultId}`, q, !v.isSmartDebt && typeof v.exchangePricesAndRates?.borrowRateVault === 'bigint' ? Number(v.exchangePricesAndRates.borrowRateVault) / 10000 : null, { side: 'borrowed', own: v.isSmartDebt ? null : inCoins(p.borrow, q.decimals!) })), () => loanOf(id, [token0, ...(v.isSmartDebt ? [token1] : [])]));
        }
        const lending = id.match(/^fluid-lending-(0x[\da-f]{40})$/i);
        if (lending) {
          const v = address(lending[1]), own = await held(client, block, v, wallet); if (own === 0n) return result('inactive');
          const response = await client.call({ to: networks[network].fluid.lending, data: encodeFunctionData({ abi: fluidLegacyLendingRatesAbi, functionName: 'getFTokenDetails', args: [v] }), blockNumber: block });
          if (!response.data) throw Error('Missing fToken state');
          const d = decodeFunctionResult({ abi: fluidLegacyLendingRatesAbi, functionName: 'getFTokenDetails', data: response.data });
          if (encodeFunctionResult({ abi: fluidLegacyLendingRatesAbi, functionName: 'getFTokenDetails', result: d }).toLowerCase() !== response.data.toLowerCase()) throw Error('Unverified fToken layout');
          const metadata = await tokenMetadata(client, d.asset, block);
          return result('ok', [quote(v, v, 'Fluid lending market', liquidityQuote(d.liquidityUserSupplyData.withdrawable, metadata.decimals, metadata.symbol, d.asset, 'Coins that this market can pay out now under Fluid’s limits.'), null, { side: 'lent', own: inCoins(own, metadata.decimals) })]);
        }
      }
      return result('unsupported', [], 'No verified liquidity reader exists for this position type.');
    } catch { return result('error', [], 'Market liquidity could not be verified. The last successful reading is retained.'); }
  };
}
