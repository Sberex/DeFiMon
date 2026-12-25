/**
 * What a share of a Hyperliquid vault did, from the vault's own record of its value and its result. The record has a point
 * every few minutes for the last day, every 15 hours for a month, and about one a week or two before that. A fall between
 * two points is not seen.
 */
export type VaultRecord = [string, { accountValueHistory: [number, string][]; pnlHistory?: [number, string][] }][];
interface Step { from: number; to: number; gain: number }
const DAY = 86_400_000;
/** The result of the money that was in the vault between two points: money that came or went counts for half of the time. */
function steps(points: [number, string][], results: [number, string][]): Step[] {
  const profit = new Map(results), out: Step[] = [];
  for (let i = 1; i < points.length; i++) {
    const [from, before] = points[i - 1]!, [to, after] = points[i]!, a = Number(before), b = Number(after), made = Number(profit.get(to)) - Number(profit.get(from));
    if (![a, b, made].every(Number.isFinite) || to <= from) continue;
    const worked = (a + b - made) / 2; out.push({ from, to, gain: worked >= 1 ? Math.max(-1, made / worked) : 0 });
  }
  return out;
}
/** One line of steps without gaps or overlaps. The closest-spaced record is used as far as it reaches. */
function line(record: VaultRecord): Step[] {
  const all = new Map(record), out: Step[] = []; let until = Infinity;
  for (const period of ['day', 'week', 'month', 'allTime']) {
    const r = all.get(period), own = r?.pnlHistory ? steps(r.accountValueHistory, r.pnlHistory).filter(s => s.from < until) : [];
    if (own.length) { out.unshift(...own.map(s => cut(s, s.from, Math.min(s.to, until)))); until = own[0]!.from; }
  }
  return out;
}
const cut = (s: Step, from: number, to: number): Step => ({ from, to, gain: s.gain * (to - from) / (s.to - s.from) });
/** What $1 in a share at `at` has become by the end of the record. Null before the record begins. */
export function growthSince(record: VaultRecord, at: number): number | null {
  const all = line(record); if (!all.length || at < all[0]!.from) return null;
  return all.reduce((g, s) => s.to <= at ? g : g * (1 + cut(s, Math.max(s.from, at), s.to).gain), 1);
}
/** The largest fall from a high point, as a fraction, since `since` or in the whole record. */
export function largestFall(record: VaultRecord, since = -Infinity): number | null {
  const all = line(record).filter(s => s.to > since); if (!all.length) return null;
  let share = 1, high = 1, fall = 0; for (const s of all) { share *= 1 + s.gain; high = Math.max(high, share); fall = Math.max(fall, 1 - share / high); }
  return fall;
}
export interface VaultMonth { days: number; result: number; fall: number; /** In the whole record. */ largestFall: number }
/** The last 30 days, or as long as the vault exists when it is younger. */
export function vaultMonth(record: VaultRecord, now: number): VaultMonth | null {
  const first = line(record)[0]?.from; if (first === undefined) return null;
  const from = Math.max(first, now - 30 * DAY), grown = growthSince(record, from), fall = largestFall(record, from), all = largestFall(record);
  return grown === null || fall === null || all === null ? null : { days: Math.round((now - from) / DAY), result: grown - 1, fall, largestFall: all };
}

/** The leader's part of the profit that is not paid yet. It is taken at the withdrawal, so nobody gets the value before it. */
export const leaderPart = (fee: number, equity: number, paid: number) => fee * Math.max(0, equity - paid);
export interface VaultMove { time: number; vault: string; /** Paid in (+) or taken out (−), before the leader's part. */ usdc: number; /** What was once paid for the shares that came or went. */ paid: number }
/** The leader's unpaid part at an earlier moment: the share of today, less what was paid in since and what it has earned since. */
export function leaderPartAt(v: { fee: number; equity: number; paid: number; record: VaultRecord }, moves: VaultMove[], at: number): number | null {
  const today = growthSince(v.record, at); if (today === null) return moves.some(m => m.time <= at) ? null : 0;
  let worth = v.equity / today, paid = v.paid;
  for (const m of moves) if (m.time > at) { const later = growthSince(v.record, m.time); if (later === null) return null; worth -= m.usdc * later / today; paid -= m.paid; }
  return worth < 0.01 ? 0 : leaderPart(v.fee, worth, paid);
}
