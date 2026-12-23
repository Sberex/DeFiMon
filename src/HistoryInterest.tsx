import type { ReactNode } from 'react';
import { chain, money, monthName, tone } from './history-format';
import { useFirstRows } from './HistoryMore';
import { interestChanges, mainReason, type ChangeParts, type MonthChange } from './interest-change';
import type { WalletMonthsReport } from './wallet-months';

const COLUMNS = ['Loan interest', 'Change', 'Larger or smaller loans', 'Rate moved by your own borrowing', 'Rate moved by others and time', 'Number of days and the rest'];
/** More interest is a cost, so it is red. Without its own part a rate's move is shown whole, under others. */
const cells = (c: ChangeParts) => <><td className="numeric">{money(c.now)}</td><td className={`numeric ${tone(c.before - c.now)}`}><strong>{money(c.now - c.before, true)}</strong></td>
  <td className={`numeric ${tone(-c.size)}`}>{money(c.size, true)}</td><td className={`numeric ${c.own === null ? '' : tone(-c.own)}`}>{c.own === null ? 'Not known' : money(c.own, true)}</td>
  <td className={`numeric ${tone(-c.others)}`}>{money(c.others, true)}</td><td className="numeric">{money(c.rest, true)}</td></>;
const summary = (m: MonthChange, before: string) => { const more = m.now - m.before; return Math.abs(more) < 1 ? `Your loans cost about the same in ${monthName(m.month, true)} as in ${before}.` : `In ${monthName(m.month, true)} your loans cost ${money(Math.abs(more))} ${more > 0 ? 'more' : 'less'} than in ${before}, mostly because ${mainReason(m)}.`; };

/** "Why loan interest changed": the months of the period, newest first, or the loans of the chosen month (Manifest, part "Loan rates that move"). */
export function InterestChange({ full, report }: { full: WalletMonthsReport; report: WalletMonthsReport }) {
  const inside = new Set(report.months.map(m => m.month)), list = interestChanges(full).filter(m => inside.has(m.month)).reverse(), one = report.months.length === 1 ? list[0] : undefined;
  const byMonth = useFirstRows(list, COLUMNS.length + 1, 12), byLoan = useFirstRows(one?.loans.filter(l => Math.abs(l.now - l.before) >= 1) ?? [], COLUMNS.length + 1);
  if (!list.length) return null;
  // The sentence is about a finished month where there is one: a month that is not over is always cheaper.
  const last = one ?? list.find(m => !m.partial) ?? list[0]!, before = full.months[full.months.findIndex(m => m.month === last.month) - 1]!.month;
  const known = full.positionRates.some(r => r.assets.some(a => a.ownRate !== undefined)), open = list.some(m => m.unknown);
  const row = (key: string, name: ReactNode, c: ChangeParts) => <tr key={key}><th scope="row">{name}</th>{cells(c)}</tr>;
  return <section className="history-log" aria-label="Why loan interest changed">
    <div className="section-label"><h2>Why loan interest changed</h2><span>Each month against the month before</span></div>
    <p className="history-footnote">{summary(last, monthName(before, true))}</p>
    <div className="table-scroll" role="region" aria-label="Why loan interest changed table" tabIndex={0}><table>
      <thead><tr><th scope="col">{one ? 'Loan' : 'Month'}</th>{COLUMNS.map(c => <th key={c} scope="col" className="numeric">{c}</th>)}</tr></thead>
      <tbody>{one ? <>{byLoan.shown.map(l => row(l.key, <>{l.label}<small className="months-sub">{chain(l.network)}</small></>, l))}{byLoan.more}</> : <>{byMonth.shown.map(m => row(m.month, `${monthName(m.month)}${m.partial ? ' so far' : ''}`, m))}{byMonth.more}</>}</tbody>
      {one && <tfoot>{row('all', 'All loans', one)}</tfoot>}
    </table></div>
    <p className="history-footnote">Borrowing more from a pool makes it emptier, and an emptier pool charges more on everything you owe there. That part is an estimate from the pool’s own rate rule at both ends of the month. A new loan counts in full as a larger loan.{open && (known ? ' Where your own part is not known, it stands under others.' : ' Your own part appears after the next rebuild. Until then it stands under others.')}</p>
  </section>;
}
