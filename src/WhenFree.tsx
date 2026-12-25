import type { ExitState } from './ExitCheck';
import { money } from './history-format';
import { LOSSES, pieces } from './losses';
import { Table } from './LossView';
import type { Portfolio } from './types';
import { usePendleBases } from './use-pendle-bases';
import { WAITS, slowPart, testedFrom, waitNames, whenFree } from './when';

const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), share = (n: number) => n > 0 && n < 0.01 ? 'under 1%' : `${Math.round(n * 100)}%`;
/** "When can you have it?": the whole wallet by the longest wait, with exchanges, vaults, stakes and locks. */
export function WhenFree({ portfolio, exits }: { portfolio: Portfolio; exits: ExitState }) {
  const bases = usePendleBases(portfolio), s = whenFree(portfolio, pieces(portfolio, bases), exits.summary), slow = slowPart(s), limit = LOSSES.limits.slowExitPercent;
  // Without the exit test only the places that name their own time are known, and that would look like the whole wallet.
  if (exits.coins > 0 && !exits.summary || s.value < LOSSES.minimumUsd || !s.beyond) return null;
  const waiting = s.rows.filter(r => r.wait !== 'now'), large = waiting.filter(r => r.usd >= LOSSES.minimumUsd), rest = waiting.filter(r => r.usd < LOSSES.minimumUsd), restUsd = rest.reduce((t, r) => t + r.usd, 0);
  return <section className="loss-view when-free" aria-label="When can you have it?">
    <div className="section-label"><h3>When can you have it?</h3></div>
    <p>Your own money, with loans taken off, by the longest time until you can use it: on networks as tested above, and on exchanges, in vaults and in stakes by their own rules.</p>
    <div className="loss-summary five">{WAITS.map(w => <div key={w}><span>{waitNames[w]}</span><strong>{whole(s.totals[w])}</strong><small>{share(s.totals[w] / s.value)}</small></div>)}</div>
    {slow * 100 > limit && <p className="notice">{share(slow)} of this money can’t be had within 7 days, or nobody says when. Your limit is {limit}%.</p>}
    {waiting.length > 0 && <Table name="Money that takes time" columns={[{ label: 'Where it is' }, { label: 'Your money', numeric: true }, { label: 'When' }, { label: 'Why' }]}
      rows={[...large.map((r, i) => ({ key: `${r.id}:${r.wait}:${i}`, cells: [<>{r.label}<small>{r.where}</small></>, whole(r.usd), waitNames[r.wait], r.why] })), ...(rest.length ? [{ key: 'rest', cells: [`${rest.length} smaller ${rest.length === 1 ? 'one' : 'ones'}`, whole(restUsd), '', ''] }] : [])]} />}
    {s.untested >= 1 && <p className="loss-note">{whole(s.untested)} is in none of these: coins under {whole(testedFrom)}, and coins whose way out could not be tested.</p>}
  </section>;
}
