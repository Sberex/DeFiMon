import type { ExchangeResult, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { amount, differs, dollars, EXCHANGES, factsOf, known, label, need, num, remember, type Ask } from './client.js';
import type { DollarPrice } from './dollar-coins.js';
/**
 * RISEx on its own network. The profit of closed trades can wait in a trade's own cash (`quote_balance`), where neither the coins nor
 * the unrealized profit show it. Its waiting funding is plus when the wallet has to pay. An unknown address gets zeros, not an error.
 */
const API = 'https://api.rise.trade/v1/', APP = 'https://app.rise.trade', SETTLES = 'USDC', HOURS_A_YEAR = 8760, NANOSECONDS_AN_HOUR = 3.6e12;
interface RawPosition { market_id: string; market_name: string; size: string; quote_balance: string; mark_price: string; avg_entry_price: string; unrealized_pnl: string; maintenance_margin_requirement: string; liquidation_price: string; leverage: string; margin_mode: number; /** Already inside `usdc_balance`. */ isolated_usdc_balance?: string }
interface Details { summary: { usdc_balance: string; total_account_value: string }; positions: RawPosition[] }
interface Funding { unsettled_funding: string; total_accrued_funding: string }
interface RawMarket { market_id: string; base_asset_symbol: string; category?: string; current_funding_rate?: string; funding_interval?: string; mark_price?: string; index_price?: string; quote_volume_24h?: string }
const total = (all: number[]) => all.reduce((s, x) => s + x, 0);

export function createRisex(ask: Ask, dollarPrice: DollarPrice, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000;
  const get = async <T>(path: string) => { const { data } = await ask<{ data?: T }>(`${API}${path}`); if (!data) throw new Error('RISEx gave no data'); return data; };
  const markets = remember(keep, async () => new Map((await get<{ markets: RawMarket[] }>('markets')).markets.map(m => [m.market_id, m])), 3 * keep, now);

  return async function readRisex(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'risex', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const { summary, positions } = await get<Details>(`portfolio/details?account=${address}`), cash = need(summary?.usdc_balance, 'the USDC balance'), theirs = need(summary.total_account_value, 'the account');
    const worth = (p: RawPosition) => need(p.size, p.market_name) * need(p.mark_price, p.market_name) + amount(p.quote_balance), open = positions.filter(p => amount(p.size) !== 0).sort((a, b) => Math.abs(num(b.size) * num(b.mark_price)) - Math.abs(num(a.size) * num(a.mark_price)));
    if (!open.length && Math.abs(cash) < EXCHANGES.smallestUsd && Math.abs(theirs) < EXCHANGES.smallestUsd) return result;
    const price = await dollarPrice(SETTLES); if (price === null) throw new Error(`No dollar price for ${SETTLES}`);
    const asked = open.slice(0, EXCHANGES.mostTradeRows), [marketOf, funding] = await Promise.all([open.length ? markets().catch(() => null) : null, Promise.all(asked.map(p => get<Funding>(`account/position/funding?account=${address}&market_id=${encodeURIComponent(p.market_id)}`).catch(() => null)))]);
    if (open.length && !marketOf) miss('RISEx did not say what its markets are, so every trade counts as crypto.');

    // Closed profit can lie in a market without an open trade too, so every market's cash counts.
    const left = total(positions.filter(p => amount(p.size) === 0).map(p => amount(p.quote_balance))), before = cash + left + total(open.map(worth));
    const waits = funding.map(f => f ? -need(f.unsettled_funding, 'the waiting funding') : null), all = asked.length === open.length && waits.every(w => w !== null);
    // Only the largest trades are asked one by one. For the rest, the exchange's own total says how much funding waits.
    const waiting = all ? total(waits as number[]) : theirs - before;
    const trades = open.map((p, i): ExchangeTrade => {
      const name = label(p.market_name), market = marketOf?.get(p.market_id), size = num(p.size), mark = num(p.mark_price), value = worth(p), side = size < 0 ? 'short' : 'long', alone = p.margin_mode === 1, needs = num(p.maintenance_margin_requirement), close = num(p.liquidation_price), entry = num(p.avg_entry_price), f = funding[i], hours = num(market?.funding_interval) / NANOSECONDS_AN_HOUR, rate = num(market?.current_funding_rate);
      if (!Number.isFinite(needs)) miss(`The limit for ${name} is missing, so the distance to a forced close is not known.`);
      return {
        id: p.market_id, market: name, coin: label(name.split('/')[0]), kind: !market?.category || market.category === 'crypto' ? 'crypto' : 'other', side, size: Math.abs(size), sizeUsd: Math.abs(size) * mark * price, entryPrice: entry > 0 ? entry * price : null, markPrice: mark * price, valueUsd: value * price,
        isolatedUsd: alone ? (need(p.isolated_usdc_balance, name) + value + (waits[i] ?? 0)) * price : null, maintenanceUsd: Number.isFinite(needs) ? needs * price : null, closePrice: close > 0 ? close * price : null, leverage: num(p.leverage) > 0 ? num(p.leverage) : null,
        priceUsd: known(num(p.unrealized_pnl) * price), fundingUsd: f ? known(-num(f.total_accrued_funding) * price) : null, fundingApr: Number.isFinite(rate) && hours > 0 ? rate * HOURS_A_YEAR / hours * (side === 'long' ? -1 : 1) : null, ...(market ? { facts: factsOf(num(market.quote_volume_24h) * price, num(market.mark_price), num(market.index_price)) } : {}),
      };
    });
    const held = cash + left, coins = held ? [{ symbol: SETTLES, address: null, amount: held, priceUsd: price, valueUsd: held * price, backs: 1, stable: true }] : [], waitingUsd = waiting * price, equityUsd = equityOf({ coins, trades, waitingUsd }), ownTotalUsd = theirs * price;
    if (differs(equityUsd, ownTotalUsd)) miss(`RISEx counts ${dollars(ownTotalUsd)} for the same account, DeFiMon ${dollars(equityUsd)}.`);
    if (trades.length || Math.abs(equityUsd) >= EXCHANGES.smallestUsd) result.accounts.push({ id: 'main', name: null, coins, trades, waitingUsd, equityUsd, ownTotalUsd, month: null });
    return result;
  };
}
