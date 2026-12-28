/**
 * What a lender takes when it closes a loan by force, worked out with that lender's own rules (DeFiMon Manifest rule 94,
 * docs/lending/lending-specification.md). The numbers are read from its contracts together with the loan.
 */
export interface ForcedSaleRule {
  /** Taken on top of the part that is closed, as a share of it: 0.05 is 5%. The highest one, where it grows with how late the sale is. With several coins behind the loan: weighted by their value. */
  penalty: number;
  /**
   * `all`: the whole loan. `half`: half of it at a time, and all of it once the health factor is 0.95 or less (`allBelow`).
   * `needed`: only what brings the loan back to the health factor `target`.
   * `rising`: a part of it at a time, `first` at a health factor of 1 and all of it from `grows.fullAt` down.
   * `collateral`: the lender takes everything behind the loan, and the penalty is a share of that.
   */
  closes: 'all' | 'half' | 'needed' | 'rising' | 'collateral';
  target?: number;
  /** `rising`: the part of the loan that is closed at a health factor of 1. */
  first?: number;
  /** `half`: the health factor from which on the whole loan is closed. 0 at lenders with Compound v2's code, which never close more than half at once. */
  allBelow?: number;
  /** `half`: a loan smaller than this many dollars is closed as a whole. `needed`: all of it is closed when the collateral that is left would cover less than this. */
  allUnderUsd?: number;
  /** `needed`: under this health factor the lender takes everything that is there. */
  lostBelow?: number;
  /** A sale right at the limit costs less. `late`: the penalty is what the loan is short of its limit. Otherwise it goes from `from` at a health factor of 1 to `penalty` at `fullAt`. */
  grows?: 'late' | { from: number; fullAt: number };
}
/** A loan that is exchanged step by step while the price falls (Curve): how far the collateral falls against the borrowed coin until that starts and until it is done, as fractions. Below zero when it is past that point. */
export interface ExchangeBand { start: number; end: number }

const HALF_UNTIL = 0.95, ROUNDS = 30;
/** Morpho and lenders with its contracts: `min(1.15, 1 ÷ (0.3 × limit + 0.7)) − 1`, on the whole loan. */
export const morphoPenalty = (limit: number) => Math.min(1.15, 1 / (0.3 * limit + 0.7)) - 1;
/** Weighted by the value behind the loan. Undefined when one of them isn't known: a part of the rule is no rule. */
export function weightedPenalty(parts: { usd: number | null; penalty: number | null }[]): number | undefined {
  const held = parts.filter(p => p.usd !== 0), total = held.reduce((s, p) => s + (p.usd ?? NaN), 0);
  const penalty = held.reduce((s, p) => s + p.usd! * (p.penalty ?? NaN), 0) / total;
  return total > 0 && penalty >= 0 && penalty < 1 ? penalty : undefined;
}
/** What the sale costs in dollars. `health` is under 1, `owed` is the debt then, and `held` the value of the coins behind it. */
export function forcedSaleCost(rule: ForcedSaleRule, health: number, owed: number, held: number): number {
  if (rule.closes === 'collateral') return held * rule.penalty;
  const { grows } = rule, down = (hf: number) => grows && grows !== 'late' ? Math.min(1, (1 - hf) / (1 - grows.fullAt)) : 1;
  const costAt = (hf: number) => !grows ? rule.penalty : grows === 'late' ? Math.min(rule.penalty, 1 / hf - 1) : grows.from + (rule.penalty - grows.from) * down(hf), late = costAt(health);
  if (rule.closes === 'all' || !(held > 0)) return owed * late;
  /** The part of the collateral's value that the lender counts. */
  const limit = health * owed / held;
  if (rule.closes === 'needed') {
    if (rule.lostBelow !== undefined && health < rule.lostBelow) return Math.max(0, held - owed);
    const target = rule.target ?? 1, gains = target - limit * (1 + late);
    const part = gains > 0 ? owed * (target - health) / gains : owed;
    return Math.min(owed, held / (1 + late) - part < (rule.allUnderUsd ?? 0) ? owed : part) * late;
  }
  // One half or part at a time, until the loan is healthy again or nothing is left of it.
  const rising = rule.closes === 'rising', first = rule.first ?? 1;
  let left = owed, now = health, cost = 0;
  for (let i = 0; i < ROUNDS && left > 0 && now < 1; i++) {
    const all = rising ? down(now) >= 1 : now <= (rule.allBelow ?? HALF_UNTIL) || left < (rule.allUnderUsd ?? 0), taken = rising ? costAt(now) : late;
    const part = all ? left : left * (rising ? first + (1 - first) * down(now) : 0.5), rest = left - part;
    cost += part * taken; now = rest > 0 ? (now * left - part * (1 + taken) * limit) / rest : Infinity; left = rest;
  }
  return cost;
}
