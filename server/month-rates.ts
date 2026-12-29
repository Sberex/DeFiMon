import parameters from '../config/config.json' with { type: 'json' };
import { parseAbi, type Abi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../src/types.js';
import { fluidMarketAbi } from './abis/fluid-markets.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';
import { savingsRateService, type Snapshot } from './savings-rates.js';
/**
 * What a loan really cost over the last 30 days (DeFiMon Manifest, rule 39), and what a place to lend really paid. Every
 * lender keeps a counter that a debt grows with, and one for deposits, so two readings of it give the average rate exactly,
 * whatever the rate did in between. No wallet is involved: the average belongs to the market.
 */
export type DebtCounter =
  | { kind: 'aave'; pool: Address; token: Address } | { kind: 'aave-v4'; hub: Address; assetId: bigint; /** What this position pays for each point of the hub's rate. */ factor: number }
  | { kind: 'morpho'; core: Address; id: Hex } | { kind: 'comet'; market: Address } | { kind: 'euler'; vault: Address } | { kind: 'fluid'; vault: Address } | { kind: 'curve'; amm: Address } | { kind: 'ctoken'; market: Address } | { kind: 'cooler'; contract: Address } | { kind: 'curvance'; market: Address } | { kind: 'dolomite'; margin: Address; id: bigint };
/** `shares`: the coins that one share of a vault stands for. */
export type DepositCounter =
  | { kind: 'aave-lent'; pool: Address; token: Address } | { kind: 'aave-v4-lent'; hub: Address; assetId: bigint }
  | { kind: 'morpho-lent'; core: Address; id: Hex } | { kind: 'comet-lent'; market: Address } | { kind: 'shares'; vault: Address } | { kind: 'fluid-lent'; vault: Address } | { kind: 'ctoken-lent'; market: Address } | { kind: 'curvance-lent'; market: Address } | { kind: 'dolomite-lent'; margin: Address; id: bigint }
  /** What one coin of liquid staking stands for, by the function that says it. */
  | { kind: 'staked-lent'; contract: Address; read: 'stEthPerToken' | 'convertSnBnbToBnb' };
export type RateCounter = DebtCounter | DepositCounter;
const abi = parseAbi([
  'function getReserveNormalizedVariableDebt(address asset) view returns (uint256)', 'function getAssetDrawnIndex(uint256 assetId) view returns (uint256)',
  'function getReserveNormalizedIncome(address asset) view returns (uint256)', 'function previewRemoveByShares(uint256 assetId, uint256 shares) view returns (uint256)', 'function convertToAssets(uint256 shares) view returns (uint256)',
  'function market(bytes32 id) view returns (uint128 totalSupplyAssets,uint128 totalSupplyShares,uint128 totalBorrowAssets,uint128 totalBorrowShares,uint128 lastUpdate,uint128 fee)',
  'function totalsBasic() view returns ((uint64 baseSupplyIndex,uint64 baseBorrowIndex,uint64 trackingSupplyIndex,uint64 trackingBorrowIndex,uint104 totalSupplyBase,uint104 totalBorrowBase,uint40 lastAccrualTime,uint8 pauseFlags))',
  'function interestAccumulator() view returns (uint256)', 'function get_rate_mul() view returns (uint256)',
  'function accrueInterest() view returns (uint256)', 'function borrowIndex() view returns (uint256)', 'function exchangeRateUpdated() view returns (uint256)', 'function getYieldInformation() view returns (uint256 vestingRate, uint256 vestingEnd, uint256 lastVestingClaim, uint256 debtIndex)', 'function exchangeRateCurrent() view returns (uint256)',
  'function getMarketCurrentIndex(uint256 market) view returns ((uint112 borrow, uint112 supply, uint32 lastUpdate))',
  'function globalState() view returns (uint128 totalDebt, uint256 interestAccumulatorRay)', 'function stEthPerToken() view returns (uint256)', 'function convertSnBnbToBnb(uint256 amount) view returns (uint256)',
]);
const YEAR = 365 * 86_400, LEAST_DAYS = parameters.loanRates.averageMinimumDays, KEEP_MS = parameters.loanRates.averageCacheMinutes * 60_000, RETRY_MS = 60_000, MOST_KEPT = 5_000;
export interface Reading { value: number; /** When the counter was last moved: some markets move it only when somebody uses them. */ time: number }
/** So many shares that a month's interest shows in the coins' smallest unit, and few enough for Euler, which counts to 2^112. */
const SHARES = 10n ** 30n;
interface Question { address: Address; abi: Abi; functionName: string; args: readonly unknown[]; /** Asked just before, in the same request: some markets add their interest only when somebody uses them. */ first?: string; /** `time`: of the block that was asked. */ reading(answer: unknown, time: number): Reading }

export function question(network: NetworkId, c: RateCounter): Question {
  const ask = (address: Address, functionName: string, args: readonly unknown[] = [], reading: Question['reading'] = (answer, time) => ({ value: Number(answer as bigint), time }), from: Abi = abi): Question => ({ address, abi: from, functionName, args, reading });
  switch (c.kind) {
    case 'aave': return ask(c.pool, 'getReserveNormalizedVariableDebt', [c.token]);
    case 'aave-lent': return ask(c.pool, 'getReserveNormalizedIncome', [c.token]);
    case 'aave-v4': return ask(c.hub, 'getAssetDrawnIndex', [c.assetId]);
    case 'aave-v4-lent': return ask(c.hub, 'previewRemoveByShares', [c.assetId, SHARES]);
    case 'euler': return ask(c.vault, 'interestAccumulator');
    case 'curve': return ask(c.amm, 'get_rate_mul');
    case 'ctoken': return { ...ask(c.market, 'borrowIndex'), first: 'accrueInterest' };
    case 'cooler': return ask(c.contract, 'globalState', [], (answer, time) => ({ value: Number((answer as readonly bigint[])[1]!), time }));
    case 'dolomite': return ask(c.margin, 'getMarketCurrentIndex', [c.id], (answer, time) => ({ value: Number((answer as { borrow: bigint }).borrow), time }));
    case 'dolomite-lent': return ask(c.margin, 'getMarketCurrentIndex', [c.id], (answer, time) => ({ value: Number((answer as { supply: bigint }).supply), time }));
    case 'curvance': return { ...ask(c.market, 'getYieldInformation', [], answer => { const [, , moved, index] = answer as readonly bigint[]; return { value: Number(index), time: Number(moved) }; }), first: 'exchangeRateUpdated' };
    case 'curvance-lent': return ask(c.market, 'exchangeRateUpdated');
    case 'ctoken-lent': return ask(c.market, 'exchangeRateCurrent');
    case 'staked-lent': return ask(c.contract, c.read, c.read === 'stEthPerToken' ? [] : [10n ** 18n]);
    case 'shares': return ask(c.vault, 'convertToAssets', [SHARES]);
    case 'fluid': case 'fluid-lent': return ask(networks[network].fluid.vault, 'getVaultEntireData', [c.vault], (answer, time) => ({ value: Number((answer as { exchangePricesAndRates: Record<'vaultBorrowExchangePrice' | 'vaultSupplyExchangePrice', bigint> }).exchangePricesAndRates[c.kind === 'fluid' ? 'vaultBorrowExchangePrice' : 'vaultSupplyExchangePrice']), time }), fluidMarketAbi);
    case 'comet': case 'comet-lent': return ask(c.market, 'totalsBasic', [], answer => { const t = answer as { baseSupplyIndex: bigint; baseBorrowIndex: bigint; lastAccrualTime: number }; return { value: Number(c.kind === 'comet' ? t.baseBorrowIndex : t.baseSupplyIndex), time: Number(t.lastAccrualTime) }; });
    default: return ask(c.core, 'market', [c.id], answer => {
      const m = answer as readonly bigint[], [assets, shares] = c.kind === 'morpho' ? [m[2]!, m[3]!] : [m[0]!, m[1]!];
      // A market without a single loan charges nobody, and one without a deposit pays nobody, so it has no average.
      if (!shares || !m[4]) throw new Error('Nothing in this market then');
      return { value: (Number(assets) + 1) / (Number(shares) + 1e6), time: Number(m[4]) };
    });
  }
}
const isDeposit = (c: RateCounter) => c.kind === 'shares' || c.kind.endsWith('-lent');
/** A place to lend can lose money, and then its average is below zero. A debt never shrinks by itself. */
const averageOf = (c: RateCounter, from: Reading, to: Reading) => averageRate(from, to, isDeposit(c));
/** The question as the contract gets it, after the one that has to come first. */
const calls = ({ reading: _r, first, ...call }: Question) => first ? [{ ...call, functionName: first, args: [] }, call] : [call];
async function readOne(client: ChainClient, network: NetworkId, c: RateCounter, block: Snapshot['end']): Promise<Reading> {
  const asked = question(network, c), { reading, first, ...call } = asked, time = Number(block.timestamp);
  if (!first) return reading(await client.readContract({ ...call, blockNumber: block.number } as never), time);
  return reading((await client.multicall({ contracts: calls(asked) as never[], blockNumber: block.number, allowFailure: false, batchSize: 0 })).at(-1), time);
}
/** Vaults work out all their markets for one answer, and Fluid's describe a whole vault, so few of them share a request. */
const TOGETHER = (c: RateCounter) => c.kind.startsWith('fluid') ? 8 : c.kind === 'shares' || c.kind.startsWith('ctoken') || c.kind.startsWith('curvance') ? 40 : 200;
export async function readAll(client: ChainClient, network: NetworkId, counters: RateCounter[], block: Snapshot['end']): Promise<(Reading | null)[]> {
  const found: (Reading | null)[] = counters.map(() => null), groups = new Map<number, number[]>();
  counters.forEach((c, i) => { const size = TOGETHER(c); groups.set(size, [...(groups.get(size) ?? []), i]); });
  await Promise.all([...groups].flatMap(([size, all]) => Array.from({ length: Math.ceil(all.length / size) }, async (_, n) => {
    const some = all.slice(n * size, (n + 1) * size), asked = some.map(i => question(network, counters[i]!));
    const read = async () => { const all = await client.multicall({ contracts: asked.flatMap(calls) as never[], blockNumber: block.number, allowFailure: true, batchSize: 0 }) as { status: string; result?: unknown }[]; let at = -1; return asked.map(q => all[at += calls(q).length]!); };
    let rows = await read();
    // Not one answer: the provider was busy rather than every market unreadable.
    if (rows.every(row => row.status !== 'success')) rows = await read();
    some.forEach((i, k) => { const row = rows[k]; if (row?.status === 'success') try { found[i] = asked[k]!.reading(row.result, Number(block.timestamp)); } catch { /* It has no average. */ } });
  })));
  return found;
}
/** The yearly rate between two readings, without interest on interest, like the rates that lenders show. */
export function averageRate(from: Reading, to: Reading, canLose = false): number | null {
  return to.time - from.time >= LEAST_DAYS * 86_400 ? rateBetween(from, to, canLose) : null;
}
export function rateBetween(from: Reading, to: Reading, canLose = false): number | null {
  const seconds = to.time - from.time, growth = to.value / from.value;
  if (!(seconds > 0 && from.value > 0 && growth > 0 && Number.isFinite(growth)) || !canLose && growth < 1 - 1e-9) return null;
  return (canLose ? Math.log(growth) : Math.max(0, Math.log(growth))) / seconds * YEAR;
}
const keyOf = (network: NetworkId, c: RateCounter) => `${network}:${Object.entries(c).filter(([k]) => k !== 'factor').map(([, v]) => String(v).toLowerCase()).join(':')}`;
export function createMonthRates(snapshot: (network: NetworkId, fallback?: boolean) => Promise<Snapshot>, now = Date.now) {
  const kept = new Map<string, { expires: number; rate: Promise<number | null> }>();
  /** A provider that doesn't keep old blocks is replaced once by one that does, where there is one. */
  const load = async (network: NetworkId, c: RateCounter, fallback = false): Promise<number | null> => {
    try { const s = await snapshot(network, fallback), [from, to] = await Promise.all([readOne(s.client, network, c, s.start), readOne(s.client, network, c, s.end)]); return averageOf(c, from, to); }
    catch { return fallback || network !== 'ethereum' ? null : load(network, c, true); }
  };
  const loadAll = async (network: NetworkId, counters: RateCounter[], fallback = false): Promise<(number | null)[]> => {
    try {
      const s = await snapshot(network, fallback), [from, to] = await Promise.all([readAll(s.client, network, counters, s.start), readAll(s.client, network, counters, s.end)]);
      if (from.every(f => f === null)) throw new Error('No old blocks');
      return counters.map((c, i) => from[i] && to[i] ? averageOf(c, from[i], to[i]) : null);
    } catch { return fallback || network !== 'ethereum' ? counters.map(() => null) : loadAll(network, counters, true); }
  };
  const keep = (key: string, rate: Promise<number | null>) => {
    if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value!);
    const entry = { expires: now() + KEEP_MS, rate }; kept.set(key, entry);
    void rate.then(r => { if (r === null) entry.expires = now() + RETRY_MS; });
    return rate;
  };
  const known = (key: string) => { const found = kept.get(key); return found && found.expires > now() ? found.rate : undefined; };
  const forPosition = (c: RateCounter, base: number | null) => base !== null && c.kind === 'aave-v4' ? base * c.factor : base;
  /** Null when it can't be known: the market is younger, or old blocks can't be read. */
  const one = async (network: NetworkId, c: RateCounter): Promise<number | null> => { const key = keyOf(network, c); return forPosition(c, await (known(key) ?? keep(key, load(network, c)))); };
  return Object.assign(one, {
    /** All markets of a search in a few requests. */
    async many(network: NetworkId, counters: RateCounter[]): Promise<(number | null)[]> {
      const missing = new Map(counters.map(c => [keyOf(network, c), c] as const).filter(([key]) => !known(key))), found = missing.size ? loadAll(network, [...missing.values()]) : null;
      [...missing.keys()].forEach((key, i) => void keep(key, found!.then(rates => rates[i]!)));
      return Promise.all(counters.map(async c => forPosition(c, await known(keyOf(network, c))!)));
    },
    /** Finds the block of 30 days ago before anybody has to wait for it. */
    prepare(network: NetworkId) { void snapshot(network).catch(() => {}); },
  });
}
export const monthRates = createMonthRates((network, fallback) => savingsRateService.snapshot(network, fallback));
