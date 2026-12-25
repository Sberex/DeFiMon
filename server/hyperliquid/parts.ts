import type { HyperliquidAccount } from '../../src/hyperliquid.js';
import type { TradeRecords } from '../exchanges/records.js';
import type { Info } from './client.js';
/**
 * What Hyperliquid's records say about the trades of a wallet: funding, the result of closed trades and fees, and what the open trades
 * had won or lost at an earlier moment. The last one is worked out backwards: from today's trades through every fill to that moment.
 */
interface Fill { time: number; tid: number; coin: string; px: string; sz: string; side: 'A' | 'B'; startPosition: string; closedPnl: string; fee: string }
interface Payment { time: number; hash: string; delta: { coin: string; usdc: string } }
const HOUR = 3_600_000, /** Hyperliquid gives the latest 10,000 trades of an account. */ MOST_FILLS = 10_000, FUNDING_PAGES = 60;
const num = (v: unknown) => { const n = Number(v); if (v === null || v === undefined || v === '' || !Number.isFinite(n)) throw new Error('Hyperliquid gave a number that cannot be read'); return n; };
const isPerp = (coin: string) => !/^[@#+]|\//.test(coin);
type Held = { size: number; entry: number };
const same = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, Math.abs(a)) * 1e-9, change = (f: Fill) => (f.side === 'B' ? 1 : -1) * num(f.sz), sizeAfter = (f: Fill) => num(f.startPosition) + change(f);
/** The size and the opening price of a trade before a fill, from those after it. */
export function before(after: Held, f: Fill): Held {
  const start = num(f.startPosition), traded = change(f), price = num(f.px); if (!start) return { size: 0, entry: 0 };
  // A part that was closed names its profit, and with it the opening price.
  if (start > 0 !== traded > 0) return { size: start, entry: price - num(f.closedPnl) / (Math.min(Math.abs(start), Math.abs(traded)) * Math.sign(start)) };
  return { size: start, entry: (after.entry * after.size - price * traded) / start };
}
/**
 * What was held of one market at a moment, by undoing the fills after it, latest first. Fills of the same instant come in no
 * order, so each time the one that leads to what is held is taken. Null when one is missing in between.
 */
export function heldAt(now: Held, fills: Fill[], after: number): Held | null {
  const left = fills.filter(f => f.time > after).sort((x, y) => y.time - x.time); let held: Held | null = null;
  while (left.length) {
    const together = left.filter(f => f.time === left[0]!.time), was = held;
    // Trades go on while the account is read, so the size comes from the last fill and only the opening price from today.
    const f = was ? together.find(f => same(was.size, sizeAfter(f))) : together.find(f => !together.some(g => g !== f && same(num(g.startPosition), sizeAfter(f)))) ?? together[0]; if (!f) return null;
    held = before(was ?? { size: sizeAfter(f), entry: now.size * sizeAfter(f) > 0 ? now.entry : NaN }, f); left.splice(left.indexOf(f), 1);
  }
  return held ?? now;
}
/** `from`: the earliest moment that will be asked for. All moments in seconds, all amounts in USDC. */
export function readTrades(info: Info, accounts: Pick<HyperliquidAccount, 'address' | 'perps'>[], from: number, end: number, pause: (weight: number) => Promise<void> = async () => {}): TradeRecords {
  const ask = async <T,>(request: Parameters<Info>[0], rows: (answer: T) => number) => { const answer = await info<T>(request); await pause(20 + Math.ceil(rows(answer) / 20)); return answer; };
  // Only the latest trades are given. Where the list is cut, it is complete from its first one on.
  const allFills = new Map<string, Promise<{ since: number; fills: Fill[] }>>(), fillsOf = (user: string) => { if (!allFills.has(user)) allFills.set(user, (async () => {
    const seen = new Map<string, Fill>();
    for (let next = from * 1000; ;) {
      const rows = await ask<Fill[]>({ type: 'userFillsByTime', user, startTime: next, endTime: end * 1000 }, r => r.length), known = seen.size;
      for (const f of rows) seen.set(`${f.tid}|${f.coin}|${f.side}|${f.startPosition}`, f);
      if (rows.length < 2_000 || seen.size === known) break;
      next = rows.at(-1)!.time;
    }
    const all = [...seen.values()]; return { since: all.length < MOST_FILLS - 100 ? from * 1000 : Math.min(...all.map(f => f.time)) + 1, fills: all.filter(f => isPerp(f.coin)) };
  })()); return allFills.get(user)!; };
  const funding = async (user: string, a: number, b: number) => {
    const seen = new Map<string, number>();
    for (let next = a * 1000 + 1, page = 0; ; page++) {
      if (page >= FUNDING_PAGES) return null;
      const rows = await ask<Payment[]>({ type: 'userFunding', user, startTime: next, endTime: b * 1000 }, r => r.length), known = seen.size;
      for (const p of rows) seen.set(`${p.time}|${p.delta.coin}`, num(p.delta.usdc));
      if (rows.length < 500 || seen.size === known) return [...seen.values()];
      next = rows.at(-1)!.time;
    }
  };
  const prices = new Map<string, Promise<number>>(), priceAt = (coin: string, time: number) => { const key = `${coin}|${time}`; if (!prices.has(key)) prices.set(key, (async () => {
    const at = time * 1000, rows = await ask<{ t: number; o: string; c: string }[]>({ type: 'candleSnapshot', req: { coin, interval: '1h', startTime: at - 2 * HOUR, endTime: at + HOUR } }, r => r.length), now = rows.find(r => r.t === at), last = rows.filter(r => r.t < at).at(-1);
    if (!now && !last) throw new Error(`No price for ${coin}`); return num(now ? now.o : last!.c);
  })()); return prices.get(key)!; };
  const nameOf = (p: { dex: string | null; coin: string }) => p.dex ? `${p.dex}:${p.coin}` : p.coin, total = (all: number[]) => all.reduce((s, x) => s + x, 0);
  const openAt = async (time: number) => {
    if (time >= end) return total(accounts.flatMap(a => a.perps.map(p => p.unrealizedPnlUsdc)));
    let sum = 0;
    for (const a of accounts) {
      const { since, fills } = await fillsOf(a.address), now = new Map(a.perps.map(p => [nameOf(p), { size: p.size * (p.side === 'long' ? 1 : -1), entry: p.entryPrice ?? NaN }])); if (time * 1000 < since) return null;
      for (const coin of new Set([...now.keys(), ...fills.map(f => f.coin)])) {
        const held = heldAt(now.get(coin) ?? { size: 0, entry: 0 }, fills.filter(f => f.coin === coin), time * 1000); if (!held || held.size && !Number.isFinite(held.entry)) return null;
        if (held.size) sum += held.size * (await priceAt(coin, time) - held.entry);
      }
    }
    return sum;
  };
  return {
    openAt,
    async parts(a, b) {
      const paid: number[] = [], closed: number[] = [], fees: number[] = []; let trades = true, payments = true;
      for (const { address } of accounts) {
        const list = await funding(address, a, b), { since, fills } = await fillsOf(address); if (list) paid.push(...list); else payments = false;
        if (a * 1000 < since && since > from * 1000) trades = false; else for (const f of fills) if (f.time > a * 1000 && f.time <= b * 1000) { closed.push(num(f.closedPnl)); fees.push(-num(f.fee)); }
      }
      return { ...(payments ? { received: total(paid.filter(x => x > 0)), paid: total(paid.filter(x => x < 0)) } : {}), ...(trades ? { closed: total(closed), fees: total(fees) } : {}) };
    },
  };
}
