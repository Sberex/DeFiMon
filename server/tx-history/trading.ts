import { exchangeIds, exchangeValue, type ExchangeResult } from '../../src/exchanges.js';
import { addDay, explain, readingOf, readingOfHyperliquid, type Between, type TradingReading } from '../../src/explained.js';
import { hyperliquidTotals, type HyperliquidResult } from '../../src/hyperliquid.js';
import type { HistoryPlace } from '../../src/networks.js';
import type { TradingAccounts } from '../../src/wallet-months.js';
import { returnsOf } from '../exchanges/performance.js';
import type { TradeRecords } from '../exchanges/records.js';
import type { ExchangePast } from '../hyperliquid/past.js';
/**
 * Every rebuild reads the trading exchanges again. The profit since the last reading is explained by what the exchange's lists say, and the
 * two returns come from its record of values (docs/derivatives/trading-exchanges.md, "In History").
 */
/** An exchange with a past: what it says, and dollars for one of the coin it counts in. */
export interface PastPlace { records: Pick<ExchangePast, 'moves' | 'accounts'> & TradeRecords; price: (time: number) => number; /** What the rebuild books as made there. */ resultUsd: number; /** Pool shares in the wallet, which the network's replay follows. */ apart?: ReadonlySet<string> }
export interface FollowInput {
  hyperliquid?: HyperliquidResult | null; exchanges?: ExchangeResult[]; saved?: TradingAccounts[]; from: number; end: number; log?: (message: string) => void;
  past: Map<HistoryPlace, PastPlace>;
}
const seconds = (time: string) => Date.parse(time) / 1000;
/** A reading without the shares that count as coins of the wallet. */
export const withoutShares = (r: TradingReading, apart: ReadonlySet<string> = new Set()): TradingReading => ({ ...r, usd: Math.round((r.usd - r.coins.reduce((s, c) => s + (apart.has(c.key) ? c.amount * c.price : 0), 0)) * 100) / 100, coins: r.coins.filter(c => !apart.has(c.key)) });
export async function followTrading({ hyperliquid, exchanges = [], saved = [], from, end, past, log = () => {} }: FollowInput): Promise<TradingAccounts[]> {
  const time = new Date(end * 1000).toISOString(), now = new Map<HistoryPlace, TradingReading>(), out: TradingAccounts[] = [];
  if (hyperliquid && hyperliquid.status !== 'error') now.set('hyperliquid', readingOfHyperliquid(hyperliquid, hyperliquidTotals(hyperliquid).valueUsd, time));
  for (const r of exchanges) if (r.status !== 'error') now.set(r.exchange, readingOf(r, exchangeValue(r), time));
  for (const place of ['hyperliquid', ...exchangeIds] as const) {
    const before = saved.find(s => s.place === place), found = past.get(place), had = before && { ...before, reading: withoutShares(before.reading, found?.apart) }, seen = now.get(place), latest = seen && withoutShares(seen, found?.apart);
    // Not read this time: the next rebuild explains both days together.
    if (!latest) { if (had) out.push(had); continue; }
    const reading: TradingReading = { ...latest, ...(found?.records.put === undefined ? {} : { put: found.records.put }) }; if (!had && !reading.usd && !reading.trades.length) continue;
    let days = had?.days ?? [];
    if (had && seconds(had.reading.time) < end) {
      let known: Between = {};
      if (found) try { known = await between(found, had.reading, reading, end); } catch (error) { log(`${place}: the day was not explained (${error instanceof Error ? error.message : 'error'})`); out.push(had); continue; }
      if (had.reading.usd || reading.usd) days = addDay(days, explain(had.reading, reading, known));
    }
    const returns = found?.records.accounts && returnsOf(found.records.accounts, from, end); if (!reading.usd && !days.some(d => d.change) && !returns) continue;
    out.push({ place, reading, days, ...(returns ? { returns: { ...returns, resultUsd: Math.round(found!.resultUsd * 100) / 100 } } : {}) });
  }
  return out;
}
async function between({ records, price }: { records: Pick<ExchangePast, 'moves'> & TradeRecords; price: (time: number) => number }, a: TradingReading, b: TradingReading, end: number): Promise<Between> {
  const start = seconds(a.time), rate = price(end), { received, paid, closed, fees } = await records.parts(start, end);
  const moved = a.put !== undefined && b.put !== undefined ? (Math.abs(b.put - a.put) < 1 ? 0 : (b.put - a.put) * rate) : records.moves.reduce((s, m) => s + (m.time > start && m.time <= end ? m.usdc * price(m.time) : 0), 0);
  return { moved, ...(received === undefined || paid === undefined ? {} : { funding: (received + paid) * rate }), ...(closed === undefined ? {} : { closed: closed * rate }), ...(fees === undefined ? {} : { fees: fees * rate }) };
}
