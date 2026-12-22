import { cents, incomeParts, periodTotals, selectPeriod } from './history-period';
import { HistoryPnl, pnlMoney } from './HistoryPnl';
import { useEffect, useMemo, useState } from 'react';
import { apiUrl } from './api';
import { KpiCard } from './components/institutional/PortfolioSummary';
import { networkExplorers, networkNames } from './networks';
import { parseWalletMonths, type LedgerFileRow, type MonthRow, type ProtocolUseRow, type WalletMonthsReport } from './wallet-months';
import type { NetworkId } from './types';

/**
 * History → Months: the wallet rebuilt from its own transactions (server/tx-history, docs/wallet-history-months.md).
 * Sections follow the approved design: coverage, whole-period cards, what moved Net value, months, expected vs
 * earned, rates by position, Net value by network, the wallet rebuilt at each month start, transactions, method.
 */
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const money = (n: number | null | undefined, signed = false) => {
  if (n === null || n === undefined) return 'Unavailable';
  const text = currency.format(Math.abs(cents(n) / 100));
  return cents(n) < 0 ? `−${text}` : signed && cents(n) > 0 ? `+${text}` : text;
};
const pctText = (n: number | null | undefined, signed = true) => n === null || n === undefined ? '—' : `${n < 0 ? '−' : signed && cents(n) > 0 ? '+' : ''}${Math.abs(n).toFixed(2)}%`;
const tone = (n: number | null | undefined) => !n ? '' : n > 0 ? 'positive' : 'negative';
const monthName = (m: string, long = false) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' });
const dayText = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const amountText = (n: number | null) => n === null ? '—' : Math.abs(n) > 0 && Math.abs(n) < 0.0001 ? '<0.0001' : n.toLocaleString('en-US', { maximumFractionDigits: Math.abs(n) >= 100 ? 2 : 4 });
const chain = (n: NetworkId) => networkNames[n] ?? n;
const rowLabel = (m: MonthRow, columns: string[]) => m.partial ? `1–${new Date(columns.at(-1)!).getUTCDate()} ${monthName(m.month)}` : monthName(m.month);

type Load = { address: string; report: WalletMonthsReport | null } | { address: string; error: string };

export function WalletMonths({ address, enabled = true }: { address: string; enabled?: boolean }) {
  const [load, setLoad] = useState<Load | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setLoad(null);
    fetch(apiUrl(`/api/wallet-history/${address}/months`), { signal: controller.signal, cache: 'no-store' })
      .then(async r => { if (r.status === 404) return null; const body = await r.json().catch(() => null); if (!r.ok) throw new Error(body?.error || 'Rebuilt history could not be read right now.'); return parseWalletMonths(body); })
      .then(report => setLoad({ address, report }))
      .catch(error => { if (!controller.signal.aborted) setLoad({ address, error: error instanceof Error ? error.message : 'Rebuilt history could not be read right now.' }); });
    return () => controller.abort();
  }, [address, retry]);
  if (!load || load.address !== address) return <div className="loading" role="status"><span className="spinner" />Loading the rebuilt months…</div>;
  if ('error' in load) return <><p className="error" role="alert">{load.error}</p><button type="button" className="secondary" onClick={() => setRetry(n => n + 1)}>Try again</button></>;
  if (!load.report) return <p className="notice">{enabled ? 'This wallet has not been rebuilt from its transactions yet. The months appear here when the first rebuild finishes (it starts at once where possible, otherwise at the next daily run, about 01:17 GMT).' : 'This wallet has not been rebuilt from its transactions yet. Press “Add one more month” above to start collecting its history.'}</p>;
  return <MonthsReport key={address} report={load.report} />;
}

const utcTime = (stamp: string) => !Number.isFinite(Date.parse(stamp)) ? 'Time unavailable' : new Date(stamp).toISOString().slice(0,19).replace('T',' ') + ' UTC';
function networkValue(report: WalletMonthsReport, network: NetworkId, i: number, value: number) {
  const closing = report.columns[i] === report.anchor.savedAt;
  if (closing && report.closing?.unavailable.includes(network) && !value) return 'Unavailable';
  if (!closing && (report.closing?.closingOnly.includes(network) || report.closing?.unavailable.includes(network))) return 'Not rebuilt';
  return money(value);
}

export function MonthsReport({ report: full }: { report: WalletMonthsReport }) {
  const [selected, setSelected] = useState('all');
  const period = full.months.some(m => m.month === selected) ? selected : 'all';
  const report = useMemo(() => selectPeriod(full, period), [full, period]);
  const { months, columns } = report;
  const total = periodTotals(months), totalApr = total.apr;
  const tx = full.transactions, closing = full.closing;
  const atCheck = columns.at(-1) === full.anchor.savedAt;
  const fallback = closing?.fallback ?? full.anchor.file?.startsWith('google-drive:');
  const valuedAt = closing?.valuedAt ?? full.anchor.savedAt;
  const largestUnexplained = Math.max(0, ...full.months.map(m => Math.abs(m.unexplained)));
  return <div className="months">
    <section className="months-coverage" aria-label="Coverage">
      <div><strong>Last successful fresh valuation</strong> · {full.anchor.file === 'fresh wallet check' && !fallback ? utcTime(valuedAt) : 'Unavailable for this report'}</div>
      {fallback && <p className="notice" role="alert">{full.anchor.file?.startsWith('google-drive:') && 'Fresh wallet check failed. '}History uses an older saved snapshot valued at {utcTime(valuedAt)}. Later activity is excluded from the closing balance.</p>}
      {closing && <div><strong>Wallet Overview reconciliation</strong> · {utcTime(valuedAt)} · {closing.partial ? 'Known subtotal' : 'Net value'} {money(closing.overviewUsd)} · Difference {money(closing.differenceUsd,true)}
        <p>Historical prices and replayed balances give {money(closing.replayUsd)}. The adjustment to Wallet Overview includes pricing and coverage differences and stays outside P&amp;L. A newer wallet check can differ.</p>
        {closing.closingOnly.length > 0 && <p className="notice">Closing balances only · {closing.closingOnly.map(chain).join(', ')}. Earlier balances and activity on these networks could not be rebuilt.</p>}
        {closing.unavailable.length > 0 && <p className="notice">Network checks unavailable · {closing.unavailable.map(chain).join(', ')}. The subtotal includes only known values.</p>}
      </div>}
      {!closing && <p>Valued at {utcTime(valuedAt)}. This report predates Wallet Overview reconciliation.</p>}
      <div><strong>Whole report · Networks rebuilt</strong> {report.networks.map(n => `${chain(n)} · ${(tx.byNetwork[n] ?? 0).toLocaleString('en-US')} tx`).join(' · ')}</div>
      {report.coverage.notRebuilt.length > 0 && <div><strong>Outside transaction replay</strong> {report.coverage.notRebuilt.map(p => `${p.label} (${chain(p.network)})`).join(' · ')}</div>}
      <p>{tx.spamRemoved} spam transaction{tx.spamRemoved === 1 ? '' : 's'} removed · {report.bridges.pairs} bridge trip{report.bridges.pairs === 1 ? '' : 's'} between your own networks counted as internal moves · largest not classified amount in a month: {money(largestUnexplained)}</p>
    </section>
    <div className="history-metrics" role="group" aria-label="Report period">
      <button type="button" aria-pressed={period === 'all'} onClick={() => setSelected('all')}>Whole period</button>
      {full.months.map(m => <button key={m.month} type="button" aria-pressed={period === m.month} onClick={() => setSelected(m.month)}>{rowLabel(m,full.columns)}</button>)}
    </div>
    <div className="summary-grid institutional-kpis history-kpis">
      <KpiCard label="Closing net value" value={money(total.end)} primary><small>{utcTime(atCheck ? valuedAt : columns.at(-1)!)} · {atCheck && closing ? (closing.partial ? 'Overview known subtotal' : 'Wallet Overview') : 'Historical valuation'}</small><small className={tone(total.end - total.start)}>{money(total.end - total.start, true)} since {dayText(columns[0])}</small><small>from {money(total.start)} on {dayText(columns[0])}</small></KpiCard>
      <KpiCard label="Money in (+) / out (−)" value={money(total.flows, true)}><small>Transfers to and from other addresses. Bridges between your own networks are not counted.</small></KpiCard>
      <KpiCard label="Market price change" value={money(total.market, true)} className={tone(total.market)}><small>Price moves of what you held. Savings-token yield is not in here.</small></KpiCard>
      <KpiCard label="Net income" value={money(total.income, true)} className={tone(total.income)}><small>{totalApr === null ? '' : `≈ ${pctText(totalApr, false)} APR · `}Total P&L less market price change, including execution and pool adjustments</small></KpiCard>
    </div>
    <HistoryPnl months={months} />
    <Waterfall totals={total} />
    <section className="history-log" aria-label="Months">
      <div className="section-label"><h2>Months</h2><span>Market + net income = Total P&amp;L</span></div>
      <div className="table-scroll" role="region" aria-label="Months table" tabIndex={0}><table>
        <thead><tr><th scope="col">Month</th>{['Net value at start','External capital','Market','Net income','Net income APR','Total P&L','Not classified','Overview adjustment','Rounding / difference','Net value at end'].map(h => <th scope="col" className="numeric" key={h}>{h}</th>)}</tr></thead>
        <tbody>{months.map(m => <MonthLine key={m.month} label={rowLabel(m,columns)} totals={periodTotals([m])} />)}</tbody>
        {months.length > 1 && <tfoot><MonthLine label="Whole period" totals={total} /></tfoot>}
      </table></div>
      <p className="history-footnote">Closing value = opening value + external capital + Total P&amp;L + not classified + Overview adjustment + rounding. Net income APR annualizes net income over opening value plus half of external flows. Amounts marked “Not classified” remain outside P&amp;L.</p>
    </section>
    <ExpectedEarned report={report} />
    <PositionRates report={report} />
    <ByNetwork report={report} />
    <Holdings report={report} />
    <Transactions key={full.generatedAt} report={full} month={period} setMonth={setSelected} />
    <h2>Whole report and activity after the rebuild</h2>
    <ProtocolsUsed report={full} />
    <RecentTransactions report={full} />
    <details className="notice months-method"><summary>How this is built</summary>
      <p>History starts from the wallet valuation shown above and works backward through the available on-chain transactions. Between transactions, deposits and debts grow at the rate recorded on chain at that time. Savings tokens such as sUSDai and wstETH are valued by their on-chain exchange rate; their growth counts as yield, the rest of their price change as market. Bridges between your own networks are paired and count as internal moves. The native balance is checked on chain at every month start.</p>
      {report.coverage.priceGaps.length > 0 && <p>Prices filled from coarser data: {report.coverage.priceGaps.map(g => `${g.token} ${dayText(g.from)}–${dayText(g.to)} (${g.filledWith})`).join('; ')}.</p>}
      {report.coverage.unpricedTokens.length > 0 && <p>Tokens missing a historical price at one or more points in the replay: {report.coverage.unpricedTokens.length}.</p>}
      {report.coverage.measured && <p>Balances counted on chain at month starts: {report.coverage.measured.read}{report.coverage.measured.failed > 0 && ` (${report.coverage.measured.failed} could not be read and use the calculated figure)`}.{!!report.coverage.recoveredTransactions && ` ${report.coverage.recoveredTransactions} missing transactions were found because a balance did not add up.`}</p>}
      {!!report.coverage.gaps?.length && <p>Balances the known transactions do not explain (in Not classified): {report.coverage.gaps.slice(0, 5).map(g => `${g.symbol} in ${g.label}, ${monthName(g.month)}${g.usd === null ? '' : ` (${money(g.usd)})`}`).join('; ')}{report.coverage.gaps.length > 5 && ` and ${report.coverage.gaps.length - 5} more`}.</p>}
      {report.coverage.notes.map(n => <p key={n}>{n}</p>)}
    </details>
  </div>;
}

type Totals = ReturnType<typeof periodTotals>;
function MonthLine({label, totals: t}: {label: string; totals: Totals}) {
  return <tr><th scope="row">{label}</th>
    <td className="numeric">{money(t.start)}</td><td className="numeric">{money(t.flows,true)}</td>
    <td className="numeric">{money(t.market,true)}</td><td className="numeric">{money(t.income,true)}</td>
    <td className="numeric">{pctText(t.apr)}</td><td className={`numeric ${tone(t.pnl)}`}><strong>{money(t.pnl,true)}</strong></td>
    <td className="numeric">{money(t.unexplained,true)}</td><td className="numeric">{money(t.adjustment,true)}</td><td className="numeric">{money(t.difference,true)}</td>
    <td className="numeric">{money(t.end)}</td></tr>;
}

function Waterfall({ totals: p }: { totals: Totals }) {
  const steps = [{ name: 'Start', value: p.start, total: true }, { name: 'External capital', value: p.flows },
    { name: 'Total P&L', value: p.pnl }, { name: 'Not classified', value: p.unexplained },
    ...(p.adjustment ? [{name:'Overview adjustment',value:p.adjustment}] : []),
    ...(p.difference ? [{name:'Rounding / difference',value:p.difference}] : []), { name: 'End', value: p.end, total: true }];
  let run = 0; const bars = steps.map(s => { const from = s.total ? 0 : run, to = s.total ? s.value : run + s.value; run = s.total ? s.value : to; return { ...s, lo: Math.min(from, to), hi: Math.max(from, to) }; });
  const max = Math.max(1, ...bars.map(b => b.hi)), min = Math.min(0, ...bars.map(b => b.lo)), w = (v: number) => (v - min) / (max - min) * 100;
  return <section className="history-chart" aria-label="What moved Net value">
    <div className="section-label"><h2>What moved Net value</h2><span>Net value at the start, each cause, Net value at the end</span></div>
    <p>Market {money(p.market,true)} + net income {money(p.income,true)} = Total P&amp;L {money(p.pnl,true)}</p>
    <div className="months-waterfall">{bars.map(b => <div key={b.name} className="months-bar"><span>{b.name}</span><div className="months-track"><i className={b.total ? 'total' : b.value >= 0 ? 'up' : 'down'} style={{ left: `${w(b.lo)}%`, width: `${Math.max(0.4, w(b.hi) - w(b.lo))}%` }} /></div><strong className={b.total ? '' : tone(b.value)}>{money(b.value, !b.total)}</strong></div>)}</div>
  </section>;
}

function ExpectedEarned({ report }: { report: WalletMonthsReport }) {
  const rows = report.months, t = periodTotals(rows);
  const expected = rows.length && rows.every(m => m.expected !== null) ? t.sum(m => m.expected!) : null;
  const rates = t.sum(m => incomeParts(m).rates);
  const fields = ['rates','rewards','costs','trading','difference','income'] as const;
  return <section className="history-log" aria-label="Expected and earned, by month">
    <div className="section-label"><h2>Expected and earned, by month</h2></div>
    <p className="history-footnote">Expected uses opening balances and rates. Compare it with supply interest plus savings yield less borrow interest. Net income also includes rewards, gas, bridges, execution, liquidations and pool changes. Market movement is separate.</p>
    <div className="summary-grid institutional-kpis history-kpis">
      <KpiCard label="Expected interest and yield" value={money(expected,true)}><small>Forecast at month start</small></KpiCard>
      <KpiCard label="Actual interest and yield" value={money(rates,true)}><small>After borrowing interest</small></KpiCard>
      <KpiCard label="Interest and yield vs expected" value={money(expected === null ? null : rates - expected,true)}><small>Actual less forecast</small></KpiCard>
      <KpiCard label="Net income" value={money(t.income,true)}><small>Excludes market movement</small></KpiCard>
    </div>
    <div className="table-scroll" role="region" aria-label="Expected and earned table" tabIndex={0}><table>
      <thead><tr><th scope="col">Month</th>{['Expected','Interest and yield','Rewards',t.detailed ? 'Gas and bridges' : 'Bridges',t.detailed ? 'Execution, liquidations and pools' : 'Swaps and gas','Rounding / difference','Net income','Interest and yield vs expected'].map(h => <th key={h} scope="col" className="numeric">{h}</th>)}</tr></thead>
      <tbody>{rows.map(m => {
        const parts = incomeParts(m);
        return <tr key={m.month}><th scope="row">{rowLabel(m,report.columns)}</th><td className="numeric">{money(m.expected,true)}</td>
          {fields.map(k => <td key={k} className="numeric">{money(parts[k],true)}</td>)}
          <td className="numeric">{m.expected === null ? '—' : money(parts.rates - m.expected,true)}</td></tr>;
      })}</tbody>
      {rows.length > 1 && <tfoot><tr><th scope="row">Whole period</th><td className="numeric">{money(expected,true)}</td>
        {fields.map(k => <td key={k} className="numeric">{money(t.sum(m => incomeParts(m)[k]),true)}</td>)}
        <td className="numeric">{expected === null ? '—' : money(rates - expected,true)}</td></tr></tfoot>}
    </table></div>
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
    <p className="history-footnote">These estimates cover positions averaging at least $1,000 supplied or borrowed. They exclude wallet-only yield, execution, gas and market movement. Campaign APR can differ from rewards actually recorded in P&L. Balances are averages over the days of the month. Margin = supply APR + rewards APR − borrow APR. Net APR = what the position earned after borrowing costs, divided by its own money (supplied − borrowed). Savings tokens earn through their on-chain exchange rate; BTC and governance-token collateral earn 0%. “—” for rewards means no campaign rate is recorded: rewards claimed still count under Rewards above.</p>
    <div className="table-scroll" role="region" aria-label="Rates by position table" tabIndex={0}><table className="months-rates">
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
    </table></div>
  </section>;
}

function ByNetwork({ report }: { report: WalletMonthsReport }) {
  const totals = report.columns.map((_, i) => report.netValueByChain.reduce((s, c) => s + (c.values[i] ?? 0), 0));
  return <section className="history-log" aria-label="Net value by network">
    <div className="section-label"><h2>Net value by network</h2><span>Monthly openings include transfers in transit on the sending network. The final check uses available Overview balances.</span></div>
    <div className="table-scroll" role="region" aria-label="Net value by network table" tabIndex={0}><table className="months-dates">
      <thead><tr><th scope="col">Network</th>{report.columns.map((c, i) => <th key={c} scope="col" className="numeric">{c === report.anchor.savedAt ? `${dayText(c)} (latest check)` : dayText(c)}</th>)}</tr></thead>
      <tbody>{report.netValueByChain.map(c => <tr key={c.network}><th scope="row">{chain(c.network)}</th>{c.values.map((v, i) => <td key={i} className="numeric">{networkValue(report,c.network,i,v)}</td>)}</tr>)}</tbody>
      <tfoot><tr><th scope="row">Whole wallet</th>{totals.map((v, i) => <td key={i} className="numeric">{money(v)}</td>)}</tr></tfoot>
    </table></div>
  </section>;
}

function Holdings({ report }: { report: WalletMonthsReport }) {
  const [open, setOpen] = useState<string | null>(null);
  const groups = useMemo(() => {
    const out = new Map<NetworkId, Map<string, WalletMonthsReport['holdings']>>();
    for (const h of report.holdings) {
      if (!h.amounts.some(a => a !== null && Math.abs(a) > 1e-9)) continue;
      const net = out.get(h.network) ?? new Map(); const list = net.get(h.label) ?? []; list.push(h); net.set(h.label, list); out.set(h.network, net);
    }
    for (const c of report.netValueByChain) {
      if (!out.has(c.network) && c.values.some(v => cents(v) !== 0)) out.set(c.network,new Map());
    }
    return out;
  }, [report]);
  return <section className="history-log" aria-label="Wallet rebuilt at each month start">
    <div className="section-label"><h2>Wallet rebuilt at each month start</h2><span>Each cell: USD value and token amount · debt is negative</span></div>
    <div className="table-scroll" role="region" aria-label="Wallet rebuilt table" tabIndex={0}><table className="months-holdings">
      <thead><tr><th scope="col">Network · position · token</th>{report.columns.map((c, i) => <th key={c} scope="col" className="numeric">{c === report.anchor.savedAt ? `${dayText(c)} (latest)` : dayText(c)}</th>)}</tr></thead>
      {[...groups].map(([network, positions]) => {
        const values = report.netValueByChain.find(c => c.network === network), other = values?.other ?? [];
        const residuals = report.columns.map((_,i) => {
          let balance = cents(values?.values[i] ?? 0) - cents(other[i] ?? 0);
          for (const rows of positions.values()) for (const r of rows) balance -= cents(r.usd[i] ?? 0);
          return balance/100;
        });
        return <tbody key={network}>
          <tr className="months-group"><th scope="rowgroup">{chain(network)}</th>{(values?.values ?? []).map((v, i) => <td key={i} className="numeric"><strong>{networkValue(report,network,i,v)}</strong></td>)}</tr>
          {[...positions].map(([label, rows]) => {
            const id = `${network}|${label}`, shown = open === id || positions.size <= 3;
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

/** Colour of a transaction type label (as in the approved design): positions blue, swaps grey, rewards and money in
 * green, internal moves (bridges between own networks) purple, money out red, spam amber, gas-only and failed muted. */
function typeTone(category: string): string {
  if (category === 'Position') return 'position';
  if (category === 'Swap') return 'swap';
  if (category === 'Reward' || category === 'Transfer in') return 'in';
  if (category === 'Transfer out') return 'out';
  if (category === 'Bridge' || category.startsWith('Internal move')) return 'internal';
  if (category === 'Spam') return 'spam';
  return 'muted';
}
const explorer = (n: NetworkId) => networkExplorers[networkNames[n] as keyof typeof networkExplorers] ?? null;
const PROTOCOL_GROUPS: { status: ProtocolUseRow['status']; title: string }[] = [
  { status: 'unsupported', title: 'Not supported by DeFiMon' },
  { status: 'overview', title: 'Shown in Wallet Overview, not yet in this history' },
  { status: 'route', title: 'Swap and bridge routes · nothing stays there, counted as swaps or bridges' },
];
/**
 * Protocols this wallet used in the rebuilt period that DeFiMon does not support (or reads only in Wallet Overview),
 * found from its transactions: each contract it dealt with, named from its verified source or token symbol.
 */
function ProtocolsUsed({ report }: { report: WalletMonthsReport }) {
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
          {PROTOCOL_GROUPS.map(g => { const rows = shown.filter(p => p.status === g.status); return rows.length ? <tbody key={g.status}>
            <tr className="months-group"><th scope="rowgroup" colSpan={8}>{g.title} ({rows.length})</th></tr>
            {rows.map(p => <tr key={p.protocol}>
              <th scope="row">{p.protocol}</th><td>{p.kind}</td><td>{p.networks.map(chain).join(', ')}</td><td className="numeric">{p.transactions.toLocaleString('en-US')}</td>
              <td className="numeric">{money(p.sentUsd)}</td><td className="numeric">{money(p.receivedUsd)}{p.unpricedFlows > 0 && <small className="months-sub">+{p.unpricedFlows} unpriced</small>}</td>
              <td>{dayText(p.lastTime)}</td>
              <td>{p.contracts.slice(0, 3).map(c => { const base = explorer(c.network), text = `${c.name ?? `${c.address.slice(0, 6)}…${c.address.slice(-4)}`}${p.networks.length > 1 ? ` (${chain(c.network)})` : ''}`; return <div key={`${c.network}:${c.address}`}>{base ? <a href={`${base}/address/${c.address}`} target="_blank" rel="noreferrer">{text}</a> : text}</div>; })}{p.contracts.length > 3 && <small className="months-sub">and {p.contracts.length - 3} more</small>}</td>
            </tr>)}
          </tbody> : null; })}
        </table></div>
        <p className="history-footnote">Positions in these protocols are not replayed: money sent to them counts as money out and money back as money in, unless a token you hold stands for the position. {rebuilt.length ? `Also used and fully rebuilt: ${rebuilt.join(', ')}.` : ''}</p>
      </>}
  </section>;
}
function TxRow({ r }: { r: LedgerFileRow }) {
  return <tr><td>{r.time.slice(0, 16).replace('T', ' ')}</td><td>{chain(r.network)}</td><td><span className={`months-type ${typeTone(r.category)}`}>{r.category}</span></td><td className="numeric">{r.incomplete ? 'Incomplete' : money(r.valueUsd, true)}
    {r.realizedUsd !== undefined && <small className="months-sub">Realized {pnlMoney(r.realizedUsd)}</small>}
    {r.gasUsd !== undefined && <small className="months-sub">Gas {pnlMoney(-r.gasUsd)}</small>}</td><td>{r.description ?? r.changes}{(r.incomplete || !r.description) && r.notes && <small className="months-sub">{r.notes}</small>}{r.events && r.events.length > 0 && <details className="months-sub"><summary>{r.events.length} events{r.method ? ` · method ${r.method}` : ''}</summary><ul>{r.events.map(e => <li key={e}>{e}</li>)}</ul></details>}<small className="months-sub months-hash">{r.hash}</small></td></tr>;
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
    fetch(apiUrl(`/api/wallet-history/${report.address}/recent`), { signal: controller.signal, cache: 'no-store' })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok || !Array.isArray(body?.rows)) throw new Error(body?.error || 'New transactions could not be read right now.'); setState({ address: report.address, recent: body as Recent }); })
      .catch(e => { if (!controller.signal.aborted) setState({ address: report.address, error: e instanceof Error ? e.message : 'New transactions could not be read right now.' }); });
    return () => controller.abort();
  }, [report.address, retry]);
  const since = new Date(report.to).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const rows = state?.recent?.rows ?? [], spam = rows.filter(r => r.category === 'Spam').length, shown = rows.filter(r => showSpam || r.category !== 'Spam');
  return <section className="history-log" aria-label="Since the last daily rebuild">
    <div className="section-label"><h2>Since the last daily rebuild</h2><span>after {since} GMT · not yet in the month figures</span></div>
    {!state || state.address !== report.address ? <div className="loading" role="status"><span className="spinner" />Reading new transactions on {report.networks.map(chain).join(', ')}… this can take a minute or two.</div>
      : state.error ? <div><p className="error" role="alert">{state.error}</p><button type="button" className="secondary" onClick={() => setRetry(n => n + 1)}>Try again</button></div>
      : <>
        {state.recent!.failedNetworks.length > 0 && <p className="error" role="alert">Could not read {state.recent!.failedNetworks.map(chain).join(', ')} right now; transactions there are not listed.{(state.recent!.failures ?? []).map(f => <small key={f.network} className="months-sub">{chain(f.network)}: {f.reason}</small>)}</p>}
        <p className="history-footnote">{(rows.length - spam).toLocaleString('en-US')} new transaction{rows.length - spam === 1 ? '' : 's'}{spam ? ` and ${spam} spam` : ''}, read {new Date(state.recent!.checkedAt).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} GMT. Values use current prices.{spam > 0 && <> <button type="button" className="link-button" aria-expanded={showSpam} onClick={() => setShowSpam(v => !v)}>{showSpam ? 'Hide spam' : 'Show spam'}</button></>}</p>
        {shown.length > 0 && <div className="table-scroll" role="region" aria-label="New transactions table" tabIndex={0}><table className="months-tx">
          <thead><tr><th scope="col">Time (UTC)</th><th scope="col">Network</th><th scope="col">Type</th><th scope="col" className="numeric">Value</th><th scope="col">What changed</th></tr></thead>
          <tbody>{shown.map(r => <TxRow key={`${r.network}:${r.hash}`} r={r} />)}</tbody>
        </table></div>}
      </>}
  </section>;
}
/** "2026-12" → "December 2026" (UTC month, as in the Time column). */
function monthLabel(ym: string) {
  return new Date(`${ym}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}
function Transactions({ report, month, setMonth }: { report: WalletMonthsReport; month: string; setMonth: (m:string) => void }) {
  const [rows, setRows] = useState<LedgerFileRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [category, setCategory] = useState('all');
  const [network, setNetwork] = useState('all');
  useEffect(() => { setLimit(100); }, [month]);
  const [limit, setLimit] = useState(100);
  const open = () => {
    setLoading(true); setError(null);
    fetch(apiUrl(`/api/wallet-history/${report.address}/ledger`), { cache: 'no-store' })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok || !Array.isArray(body?.rows)) throw new Error(body?.error || 'Transactions could not be read right now.'); setRows(body.rows as LedgerFileRow[]); })
      .catch(e => setError(e instanceof Error ? e.message : 'Transactions could not be read right now.'))
      .finally(() => setLoading(false));
  };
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
        <label>Report month <select value={month} onChange={e => { setMonth(e.target.value); setLimit(100); }}><option value="all">All</option>{months.map(m => <option key={m} value={m}>{monthLabel(m)}</option>)}</select></label>
        <span>{filtered.length.toLocaleString('en-US')} shown, newest first</span>
      </div>
      <div className="table-scroll" role="region" aria-label="Transactions table" tabIndex={0}><table className="months-tx">
        <thead><tr><th scope="col">Time (UTC)</th><th scope="col">Network</th><th scope="col">Type</th><th scope="col" className="numeric">Value</th><th scope="col">What changed</th></tr></thead>
        <tbody>{filtered.slice(0, limit).map(r => <TxRow key={`${r.network}:${r.hash}`} r={r} />)}</tbody>
      </table></div>
      {filtered.length > limit && <button type="button" className="secondary" onClick={() => setLimit(l => l + 200)}>Show more</button>}
    </>}
  </section>;
}
