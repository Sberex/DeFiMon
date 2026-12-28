import config from '../config/config.json' with { type: 'json' };
import { LOSS_LINES, notExplained, statementTotals, type StatementMonth } from './manifest';
import type { SavedExchangeValue, WalletMonthsReport } from './wallet-months';
/**
 * What must hold in every saved report (docs/accounting/defimon-manifest.md, "How the figures stay right"). The rebuild runs these
 * checks before it saves, the History page shows what they found, and the tests run them on made-up wallets.
 */
export const MOST_UNEXPLAINED = config.manifest.unexplained, POSITION_GAP = config.manifest.positionGapUsd;
/** The amount that may stay unexplained in a month, or change in a finished one: $100 or 0.1% of net value, whichever is larger. */
export const monthTolerance = (netValue: number) => Math.max(MOST_UNEXPLAINED.usd, Math.abs(netValue) * MOST_UNEXPLAINED.percentOfNetValue / 100);
/** An exchange value known only within more than 1% (and $1,000) is an estimate, and is shown as one. */
export const roughValue = (v: SavedExchangeValue) => v.highUsd - v.lowUsd > Math.max(config.manifest.roughValue.usd, Math.abs(v.usd) * config.manifest.roughValue.percent / 100);
/** Saved amounts are rounded one by one, so a sum of many may be off by this much. */
const ROUNDING = 1;

export type ProblemKind = /** A month's lines do not lead from its first value to its last. */ 'lines' | /** A month does not start where the one before ended. */ 'months' | /** The end is not Wallet overview's net value. */ 'overview'
  | /** The positions do not add up to the wallet. */ 'positions' | /** A position's money in, result and value do not agree. */ 'position' | /** More is unexplained than allowed. */ 'unexplained'
  | /** The loss log does not add up to the statement. */ 'losses';
export interface Problem { kind: ProblemKind; month: string; amount: number }
/** Faults of the program, not of the data: a report with one of these is never saved. */
export const BROKEN: ProblemKind[] = ['lines', 'months', 'overview'];

export function reportProblems(report: Pick<WalletMonthsReport, 'statement' | 'positionStatements' | 'closing' | 'losses'>): Problem[] {
  const months = report.statement ?? [], out: Problem[] = [], last = months.at(-1);
  const off = (kind: ProblemKind, month: string, amount: number, most: number) => { if (Math.abs(amount) > most) out.push({ kind, month, amount }); };
  months.forEach((m, i) => {
    const t = statementTotals(m.lines), positions = report.positionStatements?.filter(p => p.month === m.month) ?? [];
    off('lines', m.month, m.opening + t.external + t.unseen + t.totalPnl + t.notClassified + (m.valuationAdjustment ?? 0) - m.closing, ROUNDING);
    if (i) off('months', m.month, m.opening - months[i - 1]!.closing, ROUNDING);
    if (report.positionStatements) off('positions', m.month, positions.reduce((s, p) => s + p.opening, 0) - m.opening, POSITION_GAP);
    for (const p of positions) off('position', m.month, p.difference, POSITION_GAP);
    if (report.losses) for (const line of LOSS_LINES) off('losses', m.month, report.losses.kinds.filter(k => k.month === m.month && k.line === line).reduce((s, k) => s + k.lost + k.gained, 0) - (m.lines[line] ?? 0), ROUNDING);
    off('unexplained', m.month, m.unclassifiedIn - m.unclassifiedOut, monthTolerance(m.closing));
  });
  if (last && report.closing) off('overview', last.month, last.closing - report.closing.overviewUsd, ROUNDING);
  return out;
}

/** The figures of a finished month that a later rebuild must find again. */
export const FINISHED_FIGURES = { opening: 'the value at its start', closing: 'the value at its end', external: 'money in or out', netOperating: 'what you keep', netIncome: 'Net income', totalPnl: 'total profit or loss' } as const;
export type FinishedFigure = keyof typeof FINISHED_FIGURES;
export type FinishedMonth = { month: string; firstSaved: string } & Record<FinishedFigure, number>;
export interface ChangedMonth { month: string; firstSaved: string; figure: FinishedFigure; before: number; after: number }
type Finished = Pick<WalletMonthsReport, 'statement' | 'rules' | 'generatedAt' | 'finishedMonths'> & Partial<Pick<WalletMonthsReport, 'networks'>>;
/** Every month of the report but the last one, which is still running. An answer about an address moves money between lines but never changes the money that moved, so both kinds count together. */
const finished = (report: Finished): FinishedMonth[] => (report.statement ?? []).slice(0, -1).map((m: StatementMonth) =>
  ({ month: m.month, firstSaved: report.generatedAt, opening: m.opening, closing: m.closing, external: Math.round((m.totals.external + notExplained(m.lines)) * 100) / 100, netOperating: m.totals.netOperating, netIncome: m.totals.netIncome, totalPnl: m.totals.totalPnl }));
/**
 * Compares the finished months with the figures they were first saved with, however many rebuilds ago that was, so small
 * changes cannot add up unseen. New rules start afresh, and so does a place rebuilt for the first time: their figures are
 * meant to differ.
 */
export function compareFinishedMonths(report: Finished, previous?: Finished | null): { finishedMonths: FinishedMonth[]; changedMonths: ChangedMonth[] } {
  const added = !!previous?.networks && !!report.networks?.some(n => !previous.networks!.includes(n));
  const same = previous?.statement && previous.rules === report.rules && !added ? previous : null;
  const first = new Map((same ? same.finishedMonths ?? finished(same) : []).map(m => [m.month, m])), now = finished(report), changedMonths: ChangedMonth[] = [];
  for (const m of now) {
    const f = first.get(m.month); if (!f) continue;
    for (const figure of Object.keys(FINISHED_FIGURES) as FinishedFigure[]) if (Math.abs(m[figure] - f[figure]) > monthTolerance(f.closing)) changedMonths.push({ month: m.month, firstSaved: f.firstSaved, figure, before: f[figure], after: m[figure] });
  }
  return { finishedMonths: now.map(m => first.get(m.month) ?? m), changedMonths };
}
