import { raisedText } from '../../risk-outlook';
import { riskNames, riskWatchRows, healthFactorText, type PositionRow } from './position-rows';
export function RiskWatch({ rows, excluded, missingReaders, onRisk }: {
    rows: PositionRow[];
    excluded: number;
    missingReaders: number;
    onRisk: () => void;
}) {
    const watch = riskWatchRows(rows);
    return <section className="risk-watch analytics-card" aria-label="Wallet-wide risk watch"><div className="section-label"><h2>Risk watch</h2><button type="button" className="text-button" onClick={onRisk}>Risk assessment ↗</button></div><p>Wallet-wide · native protocol risk assessments</p>{excluded > 0 && <div className="notice risk-exclusion"><strong>{excluded} Bad debt position{excluded === 1 ? '' : 's'} excluded from overview totals.</strong> <button className="text-button" onClick={onRisk}>Review excluded positions</button></div>}{watch.length ? <ul>{watch.slice(0, 5).map(r => <li key={r.key}><div><strong>{r.position.label}</strong><small>{r.protocol.name} · {r.chain}{r.healthFactor !== null ? ` · HF ${healthFactorText(r.healthFactor)}` : ''}</small>{raisedText(r.position) && <small>{raisedText(r.position)}</small>}</div><span className={`risk ${r.risk}`}>{riskNames[r.risk]}</span></li>)}</ul> : <p>No heightened risk is reported for the readable positions. Unchecked holdings remain unknown.</p>}{watch.length > 5 && <p>{watch.length - 5} additional risk items available in Risk assessment.</p>}{missingReaders > 0 && <p className="notice">{missingReaders} protocol readers incomplete. Additional balances and risks may be missing.</p>}</section>;
}
