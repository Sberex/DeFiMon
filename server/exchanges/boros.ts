import type { ExchangeAccount, ExchangeResult, ExchangeShare, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { configuredWalletTokens } from '../token-registry.js';
import { differs, dollars, EXCHANGES, known, label, need, num, remember, type Ask } from './client.js';
import { isDollarCoin } from './dollar-coins.js';
/**
 * Boros by Pendle: swaps of a fixed rate against a funding rate. Every margin coin has an account of its own, and everything in
 * it is counted in that coin, so the price of the coin moves the whole account and never one swap alone. All amounts come with 18
 * decimals, whatever the coin has on its network.
 */
const API = 'https://api-boros.pendle.finance/apis/v1/', APP = 'https://boros.pendle.finance', WHOLE = 1e18, SECOND = 1000;
interface RawAsset { address: string; tokenId: number; symbol: string; usdPrice: string; isCollateral: boolean }
interface RawAccount { marketAcc: string; totalCash: string; netBalance: string; positions: { marketId: number; signedSize: string; positionValue: string; liquidationApr: string; maintMargin: string }[] }
interface RawPosition { marketId: number; marketAcc: string; fixedApr: number; side: number; isMatured: boolean; unrealisedPnl: string; settlementPnl: string }
interface RawMarket { marketId: number; tokenId: number; imData: { name: string; maturity: number }; metadata: { underlyingSymbol?: string }; data: { markApr: number; floatingApr: number }; platform?: { name?: string } }
interface RawLp { marketId: number; tokenId: number; averageLpPrice: number; depositValue: string; totalLp: string }
const coins = (value: unknown, what: string) => need(value, what) / WHOLE;
/** `0x` + wallet (40) + account (2) + margin coin (4) + market (6, `ffffff` when all markets share the money). */
export const accountParts = (id: string) => ({ token: parseInt(id.slice(44, 48), 16), market: /ffffff$/i.test(id) ? null : parseInt(id.slice(48), 16) });

export function createBoros(ask: Ask, now: () => number = Date.now) {
  const assets = remember(EXCHANGES.pricesSeconds * 1000, async () => {
    const mine = new Map(configuredWalletTokens('arbitrum').map(t => [t.address.toLowerCase(), t.symbol]));
    return new Map((await ask<{ results: RawAsset[] }>(`${API}assets`)).results.filter(a => a.isCollateral).map(a => { const address = a.address.toLowerCase(), symbol = mine.get(address) ?? label(a.symbol).replace('₮0', 'T'), price = num(a.usdPrice); return [a.tokenId, { address, symbol, price: price > 0 ? price : null, stable: isDollarCoin(symbol) }]; }));
  }, 0, now);
  return async function readBoros(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'boros', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const [infos, pools] = await Promise.all([ask<{ results: RawAccount[] }>(`${API}accounts/market-acc-infos-by-root?root=${address}`), ask<{ results: RawLp[] }>(`${API}accounts/amm-states?account=${address}00`)]);
    const lent = pools.results.filter(p => num(p.totalLp) > 0), open = (a: RawAccount) => a.positions.filter(p => p.signedSize !== '0'), swapping = infos.results.some(a => open(a).length); if (!infos.results.length && !lent.length) return result;
    const ids = [...new Set([...infos.results.flatMap(a => open(a).map(p => p.marketId)), ...infos.results.flatMap(a => accountParts(a.marketAcc).market ?? []), ...lent.map(p => p.marketId)])];
    const [coinOf, list, facts] = await Promise.all([assets(), ids.length ? ask<{ results: RawMarket[] }>(`${API}markets/by-ids?marketIds=${ids.join(',')}`) : { results: [] }, swapping ? ask<{ results: RawPosition[] }>(`${API}accounts/active-positions?root=${address}`) : { results: [] }]);
    const marketOf = new Map(list.results.map(m => [m.marketId, m])), factOf = new Map(facts.results.map(p => [`${p.marketAcc.toLowerCase()}:${p.marketId}`, p])), nameOf = (id: number) => label(marketOf.get(id)?.imData.name ?? `Market ${id}`);

    for (const a of infos.results) {
      const { token, market } = accountParts(a.marketAcc), coin = coinOf.get(token), symbol = coin?.symbol ?? 'an unknown coin', cash = coins(a.totalCash, 'the cash'), price = coin?.price ?? null, name = `Margin in ${symbol}${market === null ? '' : `, only for ${nameOf(market)}`}`;
      // A swap whose market has ended is paid out. It stays in the list without a value.
      const live = open(a).filter(p => { const m = marketOf.get(p.marketId); return !m || m.imData.maturity * SECOND > now() || num(p.positionValue) !== 0; });
      if (price === null) { miss(`${symbol} has no price on Boros, so ${name.toLowerCase()} is not in the total.`); result.accounts.push({ id: a.marketAcc.toLowerCase(), name, coins: [{ symbol, address: coin?.address ?? null, amount: coins(a.netBalance, 'the account'), priceUsd: null, valueUsd: null, backs: 1, stable: false }], trades: [], waitingUsd: 0, equityUsd: 0, ownTotalUsd: null, month: null }); continue; }
      const trades = live.map((p): ExchangeTrade => {
        const m = marketOf.get(p.marketId), fact = factOf.get(`${a.marketAcc.toLowerCase()}:${p.marketId}`), size = coins(p.signedSize, nameOf(p.marketId)), value = coins(p.positionValue, nameOf(p.marketId)), result = fact ? known(num(fact.unrealisedPnl) / WHOLE) : null, settled = fact ? known(num(fact.settlementPnl) / WHOLE) : null;
        return {
          id: `${a.marketAcc.toLowerCase()}:${p.marketId}`, market: nameOf(p.marketId), coin: label(m?.metadata.underlyingSymbol ?? symbol), kind: 'other', side: size > 0 ? 'long' : 'short', size: Math.abs(size), sizeUsd: Math.abs(size) * price, entryPrice: null, markPrice: price, valueUsd: value * price, isolatedUsd: null, maintenanceUsd: coins(p.maintMargin, nameOf(p.marketId)) * price,
          closePrice: null, leverage: null, priceUsd: result === null ? null : result * price, fundingUsd: settled === null ? null : settled * price, fundingApr: null,
          swap: { fixed: fact ? known(num(fact.fixedApr)) : null, now: known(num(m?.data.markApr)), floating: known(num(m?.data.floatingApr)), closes: known(num(p.liquidationApr) / WHOLE), ends: m ? m.imData.maturity * SECOND : null, sizeCoin: symbol },
        };
      }).sort((x, y) => y.sizeUsd - x.sizeUsd);
      const row: ExchangeAccount['coins'] = cash ? [{ symbol, address: coin!.address, amount: cash, priceUsd: price, valueUsd: cash * price, backs: 1, stable: coin!.stable }] : [], equityUsd = equityOf({ coins: row, trades, waitingUsd: 0 }), ownTotalUsd = coins(a.netBalance, 'the account') * price;
      if (differs(equityUsd, ownTotalUsd)) miss(`Boros counts ${dollars(ownTotalUsd)} for ${name.toLowerCase()}, DeFiMon ${dollars(equityUsd)}.`);
      if (Math.abs(equityUsd) < EXCHANGES.smallestUsd && !trades.length) continue;
      result.accounts.push({ id: a.marketAcc.toLowerCase(), name, coins: row, trades, waitingUsd: 0, equityUsd, ownTotalUsd, month: null });
    }
    result.accounts.sort((x, y) => y.equityUsd - x.equityUsd);
    result.shares = lent.map((p): ExchangeShare => {
      const coin = coinOf.get(p.tokenId), m = marketOf.get(p.marketId), price = coin?.price ?? null, value = price === null ? null : coins(p.depositValue, 'a pool share') * price, amount = coins(p.totalLp, 'a pool share'), paid = price === null || !Number.isFinite(p.averageLpPrice) ? null : amount * p.averageLpPrice * price, ended = !!m && m.imData.maturity * SECOND <= now();
      if (value === null) miss(`A pool share on Boros could not be valued. It is left out of the total.`);
      return { id: `pool:${p.marketId}`, name: `Pool of ${nameOf(p.marketId)}`, kind: 'pool', url: `${APP}/pools`, amount, symbol: 'LP', coin: coin?.symbol ?? 'USDT', ...(coin && value !== null ? { holds: [{ symbol: coin.symbol, address: coin.address, usd: value, stable: coin.stable }] } : {}), valueUsd: value, paidUsd: paid, resultUsd: value === null || paid === null ? null : value - paid, wayOut: ended ? 'At once. The market has ended' : 'At once, as far as the pool has free coins', waitDays: 0, freeOn: null, notes: [`The pool takes the other side of the swaps, counted in ${coin?.symbol ?? 'its coin'}.${ended ? ' Its market has ended, so it earns nothing any more.' : ''}`] };
    }).sort((x, y) => (y.valueUsd ?? 0) - (x.valueUsd ?? 0));
    return result;
  };
}
