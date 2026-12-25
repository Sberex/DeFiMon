import parameters from '../config/config.json' with { type: 'json' };
import { Fragment, useState } from 'react';
import { chain, money, roughly, tone } from './history-format';
import type { Ledger } from './history-ledger';
import type { PeriodPosition } from './history-period';
import { POSITION_GAP } from './manifest-checks';
import { TxHead, TxRow } from './HistoryTxRow';
import { STATEMENT_LINES, type StatementLine } from './manifest';
import type { HistoryPlace } from './networks';

/** Without “Show all”, this many positions from each end of the list. */
const ENDS = parameters.walletHistory.positionsFromEachEnd, FIRST = parameters.walletHistory.transactionsShown;
const coinsOf = (p: PeriodPosition) => [p.coins.owned.length > 0 && `held ${p.coins.owned.slice(0, 4).join(', ')}`, p.coins.owed.length > 0 && `owed ${p.coins.owed.slice(0, 4).join(', ')}`].filter(Boolean).join(' · ');

/** What each position earned or lost in the period, from the most earned to the most lost. Each one opens to its lines and transactions. */
export function Positions({ positions, bridges, inPeriod, ledger, roughStart, roughEnd }: { positions: PeriodPosition[]; /** Bridge costs, which belong to no single position. */ bridges: number; inPeriod: (time: string) => boolean; ledger: Ledger; /** The exchanges whose value at that end is an estimate. */ roughStart: HistoryPlace[]; roughEnd: HistoryPlace[] }) {
  const [open, setOpen] = useState<string | null>(null), [all, setAll] = useState(false), [limit, setLimit] = useState(FIRST);
  if (!positions.length) return null;
  const roughBoth = [...roughStart, ...roughEnd];
  const cut = !all && positions.length > ENDS * 2 + 2, hidden = positions.length - ENDS * 2, off = positions.filter(p => Math.abs(p.difference) >= POSITION_GAP).length;
  const toggle = (key: string) => { setOpen(o => o === key ? null : key); setLimit(FIRST); if (!ledger.rows && !ledger.loading) ledger.open(); };
  const about = (p: PeriodPosition, rough: HistoryPlace[], value: number, sign = false) => roughly(rough.includes(p.network), money(value, sign));
  const row = (p: PeriodPosition) => <Fragment key={p.key}>
    <tr><th scope="row"><button type="button" className="link-button" aria-expanded={open === p.key} onClick={() => toggle(p.key)}>{p.location === 'wallet' ? `Coins in the wallet, ${chain(p.network)}` : p.label}</button><small className="months-sub">{p.location === 'wallet' ? 'Not in any protocol' : [chain(p.network), coinsOf(p)].filter(Boolean).join(' · ')}</small></th>
      <td className={`numeric ${tone(p.result)}`}><strong>{about(p, roughBoth, p.result, true)}</strong></td>
      <td className="numeric">{p.earned ? money(p.earned, true) : '—'}</td><td className="numeric">{p.costs ? money(p.costs, true) : '—'}</td><td className="numeric">{p.prices ? about(p, roughBoth, p.prices, true) : '—'}</td>
      <td className="numeric">{p.opening ? about(p, roughStart, p.opening) : '—'}</td><td className="numeric">{p.paidIn ? money(p.paidIn, true) : '—'}</td><td className="numeric">{p.closing ? about(p, roughEnd, p.closing) : '—'}</td>
      <td>{Math.abs(p.difference) < POSITION_GAP ? <span className="history-badge checked">Adds up</span> : <span className="history-badge partly">Off by {money(Math.abs(p.difference))}</span>}</td></tr>
    {open === p.key && <tr className="position-detail"><td colSpan={9}><PositionDetail p={p} inPeriod={inPeriod} ledger={ledger} limit={limit} more={() => setLimit(n => n + 100)} /></td></tr>}
  </Fragment>;
  return <section className="history-log" aria-label="Positions, most earned first">
    <div className="section-label"><h2>What each position earned or lost</h2><span>{positions.length.toLocaleString('en-US')} position{positions.length === 1 ? '' : 's'} · most earned first</span></div>
    <div className="table-scroll" role="region" aria-label="Positions table" tabIndex={0}><table className="history-positions">
      <thead><tr><th scope="col">Position</th>{['Earned or lost', 'Interest, yield, rewards and funding', 'Loan interest and other costs', 'Sales, trades and prices', 'Value at the start', 'Put in (+) or taken out (−)', 'Value at the end'].map(h => <th key={h} scope="col" className="numeric">{h}</th>)}<th scope="col">Check</th></tr></thead>
      <tbody>{(cut ? positions.slice(0, ENDS) : positions).map(row)}
        {cut && <tr className="position-more"><td colSpan={9}><button type="button" className="secondary" onClick={() => setAll(true)}>Show {hidden.toLocaleString('en-US')} more in between</button></td></tr>}
        {cut && positions.slice(-ENDS).map(row)}
        {Math.abs(bridges) >= 0.01 && <tr><th scope="row">Moving between your networks<small className="months-sub">Bridge costs of no single position</small></th><td className={`numeric ${tone(bridges)}`}><strong>{money(bridges, true)}</strong></td><td className="numeric">—</td><td className="numeric">{money(bridges, true)}</td><td colSpan={5} /></tr>}
      </tbody>
    </table></div>
    <p className="history-footnote">Value at the end = value at the start + put in + earned or lost. “Adds up” means the difference is under {money(POSITION_GAP)}{off > 0 && `; ${off} position${off === 1 ? ' is' : 's are'} off by more`}. Gains on coins you sold are known for the wallet as a whole, so a position shows them together with its price moves.</p>
  </section>;
}
function PositionDetail({ p, inPeriod, ledger, limit, more }: { p: PeriodPosition; inPeriod: (time: string) => boolean; ledger: Ledger; limit: number; more: () => void }) {
  const mine = (ledger.rows ?? []).filter(r => r.network === p.network && r.category !== 'Spam' && inPeriod(r.time) && r.tokens?.some(t => t.location === p.location));
  return <div className="position-open">
    <dl className="position-lines">{(Object.keys(STATEMENT_LINES) as StatementLine[]).filter(l => p.lines[l]).map(l => <div key={l}><dt>{STATEMENT_LINES[l].name}</dt><dd className={tone(p.lines[l])}>{money(p.lines[l], true)}</dd></div>)}</dl>
    {ledger.loading && <div className="loading" role="status"><span className="spinner" />Loading its transactions…</div>}
    {ledger.error && <div><p className="error" role="alert">{ledger.error}</p><button type="button" className="secondary" onClick={ledger.open}>Try again</button></div>}
    {ledger.rows && (mine.length ? <><p className="history-footnote">{mine.length.toLocaleString('en-US')} transaction{mine.length === 1 ? '' : 's'} in this period, newest first</p>
      <table className="months-tx"><TxHead /><tbody>{mine.slice(0, limit).map(r => <TxRow key={r.hash} r={r} />)}</tbody></table>
      {mine.length > limit && <button type="button" className="secondary" onClick={more}>Show more</button>}</> : <p className="history-footnote">No transactions in this period. Its value changed by itself.</p>)}
  </div>;
}
