import { EXITS, type ExitSummary } from './exits';
import { exchangeNames, type ExchangeShare } from './exchanges';
import type { Piece } from './losses';
import { networkNames } from './networks';
import type { Portfolio } from './types';
import { allPools } from './uniswap';
/**
 * "When can you have it?" (docs/derivatives/derivatives-specification.md, "When can you have it?"): your own money in every place, by the longest
 * time until it is dollars or coins that you can send. Coins on a network take the time that the exit test found. What lies on
 * an exchange, in a vault, a queue or a lock has a time of its own. "Later, or not known" is one group: neither can be planned with.
 */
export const WAITS = ['now', 'day', 'week', 'month', 'later'] as const;
export type Wait = typeof WAITS[number];
export const waitNames: Record<Wait, string> = { now: 'At once', day: 'Within a day', week: 'Within a week', month: 'Within a month', later: 'Later, or not known' };
export interface WaitRow { id: string; label: string; where: string; usd: number; wait: Wait; /** Why, in a few words. */ why: string }
export interface WaitSummary { rows: WaitRow[]; totals: Record<Wait, number>; value: number; /** Something lies where the exit test does not look: an exchange, a vault, a stake, a lock. */ beyond: boolean; /** Money that the exit test has not tested: small amounts, or no answer. It is in no group. */ untested: number }
const DAY = 86_400_000, dateText = (ms: number) => new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const inDays = (days: number | null): Wait => days === null ? 'later' : days < 1 / 24 ? 'now' : days <= 1 ? 'day' : days <= 7 ? 'week' : days <= 31 ? 'month' : 'later';
const shareWait = (s: ExchangeShare, now: number) => { const lock = s.freeOn === null ? 0 : Math.max(0, (s.freeOn - now) / DAY); return s.freeOn === null && s.waitDays === undefined ? null : lock + (s.waitDays ?? 0); };
export function whenFree(portfolio: Portfolio, all: Piece[], exits: ExitSummary | null, now = Date.now()): WaitSummary {
  const rows: WaitRow[] = [], known = new Map<string, { wait: Wait; why: string }>(); let untested = 0;
  // Places that say themselves how long it takes. The names are those of src/losses.ts, `pieces`.
  for (const a of portfolio.hyperliquid?.accounts ?? []) {
    const id = `Hyperliquid:${a.address}`; known.set(`${id}:trading`, { wait: 'now', why: a.perps.length ? 'When the trades are closed' : 'It backs no trade' }); known.set(`${id}:lending`, { wait: 'now', why: 'As far as the coins are not lent out' });
    for (const v of a.vaults) known.set(`${id}:${v.address}`, v.lockedUntil !== null && v.lockedUntil > now ? { wait: inDays((v.lockedUntil - now) / DAY), why: `Locked until ${dateText(v.lockedUntil)}` } : v.payableUsdc !== null && v.payableUsdc < v.equityUsdc ? { wait: 'later', why: 'The vault’s money is in open trades' } : { wait: 'now', why: 'Its lock is over' });
    if (a.staked) known.set(`${id}:staked`, { wait: 'month', why: 'Unstaking takes 8 days' });
  }
  for (const p of all) if (p.kind === 'trading' || p.idle) if (!known.has(p.id)) known.set(p.id, p.kind === 'trading' ? { wait: 'now', why: 'When the trades are closed' } : { wait: 'now', why: 'It backs no trade' });
  for (const r of portfolio.exchanges ?? []) for (const s of r.shares) { const days = shareWait(s, now); known.set(`${exchangeNames[r.exchange]}:${s.id}`, { wait: inDays(days), why: s.freeOn !== null && s.freeOn > now ? `Locked until ${dateText(s.freeOn)}` : s.wayOut }); }
  // A pool share that lies among the coins of an account, such as Nado's NLP.
  const slow = new Map<string, { usd: number; wait: Wait; why: string }>((portfolio.exchanges ?? []).flatMap(r => r.accounts.flatMap(a => { const c = a.coins.find(c => c.waitDays && (c.valueUsd ?? 0) > 0); return c ? [[`${exchangeNames[r.exchange]}:${a.id}`, { usd: c.valueUsd!, wait: inDays(c.waitDays!), why: c.note ?? `${c.symbol} has a waiting time` }] as const] : []; })));
  for (const r of allPools(portfolio)) for (const p of r.positions) { if (p.share) known.set(`${r.chain}:${p.id}`, { wait: 'month', why: 'After the round of options and a waiting time' }); else if (p.locked) known.set(`${r.chain}:${p.id}`, { wait: 'later', why: 'Locked' }); }
  for (const r of portfolio.rysk ?? []) for (const p of r.positions) known.set(`${r.chain}:${p.id}`, { wait: inDays(Math.max(0, p.expiry * 1000 - now) / DAY), why: `When the option ends on ${dateText(p.expiry * 1000)}` });
  const tested = new Map((exits?.exits ?? []).filter(e => e.verdict !== 'unknown' && e.usd > 0).map(e => [`${networkNames[e.network]}:${e.token.toLowerCase()}`, { now: Math.min(1, (e.now ?? 0) / e.usd), week: Math.min(1, Math.max(e.now ?? 0, e.week ?? 0) / e.usd), open: e.verdict === 'open' }]));
  for (const p of all) {
    const own = Math.max(0, p.own), where = p.protocol && p.chain.startsWith(p.protocol) ? p.chain : `${p.protocol ?? 'Your wallet'}, ${p.chain}`, put = (usd: number, wait: Wait, why: string) => { if (usd >= 0.5) rows.push({ id: p.id, label: p.label, where, usd, wait, why }); };
    const says = known.get(p.id), late = Math.min(own, slow.get(p.id)?.usd ?? 0); if (late) put(late, slow.get(p.id)!.wait, slow.get(p.id)!.why); if (says) { put(own - late, says.wait, says.why); continue; }
    const total = p.tokens.length === 1 ? 1 : p.coins.reduce((s, c) => s + c.usd, 0), parts = p.tokens.map((t, i) => ({ test: tested.get(`${p.chain}:${t}`), part: p.tokens.length === 1 ? 1 : total > 0 ? (p.coins[i]?.usd ?? 0) / total : 0 }));
    for (const x of parts) {
      const usd = own * x.part; if (!x.test) { untested += usd; continue; }
      // The usual cost of a sale is no delay.
      const first = x.test.open ? 1 : x.test.now, second = Math.max(first, x.test.week); put(usd * first, 'now', p.debt > 0 ? 'When the loan is repaid' : 'It can be sold or taken out now'); put(usd * (second - first), 'week', 'After a wait, or a move to another network'); put(usd * (1 - second), 'later', 'No way out was found within 7 days');
    }
  }
  rows.sort((a, b) => b.usd - a.usd); const totals = Object.fromEntries(WAITS.map(w => [w, rows.reduce((s, r) => s + (r.wait === w ? r.usd : 0), 0)])) as Record<Wait, number>;
  return { rows, totals, value: rows.reduce((s, r) => s + r.usd, 0), beyond: rows.some(r => known.has(r.id)), untested };
}
/** The part of the money that can't be had within seven days, or nobody knows when. */
export const slowPart = (s: WaitSummary) => s.value > 0 ? (s.totals.month + s.totals.later) / s.value : 0;
export const testedFrom = EXITS.minimumUsd;
