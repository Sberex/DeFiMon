import config from '../config/config.json';
import { cents, chain, dateText, money, monthName, tone } from './history-format';
import type { PeriodStatement } from './history-period';
import { LOSS_LINES, STATEMENT_LINES, type LossLine, type LossLog } from './manifest';
import { placeExplorer, type HistoryPlace } from './networks';
import type { NetworkId } from './types';

const LIMITS = config.losses.limits, SHOWN = config.losses.listedPerMonth, sum = (values: number[]) => values.reduce((s, v) => s + cents(v), 0) / 100;
/** What makes each loss smaller next time. */
const HELP: Record<LossLine, string> = {
  mev: 'Send the swap through a protected route and set a tight limit, so there is nothing to take',
  'swap-cost': 'Compare two routes, and split a large swap into parts',
  'copied-address': 'Someone made an address that looks like one you use. Compare the whole address before you send',
  liquidation: 'Repay or add collateral while there is still room',
  'option-settlement': 'The buyer was right about the price. The premium you got is in what you earned',
  'bridge-cost': 'Move larger amounts less often, and compare bridges',
  gas: 'Act when the network is quiet, and check a transaction before you sign it',
};
const explorer = (n: HistoryPlace, hash: string) => `${placeExplorer(n)}/tx/${hash}`;

/** The loss log: what single transactions cost, by cause, then the largest ones. Every cause adds up to its line on the statement. */
export function LossLogSection({ log, period }: { log: LossLog; period: PeriodStatement }) {
  const causes = LOSS_LINES.map(line => { const months = log.kinds.filter(k => k.line === line); return { line, times: months.reduce((s, k) => s + k.losses, 0), lost: sum(months.map(k => k.lost)), gained: sum(months.map(k => k.gained)), net: period.lines[line] ?? 0 }; })
    .filter(c => cents(c.lost) || cents(c.gained)).sort((a, b) => a.lost - b.lost);
  const count = (f: (s: LossLog['swaps'][number]) => number) => log.swaps.reduce((s, m) => s + f(m), 0), read = count(s => s.read), loose = count(s => s.loose), swaps = count(s => s.swaps);
  const bridge = [...log.bridges].sort((a, b) => (b.percentOfNetValue ?? 0) - (a.percentOfNetValue ?? 0))[0], share = bridge?.percentOfNetValue ?? null, events = log.events.slice(0, SHOWN);
  if (!causes.length && !read && !bridge) return null;
  return <section className="history-log" aria-label="What single transactions cost you">
    <div className="section-label"><h2>What single transactions cost you</h2><span>Losses you can make smaller next time · price moves are not here</span></div>
    {causes.length > 0 && <div className="table-scroll" role="region" aria-label="Costs by cause table" tabIndex={0}><table className="history-losses causes">
      <thead><tr><th scope="col">Cause</th>{['Times', 'Lost', 'Gained', 'Result'].map(h => <th key={h} scope="col" className="numeric">{h}</th>)}</tr></thead>
      <tbody>{causes.map(c => <tr key={c.line}><th scope="row">{STATEMENT_LINES[c.line].name}<small className="months-sub">{HELP[c.line]}</small></th><td className="numeric">{c.times.toLocaleString('en-US')}</td><td className="numeric">{money(c.lost)}</td><td className="numeric">{c.gained ? money(c.gained, true) : '—'}</td><td className={`numeric ${tone(c.net)}`}><strong>{money(c.net, true)}</strong></td></tr>)}</tbody>
    </table></div>}
    {events.length > 0 && <div className="table-scroll" role="region" aria-label="Largest losses table" tabIndex={0}><table className="history-losses">
      <thead><tr><th scope="col">Largest losses</th><th scope="col">Cause</th><th scope="col" className="numeric">Lost</th></tr></thead>
      <tbody>{events.map(e => <tr key={`${e.hash}|${e.line}`}><th scope="row">{dateText(e.time)}<small className="months-sub">{e.what}</small><small className="months-sub"><a href={explorer(e.network, e.hash)} target="_blank" rel="noreferrer">See it on {chain(e.network)}</a></small></th><td>{STATEMENT_LINES[e.line].name}{e.allowedPercent !== undefined && e.allowedPercent > LIMITS.peggedSlippagePercent * 1.05 && <small className="months-sub">It would have accepted {e.allowedPercent}% less</small>}</td><td className="numeric">{money(e.usd)}</td></tr>)}</tbody>
    </table></div>}
    {read > 0 && <p className="history-footnote">Swaps between coins worth the same: {loose ? <><strong>{loose} of {read}</strong> would have accepted more than {LIMITS.peggedSlippagePercent}% less than they got. Together that could have cost {money(count(s => s.couldLoseUsd))}.</> : <>all {read} would have accepted no more than {LIMITS.peggedSlippagePercent}% less.</>}</p>}
    {bridge && share !== null && <p className="history-footnote">Largest amount on a bridge at once: <strong>{money(bridge.usd)}</strong> in {monthName(bridge.month, true)}, {share.toFixed(0)}% of your net value then. {share > LIMITS.oneBridgeTransferPercent ? `Your limit is ${LIMITS.oneBridgeTransferPercent}%: send large amounts in parts.` : `That is within your limit of ${LIMITS.oneBridgeTransferPercent}%.`}</p>}
    {swaps > 0 && <p className="history-footnote">{count(s => s.checked).toLocaleString('en-US')} of {swaps.toLocaleString('en-US')} swaps could be checked for a bot trading around them. The others went through pools or networks DeFiMon can’t check yet.</p>}
  </section>;
}
