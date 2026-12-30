import parameters from '../config/config.json' with { type: 'json' };
import { cents, chain, dateText, dayText, money, monthName } from './history-format';
import { funding, notExplained, statementTotals, type Evidence, type Lines, type PositionStatement, type StatementLine, type StatementMonth, type StatementTotals } from './manifest';
import { FINISHED_FIGURES, MOST_UNEXPLAINED, reportProblems, roughValue } from './manifest-checks';
import { placeNames, type HistoryPlace } from './networks';
import type { WalletMonthsReport } from './wallet-months';
/**
 * The History page's figures for the chosen period, from the saved statement (docs/accounting/defimon-manifest.md). Saved amounts are
 * rounded one by one; what rounding leaves is shown on its own line and never put into a real one.
 */
export interface PeriodStatement {
  opening: number; closing: number; days: number; lines: Lines; evidence: Partial<Record<StatementLine, Evidence>>; totals: StatementTotals;
  unclassifiedIn: number; unclassifiedOut: number; /** Wallet overview's value of the closing day minus the rebuilt one, for the places that were rebuilt. */ adjustment: number; /** What was counted for the first time: the closing value of places without a history, and exchanges when DeFiMon first saw them. */ closingOnly: number; rounding: number;
  /** The owner's own money at work: the opening value plus what moved in or out, each payment for the days it was there. */
  ownMoney: number | null;
  /** Total P&L over that money (the Modified Dietz method), in percent for the period. Null when the own money is zero or less. */
  returnPct: number | null;
  /** What the wallet was worth on an average day: each month starts again from its counted opening value, so profit left in the wallet is included. */
  averageMoney: number | null;
  /** Average APR: net operating income a year over that money, looking back. Funding is left out: it changes every hour and can turn around. Null for a short period, and when the money is zero or less. */
  averageApr: number | null; /** The same without rewards. */ aprWithoutRewards: number | null; /** Total profit or loss a year over the same money: sold coins, price moves, exchanges and funding included. */ totalApr: number | null;
}
/** A shorter period gets no yearly rate. */
export const APR_FROM_DAYS = parameters.walletHistory.aprFromDays;
const LEAST: Evidence[] = ['measured', 'calculated', 'estimated', 'unknown'], sum = (values: number[]) => values.reduce((s, v) => s + cents(v), 0) / 100;
const DAY = 86_400_000;
/** The months of the period as one statement. `columns` are the period's month starts and its end. */
export function periodStatement(months: StatementMonth[], columns: string[]): PeriodStatement {
  const lines: Lines = {}, evidence: PeriodStatement['evidence'] = {};
  for (const m of months) for (const l of Object.keys(m.lines) as StatementLine[]) {
    lines[l] = sum([lines[l] ?? 0, m.lines[l] ?? 0]);
    const now = m.evidence[l], before = evidence[l]; if (now) evidence[l] = before && LEAST.indexOf(before) > LEAST.indexOf(now) ? before : now;
  }
  const raw = statementTotals(lines), totals = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, cents(v) / 100])) as unknown as StatementTotals;
  const opening = months[0]?.opening ?? 0, closing = months.at(-1)?.closing ?? 0, closingOnly = sum(months.map(m => m.closingOnlyUsd ?? 0)), adjustment = sum([...months.map(m => m.valuationAdjustment ?? 0), -closingOnly]);
  const ends = columns.map(c => Date.parse(c)), finish = ends.at(-1) ?? 0, days = ends.length > 1 ? (finish - ends[0]!) / DAY : 0;
  const timed = months.every(m => m.flowDays !== undefined);
  // Every payment counts for the days from the day it was made to the end of the period.
  const flowDays = months.reduce((s, m, i) => s + (m.flowDays ?? 0) + (m.totals.external + m.totals.unseen + notExplained(m.lines) + (m.closingOnlyUsd ?? 0)) * (finish - (ends[i + 1] ?? finish)) / DAY, 0);
  const ownMoney = timed && days ? opening + flowDays / days : null, usable = ownMoney !== null && ownMoney > 0;
  // Dollars at work × days, month by month.
  const dollarDays = months.reduce((s, m, i) => s + m.opening * ((ends[i + 1] ?? finish) - (ends[i] ?? finish)) / DAY + (m.flowDays ?? 0), 0);
  const averageMoney = timed && days ? dollarDays / days : null, yearly = (usd: number) => averageMoney !== null && averageMoney > 0 && days >= APR_FROM_DAYS ? usd * 365 / days / averageMoney * 100 : null;
  const kept = totals.netOperating - funding(lines);
  return {
    opening, closing, days, lines, evidence, totals, adjustment, closingOnly,
    unclassifiedIn: sum(months.map(m => m.unclassifiedIn)), unclassifiedOut: sum(months.map(m => m.unclassifiedOut)),
    rounding: (cents(closing) - cents(opening) - cents(totals.external) - cents(totals.unseen) - cents(totals.totalPnl) - cents(totals.notClassified) - cents(adjustment) - cents(closingOnly)) / 100,
    ownMoney, returnPct: usable ? totals.totalPnl / ownMoney * 100 : null, averageMoney, averageApr: yearly(kept), aprWithoutRewards: yearly(kept - (lines.rewards ?? 0)), totalApr: yearly(totals.totalPnl),
  };
}
/** Exchanges whose past days only DeFiMon itself has seen, with the first of them (docs/derivatives/trading-exchanges.md, "Exchanges without records"). */
export const ownReadings = (report: Pick<WalletMonthsReport, 'exchanges' | 'networks'>) => (report.exchanges ?? []).flatMap(x => x.readings?.[0] && report.networks.includes(x.place) ? [{ place: x.place, from: x.readings[0].time, usd: x.readings[0].usd }] : []);
/** The places whose value `closingOnly` holds, in words. */
export const closingOnlyPlaces = (report: Pick<WalletMonthsReport, 'closing' | 'netValueByChain' | 'exchanges' | 'networks' | 'columns'>) => [...new Set([...(report.closing?.closingOnly ?? []).filter(n => cents(report.netValueByChain.find(c => c.network === n)?.values.at(-1) ?? 0)),
  ...ownReadings(report).filter(x => cents(x.usd) && Date.parse(x.from) > Date.parse(report.columns[0]!) && Date.parse(x.from) <= Date.parse(report.columns.at(-1)!)).map(x => x.place)])].map(chain);
/** What trading exchanges held at a moment that their records give only roughly. */
export interface Rough { places: HistoryPlace[]; lowUsd: number; highUsd: number }
/** Of all exchanges, or of one. Null when nothing there is an estimate. */
export function roughAt(report: Pick<WalletMonthsReport, 'exchange' | 'exchanges'>, column: string | undefined, only?: HistoryPlace): Rough | null {
  const saved: { place: HistoryPlace; values: NonNullable<WalletMonthsReport['exchange']> }[] = [{ place: 'hyperliquid', values: report.exchange ?? [] }, ...report.exchanges ?? []];
  const rough = saved.flatMap(s => !column || only && s.place !== only ? [] : s.values.filter(v => Date.parse(v.time) === Date.parse(column) && roughValue(v)).map(v => ({ place: s.place, ...v })));
  return rough.length ? { places: rough.map(r => r.place), lowUsd: sum(rough.map(r => r.lowUsd)), highUsd: sum(rough.map(r => r.highUsd)) } : null;
}
export const roughNames = ({ places }: Pick<Rough, 'places'>) => { const names = places.map(p => placeNames[p]); return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`; };
export const roughText = (r: Rough) => `What was on ${roughNames(r)} is an estimate, between ${money(r.lowUsd)} and ${money(r.highUsd)}`;
/** Net income as History counted it before the Manifest: every price move left out, those of sold coins too. */
export const earlierNetIncome = (report: Pick<WalletMonthsReport, 'months'>) => report.months.every(m => m.pnl) ? sum(report.months.map(m => m.pnl!.total - m.market)) : null;

/** More months than this are shown by year: a row or column for each would run off the page. */
const MONTHS_IN_A_TABLE = parameters.walletHistory.monthsInTable;
export const isLong = (report: Pick<WalletMonthsReport, 'months'>) => report.months.length > MONTHS_IN_A_TABLE;
/** The calendar years of the report, oldest first. */
export const yearsOf = (report: Pick<WalletMonthsReport, 'months'>) => [...new Set(report.months.map(m => m.month.slice(0, 4)))];
/** The report for one month ("2024-03"), one calendar year ("2024"), or as it is for anything else. */
export function selectPeriod(report: WalletMonthsReport, period: string): WalletMonthsReport {
  const inside = (x: { month: string }) => x.month === period || x.month.slice(0, 4) === period;
  const i = report.months.findIndex(inside);
  if (i < 0) return report;
  const months = report.months.filter(inside), pair = <T,>(a: T[]) => a.slice(i, i + months.length + 1);
  return { ...report, months, columns: pair(report.columns),
    ...(report.statement ? { statement: report.statement.filter(inside) } : {}),
    ...(report.positionStatements ? { positionStatements: report.positionStatements.filter(inside) } : {}),
    ...(report.losses ? { losses: { kinds: report.losses.kinds.filter(inside), events: report.losses.events.filter(inside), swaps: report.losses.swaps.filter(inside), bridges: report.losses.bridges.filter(inside) } } : {}),
    positionRates: report.positionRates.filter(inside),
    netValueByChain: report.netValueByChain.map(c => ({ ...c, values: pair(c.values), other: pair(c.other) })),
    holdings: report.holdings.map(h => ({ ...h, amounts: pair(h.amounts), usd: pair(h.usd) })) };
}
/** The balances of a long history at the first day of each year, plus its first day and its end. */
export function yearColumns(report: WalletMonthsReport): WalletMonthsReport {
  if (!isLong(report)) return report;
  const last = report.columns.length - 1, keep = report.columns.map((c, i) => i === 0 || i === last || c.slice(5, 7) === '01'), pick = <T,>(a: T[]) => a.filter((_, i) => keep[i]);
  return { ...report, columns: pick(report.columns), netValueByChain: report.netValueByChain.map(c => ({ ...c, values: pick(c.values), other: pick(c.other) })), holdings: report.holdings.map(h => ({ ...h, amounts: pick(h.amounts), usd: pick(h.usd) })) };
}
/** One position over the whole period. */
export interface PeriodPosition extends Omit<PositionStatement, 'month' | 'coins'> { key: string; coins: { owned: string[]; owed: string[] }; earned: number; costs: number; prices: number }
/** Positions of the period, from the one that earned most to the one that lost most. */
export function periodPositions(rows: PositionStatement[], months: string[]): PeriodPosition[] {
  const out = new Map<string, PeriodPosition>(), merge = (a: string[], b: string[] = []) => [...new Set([...a, ...b])];
  for (const r of [...rows].sort((a, b) => a.month.localeCompare(b.month))) {
    const key = `${r.network}|${r.location}`; let p = out.get(key);
    if (!p) out.set(key, p = { key, network: r.network, location: r.location, label: r.label, protocol: r.protocol, blocks: [], coins: { owned: [], owed: [] }, opening: r.month === months[0] ? r.opening : 0, closing: 0, paidIn: 0, lines: {}, result: 0, difference: 0, earned: 0, costs: 0, prices: 0 });
    p.label = r.label; p.blocks = merge(p.blocks, r.blocks); p.coins = { owned: merge(p.coins.owned, r.coins?.owned), owed: merge(p.coins.owed, r.coins?.owed) };
    p.closing = r.month === months.at(-1) ? r.closing : 0;
    p.paidIn = sum([p.paidIn, r.paidIn]); p.result = sum([p.result, r.result]); p.difference = sum([p.difference, r.difference]);
    for (const l of Object.keys(r.lines) as StatementLine[]) p.lines[l] = sum([p.lines[l] ?? 0, r.lines[l] ?? 0]);
  }
  for (const p of out.values()) { const t = statementTotals(p.lines); p.earned = cents(t.operatingIncome) / 100; p.costs = cents(t.operatingExpenses) / 100; p.prices = sum([t.realized, t.exchange, t.unrealized]); }
  return [...out.values()].sort((a, b) => b.result - a.result || a.label.localeCompare(b.label));
}
/** How far one question about the report can be trusted (Manifest rule 32). */
export interface Check { question: string; state: 'checked' | 'partly' | 'unavailable'; why: string }
export function reportChecks(full: WalletMonthsReport, report: WalletMonthsReport): Check[] {
  const atEnd = report.columns.at(-1) === full.anchor.savedAt, closing = full.closing, counted = full.coverage.measured, statement = report.statement ?? [];
  const older = closing?.fallback ?? !!full.anchor.file?.startsWith('google-drive:');
  const have: Check = (() => {
    const question = 'What you have', rough = roughAt(full, report.columns.at(-1));
    if (rough) return { question, state: 'partly', why: `${roughText(rough)}.` };
    if (!atEnd) return !counted ? { question, state: 'partly', why: 'The balances of that day were calculated, not counted on chain.' } : counted.failed ? { question, state: 'partly', why: `${counted.failed} balance${counted.failed === 1 ? '' : 's'} could not be read on chain and use the calculated figure.` } : { question, state: 'checked', why: `Balances were counted on chain that day${full.exchange || full.exchanges?.some(x => x.values.length) ? ', and what trading exchanges held comes from their own records' : ''}.` };
    if (!closing) return { question, state: 'unavailable', why: 'This report was not compared with Wallet overview.' };
    const missing = [older && 'it uses an older saved check', closing.unavailable.length > 0 && 'some networks could not be read', closing.partial && 'some coins or positions have no known value'].filter(Boolean);
    return missing.length ? { question, state: 'partly', why: `It equals Wallet overview, but ${missing.join(', and ')}.` } : { question, state: 'checked', why: 'It equals Wallet overview.' };
  })();
  const earned: Check = (() => {
    const question = 'What you earned', problems = reportProblems({ statement, positionStatements: report.positionStatements }), off = problems.filter(p => p.kind === 'unexplained'), apart = problems.filter(p => p.kind === 'positions');
    const changed = (full.changedMonths ?? []).filter(c => statement.some(m => m.month === c.month)), one = changed.find(c => c.figure === 'netIncome') ?? changed[0], months = new Set(changed.map(c => c.month)).size;
    const rough = report.columns.filter(c => roughAt(full, c));
    if (!statement.length) return { question, state: 'unavailable', why: 'The statement appears after the next rebuild.' };
    if (!counted) return { question, state: 'unavailable', why: 'The opening balance was not counted on chain.' };
    const gaps = [off.length > 0 && `${off.map(m => `${money(m.amount)} in ${monthName(m.month)}`).slice(0, 3).join(', ')}${off.length > 3 ? ` and ${off.length - 3} more months` : ''} could not be explained`,
      apart.length > 0 && `the positions do not add up to the wallet in ${apart.map(p => monthName(p.month)).slice(0, 3).join(', ')}`,
      one && `${FINISHED_FIGURES[one.figure]} of ${monthName(one.month)} changed from ${money(one.before, true)} to ${money(one.after, true)} since it was first saved on ${dateText(one.firstSaved)}${months > 1 ? `, and ${months - 1} more month${months > 2 ? 's' : ''} changed` : ''}`,
      rough.length > 0 && `what ${roughNames({ places: [...new Set(rough.flatMap(c => roughAt(full, c)!.places))] })} held on ${rough.map(dayText).join(' and ')} is an estimate, so the result there is one as well`,
      !!closing?.closingOnly.length && 'some networks have a closing balance only'].filter(Boolean);
    return gaps.length ? { question, state: 'partly', why: `${gaps.join('; ')}.`.replace(/^[a-z]/, c => c.toUpperCase()) } : { question, state: 'checked', why: `Every month is explained to within ${money(MOST_UNEXPLAINED.usd)} or ${MOST_UNEXPLAINED.percentOfNetValue}% of net value.` };
  })();
  return [have, earned, { question: 'What you could lose', state: 'unavailable', why: 'History looks back. Risk assessment shows what you could lose from here.' }];
}
