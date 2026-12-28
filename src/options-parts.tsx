/** Shared by both methods on the Options page. */
export type Asset = 'BTC' | 'ETH';
export const money = (n?: number | string | null) =>
  n == null ? '—' : Number(n).toLocaleString('en-US', { style: 'currency', currency: 'USD' });
export const pct = (v?: number | null) => (v == null ? '—' : (v * 100).toFixed(2) + '%');
export const utc = (v: string | number) => new Date(v).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
export type Point = { date: string; profit: string; equity: string | null; drawdown?: number | null };
export function ProfitChart({ curve }: { curve: Point[] }) {
  if (!curve.length) return null;
  const y = curve.map((p) => Number(p.profit)),
    lo = Math.min(0, ...y),
    hi = Math.max(0, ...y);
  const scale = (n: number) => 134 - (124 * (n - lo)) / (hi - lo || 1);
  const points = y.map((v, i) => [(i * 700) / Math.max(1, y.length - 1), scale(v)].join(',')).join(' ');
  return (
    <>
      <h2>Cumulative settled profit</h2>
      <div className="op-flex">
        <small>{curve[0].date}</small>
        <b>{money(y.at(-1))}</b>
        <small>{curve.at(-1)?.date}</small>
      </div>
      <svg viewBox="-5 0 710 144" role="img" aria-label={'Settled profit from ' + money(lo) + ' to ' + money(hi)}>
        <path d={'M0 ' + scale(0) + 'h700'} stroke="#8a99ae" strokeDasharray="5 3" />
        <polyline points={points} fill="none" stroke="#2555c7" strokeWidth={3} />
        <circle cx={y.length === 1 ? 0 : 700} cy={scale(y.at(-1)!)} r={4} fill="#2555c7" />
      </svg>
      <details>
        <summary>Daily UTC closes</summary>
        <table>
          <thead>
            <tr>
              <th>Date</th>
              <th>Profit</th>
              <th>Equity</th>
              <th>Drawdown</th>
            </tr>
          </thead>
          <tbody>
            {curve.map((p) => (
              <tr key={p.date}>
                <th>{p.date}</th>
                <td>{money(p.profit)}</td>
                <td>{money(p.equity)}</td>
                <td>{pct(p.drawdown)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}
