import { useEffect, useMemo, useState } from 'react';
import { apiUrl } from './api';
import { KpiCard } from './components/institutional/PortfolioSummary';
import { usd } from './components/institutional/position-rows';
import { chartPoints, extraIssues, metricChange, standingIssues, parseHistorySummary, pointsInRange, type HistoryMetric, type HistoryPoint } from './history-summary';
import type { HistorySchedule, WalletSnapshotReason } from './history-schedule';
import { WalletMonths } from './WalletMonths';
import './styles/history.css';

type Range = '24h' | '7d' | '30d' | 'all';
const ranges: { id: Range; label: string; hours: number | null; text: string }[] = [
  { id: '24h', label: '24H', hours: 24, text: 'last 24 hours' },
  { id: '7d', label: '7D', hours: 168, text: 'last 7 days' },
  { id: '30d', label: '30D', hours: 720, text: 'last 30 days' },
  { id: 'all', label: 'All', hours: null, text: 'all saved history' },
];
type ChartMetric = 'netValueUsd' | 'monthlyNplUsd' | 'apr' | 'balances' | 'lowestHealthFactor';
const metrics: { id: ChartMetric; label: string; note: string }[] = [
  { id: 'netValueUsd', label: 'Net value', note: 'Net value at each save, calculated exactly as on Wallet Overview: priced supplied − priced borrowed + wallet tokens + Uniswap + Merkl rewards.' },
  { id: 'monthlyNplUsd', label: 'Monthly NPL', note: 'Monthly NPL as estimated at each save, from that moment’s balances, rates and prices.' },
  { id: 'apr', label: 'Portfolio APR', note: 'Portfolio APR = Monthly NPL × 12 ÷ Net value, at each save.' },
  { id: 'balances', label: 'Supplied & borrowed', note: 'Total priced supplied and borrowed in lending positions at each save.' },
  { id: 'lowestHealthFactor', label: 'Lowest health factor', note: 'The lowest numeric health factor among borrowing positions at each save. Liquidation can start at 1.0. Fluid and Curve LLAMMA positions use their own risk measures and are not included.' },
];
const reasonNames: Record<WalletSnapshotReason, string> = { scheduled: 'Scheduled', manual: 'Check or Refresh', enabled: 'Saving turned on', disabled: 'Saving turned off' };
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const hour = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const pct = (n: number | null) => n === null ? 'Unavailable' : `${(n * 100).toFixed(2)}%`;
const hf4 = (n: number | null) => n === null ? '—' : n.toFixed(4);
const compact = (n: number) => { const a = Math.abs(n), s = n < 0 ? '−' : ''; return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(2)}M` : a >= 1e3 ? `${s}$${(a / 1e3).toFixed(1)}K` : `${s}$${a.toFixed(0)}`; };
const signed = (n: number | null, f: (v: number) => string) => n === null ? null : `${n >= 0 ? '+' : '−'}${f(Math.abs(n))}`;
const tone = (n: number | null) => n === null || n === 0 ? '' : n > 0 ? 'positive' : 'negative';

type Load = { address: string; points: HistoryPoint[] } | { address: string; error: string };

type HistoryProps = { address: string | null; demo: boolean; loading: boolean; schedule: HistorySchedule | null | undefined; onOpenAlerts: () => void };
/** History has two views: Snapshots (saved checks) and Months (rebuilt from transactions, WalletMonths.tsx). */
export function History(props: HistoryProps) {
  const [view, setView] = useState<'snapshots' | 'months'>('snapshots');
  const canRebuild = !!props.address && !props.demo;
  return <>
    {canRebuild && <div className="history-ranges history-views" role="group" aria-label="History view"><button type="button" aria-pressed={view === 'snapshots'} onClick={() => setView('snapshots')}>Snapshots</button><button type="button" aria-pressed={view === 'months'} onClick={() => setView('months')}>Months</button></div>}
    {canRebuild && view === 'months' ? <section aria-label="History months" className="history"><p className="recommendations-intro">Month by month, rebuilt by reading every transaction backward from the latest saved check. Covers the last 3 months from the 1st.</p><WalletMonths address={props.address!} /></section> : <SnapshotHistory {...props} />}
  </>;
}

function SnapshotHistory({ address, demo, loading, schedule, onOpenAlerts }: HistoryProps) {
  const [load, setLoad] = useState<Load | null>(null);
  const [range, setRange] = useState<Range>('7d');
  const [metric, setMetric] = useState<ChartMetric>('netValueUsd');
  const [showAll, setShowAll] = useState(false);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!address || demo) return;
    const controller = new AbortController();
    setLoad(null);
    fetch(apiUrl(`/api/wallet-history/${address}/summary`), { signal: controller.signal, cache: 'no-store' })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok) throw new Error(body?.error || 'Saved history could not be read right now.'); return parseHistorySummary(body?.updatedAt === null ? { ...body, updatedAt: '' } : body); })
      .then(summary => setLoad({ address, points: summary.points }))
      .catch(error => { if (!controller.signal.aborted) setLoad({ address, error: error instanceof Error ? error.message : 'Saved history could not be read right now.' }); });
    return () => controller.abort();
  }, [address, demo, retry]);

  const all = load && load.address === address && 'points' in load ? load.points : null;
  const selected = ranges.find(r => r.id === range)!;
  const points = useMemo(() => {
    if (!all?.length) return [];
    const latest = Date.parse(all.at(-1)!.savedAt);
    return pointsInRange(all, selected.hours === null ? null : latest - selected.hours * 3_600_000);
  }, [all, selected.hours]);

  const intro = <p className="recommendations-intro">How this wallet’s Net value, income and risk changed across its saved snapshots. Each point is one saved wallet check, calculated the same way as Wallet Overview.</p>;
  if (demo) return <section aria-label="History">{intro}<p className="notice">History is shown for real wallets with saved history. The illustrative example has none.</p></section>;
  if (!address) return <section aria-label="History">{intro}<p className="notice">{loading ? 'Checking the wallet…' : 'Check a wallet to see its saved history.'}</p></section>;
  if (!load || load.address !== address) return <section aria-label="History">{intro}<div className="loading" role="status"><span className="spinner" />Loading saved history…</div></section>;
  if ('error' in load) return <section aria-label="History">{intro}<p className="error" role="alert">{load.error}</p><button type="button" className="secondary" onClick={() => setRetry(n => n + 1)}>Try again</button></section>;
  if (!all?.length) return <section aria-label="History">{intro}<div className="notice history-empty"><p>{schedule?.enabled ? `Saving is on (every ${schedule.intervalHours} hour${schedule.intervalHours === 1 ? '' : 's'}). The first points appear here within about 10 minutes after the next save.` : 'No saved history for this wallet yet. Turn on “Save wallet history every N hours” at the top of Alerts, and points will appear here after the first save.'}</p><button type="button" className="secondary" onClick={onOpenAlerts}>Open Alerts</button></div></section>;

  const standing = standingIssues(points), partialCount = all.filter(p => p.partial).length;
  const net = metricChange(points, 'netValueUsd'), npl = metricChange(points, 'monthlyNplUsd'), apr = metricChange(points, 'apr'), health = metricChange(points, 'lowestHealthFactor');
  const netPercent = net.change !== null && net.start ? net.change / Math.abs(net.start) : null;
  const inRange = (p: HistoryPoint) => points.includes(p);
  const shown = [...all].reverse().slice(0, showAll ? undefined : 48);
  return <section aria-label="History" className="history">
    {intro}
    <div className="history-toolbar">
      <p className="history-scope">{schedule?.enabled ? `Saved every ${schedule.intervalHours} hour${schedule.intervalHours === 1 ? '' : 's'}` : 'Automatic saving is off'} · {all.length} snapshot{all.length === 1 ? '' : 's'} since {day(all[0].savedAt)}{partialCount ? ` · ${partialCount} partial` : ''}</p>
      <div className="history-ranges" role="group" aria-label="Time range">{ranges.map(r => <button key={r.id} type="button" aria-pressed={range === r.id} onClick={() => setRange(r.id)}>{r.label}</button>)}</div>
    </div>
    <div className="summary-grid institutional-kpis history-kpis">
      <KpiCard label="Net value" value={usd(net.now)} primary>{net.change !== null ? <small className="history-change">{signed(net.change, v => usd(v))}{netPercent !== null && ` (${netPercent >= 0 ? '+' : '−'}${Math.abs(netPercent * 100).toFixed(2)}%)`} · {selected.text}</small> : <small>Only one save with this figure in this range, so no change yet.</small>}</KpiCard>
      <KpiCard label="Monthly NPL ≈" value={usd(npl.now)} className={tone(npl.now)}><small className={tone(npl.change)}>{signed(npl.change, v => usd(v)) ?? '—'} / month vs start</small>{npl.lowValue !== null && <small>Range {usd(npl.lowValue)} – {usd(npl.highValue)}</small>}</KpiCard>
      <KpiCard label="Portfolio APR ≈" value={pct(apr.now)}><small className={tone(apr.change)}>{apr.change === null ? '—' : `${apr.change >= 0 ? '+' : '−'}${Math.abs(apr.change * 100).toFixed(2)} pp`} vs start</small>{apr.lowValue !== null && <small>Range {pct(apr.lowValue)} – {pct(apr.highValue)}</small>}</KpiCard>
      <KpiCard label="Lowest health factor" value={hf4(health.now)}>{health.low ? <small>Lowest in range {hf4(health.lowValue)} on {when(health.low.savedAt)}</small> : <small>No borrowing position with a numeric health factor.</small>}</KpiCard>
    </div>
    {standing.size > 0 && <details className="notice history-standing"><summary>Partial coverage in most saves ({standing.size} source{standing.size === 1 ? '' : 's'} not fully checked). Charts and changes include these saves; they show what could be checked.</summary><ul>{[...standing].map(i => <li key={i}>{i}</li>)}</ul></details>}
    <HistoryChart intervalHours={schedule?.intervalHours ?? 1} points={points} metric={metric} onMetric={setMetric} rangeText={selected.text} />
    <section className="history-log" aria-label="Saved snapshots">
      <div className="section-label"><h2>Saved snapshots</h2><span>Newest first · your local time</span></div>
      <div className="table-scroll" role="region" aria-label="Saved snapshots table" tabIndex={0}>
        <table>
          <thead><tr><th scope="col">Saved</th><th scope="col">Reason</th><th scope="col" className="numeric">Net value</th><th scope="col" className="numeric">Monthly NPL</th><th scope="col" className="numeric">APR</th><th scope="col" className="numeric">Lowest HF</th><th scope="col">Coverage</th></tr></thead>
          <tbody>{shown.map(p => <tr key={p.file}><td>{when(p.savedAt)}</td><td>{reasonNames[p.reason] ?? p.reason}</td><td className="numeric">{usd(p.netValueUsd)}</td><td className="numeric">{usd(p.monthlyNplUsd)}</td><td className="numeric">{pct(p.apr)}</td><td className="numeric">{hf4(p.lowestHealthFactor)}</td><td>{p.partial ? <CoverageBadge label={extraIssues(p, standing).length ? 'Partial · extra gap' : 'Partial'} extra={extraIssues(p, standing)} issues={p.issues} /> : <span className="history-badge checked">Checked</span>}</td></tr>)}</tbody>
        </table>
      </div>
      {all.length > 48 && <button type="button" className="secondary" onClick={() => setShowAll(v => !v)}>{showAll ? 'Show the latest 48' : `Show all ${all.length}`}</button>}
      <p className="history-footnote">A partial snapshot shows only what could be checked at that moment; it is still charted and compared. Saves with an extra gap (for example a read that failed only that time) are marked with an amber dot, because a drop or jump there may come from the gap rather than the wallet. Gaps in the chart are saves that did not happen (the scheduler can be delayed or skip a run); they are never filled in.</p>
    </section>
  </section>;
}

/** Short badge in the snapshot log; the list of what was not fully checked opens in a pop-up on click. */
function CoverageBadge({ label, extra, issues }: { label: string; extra: string[]; issues: string[] }) {
  const [anchor, setAnchor] = useState<HTMLButtonElement | null>(null);
  const [at, setAt] = useState<{ top: number; left: number } | null>(null);
  useEffect(() => {
    if (!anchor) { setAt(null); return; }
    // Follow the badge while the page or table scrolls, so the pop-up stays next to it.
    const place = () => { const box = anchor.getBoundingClientRect(), width = Math.min(380, window.innerWidth - 16); setAt({ top: box.bottom + 6, left: Math.max(8, Math.min(box.left, window.innerWidth - width - 8)) }); };
    const close = () => setAnchor(null), key = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const outside = (e: PointerEvent) => { const t = e.target as Element; if (!t.closest?.('.history-coverage-pop') && !anchor.contains(t)) close(); };
    place();
    window.addEventListener('scroll', place, true); window.addEventListener('resize', place); window.addEventListener('keydown', key); document.addEventListener('pointerdown', outside);
    return () => { window.removeEventListener('scroll', place, true); window.removeEventListener('resize', place); window.removeEventListener('keydown', key); document.removeEventListener('pointerdown', outside); };
  }, [anchor]);
  const rest = issues.filter(i => !extra.includes(i));
  return <>
    <button type="button" className="history-badge partial history-badge-button" aria-expanded={anchor !== null} aria-haspopup="dialog" onClick={e => { const el = e.currentTarget; setAnchor(a => a ? null : el); }}>{label} <span aria-hidden="true">ⓘ</span></button>
    {anchor && at && <div className="history-coverage-pop" role="dialog" aria-label="What was not fully checked" style={{ top: at.top, left: at.left }}>
      {extra.length > 0 && <><strong>Only in this save</strong><ul>{extra.map(i => <li key={i}>{i}</li>)}</ul></>}
      {rest.length > 0 && <><strong>{extra.length ? 'Also not fully checked (same as most saves)' : 'Not fully checked'}</strong><ul>{rest.map(i => <li key={i}>{i}</li>)}</ul></>}
      {!issues.length && <p>No details were saved for this snapshot.</p>}
    </div>}
  </>;
}

function HistoryChart({ points, metric, onMetric, rangeText, intervalHours }: { intervalHours: number; points: HistoryPoint[]; metric: ChartMetric; onMetric: (m: ChartMetric) => void; rangeText: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const series: { key: HistoryMetric | 'borrowedUsd'; label: string; className: string }[] = metric === 'balances' ? [{ key: 'suppliedUsd', label: 'Supplied', className: 'a' }, { key: 'borrowedUsd', label: 'Borrowed', className: 'b' }] : [{ key: metric, label: metrics.find(m => m.id === metric)!.label, className: 'a' }];
  const complete = chartPoints(points), info = metrics.find(m => m.id === metric)!;
  const values = complete.flatMap(p => series.map(s => p[s.key])).filter((v): v is number => v !== null);
  const fmt = metric === 'apr' ? (v: number) => `${(v * 100).toFixed(1)}%` : metric === 'lowestHealthFactor' ? (v: number) => v.toFixed(2) : compact;
  const tabs = <div className="history-metrics" role="group" aria-label="Chart metric">{metrics.map(m => <button key={m.id} type="button" aria-pressed={metric === m.id} onClick={() => { onMetric(m.id); setHover(null); }}>{m.label}</button>)}</div>;
  if (complete.length < 2 || !values.length) return <section className="history-chart" aria-label="History chart">{tabs}<p className="notice">At least two saves with this figure are needed to draw a chart for the {rangeText}.</p></section>;
  let lo = Math.min(...values), hi = Math.max(...values);
  if (metric === 'lowestHealthFactor') { lo = Math.min(lo, 1); }
  const pad = (hi - lo) * 0.08 || Math.abs(hi) * 0.05 || 1; lo -= pad; hi += pad;
  const t0 = Date.parse(points[0].savedAt), t1 = Date.parse(points.at(-1)!.savedAt) || t0 + 1;
  const x = (iso: string) => (Date.parse(iso) - t0) / Math.max(1, t1 - t0) * 1000, y = (v: number) => 240 - (v - lo) / (hi - lo) * 240;
  const missed = (a: HistoryPoint, b: HistoryPoint) => Date.parse(b.savedAt) - Date.parse(a.savedAt) > intervalHours * 1.5 * 3_600_000 + 600_000;
  const paths = series.map(s => { let d = '', dashed = '', prev: HistoryPoint | null = null; for (const p of complete) { const v = p[s.key]; if (v === null) { prev = null; continue; } const gap = prev && missed(prev, p); if (gap && prev) dashed += `M${x(prev.savedAt).toFixed(1)} ${y(prev[s.key]!).toFixed(1)}L${x(p.savedAt).toFixed(1)} ${y(v).toFixed(1)}`; d += `${!prev || gap ? 'M' : 'L'}${x(p.savedAt).toFixed(1)} ${y(v).toFixed(1)}`; prev = p; } return { ...s, d, dashed }; });
  const standing = standingIssues(points), partialDots = points.filter(p => extraIssues(p, standing).length && p[series[0].key] !== null).map(p => `M${x(p.savedAt).toFixed(1)} ${y(p[series[0].key]!).toFixed(1)}l0 0`).join('');
  const ticks = [0, 1, 2, 3, 4].map(i => fmt(hi - (hi - lo) * i / 4));
  const span = t1 - t0, xTicks = [0, 1, 2, 3, 4].map(i => { const iso = new Date(t0 + span * i / 4).toISOString(); return span <= 26 * 3_600_000 ? hour(iso) : span <= 4 * 86_400_000 ? `${day(iso)} ${hour(iso)}` : day(iso); });
  const active = hover === null ? complete.at(-1)! : complete[hover];
  const move = (event: React.PointerEvent<SVGSVGElement>) => { const box = event.currentTarget.getBoundingClientRect(), at = t0 + (event.clientX - box.left) / box.width * (t1 - t0); let best = 0; complete.forEach((p, i) => { if (Math.abs(Date.parse(p.savedAt) - at) < Math.abs(Date.parse(complete[best].savedAt) - at)) best = i; }); setHover(best); };
  return <section className="history-chart" aria-label="History chart">
    {tabs}
    <p className="history-readout" aria-live="polite"><strong>{when(active.savedAt)}</strong>{series.map(s => <span key={s.key} className={`series-${s.className}`}>{s.label}: {active[s.key] === null ? 'Unavailable' : metric === 'apr' ? pct(active[s.key]) : metric === 'lowestHealthFactor' ? hf4(active[s.key]) : usd(active[s.key])}</span>)}</p>
    <div className="history-plot">
      <div className="history-y" aria-hidden="true">{ticks.map((t, i) => <span key={i}>{t}</span>)}</div>
      <div className="history-canvas">
        <svg role="img" aria-label={`${info.label} over the ${rangeText}. Values for each save are listed in the Saved snapshots table.`} viewBox="0 0 1000 240" preserveAspectRatio="none" onPointerMove={move} onPointerLeave={() => setHover(null)}>
          <path className="grid" d="M0 60H1000M0 120H1000M0 180H1000" />
          {metric === 'lowestHealthFactor' && <path className="threshold" d={`M0 ${y(1).toFixed(1)}H1000`} />}
          {paths.map(p => <g key={p.key}><path className="missed" d={p.dashed} /><path className={`line series-${p.className}`} d={p.d} /></g>)}
          {partialDots && <path className="partial" d={partialDots} />}
          {hover !== null && <path className="cursor" d={`M${x(active.savedAt).toFixed(1)} 0V240`} />}
        </svg>
        <div className="history-x" aria-hidden="true">{xTicks.map((t, i) => <span key={i}>{t}</span>)}</div>
      </div>
    </div>
    <p className="history-legend">{paths.map(p => <span key={p.key}><i className={`swatch series-${p.className}`} />{p.label}</span>)}<span><i className="swatch partial" />Save with an extra gap</span><span><i className="swatch missed" />Missed saves</span>{metric === 'lowestHealthFactor' && <span><i className="swatch threshold" />1.0 liquidation</span>}</p>
    <p className="history-footnote">{info.note}</p>
  </section>;
}
