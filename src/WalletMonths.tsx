import { useEffect, useMemo, useState } from 'react';
import parameters from '../config/config.json' with { type: 'json' };
import { KpiCard } from './components/institutional/PortfolioSummary';
import { cents, chain, dateText, dayFormat, money, monthName, pctText, roughly, tone, utcTime } from './history-format';
import { useLedger, type Ledger } from './history-ledger';
import { AddressQuestions } from './AddressQuestions';
import { APR_FROM_DAYS, closingOnlyPlaces, ownReadings, periodPositions, periodStatement, isLong, reportChecks, roughAt, selectPeriod, yearColumns, yearsOf, type PeriodStatement } from './history-period';
import { LossLogSection } from './HistoryLosses';
import { TradingSection } from './HistoryTrading';
import { Positions } from './HistoryPositions';
import { useFirstRows } from './HistoryMore';
import { InterestChange } from './HistoryInterest';
import { Coverage, EarlierDefinition, Statement, UnseenPlaces } from './HistoryStatement';
import { TxHead, TxRow } from './HistoryTxRow';
import { funding, notExplained, onExchanges, type Lines, type StatementTotals } from './manifest';
import { isNetworkId, placeExplorer, type HistoryPlace } from './networks';
import type { NetworkId } from './types';
import { loadWalletMonths } from './load-wallet-months';
import { walletFetch } from './sign-in';
import { type LedgerFileRow, type MonthRow, type ProtocolUseRow, type WalletMonthsReport } from './wallet-months';

/**
 * History → Months: the wallet rebuilt from its own transactions (server/tx-history, docs/history/wallet-history-months.md).
 * In order: the three checks and what the report covers, the period's cards, the statement, the positions from most earned
 * to most lost, what single transactions cost, what moved Net value, months, why loan interest changed, where DeFiMon can't look, expected vs earned,
 * rates by position, Net value by network, the wallet rebuilt at each month start, transactions, method. The figures follow
 * docs/accounting/defimon-manifest.md.
 */
const amountText = (n: number | null) => n === null ? '—' : Math.abs(n) > 0 && Math.abs(n) < 0.0001 ? '<0.0001' : n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) >= 100 ? 2 : 4 });
/** Money in or out that somebody explained. While nobody has explained any of it, the amount is not known, and never zero. */
const movedText = (t: StatementTotals, lines: Lines, none: string) => !t.external && notExplained(lines) ? none : money(t.external, true);
const waitingText = (n: number) => `Waiting for ${n} answer${n === 1 ? '' : 's'}`;
const rowLabel = (m: MonthRow, columns: string[]) => m.partial ? `1–${new Date(columns.at(-1)!).getUTCDate()} ${monthName(m.month)}` : monthName(m.month);

type Load = { address: string; report: WalletMonthsReport | null } | { address: string; error: string };

export function WalletMonths({ address, enabled = true }: { address: string; enabled?: boolean }) {
  const [load, setLoad] = useState<Load | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoad(null);
    loadWalletMonths(address, controller.signal)
      .then(report => setLoad({ address, report }))
      .catch(error => { if (!controller.signal.aborted) setLoad({ address, error: error instanceof Error ? error.message : 'Rebuilt history could not be read right now.' }); });
    return () => controller.abort();
  }, [address, retry]);
  if (!load || load.address !== address) return <div className="loading" role="status"><span className="spinner" />Loading the rebuilt months…</div>;
  if ('error' in load) return <><p className="error" role="alert">{load.error}</p><button type="button" className="secondary" onClick={() => setRetry(n => n + 1)}>Try again</button></>;
  if (!load.report) return <p className="notice">{enabled ? 'This wallet has not been rebuilt from its transactions yet. The months appear here when the first rebuild finishes (it starts at once where possible, otherwise at the next daily run, about 01:17 GMT).' : 'This wallet has not been rebuilt from its transactions yet. Press “Add one more month” above to start collecting its history.'}</p>;
  return <MonthsReport key={address} report={load.report} />;
}

function networkValue(report: WalletMonthsReport, network: HistoryPlace, i: number, value: number) {
  const closing = report.columns[i] === report.anchor.savedAt;
  if (closing && report.closing?.unavailable.includes(network) && !value) return 'Unavailable';
  if (!closing && (report.closing?.closingOnly.includes(network) || report.closing?.unavailable.includes(network))) return 'Not rebuilt';
  // Before DeFiMon first saw it nobody can say what was there.
  const seen = ownReadings(report).find(x => x.place === network)?.from; if (seen && Date.parse(report.columns[i]!) < Date.parse(seen) && !value) return 'Not known';
  return money(value);
}

export function MonthsReport({ report: full }: { report: WalletMonthsReport }) {
  const [selected, setSelected] = useState('all');
  const period = full.months.some(m => m.month === selected || m.month.slice(0, 4) === selected) ? selected : 'all';
  const report = useMemo(() => selectPeriod(full, period), [full, period]);
  const ledger = useLedger(full.address);
  const { months, columns } = report, closing = full.closing, statement = report.statement, dayText = dayFormat(columns);
  const p = useMemo(() => statement?.length ? periodStatement(statement, columns) : null, [statement, columns]);
  const positions = useMemo(() => periodPositions(report.positionStatements ?? [], months.map(m => m.month)), [report, months]);
  const atCheck = columns.at(-1) === full.anchor.savedAt, valuedAt = closing?.valuedAt ?? full.anchor.savedAt;
  const start = months[0]?.netValueStart ?? 0, end = months.at(-1)?.netValueEnd ?? 0, lines = p?.lines ?? {};
  const roughStart = roughAt(full, columns[0]), roughEnd = roughAt(full, columns.at(-1));
  const apart = p?.closingOnly ?? 0, change = end - apart - start, noHistory = apart ? closingOnlyPlaces(report).join(', ') : '';
  const monthButton = (m: MonthRow) => <button key={m.month} type="button" aria-pressed={period === m.month} onClick={() => setSelected(m.month)}>{rowLabel(m, full.columns)}</button>;
  return <div className="months">
    <Coverage report={full} checks={reportChecks(full, report)} />
    {full.questions && <AddressQuestions address={full.address} summary={full.questions} />}
    <div className="history-metrics" role="group" aria-label="Report period">
      <button type="button" aria-pressed={period === 'all'} onClick={() => setSelected('all')}>Whole period</button>
      {isLong(full) ? yearsOf(full).map(y => <button key={y} type="button" aria-pressed={period === y} data-open={period.slice(0, 4) === y} onClick={() => setSelected(y)}>{y}</button>) : full.months.map(monthButton)}
    </div>
    {isLong(full) && period !== 'all' && <div className="history-metrics" role="group" aria-label={`Months of ${period.slice(0, 4)}`}>{full.months.filter(m => m.month.startsWith(period.slice(0, 4))).map(monthButton)}</div>}
    <div className="summary-grid institutional-kpis history-kpis">
      <KpiCard label="Closing net value" value={roughly(roughEnd, money(end))} primary><small>{utcTime(atCheck ? valuedAt : columns.at(-1)!)} · {atCheck && closing ? (closing.partial ? 'Overview known subtotal' : 'Wallet overview') : 'Historical valuation'}</small><small className={tone(change)}>{roughly(roughStart ?? roughEnd, money(change, true))} since {dayText(columns[0])}</small><small>from {roughly(roughStart, money(start))} on {dayText(columns[0])}</small>{!!apart && <small>The change leaves out {money(apart)} without a history: {noHistory}</small>}</KpiCard>
      {p && <>
        <KpiCard label="Money in (+) / out (−)" value={movedText(p.totals, lines, 'Not explained yet')}>{(!!p.totals.external || !notExplained(lines)) && <small>{lines['money-in'] || lines['money-out'] ? `${money(lines['money-in'] ?? 0, true)} in, ${money(lines['money-out'] ?? 0, true)} out, from and to people and exchanges` : 'From and to people, exchanges and your own accounts'}</small>}{(!!lines['unexplained-in'] || !!lines['unexplained-out']) && <small>{money(lines['unexplained-in'] ?? 0, true)} in and {money(lines['unexplained-out'] ?? 0, true)} out. Nobody has said yet who is behind these payments</small>}{!!lines.unseen && <small>{money(lines.unseen, true)} moved where DeFiMon can’t look</small>}</KpiCard>
        <KpiCard label="Net income" value={money(p.totals.netIncome, true)} className={tone(p.totals.netIncome)}><small>You keep {money(p.totals.netOperating, true)} after costs</small><small>{lines['closed-trades'] ? 'Coins sold and swapped, trades closed' : 'Coins sold and swapped'} {money(p.totals.realized, true)}</small></KpiCard>
        <AprCard period={p} rough={onExchanges(lines) && (roughStart ?? roughEnd)} />
        <KpiCard label="Total profit or loss" value={roughly(onExchanges(lines) && (roughStart ?? roughEnd), money(p.totals.totalPnl, true))} className={tone(p.totals.totalPnl)}><small>{p.returnPct === null ? 'No return is shown: your own money was zero or less, or its timing is not known' : `Return ${roughly(onExchanges(lines) && (roughStart ?? roughEnd), pctText(p.returnPct))} on your own money in this period, not yearly`}</small>{!!p.totals.exchange && <small>Other result on trading exchanges {roughly(roughStart ?? roughEnd, money(p.totals.exchange, true))}</small>}<small>{lines['open-trades'] ? 'Prices of what you still hold, and open trades' : 'Prices of what you still hold'} {money(p.totals.unrealized, true)}</small></KpiCard>
      </>}
    </div>
    {p ? <>
      <Statement period={p} from={columns[0]} to={columns.at(-1)!} closingLabel={atCheck ? 'You have now' : `You had on ${dayText(columns.at(-1)!)}`} noHistory={noHistory} roughStart={roughStart} roughEnd={roughEnd} />
      <Positions roughStart={roughStart?.places ?? []} roughEnd={roughEnd?.places ?? []} positions={positions} bridges={p.totals.totalPnl - positions.reduce((s, x) => s + x.result, 0)} inPeriod={time => period === 'all' ? time >= full.from : time.startsWith(period)} ledger={ledger} />
      {report.losses && <LossLogSection log={report.losses} period={p} />}
      <Waterfall period={p} />
      <MonthsTable report={report} total={p} />
      <InterestChange key={period} full={full} report={report} />
    </> : <p className="notice">This saved report was made with the earlier rules. What you earned, what it cost and each position’s result appear after the next rebuild.</p>}
    <TradingSection trading={full.trading} />
    <UnseenPlaces places={full.unseen ?? []} />
    <ExpectedEarned report={report} />
    <PositionRates report={report} />
    <ByNetwork report={report} />
    <Holdings report={report} />
    <Transactions key={full.generatedAt} report={full} month={period} setMonth={setSelected} ledger={ledger} />
    <h2>Whole report and activity after the rebuild</h2>
    <ProtocolsUsed report={full} />
    <RecentTransactions report={full} />
    <details className="notice months-method"><summary>How this is built</summary>
      {p && <EarlierDefinition report={report} period={p} />}
      <p>Coins you held on the first day start at that day’s price; what they cost earlier is unknown. Sold coins are counted at average cost. The return divides the total profit or loss by the opening value plus the money moved in or out, each payment for the days it was there; it is not a yearly rate. The average APR divides what you keep after costs by what the wallet was worth on an average day, times 365 and divided by the days of the period. Prices and sold coins are not in it. The second rate divides the total profit or loss, with prices and sold coins, in the same way. Over a short period prices can make it very large.</p>
      <p>History starts from the wallet valuation shown above and works backward through the available on-chain transactions. Between transactions, deposits and debts grow at the rate recorded on chain at that time. Savings tokens such as sUSDai and wstETH are valued by their on-chain exchange rate; their growth counts as yield, the rest of their price change as a price move. Bridges between your own networks are paired and count as internal moves. The native balance is checked on chain at every month start.</p>
      {(!!report.exchange || !!report.exchanges?.some(x => x.values.length && !x.readings)) && <p>Trading exchanges keep their records apart from every network. What the wallet had there at each month start comes from the exchange’s record of the account, and every transfer in and out is counted on its own. What is left is the result there. Funding, closed trades and fees come from the exchange’s lists, and open trades are the change of their result at the exchange’s own price. What the lists do not name stays in one figure. Older records are weeks apart, so an older month start can be an estimate. DeFiMon marks it with ≈ and keeps every value once it is saved.</p>}
      <OwnReadings report={full} />
      {report.coverage.priceGaps.length > 0 && <p>Prices filled from coarser data: {report.coverage.priceGaps.map(g => `${g.token} ${dayText(g.from)}–${dayText(g.to)} (${g.filledWith})`).join('; ')}.</p>}
      {report.coverage.unpricedTokens.length > 0 && <p>Tokens missing a historical price at one or more points in the replay: {report.coverage.unpricedTokens.length}.</p>}
      {report.coverage.measured && <p>Balances counted on chain at month starts: {report.coverage.measured.read}{report.coverage.measured.failed > 0 && ` (${report.coverage.measured.failed} could not be read and use the calculated figure)`}.{!!report.coverage.recoveredTransactions && ` ${report.coverage.recoveredTransactions} missing transactions were found because a balance did not add up.`}</p>}
      {!!report.coverage.gaps?.length && <p>Balances the known transactions do not explain (in Not explained yet): {report.coverage.gaps.slice(0, 5).map(g => `${g.symbol} in ${g.label}, ${monthName(g.month)}${g.usd === null ? '' : ` (${money(g.usd)})`}`).join('; ')}{report.coverage.gaps.length > 5 && ` and ${report.coverage.gaps.length - 5} more`}.</p>}
      {report.coverage.notes.map(n => <p key={n}>{n}</p>)}
    </details>
  </div>;
}

/** Two yearly rates on what the wallet was worth on an average day: what it kept after costs, and its total profit or loss with prices. */
function AprCard({ period: p, rough }: { period: PeriodStatement; rough: Parameters<typeof roughly>[0] }) {
  if (p.averageApr === null) return <KpiCard label="Average APR" value="Not shown"><small>{p.averageMoney === null ? 'This report does not say when money moved in or out' : p.averageMoney <= 0 ? 'Your own money was zero or less' : `The period is shorter than ${APR_FROM_DAYS} days`}</small></KpiCard>;
  const paid = funding(p.lines);
  return <KpiCard label="Average APR" value={pctText(p.averageApr)} className={tone(p.averageApr)}><small>{money(p.averageMoney! * p.averageApr / 100, true)} a year after costs, on average net value of {money(p.averageMoney!)}</small>
    {!!p.lines.rewards && <small>Without rewards {pctText(p.aprWithoutRewards)}</small>}{!!paid && <small>Not counting {money(paid, true)} of funding, which can turn around</small>}
    <strong className={`kpi-second ${tone(p.totalApr!)}`}>{roughly(rough, pctText(p.totalApr))}</strong><small>Total profit or loss a year, with sold coins and price changes: {roughly(rough, money(p.averageMoney! * p.totalApr! / 100, true))}</small></KpiCard>;
}

/** How the exchanges are followed that keep no record of past days. */
function OwnReadings({ report }: { report: WalletMonthsReport }) {
  const followed = ownReadings(report), others = (report.exchanges ?? []).filter(x => x.readings?.some(r => r.usd) && !followed.some(f => f.place === x.place)), list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`, keep = (n: number) => n > 1 ? 'keep' : 'keeps';
  return <>
    {!!followed.length && <p>{list(followed.map(x => chain(x.place)))} {keep(followed.length)} no record of past days that DeFiMon can use, so DeFiMon saves what the wallet has there at every rebuild. The history there begins with the first of these values: {list(followed.map(x => `${chain(x.place)} on ${dateText(x.from)}`))}. What was there earlier is not known. A month start between two rebuilds lies between their two values, and payments come from the contracts of the exchange. A gain that is larger than the money there, and that no payment and no price explains, is not called profit: it stands under “Moved where DeFiMon can’t look”.</p>}
    {!!others.length && <p>{list(others.map(x => chain(x.place)))} {keep(others.length)} no record of past days that DeFiMon can use. DeFiMon saves what the wallet has there at every rebuild, and counts only its latest value.</p>}
  </>;
}

/** The rows of a table over time: every month, or every year of a long history. */
interface TimeRow { key: string; label: string; months: MonthRow[]; columns: string[] }
function timeRows(report: WalletMonthsReport): TimeRow[] {
  const { months, columns } = report;
  if (!isLong(report)) return months.map((m, i) => ({ key: m.month, label: rowLabel(m, columns), months: [m], columns: columns.slice(i, i + 2) }));
  return yearsOf(report).map(y => { const at = months.findIndex(m => m.month.startsWith(y)), list = months.filter(m => m.month.startsWith(y)); return { key: y, label: y, months: list, columns: columns.slice(at, at + list.length + 1) }; });
}
function MonthsTable({ report, total }: { report: WalletMonthsReport; total: PeriodStatement }) {
  const { months, columns } = report, rows = timeRows(report), statement = report.statement ?? [], seen = total.totals.unseen !== 0, exchange = statement.some(m => m.totals.exchange);
  const waiting = report.questions?.months ?? {}, changed = new Set(report.questions?.changed), most = (list: MonthRow[]) => Math.max(0, ...list.map(m => waiting[m.month] ?? 0));
  const line = (label: string, t: PeriodStatement, from: string | undefined, to: string | undefined, list: MonthRow[] = []) => <tr key={label}><th scope="row">{label}{most(list) > 0 && <small className="months-sub">{waitingText(most(list))}</small>}{list.some(m => changed.has(m.month)) && <small className="months-sub">Changed by saved answers</small>}</th>
    <td className="numeric">{roughly(roughAt(report, from), money(t.opening))}</td><td className="numeric">{movedText(t.totals, t.lines, '—')}</td>{seen && <td className="numeric">{money(t.totals.unseen, true)}</td>}
    <td className="numeric">{money(t.totals.netOperating, true)}</td><td className="numeric">{pctText(t.averageApr)}</td><td className="numeric">{money(t.totals.netIncome, true)}</td>{exchange && <td className="numeric">{roughly(roughAt(report, from) ?? roughAt(report, to), money(t.totals.exchange, true))}</td>}<td className="numeric">{money(t.totals.unrealized, true)}</td>
    <td className={`numeric ${tone(t.totals.totalPnl)}`}><strong>{roughly(onExchanges(t.lines) && (roughAt(report, from) ?? roughAt(report, to)), money(t.totals.totalPnl, true))}</strong></td><td className="numeric">{roughly(t.returnPct !== null && onExchanges(t.lines) && (roughAt(report, from) ?? roughAt(report, to)), pctText(t.returnPct))}</td><td className="numeric">{roughly(t.totalApr !== null && onExchanges(t.lines) && (roughAt(report, from) ?? roughAt(report, to)), pctText(t.totalApr))}</td>
    <td className="numeric">{money(t.totals.notClassified, true)}</td><td className="numeric">{roughly(roughAt(report, to), money(t.closing))}</td></tr>;
  return <section className="history-log" aria-label={isLong(report) ? 'Years' : 'Months'}>
    <div className="section-label"><h2>{isLong(report) ? 'Years' : 'Months'}</h2><span>Net income{exchange && ' + other result on exchanges'} + price moves = total profit or loss</span></div>
    <div className="table-scroll" role="region" aria-label="Months table" tabIndex={0}><table>
      <thead><tr><th scope="col">{isLong(report) ? 'Year' : 'Month'}</th>{['Value at the start', 'Money in or out', ...(seen ? ['Where DeFiMon can’t look'] : []), 'You keep', 'APR after costs', 'Net income', ...(exchange ? ['Other result on exchanges'] : []), 'Price moves', 'Total profit or loss', 'Return', 'APR with prices', 'Not explained yet', 'Value at the end'].map(h => <th scope="col" className="numeric" key={h}>{h}</th>)}</tr></thead>
      <tbody>{rows.map(r => { const own = statement.filter(x => r.months.some(m => m.month === x.month)); return own.length > 0 && line(r.label, periodStatement(own, r.columns), r.columns[0], r.columns.at(-1), r.months); })}</tbody>
      {months.length > 1 && <tfoot>{line('Whole period', total, columns[0], columns.at(-1))}</tfoot>}
    </table></div>
    <p className="history-footnote">Both average APRs are a year, on what the wallet was worth on an average day: after costs counts what you keep, with prices counts the total profit or loss. Return is for the {isLong(report) ? 'year' : 'month'} itself{isLong(report) ? '. Choose a year above to see its months.' : ', not a yearly rate.'} Amounts not explained yet stay outside the result.{total.adjustment !== 0 && ` The last value also holds the Wallet overview adjustment of ${money(total.adjustment, true)}.`}{total.closingOnly !== 0 && ` ${money(total.closingOnly, true)} was counted for the first time, without a history (${closingOnlyPlaces(report).join(', ')}).`}</p>
  </section>;
}

function Waterfall({ period: p }: { period: PeriodStatement }) {
  const steps = [{ name: 'Start', value: p.opening, total: true }, ...(p.totals.external || !notExplained(p.lines) ? [{ name: 'Money in or out', value: p.totals.external }] : []), ...(p.totals.unseen ? [{ name: 'Where DeFiMon can’t look', value: p.totals.unseen }] : []),
    { name: 'You keep', value: p.totals.netOperating }, { name: 'Sold, swapped and closed', value: p.totals.realized }, ...(p.totals.exchange ? [{ name: 'Other result on exchanges', value: p.totals.exchange }] : []), { name: 'Price moves', value: p.totals.unrealized }, { name: 'Not explained yet', value: p.totals.notClassified },
    ...(p.adjustment ? [{ name: 'Overview adjustment', value: p.adjustment }] : []), ...(p.closingOnly ? [{ name: 'Without a history', value: p.closingOnly }] : []), ...(Math.abs(p.rounding) >= 1 ? [{ name: 'Rounding', value: p.rounding }] : []), { name: 'End', value: p.closing, total: true }];
  let run = 0; const bars = steps.map(s => { const from = s.total ? 0 : run, to = s.total ? s.value : run + s.value; run = s.total ? s.value : to; return { ...s, lo: Math.min(from, to), hi: Math.max(from, to) }; });
  const max = Math.max(1, ...bars.map(b => b.hi)), min = Math.min(0, ...bars.map(b => b.lo)), w = (v: number) => (v - min) / (max - min) * 100;
  return <section className="history-chart" aria-label="What moved Net value">
    <div className="section-label"><h2>What moved Net value</h2><span>Net value at the start, each cause, Net value at the end</span></div>
    <div className="months-waterfall">{bars.map(b => <div key={b.name} className="months-bar"><span>{b.name}</span><div className="months-track"><i className={b.total ? 'total' : b.value >= 0 ? 'up' : 'down'} style={{ left: `${w(b.lo)}%`, width: `${Math.max(0.4, w(b.hi) - w(b.lo))}%` }} /></div><strong className={b.total ? '' : tone(b.value)}>{money(b.value, !b.total)}</strong></div>)}</div>
  </section>;
}

/** What the rates of the first day promised, against what the positions earned from rates. */
function ExpectedEarned({ report }: { report: WalletMonthsReport }) {
  const rows = timeRows(report), sum = (list: MonthRow[], f: (m: MonthRow) => number) => list.reduce((s, m) => s + cents(f(m)), 0) / 100;
  const earnedIn = (list: MonthRow[]) => sum(list, m => m.earnedFromRates), expectedIn = (list: MonthRow[]) => list.length && list.every(m => m.expected !== null) ? sum(list, m => m.expected!) : null;
  const line = (label: string, e: number | null, v: number) => <tr key={label}><th scope="row">{label}</th><td className="numeric">{money(e, true)}</td><td className="numeric">{money(v, true)}</td><td className="numeric">{e === null ? '—' : money(v - e, true)}</td></tr>;
  return <section className="history-log" aria-label="Expected and earned, by month">
    <div className="section-label"><h2>Expected and earned from rates</h2><span>Deposit interest and savings yield, less loan interest</span></div>
    <div className="table-scroll" role="region" aria-label="Expected and earned table" tabIndex={0}><table>
      <thead><tr><th scope="col">{isLong(report) ? 'Year' : 'Month'}</th>{['Expected on the 1st', 'Earned', 'Difference'].map(h => <th key={h} scope="col" className="numeric">{h}</th>)}</tr></thead>
      <tbody>{rows.map(r => line(r.label, expectedIn(r.months), earnedIn(r.months)))}</tbody>
      {rows.length > 1 && <tfoot>{line('Whole period', expectedIn(report.months), earnedIn(report.months))}</tfoot>}
    </table></div>
    <p className="history-footnote">Expected takes the balances and rates of the month’s first day and assumes nothing changes. Rewards, fixed yield, pools and prices are not in it.</p>
  </section>;
}

function PositionRates({ report }: { report: WalletMonthsReport }) {
  const byMonth = new Map<string, WalletMonthsReport['positionRates']>();
  for (const r of report.positionRates) { if (r.suppliedUsd < 1 && r.borrowedUsd < 1) continue; const l = byMonth.get(r.month) ?? []; l.push(r); byMonth.set(r.month, l); }
  const csv = () => {
    const lines = [['Month', 'Network', 'Position', 'Supplied (avg) USD', 'Supply APR %', 'Rewards APR %', 'Borrowed (avg) USD', 'Borrow APR %', 'Margin %', 'Net APR %', 'Net USD'].join(',')];
    for (const r of report.positionRates) lines.push([r.month, r.network, `"${r.label}"`, r.suppliedUsd, r.supplyApr ?? '', r.rewardsApr ?? '', r.borrowedUsd, r.borrowApr ?? '', r.margin ?? '', r.netApr ?? '', r.netUsd].join(','));
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([lines.join('\n')], { type: 'text/csv' })); a.download = `${report.address}-rates-by-position.csv`; a.click(); URL.revokeObjectURL(a.href);
  };
  return <section className="history-log" aria-label="Rates by position, each month">
    <div className="section-label"><h2>Rates by position, each month</h2><button type="button" className="secondary" onClick={csv}>Download CSV</button></div>
    <p className="history-footnote">These estimates cover positions averaging at least ${parameters.manifest.ratesFromUsd.toLocaleString('en-US')} supplied or borrowed. They exclude wallet-only yield, execution, gas and market movement. Campaign APR can differ from rewards actually recorded in P&L. Balances are averages over the days of the month. Margin = supply APR + rewards APR − borrow APR. Net APR = what the position earned after borrowing costs, divided by its own money (supplied − borrowed). Savings tokens earn through their on-chain exchange rate; BTC and governance-token collateral earn 0%. “—” for rewards means no campaign rate is recorded: rewards claimed still count under Rewards above.</p>
    {isLong(report) ? <p className="notice">Choose a year above to see its rates. The file holds every month.</p> : <div className="table-scroll" role="region" aria-label="Rates by position table" tabIndex={0}><table className="months-rates">
      <thead><tr><th scope="col">Position</th><th scope="col" className="numeric">Supplied (avg) · asset APR</th><th scope="col" className="numeric">Supply APR</th><th scope="col" className="numeric">Rewards APR</th><th scope="col" className="numeric">Borrowed (avg) · asset APR</th><th scope="col" className="numeric">Borrow APR</th><th scope="col" className="numeric">Margin</th><th scope="col" className="numeric">Net APR on own money</th><th scope="col" className="numeric">Estimated net for the month</th></tr></thead>
      {[...byMonth].map(([month, rows]) => <tbody key={month}>
        <tr className="months-group"><th scope="rowgroup" colSpan={9}>{monthName(month, true)}</th></tr>
        {rows.map(r => {
          const sup = r.assets.filter(a => a.side === 'supply' && a.usd >= 1), bor = r.assets.filter(a => a.side === 'borrow' && a.usd >= 1);
          const smart = r.kind === 'smart-vault' || r.kind === 'lp';
          return <tr key={r.location}>
            <th scope="row">{r.label}<small className="months-sub">{chain(r.network)}{r.kind === 'smart-vault' ? ' · smart (DEX) vault' : r.kind === 'lp' ? ' · liquidity position' : ''}</small></th>
            <td className="numeric">{money(r.suppliedUsd)}<small className="months-sub">{smart ? sup.map(a => a.symbol).join(' + ') : sup.map(a => `${a.symbol} ${a.apr.toFixed(2)}%`).join(', ')}</small></td>
            {smart ? <td colSpan={7}>Earns trading fees and rewards, not a lending rate. Its return shows in the months above.</td> : <>
              <td className="numeric">{pctText(r.supplyApr, false)}</td><td className="numeric">{pctText(r.rewardsApr, false)}</td>
              <td className="numeric">{r.borrowedUsd >= 1 ? money(r.borrowedUsd) : '—'}<small className="months-sub">{bor.map(a => `${a.symbol} ${a.apr.toFixed(2)}%`).join(', ')}</small></td>
              <td className="numeric">{r.borrowedUsd >= 1 ? pctText(r.borrowApr, false) : '—'}</td><td className={`numeric ${tone(r.margin)}`}>{r.borrowedUsd >= 1 ? pctText(r.margin) : '—'}{r.excludingRewards && r.borrowedUsd >= 1 && <small className="months-sub">{pctText(r.excludingRewards.margin)} excl. rewards</small>}</td>
              <td className={`numeric ${tone(r.netApr)}`}>{pctText(r.netApr)}<small className="months-sub">on {money(r.suppliedUsd - r.borrowedUsd)}</small>{r.excludingRewards && <small className="months-sub">{pctText(r.excludingRewards.netApr)} excl. rewards</small>}</td>
              <td className={`numeric ${tone(r.netUsd)}`}>{money(r.netUsd, true)}{r.excludingRewards && <small className="months-sub">{money(r.excludingRewards.netUsd, true)} excl. rewards</small>}</td></>}
          </tr>;
        })}
      </tbody>)}
    </table></div>}
  </section>;
}

function ByNetwork({ report: full }: { report: WalletMonthsReport }) {
  const report = yearColumns(full), dayText = dayFormat(full.columns);
  const totals = report.columns.map((_, i) => report.netValueByChain.reduce((s, c) => s + (c.values[i] ?? 0), 0));
  return <section className="history-log" aria-label="Net value by network">
    <div className="section-label"><h2>Net value by network</h2><span>Monthly openings include transfers in transit on the sending network. The final check uses available Overview balances.</span></div>
    <div className="table-scroll" role="region" aria-label="Net value by network table" tabIndex={0}><table className="months-dates">
      <thead><tr><th scope="col">Network</th>{report.columns.map((c, i) => <th key={c} scope="col" className="numeric">{c === report.anchor.savedAt ? `${dayText(c)} (latest check)` : dayText(c)}</th>)}</tr></thead>
      <tbody>{report.netValueByChain.map(c => <tr key={c.network}><th scope="row">{chain(c.network)}</th>{c.values.map((v, i) => { const rough = roughAt(report, report.columns[i], c.network); return <td key={i} className="numeric">{roughly(rough, networkValue(report,c.network,i,v))}{rough && <small className="months-sub">{money(rough.lowUsd)} to {money(rough.highUsd)}</small>}</td>; })}</tr>)}</tbody>
      <tfoot><tr><th scope="row">Whole wallet</th>{totals.map((v, i) => <td key={i} className="numeric">{roughly(roughAt(report, report.columns[i]), money(v))}</td>)}</tr></tfoot>
    </table></div>
  </section>;
}

function Holdings({ report: full }: { report: WalletMonthsReport }) {
  const report = useMemo(() => yearColumns(full), [full]), dayText = dayFormat(full.columns);
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const out = new Map<HistoryPlace, Map<string, WalletMonthsReport['holdings']>>();
    for (const h of report.holdings) {
      if (!h.amounts.some(a => a !== null && Math.abs(a) > 1e-9)) continue;
      const net = out.get(h.network) ?? new Map(); const list = net.get(h.label) ?? []; list.push(h); net.set(h.label, list); out.set(h.network, net);
    }
    for (const c of report.netValueByChain) {
      if (!out.has(c.network) && c.values.some(v => cents(v) !== 0)) out.set(c.network,new Map());
    }
    return out;
  }, [report]);
  return <section className="history-log" aria-label={`Wallet rebuilt at each ${isLong(full) ? 'year' : 'month'} start`}>
    <div className="section-label"><h2>Wallet rebuilt at each {isLong(full) ? 'year' : 'month'} start</h2><span>Each cell: USD value and token amount · debt is negative</span></div>
    <div className="table-scroll" role="region" aria-label="Wallet rebuilt table" tabIndex={0}><table className="months-holdings">
      <thead><tr><th scope="col">Network · position · token</th>{report.columns.map((c, i) => <th key={c} scope="col" className="numeric">{c === report.anchor.savedAt ? `${dayText(c)} (latest)` : dayText(c)}</th>)}</tr></thead>
      {[...groups].map(([network, positions]) => {
        const values = report.netValueByChain.find(c => c.network === network), other = values?.other ?? [];
        const residuals = report.columns.map((_,i) => {
          let balance = cents(values?.values[i] ?? 0) - cents(other[i] ?? 0);
          for (const rows of positions.values()) for (const r of rows) balance -= cents(r.usd[i] ?? 0);
          return balance/100;
        });
        // A small network shows its coins at once, a long list opens by position.
        const few = positions.size <= 3 && [...positions.values()].flat().length <= 12;
        return <tbody key={network}>
          <tr className="months-group"><th scope="rowgroup">{chain(network)}</th>{(values?.values ?? []).map((v, i) => <td key={i} className="numeric"><strong>{roughly(roughAt(report, report.columns[i], network), networkValue(report,network,i,v))}</strong></td>)}</tr>
          {[...positions].map(([label, rows]) => {
            const id = `${network}|${label}`, shown = open === id || few;
            const posUsd = report.columns.map((_, i) => rows.reduce((s, r) => s + (r.usd[i] ?? 0), 0));
            return [<tr key={id} className="months-position"><th scope="row"><button type="button" className="link-button" aria-expanded={shown} onClick={() => setOpen(o => o === id ? null : id)}>{label}</button></th>{posUsd.map((v, i) => <td key={i} className="numeric">{!cents(v) ? '—' : money(v)}</td>)}</tr>,
              ...(shown ? rows.map(r => <tr key={`${id}|${r.token}`} className="months-token"><th scope="row">{r.symbol}</th>{r.amounts.map((a, i) => <td key={i} className="numeric">{a === null || Math.abs(a) < 1e-9 ? '—' : <>{money(r.usd[i])}<small className="months-sub">{amountText(a)} {r.symbol}</small></>}</td>)}</tr>) : [])];
          })}
          {other.some(v => cents(v) !== 0) && <tr className="months-position"><th scope="row">Other<small className="months-sub">money in transit</small></th>{other.map((v, i) => <td key={i} className="numeric">{!cents(v) ? '—' : money(v)}</td>)}</tr>}
          {residuals.some(v => v !== 0) && <tr><th scope="row">Rounding and unlisted holdings</th>
            {residuals.map((v,i) => <td key={i} className="numeric">{money(v,true)}</td>)}</tr>}
        </tbody>;
      })}
      <tfoot><tr><th scope="row">Whole wallet</th>{report.columns.map((_, i) => <td key={i} className="numeric">{money(report.netValueByChain.reduce((s, c) => s + (c.values[i] ?? 0), 0))}</td>)}</tr></tfoot>
    </table></div>
    <p className="history-footnote">Individual holdings round independently to cents. Network totals equal Net value by network; the whole-wallet row equals the Months table. Tokens without a price at that time show their amount and “Unavailable”.</p>
  </section>;
}

const explorer = placeExplorer;
const PROTOCOL_GROUPS: { status: ProtocolUseRow['status']; title: string }[] = [
  { status: 'unsupported', title: 'Not supported by DeFiMon' },
  { status: 'overview', title: 'Shown in Wallet overview, not yet in this history' },
  { status: 'route', title: 'Swap and bridge routes · nothing stays there, counted as swaps or bridges' },
];
function ProtocolGroup({ title, rows, dayText }: { title: string; rows: ProtocolUseRow[]; dayText: (iso: string) => string }) {
  const { shown, more } = useFirstRows(rows, 8);
  return rows.length ? <tbody>
    <tr className="months-group"><th scope="rowgroup" colSpan={8}>{title} ({rows.length})</th></tr>
    {shown.map(p => <tr key={p.protocol}>
      <th scope="row">{p.protocol}</th><td>{p.kind}</td><td>{p.networks.map(chain).join(', ')}</td><td className="numeric">{p.transactions.toLocaleString('en-US')}</td>
      <td className="numeric">{money(p.sentUsd)}</td><td className="numeric">{money(p.receivedUsd)}{p.unpricedFlows > 0 && <small className="months-sub">+{p.unpricedFlows} unpriced</small>}</td>
      <td>{dayText(p.lastTime)}</td>
      <td>{p.contracts.slice(0, 3).map(c => { const base = explorer(c.network), text = `${c.name ?? `${c.address.slice(0, 6)}…${c.address.slice(-4)}`}${p.networks.length > 1 ? ` (${chain(c.network)})` : ''}`; return <div key={`${c.network}:${c.address}`}>{base ? <a href={`${base}/address/${c.address}`} target="_blank" rel="noreferrer">{text}</a> : text}</div>; })}{p.contracts.length > 3 && <small className="months-sub">and {p.contracts.length - 3} more</small>}</td>
    </tr>)}
    {more}
  </tbody> : null;
}
/**
 * Protocols this wallet used in the rebuilt period that DeFiMon does not support (or reads only in Wallet overview),
 * found from its transactions: each contract it dealt with, named from its verified source or token symbol.
 */
function ProtocolsUsed({ report }: { report: WalletMonthsReport }) {
  const dayText = dayFormat(report.columns);
  const list = report.protocols;
  const shown = (list ?? []).filter(p => p.status !== 'rebuilt' && p.status !== 'infrastructure');
  const rebuilt = (list ?? []).filter(p => p.status === 'rebuilt').map(p => p.protocol);
  return <section className="history-log" aria-label="Protocols DeFiMon does not support">
    <div className="section-label"><h2>Protocols DeFiMon does not support</h2><span>Found in this wallet's transactions since {dayText(report.from)} · money sent and received valued at the time</span></div>
    {!list ? <p className="history-footnote">This list appears after the next daily rebuild.</p>
      : !shown.length ? <p className="history-footnote">Every protocol this wallet used in the period is supported{rebuilt.length ? `: ${rebuilt.join(', ')}` : ''}.</p>
      : <>
        <div className="table-scroll" role="region" aria-label="Protocols table" tabIndex={0}><table className="months-protocols">
          <thead><tr><th scope="col">Protocol</th><th scope="col">Type</th><th scope="col">Networks</th><th scope="col" className="numeric">Transactions</th><th scope="col" className="numeric">Sent to it</th><th scope="col" className="numeric">Received from it</th><th scope="col">Last used</th><th scope="col">Contracts</th></tr></thead>
          {PROTOCOL_GROUPS.map(g => <ProtocolGroup key={g.status} title={g.title} rows={shown.filter(p => p.status === g.status)} dayText={dayText} />)}
        </table></div>
        <p className="history-footnote">Positions in these protocols are not replayed. Money sent to a contract DeFiMon does not know is listed under “Where DeFiMon can’t look”, unless a token you hold stands for the position. {rebuilt.length ? `Also used and fully rebuilt: ${rebuilt.join(', ')}.` : ''}</p>
      </>}
  </section>;
}
type Recent = { since: string; checkedAt: string; rows: LedgerFileRow[]; failedNetworks: NetworkId[]; failures?: { network: NetworkId; reason: string }[] };
/**
 * Transactions made after the daily rebuild, read on chain when the wallet is opened here (GET /recent). They are
 * listed, valued at current prices, and join the month figures at the next daily rebuild.
 */
function RecentTransactions({ report }: { report: WalletMonthsReport }) {
  const [state, setState] = useState<{ address: string; recent?: Recent; error?: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [showSpam, setShowSpam] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    walletFetch(report.address, `/api/wallet-history/${report.address}/recent`, { signal: controller.signal, cache: 'no-store' })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok || !Array.isArray(body?.rows)) throw new Error(body?.error || 'New transactions could not be read right now.'); setState({ address: report.address, recent: body as Recent }); })
      .catch(e => { if (!controller.signal.aborted) setState({ address: report.address, error: e instanceof Error ? e.message : 'New transactions could not be read right now.' }); });
    return () => controller.abort();
  }, [report.address, retry]);
  const since = new Date(report.to).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const rows = state?.recent?.rows ?? [], spam = rows.filter(r => r.category === 'Spam').length, shown = rows.filter(r => showSpam || r.category !== 'Spam');
  return <section className="history-log" aria-label="Since the last daily rebuild">
    <div className="section-label"><h2>Since the last daily rebuild</h2><span>after {since} GMT · not yet in the month figures</span></div>
    {!state || state.address !== report.address ? <div className="loading" role="status"><span className="spinner" />Reading new transactions on {report.networks.filter(isNetworkId).map(chain).join(', ')}… this can take a minute or two.</div>
      : state.error ? <div><p className="error" role="alert">{state.error}</p><button type="button" className="secondary" onClick={() => setRetry(n => n + 1)}>Try again</button></div>
      : <>
        {state.recent!.failedNetworks.length > 0 && <p className="error" role="alert">Could not read {state.recent!.failedNetworks.map(chain).join(', ')} right now; transactions there are not listed.{(state.recent!.failures ?? []).map(f => <small key={f.network} className="months-sub">{chain(f.network)}: {f.reason}</small>)}</p>}
        <p className="history-footnote">{(rows.length - spam).toLocaleString('en-US')} new transaction{rows.length - spam === 1 ? '' : 's'}{spam ? ` and ${spam} spam` : ''}, read {new Date(state.recent!.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} GMT. Values use current prices.{spam > 0 && <> <button type="button" className="link-button" aria-expanded={showSpam} onClick={() => setShowSpam(v => !v)}>{showSpam ? 'Hide spam' : 'Show spam'}</button></>}</p>
        {shown.length > 0 && <div className="table-scroll" role="region" aria-label="New transactions table" tabIndex={0}><table className="months-tx">
          <TxHead />
          <tbody>{shown.map(r => <TxRow key={`${r.network}:${r.hash}`} r={r} />)}</tbody>
        </table></div>}
      </>}
  </section>;
}
/** "2026-12" → "December 2026" (UTC month, as in the Time column). */
function monthLabel(ym: string) {
  if (/^\d{4}$/.test(ym)) return ym;
  return new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function Transactions({ report, month, setMonth, ledger }: { report: WalletMonthsReport; month: string; setMonth: (m:string) => void; ledger: Ledger }) {
  const { rows, error, loading, open } = ledger;
  const [category, setCategory] = useState('all');
  const [network, setNetwork] = useState('all');
  useEffect(() => { setLimit(100); }, [month]);
  const [limit, setLimit] = useState(100);
  const selectedRows = rows?.filter(r => (month === 'all' || r.time.startsWith(month)) && r.category !== 'Spam');
  const counts = selectedRows?.reduce<Record<string,number>>((by, r) => {
    by[r.category] = (by[r.category] ?? 0) + 1;
    return by;
  }, {});
  const cats = Object.entries(report.transactions.byCategory).sort((a, b) => b[1] - a[1]);
  // Spam transactions are kept in the ledger file with their reason, but listed only when chosen.
  // Months come from the transactions themselves (UTC calendar month of each row), newest first.
  const months = report.months.map(m => m.month).reverse();
  const filtered = (rows ?? []).filter(r => (category === 'all' ? r.category !== 'Spam' : r.category === category) && (network === 'all' || r.network === network) && (month === 'all' || r.time.startsWith(month)));
  return <section className="history-log" aria-label="Transactions">
    <div className="section-label"><h2>Transactions</h2><span>{counts ? `${selectedRows!.length.toLocaleString('en-US')} transactions · ${Object.entries(counts).map(([c,n]) => c+' '+n).join(' · ')}` : month === 'all' ? `${report.transactions.total.toLocaleString('en-US')} transactions` : monthLabel(month)}</span></div>
    {!rows ? <div>{error && <p className="error" role="alert">{error}</p>}<button type="button" className="secondary" disabled={loading} onClick={open}>{loading ? 'Loading transactions…' : 'Show transactions'}</button></div> : <>
      <div className="months-filters">
        <label>Type <select value={category} onChange={e => { setCategory(e.target.value); setLimit(100); }}><option value="all">All</option>{cats.map(([c]) => <option key={c} value={c}>{c}</option>)}{report.transactions.spamRemoved > 0 && <option value="Spam">Spam ({report.transactions.spamRemoved})</option>}</select></label>
        <label>Network <select value={network} onChange={e => { setNetwork(e.target.value); setLimit(100); }}><option value="all">All</option>{report.networks.map(n => <option key={n} value={n}>{chain(n)}</option>)}</select></label>
        <label>{isLong(report) ? 'Year or month' : 'Report month'} <select value={month} onChange={e => { setMonth(e.target.value); setLimit(100); }}><option value="all">All</option>{isLong(report) && yearsOf(report).reverse().map(y => <option key={y} value={y}>{y}</option>)}{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>
        <span>{filtered.length.toLocaleString('en-US')} shown, newest first</span>
      </div>
      <div className="table-scroll" role="region" aria-label="Transactions table" tabIndex={0}><table className="months-tx">
        <TxHead />
        <tbody>{filtered.slice(0, limit).map(r => <TxRow key={`${r.network}:${r.hash}`} r={r} />)}</tbody>
      </table></div>
      {filtered.length > limit && <button type="button" className="secondary" onClick={() => setLimit(l => l + 200)}>Show more</button>}
    </>}
  </section>;
}
