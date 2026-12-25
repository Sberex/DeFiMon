import { describe, expect, it } from 'vitest';
import { breakRate, hackRate, monthFalls, poissonRange, suspicious, type CoinHistory } from '../server/risk-rates.js';
const days = (n: number, f: (d: number) => number) => new Map(Array.from({ length: n }, (_, d) => [d, f(d)] as const)), large = (n: number) => days(n, () => 50_000_000);
const coin = (symbol: string, price: (d: number) => number, more: Partial<CoinHistory> = {}): CoinHistory => ({ symbol, mechanism: 'crypto-backed', prices: days(730, price), circulating: large(730), ...more });
const all = () => true;
describe('how often coins really broke', () => {
  it('counts a break only after 30 days in a row under $0.80, and stops watching the coin then', () => {
    const r = breakRate([coin('BAD', d => d < 365 ? 1 : 0.4), coin('DIP', d => d >= 365 && d < 394 ? 0.5 : 1), coin('GOOD', () => 1)], all);
    expect(r).toMatchObject({ events: 1, coins: 3 }); expect(r.broken).toEqual([{ symbol: 'BAD', day: 394, price: 0.4 }]); expect(r.coinYears).toBe(5); expect(r.percentAYear).toBeCloseTo(1 / ((394 + 729 * 2) / 365) * 100, 1);
  });
  it('leaves out small coins, coins that never stood near a dollar, and other kinds', () => {
    expect(breakRate([coin('SMALL', () => 0.1, { circulating: days(730, () => 1_000_000) }), coin('NEVER', () => 0.3)], all)).toMatchObject({ events: 0, coins: 0 });
    expect(breakRate([coin('A', () => 1)], m => m === 'fiat-backed').coins).toBe(0);
  });
  it('sees a coin that shrinks the moment it breaks', () => expect(breakRate([coin('GONE', d => d < 365 ? 1 : 0.1, { circulating: days(730, d => d < 370 ? 50_000_000 : 0) })], all).events).toBe(1));
  it('gives the known 95% limits for few events', () => { const [a, b] = poissonRange(14); expect(a).toBeCloseTo(7.654, 2); expect(b).toBeCloseTo(23.49, 2); expect(poissonRange(0)[0]).toBe(0); expect(poissonRange(0)[1]).toBeCloseTo(3.689, 2); expect(poissonRange(1)[0]).toBeCloseTo(0.0253, 3); });
});
it('measures hacks against deposits, less what was returned', () => {
  const at = (y: number) => Date.UTC(y, 5, 1) / 1000, deposits = [2024, 2025].map(y => ({ date: at(y), tvl: 1_000 }));
  expect(hackRate([{ date: at(2024), amount: 30, returnedFunds: 10, targetType: 'DeFi Protocol' }, { date: at(2025), amount: 40, targetType: 'DeFi Protocol' }, { date: at(2025), amount: 900, targetType: 'CEX' }], deposits, [2024, 2025])).toEqual({ percentAYear: 3, low: 2, high: 4 });
  expect(() => hackRate([], deposits, [2023])).toThrow('missing');
});
it('finds the worst months', () => {
  const r = monthFalls(days(1_000, d => d < 500 ? 100 : 60)); expect(r).toEqual({ bad: 40, worst: 40, rise: 0 }); expect(() => monthFalls(days(100, () => 1))).toThrow('Less than a year');
});
it('asks a person to look when the data changes too much', () => {
  const rate = { percentAYear: 9, low: 5, high: 15, events: 14, coins: 92, coinYears: 157 }, base = { coinBreak: { cash: rate, other: rate }, hack: { percentAYear: 1.6 }, badMonth: { fallPercent: { BTC: 33 } }, risingMonth: { risePercent: { BTC: 47 } } };
  expect(suspicious(base, base)).toEqual([]); expect(suspicious(base, { ...base, coinBreak: { cash: rate, other: { ...rate, coins: 40, coinYears: 60 } } })[0]).toContain('shrank');
  expect(suspicious(base, { ...base, hack: { percentAYear: 16 }, badMonth: { fallPercent: { BTC: 0 } }, risingMonth: { risePercent: { BTC: 90 } } })).toHaveLength(3);
});
