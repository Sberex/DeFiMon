import config from '../config/config.json' with { type: 'json' };
import { EXITS } from './exits';
import type { Health } from './health';
import type { PoolPosition, PoolResult } from './pools';
/** Yieldbasis in the views of a wallet (docs/yieldbasis-specification.md, Manifest rules 54 to 57). The server reads it (server/liquidity/yieldbasis.ts). */
export const YIELDBASIS = 'yieldbasis';
export const isYieldbasis = (r: Pick<PoolResult, 'exchange'>) => r.exchange === YIELDBASIS;
/** "cbBTC market 8, staked": staked and not staked shares earn different things, so they are never joined. */
export const shareName = (p: PoolPosition) => [p.name ?? 'Share', p.loan && p.stakedIn && 'staked', p.loan?.through && `in the ${p.loan.through}`].filter(Boolean).join(', ');
/** What the product shows less what the share pays out. Trading fees grow the first; a pool out of balance opens the gap. Below zero when it pays more. */
export const exitGap = (p: PoolPosition) => p.loan?.bookUsd == null || p.liquidityUsd === null ? null : p.loan.bookUsd - p.liquidityUsd;
/** The same as a part of what is shown (0.26 is 26%), so that one limit fits every share. */
export const exitGapShare = (p: PoolPosition) => { const gap = exitGap(p); return gap === null || !p.loan!.bookUsd ? null : gap / p.loan!.bookUsd; };
const percent = (part: number) => `${(part * 100).toFixed(1)}%`;
export interface WayOut { state: Health; reasons: string[]; /** The whole share can't leave in the normal way today. */ refused: boolean }
/** Is something wrong with the share today? The limits are those of every other coin (Manifest, section Risk). */
export function wayOut(p: PoolPosition): WayOut | null {
  const l = p.loan; if (!l) return null;
  if (p.netValueUsd === null) return { state: 'unknown', reasons: ['Its value could not be read'], refused: false };
  // Only YB waits there: the share itself has left.
  if (!p.liquidityUsd) return { state: 'healthy', reasons: [], refused: false };
  const reasons: string[] = [], refused = l.paysUsd === null;
  if (l.stopped) return { state: 'impaired', reasons: ['Its market was stopped: only a withdrawal in both coins works, and that needs crvUSD'], refused: true };
  if (l.smallCost === null) reasons.push('Even a small withdrawal in one coin is refused today');
  else if (l.smallCost >= EXITS.costlyPercent / 100) reasons.push(`Even a small withdrawal pays ${percent(l.smallCost)} less than its value`);
  if (refused && l.smallCost !== null) reasons.push('A normal withdrawal of all of it is refused: it is too large for the pool today');
  return { state: reasons.length ? 'weakened' : 'healthy', reasons, refused };
}
export const POOLED_LIMITS = config.manifest.pooledLoans;
/**
 * The gap is over its limit, or an early sign of one: the pool trades far from the market, or it has nothing saved to follow a
 * fast fall. The sign is said only while there is no gap yet.
 */
export function gapWarning(p: PoolPosition): { id: string; text: string } | null {
  const l = p.loan, gap = exitGapShare(p), limits = POOLED_LIMITS; if (!l || !p.liquidityUsd) return null;
  if (gap !== null && gap * 100 >= limits.exitGapPercent) return { id: 'gap', text: `your share pays out ${percent(gap)} less than Yieldbasis shows. The limit is ${limits.exitGapPercent}%` };
  if (l.middle !== null && Math.abs(l.middle) * 100 >= limits.middleAwayPercent) return { id: 'middle', text: `the pool trades around a price ${percent(Math.abs(l.middle))} ${l.middle > 0 ? 'above' : 'below'} the market, so a gap can open. The limit is ${limits.middleAwayPercent}%` };
  if (l.reserve !== null && l.reserve * 100 < limits.reserveBelowPercent) return { id: 'reserve', text: `the pool’s reserve is down to ${(l.reserve * 100).toFixed(2)}%, so it can’t follow a fast fall. The limit is ${limits.reserveBelowPercent}%` };
  return null;
}
/** The steps of `falls` in src/pools.ts. */
const STEP = 0.05;
/** The part of a share that is left after a sudden fall of its coin (0.2 is 20%). */
export function leftAfter(falls: number[], gone: number | null | undefined, fall: number): number {
  if (!(fall > 0)) return 1; if (gone != null && fall >= gone) return 0;
  const i = Math.min(falls.length - 1, Math.floor(fall / STEP + 1e-9)), next = (i + 1) * STEP, end = gone != null && gone < next ? gone : next, to = end === next ? falls[i + 1] ?? 0 : 0;
  return falls[i]! + (to - falls[i]!) * Math.min(1, Math.max(0, (fall - i * STEP) / (end - i * STEP)));
}
