import { describe, expect, it } from 'vitest';
import type { LoanRateModel } from '../src/loan-rate.js';
import { interestChanges, mainReason } from '../src/interest-change.js';
import type { PositionRateRow, WalletMonthsReport } from '../src/wallet-months.js';
import { ownBorrowing, ownRate } from '../server/tx-history/own-borrowing.js';
import { holdingKey, ownRateKey } from '../server/tx-history/types.js';
import type { RebuildResult } from '../server/tx-history/rebuild.js';

const row = (month: string, usd: number, apr: number, more: Partial<PositionRateRow['assets'][number]> = {}, location = 'morpho:core:one') => ({ month, network: 'ethereum', location, label: location, kind: 'lending', assets: [{ symbol: 'USDC', side: 'borrow', usd, apr, ...more }, { symbol: 'sUSDe', side: 'supply', usd: usd * 2, apr: 9 }] }) as PositionRateRow;
const report = (rows: PositionRateRow[], interest: Record<string, number>): Pick<WalletMonthsReport, 'months' | 'columns' | 'positionRates' | 'statement'> => ({
  columns: ['2026-10-01', '2026-11-01', '2026-12-01', '2026-12-16'].map(d => `${d}T00:00:00.000Z`), positionRates: rows,
  months: ['2026-10', '2026-11', '2026-12'].map((month, i) => ({ month, partial: i === 2 })) as WalletMonthsReport['months'],
  statement: Object.entries(interest).map(([month, usd]) => ({ month, lines: { 'loan-interest': -usd } })) as unknown as WalletMonthsReport['statement'] });
const cost = (usd: number, apr: number, days: number) => usd * apr / 100 * days / 365;

describe('why loan interest changed', () => {
  it('splits a month against the month before, and the parts add up to the statement', () => {
    const oct = cost(100_000, 5, 31), nov = cost(200_000, 8, 30) + 3, r = report([row('2026-10', 100_000, 5), row('2026-11', 200_000, 8, { ownRate: 2, paidUsd: cost(200_000, 8, 30) })], { '2026-10': oct, '2026-11': nov });
    const [m, ...others] = interestChanges(r); expect(others).toEqual([]);
    expect(m).toMatchObject({ month: '2026-11', partial: false, unknown: 0 });
    expect(m!.size).toBeCloseTo(cost(100_000, 5, 30)); expect(m!.own).toBeCloseTo(cost(200_000, 2, 30)); expect(m!.others).toBeCloseTo(cost(200_000, 1, 30));
    // One day less, and $3 of small loans.
    expect(m!.rest).toBeCloseTo(-cost(100_000, 5, 1) + 3); expect(m!.size + m!.own! + m!.others + m!.rest).toBeCloseTo(nov - oct);
    expect(mainReason(m!)).toBe('you owed more'); expect(mainReason({ ...m!, size: 0 })).toBe('your own borrowing raised the rate');
  });
  it('says that the own part is not known instead of showing zero', () => {
    const interest = { '2026-10': 400, '2026-11': 700 };
    expect(interestChanges(report([row('2026-10', 100_000, 5), row('2026-11', 100_000, 8)], interest))[0]).toMatchObject({ own: null, unknown: 1 });
    expect(interestChanges(report([row('2026-10', 100_000, 5), row('2026-11', 100_000, 8, { ownRate: null })], interest))[0]).toMatchObject({ own: null, unknown: 1 });
    // One loan is known and one is not: the known part is shown, and the other stays under others.
    const both = interestChanges(report([row('2026-10', 100_000, 5), row('2026-10', 100_000, 5, {}, 'two'), row('2026-11', 100_000, 6, { ownRate: 1 }), row('2026-11', 100_000, 6, {}, 'two')], interest))[0]!;
    expect(both.own).toBeCloseTo(cost(100_000, 1, 30)); expect(both.others).toBeCloseTo(cost(100_000, 1, 30)); expect(both.unknown).toBe(1);
  });
  it('counts a new loan as a larger loan and a closed one as a smaller loan', () => {
    const m = interestChanges(report([row('2026-10', 100_000, 5, {}, 'old'), row('2026-11', 50_000, 10, {}, 'new')], { '2026-10': cost(100_000, 5, 31), '2026-11': cost(50_000, 10, 30) }))[0]!;
    expect(m).toMatchObject({ own: 0, others: 0, unknown: 0 }); expect(m.size).toBeCloseTo(cost(50_000, 10, 30) - cost(100_000, 5, 30)); expect(m.loans.map(l => l.key.split('|')[1]).sort()).toEqual(['new', 'old']);
  });
  it('explains a month that is not over by its missing days', () => {
    const rows = [row('2026-11', 100_000, 5), row('2026-12', 100_000, 5, { ownRate: 0 })], m = interestChanges(report(rows, { '2026-11': cost(100_000, 5, 30), '2026-12': cost(100_000, 5, 15) }))[0]!;
    expect(m.partial).toBe(true); expect(mainReason(m)).toBe('the month is not over yet'); expect(m.rest).toBeCloseTo(-cost(100_000, 5, 15));
  });
});

/** 5% where everything is lent, along one straight line from zero. */
const pool = (borrowed: number, supplied = 1_000_000): LoanRateModel => ({ model: 'lines', pool: 'p', borrowed, supplied, today: 0.05 * borrowed / supplied, curve: [{ a: 0, m: 0.05 }] }) as LoanRateModel;
describe('the part of a rate that the own loan made', () => {
  it('compares the pool with this month’s loan and with the loan of the month before', () => {
    expect(ownRate(pool(800_000), 100_000, 300_000, 300_000)).toBeCloseTo(0.01);
    expect(ownRate(pool(800_000), 300_000, 100_000, 100_000)).toBeCloseTo(-0.01);
    // The loan was paid back before the month ended: the pool no longer holds it.
    expect(ownRate(pool(500_000), 0, 200_000, 0)).toBeCloseTo(0.01);
  });
  it('is not known where the pool could not have lent the earlier loan', () => { expect(ownRate(pool(900_000), 900_000, 100_000, 100_000)).toBeNull(); expect(ownRate(pool(900_000), 200_000, 100_000, 100_000)).toBeCloseTo(-0.005); });
  it('asks only for loans that were there in both months and changed', async () => {
    const boundaries = [Date.UTC(2026, 9, 1) / 1000, Date.UTC(2026, 10, 1) / 1000], anchorTime = Date.UTC(2026, 11, 1) / 1000, secs = [31 * 86_400, 30 * 86_400], asked: string[] = [];
    const use = (location: string, oct: number, nov: number) => [oct, nov].flatMap((usd, i) => usd ? [{ month: i ? '2026-11' : '2026-10', network: 'ethereum', location, token: 'usdc', usdSeconds: -usd * secs[i]!, earnedUsd: 0, yieldUsd: 0 }] : []);
    const results = [{ network: 'ethereum', usage: [...use('grew', 100_000, 300_000), ...use('same', 50_000, 50_200), ...use('new', 0, 70_000), ...use('unread', 10_000, 20_000)], snapshots: [{ time: anchorTime, holdings: { [holdingKey('ethereum', 'grew', 'usdc')]: -300_000 }, valueUsd: 0, unpriced: [] }] }] as unknown as RebuildResult[];
    const out = await ownBorrowing({ results, boundaries, anchorTime, prices: { price: () => 1 }, blockAt: (_, time) => time === anchorTime ? 8 : 7, link: () => undefined, pools: async (_, block, loans) => { asked.push(...loans.map(l => `${block}:${l.location}`)); return new Map([['grew|usdc', pool(block === 8 ? 800_000 : 600_000, block === 8 ? 1_000_000 : 2_000_000)]]); } });
    const at = (location: string) => out.get(ownRateKey('2026-11', 'ethereum', location, 'usdc'));
    // Both ends of the month count: 1 point in the small pool of its end, half a point in the pool of twice the size at its start.
    expect(asked.sort()).toEqual(['7:grew', '7:unread', '8:grew', '8:unread']); expect(at('grew')).toBeCloseTo(0.0075); expect(at('same')).toBe(0); expect(at('new')).toBeUndefined(); expect(at('unread')).toBeNull();
  });
});
