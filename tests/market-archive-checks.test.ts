import { expect, it } from 'vitest';
import { check, expiryOf, missingLoan } from '../server/market-archive/checks.js';
import type { Loan, Row } from '../server/market-archive/types.js';
it('enforces 90 percent inclusive and flags both counter anomalies without dropping the row', () => {
  const plain: Row = { t: 'index', id: 'ETH_USD', bid: null, ask: null, mark: 1, time: 0, open: null, funding: null };
  const before = Array(100).fill(plain);
  expect(() => check(Array(89).fill(plain), before)).toThrow();
  expect(check(Array(89).fill(plain), before, 0, true)).toEqual({ gaps: 0, short: true });
  expect(() => check([], before, 0, true)).toThrow();
  expect(check(Array(90).fill(plain), before)).toEqual({ gaps: 0, short: false });
  const r = { t: 'loan', id: 'x', debt: [1, 100], deposit: [2, 100], flags: [] } as unknown as Loan;
  check([r], [{ ...r, debt: [2, 1], deposit: [1, 1] }]);
  expect(r.flags).toEqual(['counterFell', 'highRate']);
  expect(missingLoan(r)).toMatchObject({ debt: null, deposit: null, price: null, flags: ['unlisted'] });
});
const option = (id: string, read = true): Row => ({
  t: 'option',
  id,
  time: 1,
  bids: read ? [] : null,
  asks: read ? [] : null,
  mark: null,
  iv: null,
  coin: null,
  future: null,
  open: null,
  volume: null,
  flags: [],
});
it('expects no option, Pendle market or reward that has ended since the last saved day', () => {
  expect(expiryOf('BTC-29JAN27-50000-C')).toBe(Date.UTC(2027, 0, 29, 8) / 1000);
  expect(expiryOf('ETH-5FEB27')).toBe(Date.UTC(2027, 1, 5, 8) / 1000);
  expect(expiryOf('BTC-PERPETUAL')).toBeNull();
  const noon = Date.UTC(2027, 0, 29, 12) / 1000;
  const january = Array(20).fill(option('BTC-29JAN27-50000-C')),
    march = Array(80).fill(option('BTC-26MAR27-50000-C'));
  // A fifth of the options ended at 08:00, and that is no reason to refuse the rest.
  expect(check(march, [...january, ...march], noon)).toEqual({ gaps: 0, short: false });
  expect(() => check(march, [...january, ...march], noon - 86400)).toThrow();
  const pendle = (expiry: number): Row => ({ t: 'pendle', net: 'base', id: 'x', coin: 'y', expiry, fixedRate: 0, baseRate: 0, size: 1 });
  const reward = (ends: number): Row => ({ t: 'reward', net: 'base', id: 'x', type: 'y', places: [], apr: 0, size: 1, dollarsADay: 1, ends });
  for (const row of [pendle, reward]) expect(check([row(noon + 9)], [row(noon - 9), row(noon + 9)], noon).short).toBe(false);
});
it('refuses options without enough books, also on the first day', () => {
  const rows = (read: number) => Array.from({ length: 10 }, (_, i) => option('BTC-26MAR27-' + i + '-C', i < read));
  expect(() => check(rows(8), [])).toThrow();
  expect(check(rows(9), []).short).toBe(false);
  expect(check(rows(8), [], 0, true).short).toBe(true);
});
it('compares loan markets that have a counter, because an empty market never has one', () => {
  const market = (id: number, used: boolean) =>
    ({ t: 'loan', id: String(id), debt: used ? [1, 1] : null, deposit: null, flags: [] }) as unknown as Loan;
  const day = Array.from({ length: 164 }, (_, i) => market(i, i < 128));
  expect(check(day, day).short).toBe(false);
  expect(() => check(day.map((r, i) => market(i, i < 100)), day)).toThrow();
});
it('leaves the rounding of a counter without a flag', () => {
  const r = { t: 'loan', id: 'x', debt: [1 - 1e-12, 2], deposit: null, flags: [] } as unknown as Loan;
  check([r], [{ ...r, debt: [1, 1] }]);
  expect(r.flags).toEqual([]);
});
