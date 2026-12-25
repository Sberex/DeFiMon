import type { ExchangeId, ExchangeTrade } from '../src/exchanges.js';
import { MARKETS } from '../src/bad-day.js';
import { Refused, createAsk, num, type Ask } from './exchanges/client.js';
/**
 * Closing prices of each day for a market, from the exchange where the trade is open, or from Hyperliquid by the name of the coin. These
 * are questions about markets: no wallet is ever named. One answer serves everybody until the next day begins.
 */
const DAY = 86_400_000, HYPERLIQUID = 'https://api.hyperliquid.xyz/info', MOST_KEPT = 600, whole = 1e18;
/** One price for each day from `first` (days since 1970) on; null for a day without one. */
export interface Closes { first: number; prices: (number | null)[]; /** The lowest price on the day of `crashDay`. */ crashLow?: number; /** What this market traded on an average day of the last month, in coins. */ units?: number }
export const dayNumber = (ms: number) => Math.floor(ms / DAY);
export const closeOn = (c: Closes, day: number) => c.prices[day - c.first] ?? null;
/** How many days have a price for themselves and for the day before. */
export const movesKnown = (c: Closes | null) => c ? c.prices.reduce<number>((n, p, i) => n + (i > 0 && p !== null && c.prices[i - 1] !== null ? 1 : 0), 0) : 0;
const CRASH = dayNumber(Date.parse(MARKETS.badDay.crashDay));
function toCloses(rows: [ms: number, close: number, low: number, units: number][]): Closes | null {
  const good = rows.filter(([t, c]) => Number.isFinite(t) && c > 0).map(([t, c]) => [dayNumber(t), c] as const); if (!good.length) return null;
  const first = Math.min(...good.map(r => r[0])), last = Math.max(...good.map(r => r[0])), prices: (number | null)[] = Array(last - first + 1).fill(null);
  for (const [day, c] of good) prices[day - first] = c;
  const crashLow = rows.find(([t]) => dayNumber(t) === CRASH)?.[2], month = rows.filter(([t, , , units]) => dayNumber(t) < last && dayNumber(t) >= last - 30 && Number.isFinite(units)), units = month.length >= 7 ? month.reduce((s, r) => s + r[3], 0) / month.length : null;
  return { first, prices, ...(crashLow! > 0 ? { crashLow } : {}), ...(units === null ? {} : { units }) };
}
/** Hyperliquid's names: thousands are written k, and shares, metals and fuels are traded on its market "xyz". */
const NAMES: Record<string, string> = { XAU: 'GOLD', XAG: 'SILVER', WTI: 'CL', WTIOIL: 'CL', USOIL: 'CL' };
const elsewhere = (t: Pick<ExchangeTrade, 'coin' | 'kind'>) => t.kind === 'other' ? `xyz:${NAMES[t.coin] ?? t.coin}` : t.coin.replace(/^1000(?=[A-Z])/, 'k');
export type Market = Pick<ExchangeTrade, 'id' | 'market' | 'coin' | 'kind'>;
export function createPriceDays(ask: Ask = createAsk(undefined, []), now: () => number = Date.now) {
  const saved = new Map<string, { day: number; closes: Promise<Closes | null> }>(), from = () => now() - (MARKETS.badDay.days + MARKETS.badDay.moreDays) * DAY;
  /** "No such market" is an answer. A fault is not, so it is asked again the next time. */
  const keep = (key: string, read: () => Promise<Closes | null>) => {
    const day = dayNumber(now()), old = saved.get(key); if (old?.day === day) return old.closes;
    const closes = read().catch(error => { if (error instanceof Refused && error.status !== 429) return null; saved.delete(key); throw error; }); saved.delete(key); saved.set(key, { day, closes });
    if (saved.size > MOST_KEPT) saved.delete(saved.keys().next().value!); return closes;
  };
  // Hyperliquid counts the questions of everybody here together, and the balances of wallets come first.
  let asked: number[] = [];
  const allowed = () => { const t = now(); asked = asked.filter(x => t - x < 60_000); if (asked.length >= MARKETS.badDay.hyperliquidAMinute) throw new Error('Enough questions for this minute'); asked.push(t); };
  const hyperliquid = (coin: string) => keep(`hyperliquid:${coin}`, async () => { allowed(); return toCloses((await ask<{ t: number; c: string; l: string; v: string }[] | null>(HYPERLIQUID, { type: 'candleSnapshot', req: { coin, interval: '1d', startTime: from(), endTime: now() } }) ?? []).map(c => [c.t, num(c.c), num(c.l), num(c.v)])); });
  const lighter = (host: string) => (t: Market) => async () => toCloses((await ask<{ c?: { t: number; c: number; l: number; v: number }[] }>(`https://${host}/api/v1/candles?market_id=${encodeURIComponent(t.id)}&resolution=1d&start_timestamp=${from()}&end_timestamp=${now()}&count_back=${MARKETS.badDay.days + MARKETS.badDay.moreDays}`)).c?.map(c => [c.t, c.c, c.l, c.v]) ?? []);
  const own: Partial<Record<ExchangeId, (t: Market) => () => Promise<Closes | null>>> = {
    lighter: lighter('mainnet.zklighter.elliot.ai'), 'lighter-robinhood': lighter('api.rh.lighter.xyz'),
    aster: t => async () => toCloses((await ask<[number, string, string, string, string, string][]>(`https://fapi.asterdex.com/fapi/v3/klines?symbol=${encodeURIComponent(t.market)}&interval=1d&limit=${MARKETS.badDay.days + MARKETS.badDay.moreDays}`)).map(c => [c[0], num(c[4]), num(c[3]), num(c[5])])),
    arcus: t => async () => toCloses((await ask<{ candles: { openTime: number; close: string; low: string; volume: string }[] }>(`https://api.arcus.xyz/v1/candles?market=${encodeURIComponent(t.market)}&timeframe=1d&from=${from()}000&to=${now()}000`)).candles.map(c => [c.openTime / 1000, num(c.close), num(c.low), num(c.volume)])),
    nado: t => async () => toCloses((await ask<{ candlesticks: { timestamp: string; close_x18: string; low_x18: string; volume: string }[] }>('https://archive.prod.nado.xyz/v1', { candlesticks: { product_id: Number.parseInt(t.id, 10), granularity: 86_400, limit: MARKETS.badDay.days + MARKETS.badDay.moreDays } })).candlesticks.map(c => [num(c.timestamp) * 1000, num(c.close_x18) / whole, num(c.low_x18) / whole, num(c.volume) / whole])),
    polymarket: t => async () => toCloses((await ask<{ data: [number, string, string, string, string, string][] }>(`https://api.perpetuals.polymarket.com/v1/info/klines?instrument_id=${encodeURIComponent(t.id)}&interval=1d&start_timestamp=${from()}&end_timestamp=${now()}`)).data.map(c => [c[0], num(c[4]), num(c[3]), num(c[5])])),
  };
  return {
    hyperliquid,
    /** The longer of the two records, when the exchange's own does not reach back a year. */
    async of(exchange: ExchangeId, t: Market): Promise<Closes | null> {
      const read = own[exchange], mine = read ? await keep(`${exchange}:${t.id}`, read(t)).catch(() => null) : null; if (movesKnown(mine) >= MARKETS.badDay.days) return mine;
      const other = await hyperliquid(elsewhere(t)).catch(() => null); if (movesKnown(other) <= movesKnown(mine)) return mine;
      const { units: _, ...longer } = other!; return mine?.units === undefined ? longer : { ...longer, units: mine.units };
    },
  };
}
export type PriceDays = ReturnType<typeof createPriceDays>;
