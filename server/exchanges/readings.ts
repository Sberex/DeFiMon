import { EXPLAINED } from '../../src/explained.js';
import { exchangeValue, type ExchangeId, type ExchangeResult } from '../../src/exchanges.js';
import type { NetworkId } from '../../src/types.js';
import type { ExchangeReading, SavedExchange } from '../../src/wallet-months.js';
import type { ExchangePast, PastMove } from '../hyperliquid/past.js';
import { EXCHANGES } from './client.js';
/**
 * Month starts of the exchanges that keep no usable record of past days, from what DeFiMon itself saw at every rebuild
 * (docs/derivatives/trading-exchanges.md, "Exchanges without records"). Between two readings the value changes by the money that moved, which the
 * contracts name, and by the result. What was there before the first reading is not known, and is never called zero.
 */
const RECORDS = EXCHANGES.records, seconds = (time: string) => Date.parse(time) / 1000, iso = (time: number) => new Date(time * 1000).toISOString(), round = (v: number) => Math.round(v * 100) / 100, sum = (all: number[]) => all.reduce((s, x) => s + x, 0);
/** Dollars paid into (+) or out of (−) the account. Null when a coin in it has no price. */
export interface Payment { time: number; usd: number | null; hash: string; /** Null when the money came from or went to a wallet that is not looked at. */ network: NetworkId | null }
/** Pool shares that lie in the wallet as a coin: the replay of the network follows them. */
export const walletShares = (r: ExchangeResult | null) => new Set((r?.shares ?? []).filter(s => s.token).map(s => s.id));
/** The exchange's answer without those shares. */
export const ownPart = (r: ExchangeResult): ExchangeResult => ({ ...r, shares: r.shares.filter(s => !s.token) });
export function readNow(r: ExchangeResult | null, end: number): ExchangeReading { const all = r ? exchangeValue(r) : 0, usd = r ? exchangeValue(ownPart(r)) : 0; return { time: iso(end), usd: round(usd), sharesUsd: round(all - usd) }; }
/** Earlier readings that can be built on: those that leave the wallet's own coins out, unless the last one is older than the transactions that were read. */
export function usableReadings(saved: SavedExchange | undefined, from: number, end: number): ExchangeReading[] {
  const had = (saved?.readings ?? []).filter(r => r.sharesUsd !== undefined && seconds(r.time) < end); return had.length && seconds(had.at(-1)!.time) >= from ? had : [];
}
/** Of past months only the readings next to a month start are kept. What nobody could explain moves on to the next one kept. */
export function pruned(all: ExchangeReading[]): ExchangeReading[] {
  const month = (r: ExchangeReading | undefined) => r?.time.slice(0, 7), out: ExchangeReading[] = []; let waits = 0;
  all.forEach((r, i) => {
    if (i && i < all.length - 1 && month(r) === month(all[i - 1]) && month(r) === month(all[i + 1])) { waits += r.unseenUsd ?? 0; return; }
    out.push(waits ? { ...r, unseenUsd: round((r.unseenUsd ?? 0) + waits) } : r); waits = 0;
  });
  return out;
}

export interface FollowRequest {
  place: ExchangeId; /** Null when the exchange was asked and the wallet has nothing there. */ now: ExchangeResult | null; had: ExchangeReading[]; payments: Payment[]; end: number;
  /** How much of the change since the last reading the prices of the trades and coins there explain, given what was paid. */ explained?: (moved: number) => number;
}
export interface Followed {
  first: { time: number; usd: number }; /** The wallet had something there at one of the readings, or paid. */ used: boolean; /** To save for the next rebuild. */ readings: ExchangeReading[];
  /** A month start after this moment rests on an incomplete answer and is not to be kept. */ surely: number; past: (times: number[]) => ExchangePast;
}
export function followReadings({ place, now, had, payments: found, end, explained = () => 0 }: FollowRequest): Followed | null {
  const whole = now?.status !== 'partial'; if (!whole && !had.length) return null;
  const payments = [...found].sort((a, b) => a.time - b.time);
  const all = [...had, readNow(now, end)], between = (a: number, b: number) => payments.filter(p => p.time > a && p.time <= b), paid = (list: Payment[]) => sum(list.map(p => p.usd ?? 0)), first = { time: seconds(all[0]!.time), usd: all[0]!.usd };
  for (let i = 1; i < all.length; i++) {
    const a = all[i - 1]!, b = all[i]!, latest = i === all.length - 1; if (b.unseenUsd !== undefined) continue;
    const inside = between(seconds(a.time), seconds(b.time)), moved = paid(inside), gain = b.usd - a.usd - moved, own = a.usd + sum(inside.map(p => Math.max(0, p.usd ?? 0)));
    // Not known: a payment without a price, an answer with a gap, and an Aster account that went private, which looks like an empty one.
    const unsure = inside.some(p => p.usd === null) || latest && !whole || place === 'aster' && !b.usd;
    // A loss can take everything. A gain this large needs a reason, or it may be money that came in unseen.
    const tooMuch = gain > EXPLAINED.restUsd && gain > own * RECORDS.mostGainPercent / 100 && (latest ? explained(moved) : 0) < gain / 2;
    all[i] = { ...b, unseenUsd: (unsure || tooMuch) && Math.abs(gain) >= 1 ? round(gain) : 0 };
  }
  const readings = all.map(r => ({ time: seconds(r.time), usd: r.usd, unseen: r.unseenUsd ?? 0 }));
  const valueAt = (time: number) => {
    const exact = readings.find(r => Math.abs(r.time - time) <= RECORDS.sameMinutes * 60); if (exact) return { usdc: exact.usd, low: exact.usd, high: exact.usd };
    const next = readings.findIndex(r => r.time > time), lo = readings[next - 1]!, hi = readings[next]!, start = lo.usd + paid(between(lo.time, time)), inside = between(lo.time, hi.time), gain = hi.usd - lo.usd - paid(inside) - hi.unseen;
    // An empty account wins and loses nothing before the first payment into it, nor after the last one out of it.
    const from = lo.usd < 1 && !lo.unseen && inside.length ? inside[0]!.time : lo.time, until = hi.usd < 1 && !hi.unseen && inside.length ? inside.at(-1)!.time : hi.time, part = until > from ? Math.min(1, Math.max(0, (time - from) / (until - from))) : time < from ? 0 : 1;
    const ends = part <= 0 && !hi.unseen ? [0] : part >= 1 && !hi.unseen ? [gain] : [0, gain, hi.unseen, gain + hi.unseen];
    return { usdc: Math.max(0, start + gain * part), low: Math.max(0, start + Math.min(...ends)), high: Math.max(0, start + Math.max(...ends)) };
  };
  const real = between(first.time, end).filter(p => p.usd !== null && Math.abs(p.usd) >= 0.01), move = (time: number, usd: number, hash: string, more: Partial<PastMove>): PastMove => ({ time, usdc: usd, coin: 'USD', amount: usd, hash, other: null, bridge: true, network: null, count: 1, ...more });
  const moves = [...real.map(p => move(p.time, p.usd!, p.hash, { network: p.network })), ...readings.flatMap((r, i) => i && r.unseen ? [move(r.time - 1, r.unseen, `seen:${iso(r.time).slice(0, 10)}`, { within: r.time - readings[i - 1]!.time, unexplained: true })] : [])].sort((a, b) => a.time - b.time);
  return { first, used: readings.some(r => r.usd > 0) || real.length > 0, readings: pruned(whole ? all : all.slice(0, -1)), surely: whole ? end : seconds(had.at(-1)!.time), past: times => ({ values: times.map(time => ({ time, ...valueAt(time) })), moves, leaders: new Map() }) };
}
/** The first month start that is known. */
export const knownFrom = (first: { time: number }) => first.time - RECORDS.sameMinutes * 60;
