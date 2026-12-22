import { describe, expect, it, vi } from 'vitest';
import { compareFinishedMonths, monthTolerance, reportProblems } from '../src/manifest-checks.js';
import { reportChecks, selectPeriod } from '../src/history-period.js';
import type { WalletLedgerFile, WalletMonthsReport } from '../src/wallet-months.js';
import { publishHistory } from '../scripts/history-publication.js';
import { checksLine } from '../scripts/public-log.js';
import { losses, positionStatements, statement } from './fixtures/history-report.js';
// Manifest step 6: what must hold in every saved report, and finished months that must not change in silence.
const address = '0x5ca1ab1e0000000000000000000000000000beef';
const report = (change: Partial<WalletMonthsReport> = {}) => ({ version: 1, address, generatedAt: '2026-12-11T02:00:00.000Z', from: '2026-11-01T00:00:00.000Z', to: '2026-12-11T01:30:00.000Z', rules: 'DM-1 0.4', statement: statement(), positionStatements: positionStatements(),
  anchor: { savedAt: '2026-12-11T01:30:00.000Z', file: 'fresh wallet check' }, networks: ['ethereum'], columns: ['2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-11T01:30:00.000Z'],
  closing: { overviewUsd: 1100, replayUsd: 1100, differenceUsd: 0, valuedAt: '2026-12-11T01:30:00.000Z', fallback: false, partial: false, closingOnly: [], unavailable: [] },
  netValueByChain: [], months: [], holdings: [], positionRates: [], transactions: { total: 0, byCategory: {}, spamRemoved: 0, byNetwork: {} }, bridges: { pairs: 0, byMethod: {}, costUsd: 0, unmatched: [] },
  coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [], measured: { read: 4, failed: 0 } }, ...change }) as WalletMonthsReport;
const kinds = (r: WalletMonthsReport) => reportProblems(r).map(p => `${p.kind} ${p.month}`);
const months = (edit: (m: ReturnType<typeof statement>) => void) => { const s = statement(); edit(s); return s; };

describe('what must hold in every report', () => {
  it('finds nothing in a report that adds up', () => { expect(reportProblems(report())).toEqual([]); });
  it('a line that is missing, a month that does not follow the one before, an end that is not Wallet Overview', () => {
    expect(kinds(report({ statement: months(s => { s[0]!.lines.price = 125; }) }))).toEqual(['lines 2026-11']);
    expect(kinds(report({ statement: months(s => { s[1]!.opening = 1300; s[1]!.lines.price = -195; }) }))).toEqual(['months 2026-12', 'positions 2026-12']);
    expect(kinds(report({ closing: { ...report().closing!, overviewUsd: 1150 } }))).toEqual(['overview 2026-12']);
  });
  it('a loss log that leaves a cost out', () => {
    expect(reportProblems(report({ losses: losses() }))).toEqual([]);
    expect(kinds(report({ losses: { ...losses(), kinds: losses().kinds.slice(1) } }))).toEqual(['losses 2026-11']);
  });
  it('a position that does not add up, positions that do not make the wallet, and too much unexplained', () => {
    expect(kinds(report({ positionStatements: positionStatements().map((p, i) => i ? p : { ...p, difference: 25 }) }))).toEqual(['position 2026-11']);
    expect(kinds(report({ positionStatements: positionStatements().slice(1) }))).toEqual(['positions 2026-11']);
    // Ins and outs never hide each other: 60 in and 60 out are 120 unexplained.
    expect(kinds(report({ statement: months(s => { s[0]!.unclassifiedIn = 60; s[0]!.unclassifiedOut = -60; }) }))).toEqual(['unexplained 2026-11']);
    expect(monthTolerance(20_000)).toBe(100); expect(monthTolerance(-5_000_000)).toBe(5_000);
  });
});

describe('finished months', () => {
  const rebuiltLater = (edit: (m: ReturnType<typeof statement>) => void, change: Partial<WalletMonthsReport> = {}) => report({ generatedAt: '2026-12-12T02:00:00.000Z', statement: months(edit), ...change });
  const raise = (by: number) => (s: ReturnType<typeof statement>) => { s[0]!.totals.netIncome += by; };
  it('keep the figures they were first saved with, so small changes cannot add up unseen', () => {
    const first = report(); Object.assign(first, compareFinishedMonths(first)); expect(first.finishedMonths!.map(m => m.month)).toEqual(['2026-11']); expect(first.changedMonths).toEqual([]);
    const second = rebuiltLater(raise(70)); Object.assign(second, compareFinishedMonths(second, first)); expect(second.changedMonths).toEqual([]);
    const third = rebuiltLater(raise(140));
    expect(compareFinishedMonths(third, second)).toEqual({ finishedMonths: first.finishedMonths, changedMonths: [{ month: '2026-11', firstSaved: first.generatedAt, figure: 'netIncome', before: 75, after: 215 }] });
  });
  it('start afresh under new rules, and the running month is left alone', () => {
    expect(compareFinishedMonths(rebuiltLater(raise(500), { rules: 'DM-1 0.5' }), report())).toMatchObject({ changedMonths: [], finishedMonths: [{ netIncome: 575, firstSaved: '2026-12-12T02:00:00.000Z' }] });
    expect(compareFinishedMonths(rebuiltLater(s => { s[1]!.totals.netIncome += 500; }), report()).changedMonths).toEqual([]);
  });
  it('a change is said in words on the page, for the month it is in', () => {
    const r = rebuiltLater(raise(140)); Object.assign(r, compareFinishedMonths(r, report()));
    const earned = (period: string) => reportChecks(r, selectPeriod({ ...r, months: r.statement!.map(m => ({ month: m.month })) as WalletMonthsReport['months'] }, period))[1]!;
    expect(earned('all')).toEqual({ question: 'What you earned', state: 'partly', why: 'Net income of Nov 2026 changed from +$75.00 to +$215.00 since it was first saved on 11 Dec 2026.' });
    expect(earned('2026-12').state).toBe('checked');
  });
});

describe('saving a report', () => {
  const store = (previous: WalletMonthsReport) => ({ find: async (name: string) => ({ id: name, version: '1' }), download: async () => JSON.stringify(previous), upload: vi.fn(async () => ({ id: 'unused' })), update: vi.fn(async (_id: string, _text: string) => {}) });
  const ledger = (r: WalletMonthsReport) => ({ version: 1, address, generatedAt: r.generatedAt, rows: [] }) as WalletLedgerFile;
  it('keeps the last good report when the new one does not add up', async () => {
    const drive = store(report()), broken = report({ statement: months(s => { s[0]!.lines.price = 125; }) });
    await expect(publishHistory(drive, broken, ledger(broken))).rejects.toThrow('does not add up (lines)'); expect(drive.update).not.toHaveBeenCalled();
  });
  it('saves what changed in finished months with it, and the public log shows counts only', async () => {
    const drive = store(report()), next = report({ generatedAt: '2026-12-12T02:00:00.000Z', statement: months(s => { s[0]!.totals.netIncome += 140; }) });
    await publishHistory(drive, next, ledger(next));
    const saved = JSON.parse(drive.update.mock.calls.at(-1)![1]) as WalletMonthsReport; expect(saved.changedMonths).toHaveLength(1); expect(saved.finishedMonths![0]).toMatchObject({ month: '2026-11', netIncome: 75 });
    expect(checksLine(saved)).toBe('Checks: 2 months add up; 0 with more unexplained than allowed, 0 of 4 position months off by $20 or more; finished months that changed: 1');
  });
});
