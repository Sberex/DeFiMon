import { chain, dayFormat, dayText, money, pctText, tone } from './history-format';
import { EXPLAINED, partly, type ExplainedDay } from './explained';
import type { TradingAccounts, TradingReturns } from './wallet-months';
/** How the trading on each exchange did over the whole report, and where the result of every day came from (Manifest rules 81 and 82). */
const PARTS = [['prices', 'Prices'], ['trades', 'New and closed trades'], ['funding', 'Funding'], ['fees', 'Fees'], ['coins', 'Coins and shares there'], ['moved', 'Money in or out']] as const;
const clock = (iso: string) => `${dayText(iso)}, ${iso.slice(11, 16)}`;
/** Under a year nothing is made yearly. */
const aYear = (r: TradingReturns, v: number | null) => v !== null && r.days >= 365 ? <small className="months-sub">{pctText(((1 + v / 100) ** (365 / r.days) - 1) * 100)} a year</small> : null;
export function TradingSection({ trading = [] }: { trading?: TradingAccounts[] }) {
  const records = trading.filter(t => t.returns), explained = trading.filter(t => t.days.length); if (!records.length && !explained.length) return null;
  const short = records.some(t => t.returns!.tradingPct === null);
  return <section className="history-log" aria-label="Trading accounts">
    <div className="section-label"><h2>Trading accounts</h2><span>Whole report</span></div>
    {records.length > 0 && <><div className="table-scroll" role="region" aria-label="Trading accounts table" tabIndex={0}><table>
      <thead><tr><th scope="col">Exchange</th>{['You have there', 'Result', 'How good was the trading?', 'What did your money earn?', 'Largest fall'].map(h => <th scope="col" className="numeric" key={h}>{h}</th>)}</tr></thead>
      <tbody>{records.map(({ place, reading, returns }) => { const r = returns!, day = dayFormat([r.from, r.to]); return <tr key={place}>
        <th scope="row">{chain(place)}<small className="months-sub">{day(r.from)} to {day(r.to)}, {r.days} day{r.days === 1 ? '' : 's'}</small></th>
        <td className="numeric">{money(reading.usd)}</td><td className={`numeric ${tone(r.resultUsd)}`}>{money(r.resultUsd, true)}</td>
        <td className={`numeric ${tone(r.tradingPct ?? 0)}`}><strong>{pctText(r.tradingPct)}</strong>{aYear(r, r.tradingPct)}</td><td className={`numeric ${tone(r.moneyPct ?? 0)}`}><strong>{pctText(r.moneyPct)}</strong>{aYear(r, r.moneyPct)}</td>
        <td className="numeric">{r.fall ? <>{pctText(-r.fall.percent)}<small className="months-sub">{day(r.fall.from)} to {day(r.fall.to)}</small></> : '—'}</td></tr>; })}</tbody>
    </table></div>
    <p className="history-footnote">How good was the trading: the result of each day on your own money, joined together. The size of your deposits has no influence, so you can compare one account with another. What did your money earn: the same with the dates of your deposits and withdrawals. It can be lower, or even a loss, when most of the money came in just before a fall. Both are for the whole time shown{records.some(t => t.returns!.days < 365) && ' and not yearly'}. The largest fall is from a high point to the lowest point after it.{short && ' Under 30 days there is a result in dollars and no return.'}</p></>}
    {explained.map(t => <Explained key={t.place} account={t} />)}
  </section>;
}
function Explained({ account: { place, days } }: { account: TradingAccounts }) {
  const name = chain(place), open = days.filter(partly), rows = [...days].reverse();
  return <details className="trading-days"><summary>Where each day’s result on {name} came from <span className={`history-badge ${open.length ? 'partly' : 'checked'}`}>{open.length ? `Partly explained: ${open.length} of ${days.length} day${days.length === 1 ? '' : 's'}` : 'Explained'}</span></summary>
    <div className="table-scroll" role="region" aria-label={`Days on ${name}`} tabIndex={0}><table>
      <thead><tr><th scope="col">Until (UTC)</th><th scope="col" className="numeric">Change</th>{PARTS.map(([k, label]) => <th scope="col" className="numeric" key={k}>{label}</th>)}<th scope="col" className="numeric">Not explained</th></tr></thead>
      <tbody>{rows.map(d => <Day key={d.to} day={d} />)}</tbody>
    </table></div>
    <p className="history-footnote">Each row compares two readings of the account. Prices are the moves of the trades that were open at the first one. What stays without an explanation is marked above {money(EXPLAINED.restUsd)} and {EXPLAINED.restPercent}% of your money there.{days.some(d => d.unlisted && partly(d)) && ` ${name} gives no complete list of trades and payments, so new trades and money moved can be in it.`}</p>
  </details>;
}
const Day = ({ day: d }: { day: ExplainedDay }) => <tr><th scope="row">{clock(d.to)}</th><td className={`numeric ${tone(d.change)}`}><strong>{money(d.change, true)}</strong></td>{PARTS.map(([k]) => <td className="numeric" key={k}>{d[k] ? money(d[k], true) : '—'}</td>)}
  <td className="numeric">{d.rest ? money(d.rest, true) : '—'}{partly(d) && <small className="months-sub"><span className="history-badge partly">Partly explained</span></small>}</td></tr>;
