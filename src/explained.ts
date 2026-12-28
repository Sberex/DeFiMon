import config from '../config/config.json' with { type: 'json' };
import type { ExchangeResult } from './exchanges';
import type { HyperliquidResult } from './hyperliquid';
/**
 * Every day's profit has to be explained (Manifest rule 81; docs/derivatives/derivatives-specification.md). Two readings of a wallet on one exchange,
 * and what the exchange's own lists say about the time between them: prices, funding, fees, new and closed trades, coins and money moved.
 * What is left has no explanation. A wrong sign, a missing trade or an old price all end up there.
 */
export const EXPLAINED = config.exchanges.explained;
/** A trade: its size, plus for a long. */
export interface ReadTrade { key: string; size: number; mark: number; entry: number | null; /** Since opening; plus means received. Null when the exchange does not say. */ funding: number | null }
/** Coins, shares and swaps: what one of them is worth. */
export interface ReadCoin { key: string; amount: number; price: number }
/** What an exchange held at one moment, in dollars, as far as the next reading needs it. */
export interface TradingReading { time: string; usd: number; trades: ReadTrade[]; coins: ReadCoin[]; /** Money put in less taken out so far, by the exchange's own record and in its coin, where payments are not listed. */ put?: number }
/** What the lists say about the time between two readings, in dollars. A part that is left out is not known. */
export interface Between { moved?: number; funding?: number; closed?: number; fees?: number }
export interface ExplainedDay {
  from: string; to: string; /** Own money at the beginning. */ start: number; change: number; prices: number; funding: number; fees: number; /** Trades that were opened or closed in between. */ trades: number; /** Price moves of the coins and shares there. */ coins: number; moved: number;
  /** What nothing explains. */ rest: number; /** The exchange has no list that would say more. */ unlisted?: true;
}
const sum = <T,>(all: readonly T[], f: (x: T) => number) => all.reduce((s, x) => s + f(x), 0), cents = (v: number) => Math.round(v * 100) / 100 || 0;
const priced = (key: string, amount: number, usd: number | null): ReadCoin[] => usd === null || !amount ? [] : [{ key, amount, price: usd / amount }];

export function readingOf(r: ExchangeResult, usd: number, time: string): TradingReading {
  return {
    time, usd: cents(usd), trades: r.accounts.flatMap(a => a.trades.filter(t => !t.swap).map((t): ReadTrade => ({ key: `${a.id}|${t.id}|${t.side}`, size: t.side === 'long' ? t.size : -t.size, mark: t.markPrice, entry: t.entryPrice, funding: t.fundingWaits ? null : t.fundingUsd }))),
    coins: [...r.accounts.flatMap(a => [...a.coins.flatMap(c => c.priceUsd === null ? [] : [{ key: `${a.id}|${c.address ?? c.symbol}|${c.note ?? ''}`, amount: c.amount, price: c.priceUsd }]), ...a.trades.flatMap(t => t.swap ? priced(`${a.id}|${t.id}|${t.side}`, t.size, t.valueUsd) : [])]), ...r.shares.flatMap(s => priced(s.id, s.amount, s.valueUsd))],
  };
}
export function readingOfHyperliquid(r: HyperliquidResult, usd: number, time: string): TradingReading {
  const rate = r.usdcUsd ?? 1;
  return {
    time, usd: cents(usd), trades: r.accounts.flatMap(a => a.perps.map((p): ReadTrade => ({ key: `${a.address}|${p.dex ?? ''}:${p.coin}`, size: p.side === 'long' ? p.size : -p.size, mark: p.markPrice * rate, entry: p.entryPrice === null ? null : p.entryPrice * rate, funding: p.fundingUsdc * rate }))),
    coins: r.accounts.flatMap(a => [...a.balances.flatMap(b => priced(`${a.address}|${b.symbol}`, b.amount, b.valueUsdc === null ? null : b.valueUsdc * rate)), ...(a.staked ? priced(`${a.address}|staked`, a.staked.amount, a.staked.valueUsdc === null ? null : a.staked.valueUsdc * rate) : []),
      // A vault names what was paid for the share, so its result per dollar paid is its price.
      ...a.vaults.flatMap(v => priced(`${a.address}|${v.address}`, v.paidUsdc ?? 0, v.equityUsdc * rate))]),
  };
}

/** `known` is empty for an exchange that keeps no lists. */
export function explain(a: TradingReading, b: TradingReading, known: Between = {}): ExplainedDay {
  const now = new Map(b.trades.map(t => [t.key, t])), worth = new Map(b.coins.map(c => [c.key, c.price])), open = (r: TradingReading) => sum(r.trades, t => t.size * (t.mark - (t.entry ?? NaN)));
  // Funding settles in tiny steps and sizes are rounded differently now and then.
  const still = a.trades.length === b.trades.length && a.trades.every(t => { const n = now.get(t.key); return !!n && Math.abs(n.size - t.size) <= Math.abs(t.size) * 1e-9; });
  const prices = sum(a.trades, t => { const n = now.get(t.key); return n ? t.size * (n.mark - t.mark) : 0; }), coins = sum(a.coins, c => worth.has(c.key) ? c.amount * (worth.get(c.key)! - c.price) : 0);
  const paid = still && a.trades.every(t => t.funding !== null && now.get(t.key)!.funding !== null) ? sum(a.trades, t => now.get(t.key)!.funding! - t.funding!) : known.funding;
  const between = still ? 0 : known.closed === undefined ? undefined : known.closed + open(b) - open(a) - prices, trades = between !== undefined && Number.isFinite(between) ? between : undefined, fees = still ? known.fees ?? 0 : known.fees;
  const change = b.usd - a.usd, day = { prices, funding: paid ?? 0, fees: fees ?? 0, trades: trades ?? 0, coins, moved: known.moved ?? 0 }, unlisted = paid === undefined || trades === undefined || fees === undefined || known.moved === undefined;
  const cut = Object.fromEntries(Object.entries(day).map(([k, v]) => [k, cents(v)])) as typeof day;
  return { from: a.time, to: b.time, start: a.usd, change: cents(change), ...cut, rest: cents(change - sum(Object.values(day), x => x)), ...(unlisted ? { unlisted: true } : {}) };
}
/** A rest that is large enough to look into. */
export const partly = (d: Pick<ExplainedDay, 'rest' | 'start'>) => Math.abs(d.rest) > EXPLAINED.restUsd && Math.abs(d.rest) > Math.abs(d.start) * EXPLAINED.restPercent / 100;
/** Adds a day. Two readings that end on the same day (UTC) become one row. */
export function addDay(days: ExplainedDay[], next: ExplainedDay): ExplainedDay[] {
  const last = days.at(-1); if (!last || last.to !== next.from || last.to.slice(0, 10) !== next.to.slice(0, 10)) return [...days, next].slice(-EXPLAINED.days);
  const both = (k: 'change' | 'prices' | 'funding' | 'fees' | 'trades' | 'coins' | 'moved' | 'rest') => cents(last[k] + next[k]);
  return [...days.slice(0, -1), { from: last.from, to: next.to, start: last.start, change: both('change'), prices: both('prices'), funding: both('funding'), fees: both('fees'), trades: both('trades'), coins: both('coins'), moved: both('moved'), rest: both('rest'), ...(last.unlisted || next.unlisted ? { unlisted: true } : {}) }];
}
