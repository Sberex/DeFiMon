import type { NetworkId } from '../../src/types.js';
import { poolProfit, type PoolPosition, type PoolProfit, type PoolReading } from '../../src/pools.js';
import type { ChainClient } from '../rpc.js';
import { sub256 } from '../uniswap/math.js';
import { past, type Moment } from './past.js';
import { readAll, split, whole, type Read } from './reads.js';
/** One reading of a pool, with the counters that collect fees and rewards beside it. */
export interface CountedReading extends PoolReading {
  /** Fee counters, one for each coin of the position. */
  counters?: bigint[];
  /** The most each counter can have grown: the same counter for the whole pool. */
  bounds?: bigint[];
  /** Reward counters, in the order of `rewards`. */
  earned?: (bigint | null)[];
  /** The part of the whole pool that this position is, from 0 to 1. */
  share?: number;
  /** The pool's price step, where the position has a price range. */
  tick?: number;
}
/** How one position is read at any block. The size of the position is today's, so deposits in between do not disturb it. */
export interface PoolModel {
  position: PoolPosition;
  reads: Read[];
  /** Null when the pool or the price range did not exist yet. */
  parse: (rows: unknown[]) => CountedReading | null;
  /** What one step of a counter pays: `units` × step ÷ `scale`, in the coin's smallest units. */
  counter?: { units: bigint; scale: bigint };
  rewards?: { units: bigint; scale: bigint; decimals: number; priceUsd: number | null }[];
  /** The reading at the block of the wallet check, where it was already taken for the value. */
  now?: CountedReading;
}
const HALF = 1n << 255n, PERIODS = [30, 7, 1] as const;
/** What a counter paid between two readings. Null when it can't have run through: the price range was closed in between. */
function counted(then: CountedReading, now: CountedReading, model: PoolModel): number[] | null | undefined {
  if (!now.counters || !model.counter) return undefined;
  if (!then.counters) return null;
  const out: number[] = [];
  for (const [i, end] of now.counters.entries()) {
    const step = sub256(end, then.counters[i]), most = now.bounds && then.bounds ? sub256(now.bounds[i], then.bounds[i]) : HALF;
    if (step >= HALF || step > most) return null;
    out.push(whole(model.counter.units * step / model.counter.scale, model.position.tokens[i].decimals));
  }
  return out;
}
export function profitBetween(model: PoolModel, then: CountedReading, now: CountedReading, days: number): Omit<PoolProfit, 'startBlock' | 'endBlock'> | null {
  const paid = counted(then, now, model); if (paid === null) return null;
  const profit = poolProfit({ then, now, paid, prices: model.position.tokens.map(t => t.priceUsd), days }); if (!profit || !model.rewards?.length) return profit;
  let rewardsUsd: number | null = 0;
  for (const [i, r] of model.rewards.entries()) {
    // A counter inside a price range can start below zero and run through it, like a fee counter.
    const a = then.earned?.[i], b = now.earned?.[i], step = a == null || b == null ? HALF : sub256(b, a), amount = step >= HALF ? null : whole(r.units * step / r.scale, r.decimals);
    rewardsUsd = rewardsUsd === null || amount === null || amount > 0 && r.priceUsd === null ? null : rewardsUsd + amount * (r.priceUsd ?? 0);
  }
  return { ...profit, rewardsUsd };
}
/**
 * Two readings of every pool: now and 30 days ago; 7 and then 1 day where the pool or range is younger. All positions of a
 * network share the requests. What can't be read keeps a note and no figure.
 */
export async function addProfits(client: ChainClient, network: NetworkId, block: bigint, models: PoolModel[], at: typeof past = past): Promise<void> {
  if (!models.length) return;
  const all = async (m: Pick<Moment, 'client' | 'number'>, list: PoolModel[]) => split(await readAll(m.client, list.flatMap(x => x.reads), m.number), list.map(x => x.reads.length)).map((rows, i) => list[i].parse(rows));
  const today = new Map<PoolModel, CountedReading | null | undefined>(models.map(m => [m, m.now])), unread = models.filter(m => !m.now); let endTime: number;
  try { const [readings, end] = await Promise.all([all({ client, number: block }, unread), (async () => client.getBlock({ blockNumber: block }))()]); unread.forEach((m, i) => today.set(m, readings[i])); endTime = Number(end.timestamp); }
  catch { for (const m of models) m.position.profitNote = 'The pool could not be read for the last 30 days. Refresh to try again.'; return; }
  let left = models.filter(m => today.get(m)), oldBlocks = true;
  for (const days of PERIODS) {
    if (!left.length) break;
    let moment: Moment | null = null, then: (CountedReading | null)[] | null = null;
    for (const fallback of [false, true]) try { moment = await at(network, block, days, fallback); if (!moment) continue; then = await all(moment, left); break; } catch { then = null; }
    if (!then || !moment) { oldBlocks = false; continue; }
    const start = moment, span = (endTime - start.timestamp) / 86_400;
    left = left.filter((m, i) => {
      const profit = then![i] && profitBetween(m, then![i]!, today.get(m)!, span); if (!profit) return true;
      m.position.profit = { ...profit, startBlock: String(start.number), endBlock: String(block) }; return false;
    });
  }
  for (const m of models) if (!m.position.profit) m.position.profitNote = m.position.tokens.some(t => t.balance > 0 && t.priceUsd === null) ? 'A coin of this pool has no price, so its profit is not known.' : oldBlocks ? 'The pool or its price range is too new for a reading.' : 'This network gave no block from 30 days ago, so the profit is not known.';
}
