import { MARKETS } from '../src/bad-day.js';
import type { CheckedMonth } from '../src/warning-check.js';
import { lossesOf, type DayBet } from './bad-day.js';
/** Counts the days of a time on which the trades lost more than the line that the 365 days before each day gave (src/warning-check.ts). */
const RULES = MARKETS.badDay;
/** The loss that only the worst 2.5% of the days exceeded. */
export function lineOf(losses: number[]): number { return [...losses].sort((a, b) => b - a)[Math.round(losses.length * RULES.worstPercent / 100)] ?? 0; }
export function countWorse(bets: DayBet[], from: number, to: number): { days: number; worse: number } {
  // One pass over all days: the losses of the year before are the same for each of them.
  const found = lossesOf(bets, from - RULES.days, to); let days = 0, worse = 0; if (!found || found.known * 100 < RULES.knownPercent) return { days, worse };
  for (const { loss, day } of found.results) {
    if (day < from) continue; const before = found.results.filter(r => r.day < day && r.day >= day - RULES.days); if (before.length < RULES.leastDays) continue;
    days++; if (loss > lineOf(before.map(r => r.loss))) worse++;
  }
  return { days, worse };
}
export const monthDays = (month: string): [number, number] => { const [y, m] = month.split('-').map(Number) as [number, number]; return [Date.UTC(y, m - 1, 1) / 86_400_000, Date.UTC(y, m, 1) / 86_400_000]; };
export function checkMonth(accounts: DayBet[][], month: string, tradesOf: string): CheckedMonth {
  const [from, to] = monthDays(month), counts = accounts.map(bets => countWorse(bets, from, to)).filter(c => c.days);
  return { month, days: counts.reduce((s, c) => s + c.days, 0), worse: counts.reduce((s, c) => s + c.worse, 0), accounts: counts.length, tradesOf };
}
