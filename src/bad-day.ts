import config from '../config/config.json' with { type: 'json' };
import type { ExchangeTrade } from './exchanges';
/**
 * A bad day, from the trades a wallet has now (docs/derivatives/derivatives-specification.md, Risk, part 4), and what is known about the market of each
 * trade: how much it trades in a day, and how far the exchange's price is from the price outside (part "Is the price right?").
 */
export const MARKETS = config.exchanges.markets;
export interface BadDay {
  /** The part of the size of the trades whose daily prices are known. */ known: number; /** How many days were looked at. */ days: number;
  /** The average loss on the worst days. Null when too little is known. */ usd: number | null; /** The largest loss of one day, and which day. */ worst: { usd: number; on: string } | null;
}
/** What each coin did on one day, as a fraction. `missing`: coins of the trades that have no price for that day. */
export interface DayMoves { on: string; moves: Record<string, number>; missing: string[] }
export interface TradingDays { /** The worst day of the last year for the trades that are open now. */ worst: DayMoves | null; /** A day on which the whole market fell. */ crash: DayMoves | null }
export interface MarketFacts { /** What the market trades in a day, in the unit of the size. Null when the exchange does not say. */ day: number | null; /** The exchange's price against the price outside, read at the same moment, as a fraction. Null when it names none. */ apart: number | null }
type Traded = { kind: ExchangeTrade['kind']; facts?: MarketFacts };
/** The size against what the market trades in a day, when that is large. */
export const largePart = (size: number, facts?: MarketFacts) => { const part = facts?.day != null ? size / Math.max(1, facts.day) : 0; return part * 100 > MARKETS.largeTradePercent ? part : null; };
export const farApart = (facts?: MarketFacts) => facts?.apart != null && Math.abs(facts.apart) * 100 > MARKETS.priceApartPercent ? facts.apart : null;
/** Shares, metals and fuels have no market outside from Friday evening to Sunday evening (UTC). Then the exchange's own price is all there is. */
export const outsideClosed = (at: number) => { const d = new Date(at), day = d.getUTCDay(), hour = d.getUTCHours(); return day === 6 || day === 5 && hour >= 21 || day === 0 && hour < 22; };
export const ownPriceOnly = (t: Traded, at: number) => !!t.facts && t.facts.apart === null || t.kind === 'other' && outsideClosed(at);
