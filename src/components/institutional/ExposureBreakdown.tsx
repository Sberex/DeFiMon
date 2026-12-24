import { usd } from './position-rows';
export function ExposureBreakdown({ net, debt, earned, paid, npl, partial }: {
    net: number | null;
    debt: number | null;
    earned: number | null;
    paid: number | null;
    npl: number | null;
    partial: boolean;
}) {
    const gross = net !== null && debt !== null ? net + debt : null, max = Math.max(Math.abs(gross ?? 0), Math.abs(debt ?? 0), Math.abs(net ?? 0), 1);
    return <section className="analytics-card" aria-label="Assets, debt and income"><div className="section-label"><h2>Assets & debt</h2><span>{partial ? 'Known subtotals · partial' : 'Checked assets'}</span></div><div className="exposure-bars">{[['Gross checked assets', gross, 'assets'], ['Checked debt', debt, 'debt'], ['Net equity', net, net !== null && net < 0 ? 'negative' : 'equity']].map(([label, value, kind]) => <div key={String(label)} className="exposure-row"><div><span>{label}</span><strong>{usd(value as number | null)}</strong></div><div className="exposure-track"><span className={String(kind)} style={{ width: `${Math.abs((value as number | null) ?? 0) / max * 100}%` }}/></div></div>)}</div><div className="income-breakdown"><h3>Estimated monthly income</h3><dl><div><dt>Earned</dt><dd>{usd(earned)}</dd></div><div><dt>Interest paid</dt><dd>{usd(paid)}</dd></div><div><dt>Net income</dt><dd className={npl === null ? '' : npl < 0 ? 'negative' : 'positive'}>{usd(npl)}</dd></div></dl><small>Existing verified income and borrowing costs. Trading fees of liquidity pools are not included.</small></div></section>;
}
