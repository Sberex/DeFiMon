import { parseAbi, type Address, type Hex } from 'viem';
import type { NetworkId } from '../src/types.js';
import { fluidMarketAbi } from './abis/fluid-markets.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';
import { savingsRateService, type Snapshot } from './savings-rates.js';
/**
 * What a loan really cost over the last 30 days (DeFiMon Manifest, rule 39). Every lender keeps a counter that a debt
 * grows with, so two readings of it give the average rate exactly, whatever the rate did in between. No wallet is
 * involved: the average belongs to the market.
 */
export type DebtCounter =
  | { kind: 'aave'; pool: Address; token: Address } | { kind: 'aave-v4'; hub: Address; assetId: bigint; /** What this position pays for each point of the hub's rate. */ factor: number }
  | { kind: 'morpho'; core: Address; id: Hex } | { kind: 'comet'; market: Address } | { kind: 'euler'; vault: Address } | { kind: 'fluid'; vault: Address } | { kind: 'curve'; amm: Address };
const abi = parseAbi([
  'function getReserveNormalizedVariableDebt(address asset) view returns (uint256)', 'function getAssetDrawnIndex(uint256 assetId) view returns (uint256)',
  'function market(bytes32 id) view returns (uint128 totalSupplyAssets,uint128 totalSupplyShares,uint128 totalBorrowAssets,uint128 totalBorrowShares,uint128 lastUpdate,uint128 fee)',
  'function totalsBasic() view returns ((uint64 baseSupplyIndex,uint64 baseBorrowIndex,uint64 trackingSupplyIndex,uint64 trackingBorrowIndex,uint104 totalSupplyBase,uint104 totalBorrowBase,uint40 lastAccrualTime,uint8 pauseFlags))',
  'function interestAccumulator() view returns (uint256)', 'function get_rate_mul() view returns (uint256)',
]);
const YEAR = 365 * 86_400, LEAST_DAYS = 20, KEEP_MS = 3_600_000, RETRY_MS = 60_000, MOST_KEPT = 2_000;
interface Reading { value: number; /** When the counter was last moved: some markets move it only when somebody uses them. */ time: number }

async function read(client: ChainClient, network: NetworkId, c: DebtCounter, block: Snapshot['end']): Promise<Reading> {
  const at = { abi, blockNumber: block.number }, time = Number(block.timestamp), now = (value: bigint) => ({ value: Number(value), time });
  if (c.kind === 'aave') return now(await client.readContract({ ...at, address: c.pool, functionName: 'getReserveNormalizedVariableDebt', args: [c.token] }));
  if (c.kind === 'aave-v4') return now(await client.readContract({ ...at, address: c.hub, functionName: 'getAssetDrawnIndex', args: [c.assetId] }));
  if (c.kind === 'euler') return now(await client.readContract({ ...at, address: c.vault, functionName: 'interestAccumulator' }));
  if (c.kind === 'curve') return now(await client.readContract({ ...at, address: c.amm, functionName: 'get_rate_mul' }));
  if (c.kind === 'fluid') { const v = await client.readContract({ address: networks[network].fluid.vault, abi: fluidMarketAbi, functionName: 'getVaultEntireData', args: [c.vault], blockNumber: block.number }) as { exchangePricesAndRates: { vaultBorrowExchangePrice: bigint } }; return now(v.exchangePricesAndRates.vaultBorrowExchangePrice); }
  if (c.kind === 'comet') { const t = await client.readContract({ ...at, address: c.market, functionName: 'totalsBasic' }); return { value: Number(t.baseBorrowIndex), time: Number(t.lastAccrualTime) }; }
  const [, , assets, shares, lastUpdate] = await client.readContract({ ...at, address: c.core, functionName: 'market', args: [c.id] });
  // A market without a single loan charges nobody, so it has no average.
  if (!shares || !lastUpdate) throw new Error('No loans in this market then');
  return { value: (Number(assets) + 1) / (Number(shares) + 1e6), time: Number(lastUpdate) };
}
/** The yearly rate between two readings, without interest on interest, like the rates that lenders show. */
export function averageRate(from: Reading, to: Reading): number | null {
  const seconds = to.time - from.time, growth = to.value / from.value;
  return seconds >= LEAST_DAYS * 86_400 && growth >= 1 - 1e-9 && Number.isFinite(growth) ? Math.max(0, Math.log(growth)) / seconds * YEAR : null;
}
const keyOf = (network: NetworkId, c: DebtCounter) => `${network}:${Object.entries(c).filter(([k]) => k !== 'factor').map(([, v]) => String(v).toLowerCase()).join(':')}`;
export function createMonthRates(snapshot: (network: NetworkId, fallback?: boolean) => Promise<Snapshot>, now = Date.now) {
  const kept = new Map<string, { expires: number; rate: Promise<number | null> }>();
  /** A provider that doesn't keep old blocks is replaced once by one that does, where there is one. */
  const load = async (network: NetworkId, c: DebtCounter, fallback = false): Promise<number | null> => {
    try { const s = await snapshot(network, fallback), [from, to] = await Promise.all([read(s.client, network, c, s.start), read(s.client, network, c, s.end)]); return averageRate(from, to); }
    catch { return fallback || network !== 'ethereum' ? null : load(network, c, true); }
  };
  /** Null when it can't be known: the market is younger, or old blocks can't be read. */
  return async (network: NetworkId, c: DebtCounter): Promise<number | null> => {
    const key = keyOf(network, c), found = kept.get(key), rate = found && found.expires > now() ? found.rate : load(network, c);
    if (!found || found.rate !== rate) {
      if (kept.size >= MOST_KEPT) kept.delete(kept.keys().next().value!);
      const entry = { expires: now() + KEEP_MS, rate }; kept.set(key, entry);
      void rate.then(r => { if (r === null) entry.expires = now() + RETRY_MS; });
    }
    const base = await rate; return base === null ? null : c.kind === 'aave-v4' ? base * c.factor : base;
  };
}
export const monthRates = createMonthRates((network, fallback) => savingsRateService.snapshot(network, fallback));
