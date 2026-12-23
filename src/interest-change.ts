import type { HistoryPlace } from './networks';
import type { PositionRateRow, WalletMonthsReport } from './wallet-months';
/**
 * "Why loan interest changed" (DeFiMon Manifest, part "Loan rates that move"): the loan interest of a month against the
 * month before, split into what the wallet did, what others and time did, and what the calendar did. The parts always add
 * up to the change of the statement's own line; what is left over comes from loans under $1,000 and from rounding.
 */
export interface ChangeParts {
  /** Interest of the month before and of this month, as costs (positive). */ before: number; now: number;
  /** Larger or smaller loans, at the rate of the month before. A new loan counts here in full, at its first rate. */ size: number;
  /** The rate moved because the wallet borrowed more or less from the pool. Null when that isn't known. */ own: number | null;
  /** The rate moved for other reasons. It holds the wallet's own part as well where that isn't known. */ others: number;
  /** More or fewer days, plus loans under $1,000 and rounding. */ rest: number;
}
export interface LoanChange extends ChangeParts { key: string; label: string; network: HistoryPlace }
export interface MonthChange extends ChangeParts { month: string; /** The month is not over. */ partial: boolean; loans: LoanChange[]; /** Loans whose own part isn't known. */ unknown: number }
interface Loan { usd: number; rate: number; own: number | null; label: string; network: HistoryPlace }
type Report = Pick<WalletMonthsReport, 'months' | 'columns' | 'positionRates' | 'statement'>;
const DAY = 86_400_000;
function loansOf(rows: PositionRateRow[], days: number): Map<string, Loan> {
  const out = new Map<string, Loan>();
  for (const r of rows) for (const a of r.assets) if (a.side === 'borrow' && a.usd > 0) out.set(`${r.network}|${r.location}|${a.symbol}`, {
    usd: a.usd, rate: a.paidUsd === undefined ? a.apr / 100 : a.paidUsd / a.usd * 365 / days, own: a.ownRate == null ? null : a.ownRate / 100, label: `${r.label} · ${a.symbol}`, network: r.network });
  return out;
}
/** Every month with loan interest, against the month before. The first month of a report has nothing to compare with. */
export function interestChanges(report: Report): MonthChange[] {
  const paid = new Map((report.statement ?? []).map(s => [s.month, -(s.lines['loan-interest'] ?? 0)])), out: MonthChange[] = [];
  const time = report.columns.map(c => Date.parse(c)), days = report.months.map((_, i) => (time[i + 1]! - time[i]!) / DAY), rows = new Map<string, PositionRateRow[]>();
  for (const r of report.positionRates) rows.set(r.month, [...rows.get(r.month) ?? [], r]);
  report.months.forEach(({ month, partial }, i) => {
    const last = report.months[i - 1]?.month, now = paid.get(month), before = last === undefined ? undefined : paid.get(last);
    if (last === undefined || now === undefined || before === undefined || Math.max(now, before) < 1 || !(days[i]! > 0) || !(days[i - 1]! > 0)) return;
    const was = loansOf(rows.get(last) ?? [], days[i - 1]!), is = loansOf(rows.get(month) ?? [], days[i]!), year = days[i]! / 365, loans: LoanChange[] = [];
    let split = 0, unknown = 0;
    for (const key of new Set([...is.keys(), ...was.keys()])) {
      const n = is.get(key), w = was.get(key), first = w?.rate ?? n!.rate, rate = n && w ? (n.rate - w.rate) * n.usd * year : 0, own = !n || !w ? 0 : n.own === null ? null : n.own * n.usd * year;
      if (n && w) { if (own === null) unknown++; else split++; }
      loans.push({ key, label: (n ?? w)!.label, network: (n ?? w)!.network, before: w ? w.usd * w.rate * days[i - 1]! / 365 : 0, now: n ? n.usd * n.rate * year : 0,
        size: ((n?.usd ?? 0) - (w?.usd ?? 0)) * first * year, own, others: rate - (own ?? 0), rest: w ? w.usd * w.rate * (days[i]! - days[i - 1]!) / 365 : 0 });
    }
    const sum = (part: 'size' | 'others') => loans.reduce((s, l) => s + l[part], 0), size = sum('size'), others = sum('others'), own = unknown && !split ? null : loans.reduce((s, l) => s + (l.own ?? 0), 0);
    out.push({ month, partial, unknown, before, now, size, own, others, rest: now - before - size - others - (own ?? 0), loans: loans.sort((a, b) => Math.abs(b.now - b.before) - Math.abs(a.now - a.before)) });
  });
  return out;
}
/** The largest reason for the change, in plain words. */
export function mainReason({ before, now, size, own, others, rest, partial }: MonthChange): string {
  const change = now - before, up = change > 0, parts: [number, string][] = [
    [size, up ? 'you owed more' : 'you owed less'], [own ?? 0, up ? 'your own borrowing raised the rate' : 'paying back lowered the rate'],
    [others, up ? 'rates rose' : 'rates fell'], [rest, up ? 'the month had more days' : partial ? 'the month is not over yet' : 'the month had fewer days']];
  return parts.sort((a, b) => (b[0] - a[0]) * Math.sign(change))[0]![1];
}
