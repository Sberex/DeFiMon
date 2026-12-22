import { useMemo } from 'react';
import type { ExitState } from './ExitCheck';
import { positionHealth, type Health } from './health';
import { money } from './history-format';
import { LOSSES, pieces } from './losses';
import { Table } from './LossView';
import type { Portfolio } from './types';
import './styles/losses.css';

const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, '');
const NAMES: Record<Health, string> = { healthy: 'Healthy', weakened: 'Weakened', impaired: 'Impaired', unknown: 'Can’t be checked' }, NOTES: Record<Health, string> = { healthy: 'Nothing wrong was found', weakened: 'A warning sign today', impaired: 'Something is already wrong', unknown: 'Never counted as healthy' };
/** Is something wrong today? Only positions with a finding are listed (Manifest: four health states). */
export function HealthView({ portfolio, netValue, exits }: { portfolio: Portfolio; netValue: number | null; exits: ExitState }) {
  const rows = useMemo(() => positionHealth(pieces(portfolio), exits.summary?.exits ?? null).filter(h => h.piece.own >= LOSSES.minimumUsd), [portfolio, exits.summary]);
  if (!rows.length) return null;
  const order: Health[] = ['impaired', 'weakened', 'unknown', 'healthy'], found = rows.filter(r => r.state !== 'healthy').sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state) || b.piece.own - a.piece.own), of = (state: Health) => rows.filter(r => r.state === state), lost = rows.reduce((s, r) => s + r.piece.own - r.atSale, 0);
  // Without the test of the ways out, a position with no finding has not been cleared.
  const waiting = !exits.summary && exits.coins > 0;
  return <section className="loss-view health-view" aria-label="Is something wrong today?">
    <div className="section-label"><h3>Is something wrong today?</h3></div>
    <p>DeFiMon looks at withdrawals, market prices and the distance to a forced sale. The risk labels do not change.</p>
    {waiting && <p role="status">{exits.busy ? 'Testing the ways out. Until then only loans are judged.' : 'The ways out could not be tested, so only loans are judged.'}</p>}
    {!waiting && <div className="loss-summary">{order.map(state => { const list = of(state); return <div key={state}><span>{NAMES[state]}</span><strong className={list.length && state === 'impaired' ? 'loss-over' : undefined}>{list.length}</strong><small>{list.length ? `${whole(list.reduce((s, r) => s + r.piece.own, 0))} of your money. ` : ''}{NOTES[state]}</small></div>; })}</div>}
    {found.length > 0 ? <Table name="Positions with a finding" columns={[{ label: 'Position' }, { label: 'State' }, { label: 'Your money', numeric: true }, { label: 'What was found' }]} rows={found.map(r => ({ key: r.piece.id, cells: [<>{r.piece.label}<small>{r.piece.protocol ?? 'Your wallet'}, {r.piece.chain}</small></>, <span className={`health-state ${r.state}`}>{NAMES[r.state]}</span>, whole(r.piece.own), <ul className="health-reasons">{r.reasons.map(x => <li key={x}>{x}.</li>)}</ul>] }))} /> : !waiting && <p>Nothing wrong was found.</p>}
    {lost >= LOSSES.minimumUsd && netValue !== null && <p className="notice">DeFiMon’s net value is {whole(netValue)}. If the impaired coins were sold today, it would be about {whole(netValue - lost)}.</p>}
    <p className="loss-note">Positions under {whole(LOSSES.minimumUsd)} are left out. DeFiMon cannot see yet whether a lending market is fully lent out, or whether a safety grade was cut.</p>
  </section>;
}
