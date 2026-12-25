import type { HyperliquidStake } from '../../src/hyperliquid.js';
/** Staked HYPE in two lines: the rewards, each at the price of its day, and what the price of HYPE did to the coins. */
export interface StakeReward { time: number; source: string; totalAmount: string }
export interface StakeEvent { time: number; delta: { delegate?: { amount: string; isUndelegate: boolean }; cDeposit?: { amount: string }; withdrawal?: { amount: string; phase: string } } }
/** The first price of each day (UTC), in USDC. */
export type DayPrices = Map<number, number>;
const DAY = 86_400_000, DAYS = 30, /** From the last step in the queue until the coins are free. */ QUEUE = 7 * DAY;
const dayOf = (time: number) => Math.floor(time / DAY) * DAY, sum = (list: number[]) => list.reduce((s, x) => s + x, 0);

export function stakeMonth(r: { rewards: StakeReward[]; events: StakeEvent[]; delegated: number; total: number; price: number | null; prices: DayPrices; now: number }): NonNullable<HyperliquidStake['month']> {
  const since = r.now - DAYS * DAY, paid = r.rewards.map(x => ({ time: x.time, amount: Number(x.totalAmount), own: x.source === 'delegation' })).filter(x => Number.isFinite(x.amount)), late = paid.filter(x => x.time > since);
  // Rewards are staked again by themselves. A validator's commission is not earned by the coins.
  const after = (time: number, amount: (d: StakeEvent['delta']) => number) => sum(r.events.filter(e => e.time > time).map(e => amount(e.delta)));
  const delegatedAt = (time: number) => r.delegated - sum(paid.filter(x => x.time > time).map(x => x.amount)) - after(time, d => d.delegate ? Number(d.delegate.amount) * (d.delegate.isUndelegate ? -1 : 1) : 0);
  const totalAt = (time: number) => r.total - sum(paid.filter(x => x.time > time).map(x => x.amount)) - after(time, d => d.cDeposit ? Number(d.cDeposit.amount) : d.withdrawal?.phase === 'finalized' ? -Number(d.withdrawal.amount) : 0);
  const own = late.filter(x => x.own), worked = sum(own.map(x => Math.max(0, delegatedAt(x.time - 1)))), usdc = late.map(x => { const p = r.prices.get(dayOf(x.time)); return p === undefined ? null : x.amount * p; });
  // The coins of each day times the step of the price until the next day.
  const marks = [since, ...Array.from({ length: DAYS }, (_, i) => dayOf(since) + (i + 1) * DAY)], priceAt = [r.prices.get(dayOf(since)), ...marks.slice(1).map(t => r.prices.get(t)), r.price ?? undefined];
  const known = priceAt.every(p => p !== undefined);
  return {
    rewards: sum(late.map(x => x.amount)), rewardsUsdc: usdc.every(x => x !== null) ? sum(usdc as number[]) : null, rate: worked > 0 ? sum(own.map(x => x.amount)) / worked * 365 : null,
    priceUsdc: known ? sum(marks.map((t, i) => Math.max(0, totalAt(t)) * (priceAt[i + 1]! - priceAt[i]!))) : null,
  };
}
/** When the last coins that are on their way out are free. */
export const freeOn = (events: StakeEvent[], now: number) => { const ends = events.filter(e => e.delta.withdrawal?.phase === 'initiated').map(e => e.time + QUEUE).filter(t => t > now); return ends.length ? Math.max(...ends) : null; };
