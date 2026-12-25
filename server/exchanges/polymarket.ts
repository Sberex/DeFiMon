import type { ExchangeResult, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { EXCHANGES, factsOf, known, label, need, num, Refused, remember, type Ask } from './client.js';
import type { DollarPrice } from './dollar-coins.js';
/**
 * Polymarket Perps. Only the account's total and the open trades are public: no coins, no funding paid and not whether a trade has money
 * of its own. So the money beside the trades is the total less their results, and all trades are taken to share it.
 */
const API = 'https://api.perpetuals.polymarket.com/v1/info/', APP = 'https://polymarket.com/perps', SETTLES = 'PUSD', SETTLES_AT = '0xc011a7e12a19f7b1f670d46f03b03f3342e82dfb', HOURS_A_YEAR = 8760;
interface RawPosition { instrument_id: number; symbol: string; size: string; entry_price: string; leverage: number; unrealized_pnl: string }
interface Instrument { instrument_id: number; base_asset: string; category: string; funding_interval: string; max_leverage: number }
const total = (all: number[]) => all.reduce((s, x) => s + x, 0);

export function createPolymarket(ask: Ask, dollarPrice: DollarPrice, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000;
  const markets = remember(keep, async () => new Map((await ask<Instrument[]>(`${API}instruments`)).map(m => [m.instrument_id, m])), 3 * keep, now);
  const rates = remember(keep, async () => new Map((await ask<{ instrument_id: number; funding_rate: string; mark_price?: string; index_price?: string }[]>(`${API}tickers`)).map(t => [t.instrument_id, { rate: num(t.funding_rate), mark: num(t.mark_price), index: num(t.index_price) }])), 0, now);

  return async function readPolymarket(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'polymarket', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    let raw: { equity: string; positions: RawPosition[] };
    try { raw = await ask(`${API}portfolio?address=${address}`); } catch (error) { if (error instanceof Refused && /not found/i.test(error.body)) return result; throw error; }
    const theirs = need(raw.equity, 'the account'), open = (raw.positions ?? []).filter(p => num(p.size) !== 0); if (!open.length && Math.abs(theirs) < EXCHANGES.smallestUsd) return result;
    const price = await dollarPrice(SETTLES); if (price === null) throw new Error('No dollar price for pUSD');
    const [marketOf, rateOf] = await Promise.all([open.length ? markets().catch(() => null) : null, open.length ? rates().catch(() => null) : null]);
    const trades = open.map((p): ExchangeTrade => {
      const name = label(p.symbol), market = marketOf?.get(p.instrument_id), units = need(p.size, name), entry = need(p.entry_price, name), profit = need(p.unrealized_pnl, name), mark = entry + profit / units, side = units < 0 ? 'short' : 'long', size = Math.abs(units), most = num(market?.max_leverage), every = num(/^(\d+)h$/.exec(market?.funding_interval ?? '')?.[1]), seen = rateOf?.get(p.instrument_id), rate = seen?.rate;
      if (!(most > 0)) miss(`The limit for ${name} is missing, so the distance to a forced close is not known.`);
      // Half of what the highest leverage of the market asks for, whatever the size of the trade.
      return { id: String(p.instrument_id), market: name, coin: label(market?.base_asset ?? name.replace(/-USD$/, '')), kind: !market || market.category === 'crypto' ? 'crypto' : 'other', side, size, sizeUsd: size * mark * price, entryPrice: entry * price, markPrice: mark * price, valueUsd: profit * price, isolatedUsd: null, maintenanceUsd: most > 0 ? size * mark * price * 0.5 / most : null, closePrice: null, leverage: known(num(p.leverage)), priceUsd: profit * price, fundingUsd: null, fundingApr: rate !== undefined && Number.isFinite(rate) && every > 0 ? rate * HOURS_A_YEAR / every * (side === 'long' ? -1 : 1) : null, ...(seen ? { facts: factsOf(NaN, seen.mark, seen.index) } : {}) };
    }).sort((a, b) => b.sizeUsd - a.sizeUsd);
    const beside = theirs - total(open.map(p => num(p.unrealized_pnl))), coins = beside ? [{ symbol: SETTLES, address: SETTLES_AT, amount: beside, priceUsd: price, valueUsd: beside * price, backs: 1, stable: true }] : [];
    result.accounts.push({ id: 'main', name: null, coins, trades, waitingUsd: 0, equityUsd: equityOf({ coins, trades, waitingUsd: 0 }), ownTotalUsd: null, month: null }); return result;
  };
}
