import { Fragment, type ReactNode } from 'react';
import { chain, dateText, dayFormat, money, pctText, roughly, tone, utcTime } from './history-format';
import { earlierNetIncome, roughText, type Check, type PeriodStatement, type Rough } from './history-period';
import { useFirstRows } from './HistoryMore';
import { EXCHANGE_LINES, onExchanges, STATEMENT_LINES, TRADE_LINES, type Evidence, type StatementLine, type UnseenPlace } from './manifest';
import { placeExplorer } from './networks';
import type { WalletMonthsReport } from './wallet-months';

/** What each line means, in one plain sentence. */
const HELP: Record<StatementLine, string> = {
  'deposit-interest': 'What lending markets paid you',
  'savings-yield': 'Growth of coins such as sUSDe and wstETH',
  'fixed-yield': 'PT coins climbing to their payout, at the rate you bought them for',
  'pool-result': 'Fees of trading pools, against simply holding the same coins',
  rewards: 'Incentives, at their value when you got them',
  'option-premium': 'What buyers of your options paid',
  'loan-interest': 'What your loans grew by',
  'bought-yield': 'The price of YT coins, used up by their end date',
  gas: 'Network fees, failed transactions included',
  'bridge-cost': 'What moving between your own networks cost',
  sold: 'Selling price against the average cost of the coin',
  'swap-cost': 'What swaps gave against the market price',
  mev: 'A bot traded right before and after your swap and took the difference',
  'copied-address': 'It looks like one you use, but belongs to someone else',
  liquidation: 'Coins a lender sold to get its loan back',
  'option-settlement': 'What buyers of your options were paid when the options ended',
  'funding-received': 'What traders on the other side paid you while your trades were open. It changes every hour and can turn around, so no yearly rate counts it',
  'funding-paid': 'What you paid them while your trades were open',
  'closed-trades': 'Trades on exchanges that you closed, against their average opening price',
  'trading-fees': 'What exchanges took for opening and closing trades',
  'exchange-result': 'Vaults, pools, stakes and coins on trading exchanges, and all of it for months that their records do not split',
  'open-trades': 'Trades on exchanges that are still open. They can still change',
  price: 'Nothing was sold, so this can still change',
  'new-money': 'Such as salary. It is not earned by your investments',
  'living-expenses': 'Spent on your life, less refunds. Not a cost of your investments',
  'own-accounts': 'To and from other wallets and accounts of yours',
  'money-in': 'From people and exchanges',
  'money-out': 'To people and exchanges',
  invested: 'At what you paid. What it is worth now is not known',
  'investment-back': 'What came back from there. The gain in it is not known',
  unseen: 'To unknown contracts and to networks DeFiMon does not read, less what came back',
  'unexplained-in': 'The payments are read on chain, but nobody has said who sent them',
  'unexplained-out': 'The payments are read on chain, but nobody has said who got them',
  'not-classified': 'What the known transactions do not explain',
};
const SURE: Record<Evidence, string> = { measured: 'Read on chain', calculated: 'Calculated', estimated: 'Estimated from prices', unknown: 'Unknown' };
const lineIds = Object.keys(STATEMENT_LINES) as StatementLine[];

/** The period from its opening value to its closing value, in plain lines. The exact term stands under each plain one. */
export function Statement({ period: p, from, to, closingLabel, noHistory, roughStart, roughEnd }: { period: PeriodStatement; from: string; to: string; closingLabel: string; /** The places in `period.closingOnly`. */ noHistory: string; /** What exchanges held at the first and the last moment, when it is an estimate. */ roughStart: Rough | null; roughEnd: Rough | null }) {
  const rough = onExchanges(p.lines) ? roughStart ?? roughEnd : null;
  const { lines, totals } = p, scale = Math.max(1, ...lineIds.filter(l => ['income', 'expense', 'realized', 'exchange', 'unrealized'].includes(STATEMENT_LINES[l].group)).map(l => Math.abs(lines[l] ?? 0)));
  const bar = (v: number) => <div className="statement-bar" aria-hidden="true"><i className={v < 0 ? 'down' : 'up'} style={v < 0 ? { right: '50%', width: `${Math.max(0.5, -v / scale * 50)}%` } : { left: '50%', width: `${Math.max(0.5, v / scale * 50)}%` }} /></div>;
  const line = (id: StatementLine) => { const v = lines[id]; return v ? <tr key={id}><th scope="row"><span>{STATEMENT_LINES[id].name}</span><small>{HELP[id]}</small></th><td>{bar(v)}</td><td className={`numeric ${tone(v)}`}>{roughly(EXCHANGE_LINES.some(l => l === id) && rough, money(v, true))}{p.evidence[id] && <small>{SURE[p.evidence[id]]}</small>}</td></tr> : null; };
  const total = (plain: string, exact: string, v: number, strong = false, note?: ReactNode, about: unknown = false) => <tr className={strong ? 'statement-total' : 'statement-group'} key={plain}><th scope="row"><span>{plain}</span><small>{exact}</small>{note && <small>{note}</small>}</th><td /><td className={`numeric ${tone(v)}`}><strong>{roughly(about, money(v, true))}</strong></td></tr>;
  const balance = (plain: string, v: number, rough: Rough | null) => <tr className="statement-balance"><th scope="row"><span>{plain}</span><small>Net value</small>{rough && <small>{roughText(rough)}</small>}</th><td /><td className="numeric"><strong>{roughly(rough, money(v))}</strong></td></tr>;
  const moved = (plain: string, help: string, v: number, always = false, own = false) => v || always ? <tr className={own ? 'statement-other' : undefined}><th scope="row"><span>{plain}</span><small>{help}</small></th><td /><td className="numeric">{money(v, true)}</td></tr> : null;
  const movedLine = (id: StatementLine) => <Fragment key={id}>{moved(STATEMENT_LINES[id].name, HELP[id], lines[id] ?? 0)}</Fragment>;
  const rewards = lines.rewards ?? 0;
  return <section className="history-log" aria-label="Statement">
    <div className="section-label"><h2>What you earned and what it cost</h2><span>{dateText(from)} to {dateText(to)} · USD</span></div>
    <div className="table-scroll" role="region" aria-label="Statement table" tabIndex={0}><table className="statement">
      <thead><tr><th scope="col">Line</th><th scope="col"><span className="sr-only">Size</span></th><th scope="col" className="numeric">Amount</th></tr></thead>
      <tbody>
        {balance(`You had on ${dayFormat([from, to])(from)}`, p.opening, roughStart)}
        {total('Earned', 'Operating income', totals.operatingIncome)}
        {(['deposit-interest', 'savings-yield', 'fixed-yield', 'pool-result', 'rewards', 'option-premium', 'funding-received'] as const).map(line)}
        {total('Paid in costs', 'Operating expenses', totals.operatingExpenses)}
        {(['loan-interest', 'bought-yield', 'funding-paid', 'gas', 'bridge-cost'] as const).map(line)}
        {total('You keep', 'Net operating income', totals.netOperating, true, rewards ? `Without rewards, which can stop at any time: ${money(totals.netOperating - rewards, true)}` : undefined)}
        {total('Sold, swapped and closed', 'Realized result', totals.realized)}
        {(['sold', 'swap-cost', 'mev', 'copied-address', 'liquidation', 'option-settlement', 'closed-trades', 'trading-fees'] as const).map(line)}
        {total('Net income', 'What you keep, plus the result of what you sold and closed', totals.netIncome, true)}
        {line('exchange-result')}
        {line('open-trades')}
        {line('price')}
        {total('Total profit or loss', 'Total P&L', totals.totalPnl, true, p.returnPct === null ? undefined : `Return on your own money in this period: ${roughly(rough, pctText(p.returnPct))}`, rough)}
        <tr className="statement-group"><th scope="row"><span>Moved in and out</span><small>Neither profit nor loss</small></th><td /><td className="numeric"><strong>{money(p.totals.external + p.totals.unseen, true)}</strong></td></tr>
        {(['new-money', 'living-expenses', 'own-accounts', 'money-in', 'money-out', 'invested', 'investment-back', 'unseen'] as const).map(movedLine)}
        {(lines['unexplained-in'] || lines['unexplained-out'] || p.unclassifiedIn || p.unclassifiedOut) ? <tr className="statement-group"><th scope="row"><span>Not explained yet</span><small>Not classified</small></th><td /><td className="numeric"><strong>{money(totals.notClassified, true)}</strong></td></tr> : null}
        {(['unexplained-in', 'unexplained-out'] as const).map(movedLine)}
        {moved(STATEMENT_LINES['not-classified'].name, `${HELP['not-classified']}: ${money(p.unclassifiedIn, true)} in and ${money(p.unclassifiedOut, true)} out`, lines['not-classified'] ?? 0, p.unclassifiedIn !== 0 || p.unclassifiedOut !== 0)}
        {moved('Wallet overview adjustment', 'Today’s check uses its own prices and reads more places than the rebuild', p.adjustment, false, true)}
        {moved('Counted for the first time, without a history', `${noHistory}: what was there earlier is not known, so this is neither profit nor loss`, p.closingOnly, false, true)}
        {moved('Rounding', 'Every line is rounded to cents', p.rounding, false, true)}
        {balance(closingLabel, p.closing, roughEnd)}
      </tbody>
    </table></div>
  </section>;
}

const STATE: Record<Check['state'], string> = { checked: 'Checked', partly: 'Partly checked', unavailable: 'Not available' };
/** The three checks, what is missing, and what the report covers (Manifest rules 31 and 32). */
export function Coverage({ report, checks }: { report: WalletMonthsReport; checks: Check[] }) {
  const closing = report.closing, valuedAt = closing?.valuedAt ?? report.anchor.savedAt, tx = report.transactions, older = closing?.fallback ?? report.anchor.file?.startsWith('google-drive:');
  return <section className="months-coverage" aria-label="Coverage">
    <ul className="history-checks">{checks.map(c => <li key={c.question}><strong>{c.question}</strong><span className={`history-badge ${c.state}`}>{STATE[c.state]}</span><small>{c.why}</small></li>)}</ul>
    <div><strong>Last successful fresh valuation</strong> · {report.anchor.file === 'fresh wallet check' && !older ? utcTime(valuedAt) : 'Unavailable for this report'}</div>
    {older && <p className="notice" role="alert">{report.anchor.file?.startsWith('google-drive:') && 'Fresh wallet check failed. '}History uses an older saved snapshot valued at {utcTime(valuedAt)}. Later activity is excluded from the closing balance.</p>}
    {!!closing?.closingOnly.length && <p className="notice">Closing balances only · {closing.closingOnly.map(chain).join(', ')}. Earlier balances and activity on these networks could not be rebuilt.</p>}
    {!!closing?.unavailable.length && <p className="notice">Network checks unavailable · {closing.unavailable.map(chain).join(', ')}. The subtotal includes only known values.</p>}
    <details><summary>What this report covers</summary><dl className="history-covers">
      <div><dt>Wallet</dt><dd className="months-hash">{report.address}</dd></div>
      <div><dt>Period</dt><dd>{utcTime(report.from)} to {utcTime(report.to)}</dd></div>
      <div><dt>Networks rebuilt</dt><dd>{report.networks.map(n => `${chain(n)} (${(tx.byNetwork[n] ?? 0).toLocaleString('en-US')} transactions)`).join(', ')}</dd></div>
      <div><dt>Left out</dt><dd>{report.coverage.notRebuilt.length ? report.coverage.notRebuilt.map(p => `${p.label} (${chain(p.network)})`).join(', ') : 'No position'}. {tx.spamRemoved.toLocaleString('en-US')} spam transaction{tx.spamRemoved === 1 ? '' : 's'}.{report.coverage.unpricedTokens.length > 0 && ` ${report.coverage.unpricedTokens.length} coins had no price at some point; they are never counted as zero or as $1.`}</dd></div>
      <div><dt>Moved between your own networks</dt><dd>{report.bridges.pairs.toLocaleString('en-US')} bridge transfer{report.bridges.pairs === 1 ? '' : 's'}, counted as neither money in nor money out</dd></div>
      {closing && <div><dt>Wallet overview reconciliation</dt><dd>{closing.partial ? 'Known subtotal' : 'Net value'} {money(closing.overviewUsd)} at {utcTime(valuedAt)}, difference {money(closing.differenceUsd, true)}. Historical prices and replayed balances give {money(closing.replayUsd)}; the adjustment stays outside the result.</dd></div>}
      <div><dt>Rules</dt><dd>{report.rules ? `DeFiMon Manifest ${report.rules}` : 'Made before the DeFiMon Manifest'}</dd></div>
    </dl></details>
  </section>;
}

/** Contracts nobody has described and networks DeFiMon does not read: where the money is, and what came back. */
export function UnseenPlaces({ places }: { places: UnseenPlace[] }) {
  const { shown, more } = useFirstRows(places, 6);
  if (!places.length) return null;
  return <section className="history-log" aria-label="Where DeFiMon can’t look">
    <div className="section-label"><h2>Where DeFiMon can’t look</h2><span>Whole report · valued on the day it moved</span></div>
    <p className="history-footnote">This money was not spent, but DeFiMon can’t see what it is worth now, so it is not in your net value.</p>
    <div className="table-scroll" role="region" aria-label="Where DeFiMon can’t look table" tabIndex={0}><table>
      <thead><tr><th scope="col">Place</th><th scope="col">Moved from</th><th scope="col" className="numeric">Sent there</th><th scope="col" className="numeric">Came back</th><th scope="col" className="numeric">Transactions</th><th scope="col">When</th></tr></thead>
      <tbody>{shown.map(p => { const site = p.address && placeExplorer(p.network); return <tr key={`${p.network}|${p.address ?? p.name}`}>
        <th scope="row">{site ? <a href={`${site}/address/${p.address}`} target="_blank" rel="noreferrer">{p.name === p.address ? 'Unnamed contract' : p.name}</a> : p.name}<small className="months-sub">{p.kind === 'network' ? 'Network' : <span className="months-hash">{p.address}</span>}</small></th>
        <td>{chain(p.network)}</td><td className="numeric">{p.sentUsd ? money(p.sentUsd) : '—'}</td><td className="numeric">{p.receivedUsd ? money(p.receivedUsd) : '—'}</td><td className="numeric">{p.transactions}</td>
        <td>{dateText(p.first) === dateText(p.last) ? dateText(p.last) : `${dayFormat([p.first, p.last])(p.first)} to ${dateText(p.last)}`}</td></tr>; })}{more}</tbody>
    </table></div>
  </section>;
}

/** The step from the Net income History showed before the Manifest to the one it shows now. */
export function EarlierDefinition({ report, period }: { report: WalletMonthsReport; period: PeriodStatement }) {
  const earlier = earlierNetIncome(report); if (earlier === null) return null;
  return <p>Net income now includes the result of coins you sold{TRADE_LINES.some(l => period.lines[l]) && ', of closed trades and of funding'}. The earlier definition left out every price move: it gave {money(earlier, true)} for this period, and {money(period.totals.netIncome - earlier, true)} leads from there to today’s {money(period.totals.netIncome, true)}. Total profit or loss is the same under both.</p>;
}
