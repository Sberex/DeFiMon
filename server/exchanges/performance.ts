import type { TradingReturns } from '../../src/wallet-months.js';
import { EXCHANGES } from './client.js';
import { hiddenMoves, pointAt, type AccountRecord } from './records.js';
/**
 * Two returns and the largest fall (Manifest rule 82; docs/derivatives/derivatives-specification.md, "Two returns, and the largest fall beside
 * them"), from the values and the money moved that an exchange has on record. Both returns are measured on the wallet's own money.
 */
type Series = Pick<AccountRecord, 'points' | 'moves'>;
const DAY = 86_400, sum = <T,>(all: readonly T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0), iso = (t: number) => new Date(t * 1000).toISOString(), percent = (x: number) => Math.round(x * 10_000) / 100;
/** The growth of the money over the whole time that leads from every payment to the last value. Null when there is none, or more than one could be meant. */
export function moneyGrowth(start: number, end: number, moves: { time: number; usdc: number }[], from: number, to: number): number | null {
  const left = (g: number) => start * g + sum(moves, m => m.usdc * g ** ((to - m.time) / (to - from))) - end, STEPS = 400, at = (i: number) => 10 ** (i / STEPS * 4);
  // From no change outwards, so that the growth nearest to none is found first.
  for (let i = 0; i < STEPS; i++) for (const side of [1, -1]) {
    let lo = at(i * side), hi = at((i + 1) * side); if (left(lo) === 0) return lo; if (left(lo) * left(hi) > 0) continue;
    for (let n = 0; n < 60; n++) { const mid = (lo + hi) / 2; if (left(lo) * left(mid) <= 0) hi = mid; else lo = mid; }
    return (lo + hi) / 2;
  }
  return end <= 0 ? 0 : null;
}
/** All accounts of one exchange together, between two moments. Null when the record has no money in that time. */
export function returnsOf(accounts: Series[], from: number, end: number): Omit<TradingReturns, 'resultUsd'> | null {
  const used = accounts.filter(a => a.points.length); if (!used.length) return null;
  const last = Math.min(end, Math.max(...used.map(a => a.points.at(-1)!.time))), rows = used.map(a => ({ ...a, moves: [...a.moves, ...hiddenMoves(a, from)] }));
  const value = (t: number) => sum(rows, a => { const p = a.points.at(-1)!; return t > p.time + DAY ? p.value : pointAt(a, t).value; }), profit = (t: number) => sum(rows, a => { const p = a.points.at(-1)!; return t > p.time ? p.profit : profitAt(a, t); });
  const moves = rows.flatMap(a => a.moves).filter(m => m.time > from && m.time <= last).sort((x, y) => x.time - y.time);
  let times = [...new Set([from, ...rows.flatMap(a => a.points.map(p => p.time)).filter(t => t > from && t < last), last])].sort((a, b) => a - b);
  // The time counts from the first money on.
  const begin = times.findIndex((t, i) => Math.abs(value(t)) >= 1 || (times[i + 1] !== undefined && moves.some(m => m.time > t && m.time <= times[i + 1]!))); if (begin < 0 || begin === times.length - 1) return null; times = times.slice(begin);
  let index = 1, high = 1, highTime = times[0]!, fall: TradingReturns['fall'] = null;
  for (let i = 1; i < times.length; i++) {
    const a = times[i - 1]!, b = times[i]!, within = moves.filter(m => m.time > a && m.time <= b), own = value(a) + sum(within, m => Math.max(0, m.usdc)), gain = profit(b) - profit(a);
    // Money that comes in works from the beginning of the day, and money that goes out until its end.
    if (own >= EXCHANGES.returns.leastUsd) index *= Math.max(0, 1 + gain / own);
    if (index >= high) { high = index; highTime = b; } else if (high > 0 && 1 - index / high > (fall ? fall.percent / 100 : 0) + 1e-9) fall = { percent: (1 - index / high) * 100, from: iso(highTime), to: iso(b) };
  }
  const days = (last - times[0]!) / DAY, long = days >= EXCHANGES.returns.leastDays, growth = long ? moneyGrowth(value(times[0]!), value(last), moves.map(m => ({ time: m.within ? m.time - m.within / 2 : m.time, usdc: m.usdc })).filter(m => m.time > times[0]!), times[0]!, last) : null;
  return { from: iso(times[0]!), to: iso(last), days: Math.round(days), tradingPct: long ? percent(index - 1) : null, moneyPct: growth === null ? null : percent(growth - 1), fall: fall && { ...fall, percent: Math.round(fall.percent * 100) / 100 } };
}
function profitAt({ points }: Series, time: number) {
  const next = points.findIndex(p => p.time > time); if (next < 0) return points.at(-1)!.profit; if (!next) return points[0]!.profit;
  const lo = points[next - 1]!, hi = points[next]!; return lo.profit + (hi.profit - lo.profit) * (time - lo.time) / (hi.time - lo.time);
}
