import { describe, expect, it } from 'vitest';
import trades from '../analysis/warning-check-trades.json' with { type: 'json' };
import data from '../config/warning-check.json' with { type: 'json' };
import { checkMonth, countWorse, lineOf, monthDays } from '../server/warning-check.js';
import { exchangeIds } from '../src/exchanges.js';
import { warningCheck, type CheckedMonth } from '../src/warning-check.js';
const FIRST = monthDays('2026-11')[0] - 400;
/** A price that falls by `fall` on every n-th day and comes back on the day after. */
const closes = (n: number, fall: (day: number) => number) => ({ first: FIRST, prices: Array.from({ length: 440 }, (_, i) => i % n === 0 ? 100 * (1 - fall(FIRST + i)) : 100) });
const long = (n: number, fall: (day: number) => number) => ({ coin: 'X', usd: 1_000, closes: closes(n, fall) });

describe('The check of our own warnings', () => {
  it('draws the line under the worst 2.5% of the days', () => { const losses = Array.from({ length: 365 }, (_, i) => i); expect(lineOf(losses)).toBe(355); expect(losses.filter(l => l > lineOf(losses))).toHaveLength(9); });
  it('counts a day only when it is worse than the year before it', () => {
    const [from, to] = monthDays('2026-11'); expect(to - from).toBe(30);
    // One fall of 10% every 10 days is known from the year before, so the same fall again is no surprise. A fall of 20% is one.
    expect(countWorse([long(10, () => 0.1)], from, to)).toEqual({ days: 30, worse: 0 }); expect(countWorse([long(10, d => d >= from ? 0.2 : 0.1)], from, to)).toEqual({ days: 30, worse: 3 });
  });
  it('leaves out trades without enough prices', () => {
    const [from, to] = monthDays('2026-11'), unknown = { coin: 'Y', usd: 9_000, closes: null }; expect(countWorse([long(10, () => 0.1), unknown], from, to)).toEqual({ days: 0, worse: 0 });
    expect(checkMonth([[long(10, () => 0.1)], [unknown], []], '2026-11', '2026-11-01')).toEqual({ month: '2026-11', days: 30, worse: 0, accounts: 1, tradesOf: '2026-11-01' });
  });
  it('says that the figure is being checked when more than twice as many days were worse', () => {
    const month = (m: string, worse: number): CheckedMonth => ({ month: m, days: 1_000, worse, accounts: 30, tradesOf: '' });
    expect(warningCheck([])).toBeNull(); expect(warningCheck([month('2026-10', 25), month('2026-11', 70)])).toEqual({ from: '2026-10', to: '2026-11', days: 2_000, worsePercent: 4.75, accounts: 30, beingChecked: false });
    expect(warningCheck([month('2026-11', 51)])!.beingChecked).toBe(true); expect(warningCheck(Array.from({ length: 13 }, (_, i) => month(`m${i}`, i ? 20 : 1_000)))!.worsePercent).toBe(2);
  });
  it('has a stored count with public wallets of known exchanges', () => {
    expect(data.months.length).toBeGreaterThan(0); for (const m of data.months) { expect(m.worse).toBeLessThanOrEqual(m.days); expect(m.accounts).toBeGreaterThanOrEqual(10); }
    for (const [place, wallet] of trades.wallets) { expect([...exchangeIds, 'hyperliquid']).toContain(place); expect(wallet).toMatch(/^0x[0-9a-f]{40}$/); } expect(trades.next.accounts.length).toBeGreaterThanOrEqual(10);
  });
});
