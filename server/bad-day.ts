import { MARKETS, type BadDay, type DayMoves, type MarketFacts, type TradingDays } from '../src/bad-day.js';
import type { ExchangeResult } from '../src/exchanges.js';
import type { HyperliquidResult } from '../src/hyperliquid.js';
import { closeOn, createPriceDays, dayNumber, movesKnown, type Closes, type PriceDays } from './price-days.js';
/**
 * What the trades that are open now would have made on each of the last 365 days (Manifest rule 84). The average of the worst 2.5% of
 * those days is a bad day. Coins behind the trades whose price moves are in it, because they are lost on the same day.
 */
export interface DayBet { coin: string; /** Plus for a long and for a coin that is held. */ usd: number; closes: Closes | null }
const RULES = MARKETS.badDay, DAY = 86_400_000, dateOf = (day: number) => new Date(day * DAY).toISOString().slice(0, 10), sum = <T,>(all: T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0);
const moveOn = (c: Closes | null, day: number) => { const now = c && closeOn(c, day), before = c && closeOn(c, day - 1); return now === null || !before ? null : now / before - 1; };
/** `today` is not over yet, so the last day that counts is the one before. */
export function badDay(bets: DayBet[], today: number): BadDay | null {
  const size = sum(bets, b => Math.abs(b.usd)); if (!size) return null;
  const good = bets.filter(b => movesKnown(b.closes) >= RULES.leastDays), covered = sum(good, b => Math.abs(b.usd)), known = covered / size, results: { loss: number; day: number }[] = [];
  for (let day = today - RULES.days; day < today; day++) {
    let there = 0, made = 0; for (const b of good) { const move = moveOn(b.closes, day); if (move === null) continue; there += Math.abs(b.usd); made += b.usd * move; }
    if (covered > 0 && there >= covered * RULES.knownPercent / 100) results.push({ loss: -made, day });
  }
  const days = results.length; if (known * 100 < RULES.knownPercent || days < RULES.leastDays) return { known, days, usd: null, worst: null };
  results.sort((a, b) => b.loss - a.loss); const bad = results.slice(0, Math.max(1, Math.round(days * RULES.worstPercent / 100)));
  return { known, days, usd: Math.max(0, sum(bad, r => r.loss) / bad.length), worst: { usd: Math.max(0, results[0]!.loss), on: dateOf(results[0]!.day) } };
}
/** From the close of the day before to the close of this day, or to its lowest price. */
export function movesOn(bets: DayBet[], day: number, lowest = false): DayMoves {
  const moves: Record<string, number> = {}, missing: string[] = [];
  for (const b of bets) { if (b.coin in moves) continue; const before = lowest && b.closes ? closeOn(b.closes, day - 1) : null, move = lowest ? before && b.closes?.crashLow ? b.closes.crashLow / before - 1 : null : moveOn(b.closes, day); if (move === null) { if (!missing.includes(b.coin)) missing.push(b.coin); } else moves[b.coin] = move; }
  return { on: dateOf(day), moves, missing: missing.filter(c => !(c in moves)) };
}
/** Several questions at a time, never all of them. */
async function each<T>(all: T[], run: (x: T) => Promise<void>, atOnce = 5) { const queue = [...all]; await Promise.all(Array.from({ length: atOnce }, async () => { for (let x = queue.shift(); x; x = queue.shift()) await run(x); })); }

interface Account { bets: DayBet[]; /** The same trades with their facts, where an average day of the market says more than the last 24 hours. */ traded: { bet: DayBet; facts?: MarketFacts; price: number }[]; put: (day: BadDay) => void }
/**
 * Adds a bad day to every account that trades, and the two test days for the whole wallet. It never fails and never waits longer than its
 * limit: prices that are late are kept for the next check, and this one says nothing about them.
 */
export function createBadDays(prices: PriceDays = createPriceDays(), now: () => number = Date.now, limitMs = RULES.seconds * 1000) {
  return async (hyperliquid?: HyperliquidResult | null, exchanges: ExchangeResult[] = []): Promise<TradingDays | null> => {
    const wanted = new Map<string, { usd: number; bets: DayBet[]; read: () => Promise<Closes | null> }>(), accounts: Account[] = [], rate = hyperliquid?.usdcUsd ?? null;
    const bet = (list: DayBet[], key: string, coin: string, usd: number, read: () => Promise<Closes | null>) => { const b = { coin, usd, closes: null }; list.push(b); const w = wanted.get(key) ?? { usd: 0, bets: [], read }; w.usd += Math.abs(usd); w.bets.push(b); wanted.set(key, w); return b; };
    const held = (list: DayBet[], symbol: string, usd: number) => { if (usd) bet(list, `hyperliquid:${symbol}`, symbol, usd, () => prices.hyperliquid(symbol)); };
    for (const a of hyperliquid?.accounts ?? []) if (a.perps.length && rate) {
      const list: DayBet[] = [], traded: Account['traded'] = []; accounts.push({ bets: list, traded, put: day => { a.badDay = day; } });
      for (const p of a.perps) { const name = p.dex ? `${p.dex}:${p.coin}` : p.coin; traded.push({ facts: p.facts, price: p.markPrice, bet: bet(list, `hyperliquid:${name}`, p.coin, (p.side === 'long' ? 1 : -1) * p.valueUsdc * rate, () => prices.hyperliquid(name)) }); }
      for (const b of a.balances) if (b.symbol !== 'USDC' && a.pools.some(p => p.balances)) held(list, b.symbol.replace(/^U(?=BTC$|ETH$|SOL$)/, ''), (b.valueUsdc ?? 0) * rate);
    }
    for (const r of exchanges) for (const a of r.accounts) if (a.trades.some(t => !t.swap)) {
      const list: DayBet[] = [], traded: Account['traded'] = []; accounts.push({ bets: list, traded, put: day => { a.badDay = day; } });
      for (const t of a.trades) if (!t.swap) traded.push({ facts: t.facts, price: t.markPrice, bet: bet(list, `${r.exchange}:${t.id.split(':')[0]}:${t.market}`, t.coin, (t.side === 'long' ? 1 : -1) * t.sizeUsd, () => prices.of(r.exchange, t)) });
      for (const c of a.coins) if (!c.stable && c.backs) held(list, c.symbol, c.valueUsd ?? 0);
    }
    if (!accounts.length) return null;
    // The largest first, until nearly everything is known. BTC and ETH are asked for the coins that lie beside the trades.
    const all = [...wanted.values()].sort((a, b) => b.usd - a.usd), total = sum(all, w => w.usd); let seen = 0;
    const asked = all.filter((w, i) => { const take = i < MARKETS.badDay.mostMarkets && seen < total * 0.98; seen += w.usd; return take; }), beside: DayBet[] = ['BTC', 'ETH'].map(coin => ({ coin, usd: 0, closes: null }));
    const reading = Promise.all([each(asked, async w => { const closes = await w.read().catch(() => null); for (const b of w.bets) b.closes = closes; }), ...beside.map(async b => { b.closes = await prices.hyperliquid(b.coin).catch(() => null); })]);
    let timer: ReturnType<typeof setTimeout> | undefined; const late = new Promise<true>(resolve => { timer = setTimeout(() => resolve(true), limitMs); });
    try { if (await Promise.race([reading.then(() => false as const), late])) return null; } finally { clearTimeout(timer); }
    const today = dayNumber(now()); for (const a of accounts) {
      const day = badDay(a.bets, today); if (day) a.put(day);
      for (const t of a.traded) if (t.facts && t.bet.closes?.units !== undefined) t.facts.day = t.bet.closes.units * t.price;
    }
    const every = accounts.flatMap(a => a.bets), whole = badDay(every, today), on = (date: string, lowest = false) => { const m = movesOn([...every, ...beside], dayNumber(Date.parse(date)), lowest); return Object.keys(m.moves).length ? m : null; };
    return { worst: whole?.worst ? on(whole.worst.on) : null, crash: on(RULES.crashDay, true) };
  };
}
