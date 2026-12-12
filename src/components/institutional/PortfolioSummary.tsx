import type { ReactNode } from 'react';
import { usd, percent, riskNames, riskOrder, type PositionRow } from './position-rows';
export function KpiCard({ label, value, children, primary = false, className = '', state }: {
    label: string;
    value: string;
    children: ReactNode;
    primary?: boolean;
    className?: string;
    state?: string;
}) { return <section className={`summary ${primary ? 'primary' : ''} ${className}`} aria-label={label}><span>{label}{state && <em className="metric-state">{state}</em>}</span><strong>{value}</strong>{children}</section>; }
export function PortfolioSummary({ net, supplied, borrowed, npl, apr, partial, netPartial, rows, excluded, missingReaders, netDetails, incomeDetails, aprDetails }: {
    net: number | null;
    supplied: number | null;
    borrowed: number | null;
    npl: number | null;
    apr: number | null;
    partial: boolean;
    netPartial: boolean;
    rows: PositionRow[];
    excluded: number;
    missingReaders: number;
    netDetails: ReactNode;
    incomeDetails: ReactNode;
    aprDetails: ReactNode;
}) {
    const risks = [...rows].sort((a, b) => riskOrder[b.risk] - riskOrder[a.risk]), highest = risks[0]?.risk, critical = rows.filter(r => r.risk === 'liquidatable').length, high = rows.filter(r => r.risk === 'high').length, unknown = rows.filter(r => r.risk === 'unknown').length;
    return <div className="summary-grid institutional-kpis"><KpiCard label="Net value · checked assets" value={usd(net)} primary state={netPartial ? 'Known subtotal' : undefined}>{netDetails}</KpiCard><KpiCard label="Monthly net income (NPL)" value={npl === null ? 'Unavailable' : `≈ ${usd(npl)}`} className={`total-npl ${npl === null ? '' : npl < 0 ? 'negative' : 'positive'}`} state={partial ? 'Partial' : undefined}>{incomeDetails}</KpiCard><KpiCard label="Portfolio APR" value={percent(apr)} className="portfolio-apr" state={partial ? 'Partial' : undefined}>{aprDetails}</KpiCard><KpiCard label="Liquidation risk" value={excluded ? 'Bad Debt excluded' : highest ? riskNames[highest] : 'Risk unavailable'} className="liquidation-risk"><small>{critical} critical · {high} high · {unknown} unknown</small><small>{excluded} Bad Debt excluded · {missingReaders} incomplete readers. Native risk models; not a guarantee of safety.</small></KpiCard><KpiCard label="Total supplied" value={usd(supplied)} className="secondary-kpi"><small>Includes collateral and deposits · checked assets</small></KpiCard><KpiCard label="Total borrowed" value={usd(borrowed)} className="secondary-kpi"><small>Debt in checked markets</small></KpiCard></div>;
}
