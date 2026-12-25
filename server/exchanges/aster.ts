import type { ExchangeCoin, ExchangeResult, ExchangeShare, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { amount, EXCHANGES, factsOf, known, label, need, num, remember, type Ask } from './client.js';
import { isDollarCoin, type DollarPrice } from './dollar-coins.js';
/**
 * Aster gives the coins and trades of an address, but no total, no entry price and no margin of a single trade.
 * A private account gets the same answer as an address that never used Aster, so nothing is said about either.
 */
const INFO = 'https://tapi.asterdex.com/info', FUTURES = 'https://fapi.asterdex.com/fapi/v1/', SPOT = 'https://sapi.asterdex.com/api/v1/ticker/price', LIMITS = 'https://www.asterdex.com/bapi/futures/v1/friendly/future/common/brackets', URL = 'https://www.asterdex.com';
/** Vouchers for fees and trials: they cannot be taken out, so they are not money. */
const VOUCHERS = new Set(['AFEE', 'BONUSUSD']), NOT_CRYPTO = new Set(['STOCK', 'ETF', 'Commodities', 'Semiconductor']), HOURS_A_YEAR = 8760;
interface Held { asset: string; walletBalance: number | string }
interface RawPosition { id: string; symbol: string; positionAmount: string; positionSide: string; notionalValue: string; unrealizedProfit: string }
interface Balance { accountPrivacy?: string; perpAssets?: Held[]; spotAssets?: Held[]; positions?: { positions: RawPosition[] }[]; staking?: Partial<Record<'totalStakedAmount' | 'totalUnclaimedRewards' | 'totalPendingStakeAmount' | 'totalPendingUnstakeAmount', string | number | null>> }
interface Bracket { bracketNotionalFloor: number; bracketNotionalCap: number; bracketMaintenanceMarginRate: number; cumFastMaintenanceAmount: number }
interface Market { coin: string; quote: string; kind: 'crypto' | 'other' }

export function createAster(ask: Ask, dollarPrice: DollarPrice, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000, stale = 3 * keep;
  const markets = remember(keep, async () => new Map((await ask<{ symbols: { symbol: string; baseAsset: string; quoteAsset: string; underlyingSubType?: string[] }[] }>(`${FUTURES}exchangeInfo`)).symbols.map((s): [string, Market] => [s.symbol, { coin: label(s.baseAsset), quote: s.quoteAsset, kind: s.underlyingSubType?.some(t => NOT_CRYPTO.has(t)) ? 'other' : 'crypto' }])), stale, now);
  const limits = remember(keep, async () => new Map((await ask<{ data: { brackets: { symbol: string; riskBrackets: Bracket[] }[] } }>(LIMITS, {})).data.brackets.map(b => [b.symbol, b.riskBrackets])), stale, now);
  const premium = remember(keep, async () => new Map((await ask<{ symbol: string; markPrice?: string; indexPrice: string; lastFundingRate: string }[]>(`${FUTURES}premiumIndex`)).map(p => [p.symbol, { mark: num(p.markPrice), index: num(p.indexPrice), rate: num(p.lastFundingRate) }])), 0, now);
  const volumes = remember(keep, async () => new Map((await ask<{ symbol: string; quoteVolume: string }[]>(`${FUTURES}ticker/24hr`)).map(t => [t.symbol, num(t.quoteVolume)])), stale, now);
  const hours = remember(keep, async () => new Map((await ask<{ symbol: string; fundingIntervalHours: number }[]>(`${FUTURES}fundingInfo`)).map(f => [f.symbol, f.fundingIntervalHours])), stale, now);
  const margins = remember(EXCHANGES.pricesSeconds * 1000, async () => new Map((await ask<{ symbol: string; index: string; bidBuffer: string; askBuffer: string }[]>(`${FUTURES}assetIndex`)).map(a => [a.symbol, { usd: num(a.index), bid: num(a.bidBuffer), ask: num(a.askBuffer) }])), 0, now);
  const spot = remember(keep, async () => new Map((await ask<{ symbol: string; price: string; time: number }[]>(SPOT)).map(p => [p.symbol, { price: num(p.price), at: p.time }])), 0, now);

  /** A coin beside the trades: the exchange's index, else the last sale of the last day. */
  async function beside(symbol: string): Promise<number | null> {
    if (isDollarCoin(symbol)) return dollarPrice(symbol);
    const index = (await margins().catch(() => null))?.get(`${symbol}USD`)?.usd; if (index! > 0) return index!;
    const usdt = await dollarPrice('USDT'); if (usdt === null) return null;
    const market = (await premium().catch(() => null))?.get(`${symbol}USDT`)?.index; if (market! > 0) return market! * usdt;
    const sold = (await spot().catch(() => null))?.get(`${symbol}USDT`); return sold && sold.price > 0 && now() - sold.at < 86_400_000 ? sold.price * usdt : null;
  }

  return async function readAster(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'aster', url: URL, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const answer = await ask<{ result?: Balance; error?: { message?: string } }>(INFO, { jsonrpc: '2.0', id: 1, method: 'aster_getBalance', params: [address, 'latest'] }), raw = answer.result;
    // An address that never opened an account gets an error with these words instead of an empty account.
    if (/account does not exist/i.test(answer.error?.message ?? '')) return result;
    if (!raw) throw new Error('Aster gave no account'); if (raw.accountPrivacy !== 'disabled') return result;
    const real = (all: Held[] | undefined) => (all ?? []).filter(c => !VOUCHERS.has(c.asset) && need(c.walletBalance, `the ${label(c.asset)} balance`) !== 0);
    const margin = real(raw.perpAssets), free = real(raw.spotAssets), open = (raw.positions ?? []).flatMap(p => p.positions).filter(p => num(p.positionAmount) !== 0), staking = raw.staking ?? {}, staked = Object.values(staking).some(v => amount(v) > 0);
    if (!margin.length && !free.length && !open.length && !staked) return result;
    const [index, volumeOf, marketOf, limitOf, rateOf, every] = await Promise.all([margins(), open.length ? volumes().catch(() => null) : null, open.length ? markets() : new Map<string, Market>(), open.length ? limits().catch(() => null) : null, open.length ? premium().catch(() => null) : null, open.length ? hours().catch(() => null) : null]);

    const coin = async (c: Held, behind: boolean): Promise<ExchangeCoin> => {
      const symbol = label(c.asset), held = num(c.walletBalance), at = index.get(`${c.asset}USD`), unit = await beside(c.asset), cut = held < 0 ? at?.ask : at?.bid;
      if (unit === null) miss(`No price for ${symbol}. It is left out of the total.`);
      // A coin counts for less behind trades, and a loan for more.
      return { symbol, address: null, amount: held, priceUsd: unit, valueUsd: unit === null ? null : held * unit, backs: !behind ? 0 : cut !== undefined && Number.isFinite(cut) ? held < 0 ? 1 + cut : 1 - cut : isDollarCoin(c.asset) ? 1 : 0, stable: isDollarCoin(c.asset) };
    };
    const coins = await Promise.all([...margin.map(c => coin(c, true)), ...free.map(c => coin(c, false))]), trades: ExchangeTrade[] = [];
    for (const p of open) {
      const market = marketOf.get(p.symbol), unit = market ? await dollarPrice(market.quote) : null; if (!market || unit === null) throw new Error(`Aster: the coin that ${label(p.symbol)} is counted in has no price`);
      const units = num(p.positionAmount), size = Math.abs(units), notional = Math.abs(need(p.notionalValue, p.symbol)), profit = need(p.unrealizedProfit, p.symbol), side = p.positionSide === 'SHORT' || p.positionSide !== 'LONG' && units < 0 ? 'short' : 'long', mark = notional / size;
      const bracket = limitOf?.get(p.symbol)?.find(b => notional >= b.bracketNotionalFloor && notional <= b.bracketNotionalCap), needs = bracket ? notional * bracket.bracketMaintenanceMarginRate - bracket.cumFastMaintenanceAmount : NaN, seen = rateOf?.get(p.symbol), rate = seen?.rate, every8 = every?.get(p.symbol);
      if (!Number.isFinite(needs)) miss(`The limit for ${label(p.symbol)} is missing, so the distance to a forced close is not known.`);
      trades.push({
        id: label(p.id), market: label(p.symbol), coin: market.coin, kind: market.kind, side, size, sizeUsd: notional * unit, entryPrice: known((side === 'long' ? mark - profit / size : mark + profit / size) * unit), markPrice: mark * unit, valueUsd: profit * unit, isolatedUsd: null,
        maintenanceUsd: Number.isFinite(needs) ? needs * unit : null, closePrice: null, leverage: null, priceUsd: profit * unit, fundingUsd: null, fundingApr: rate !== undefined && every8! > 0 && Number.isFinite(rate) ? rate * HOURS_A_YEAR / every8! * (side === 'long' ? -1 : 1) : null, ...(seen ? { facts: factsOf((volumeOf?.get(p.symbol) ?? NaN) * unit, seen.mark, seen.index) } : {}),
      });
    }
    trades.sort((a, b) => b.sizeUsd - a.sizeUsd);
    const equityUsd = equityOf({ coins, trades, waitingUsd: 0 }); if (Math.abs(equityUsd) >= EXCHANGES.smallestUsd || trades.length) result.accounts.push({ id: 'main', name: null, coins, trades, waitingUsd: 0, equityUsd, ownTotalUsd: null, month: null });
    if (staked) {
      const unit = await beside('ASTER'); if (unit === null) miss('No price for ASTER. The stake is left out of the total.');
      const row = (id: string, name: string, held: number, wayOut: string, waitDays?: number): ExchangeShare[] => held > 0 ? [{ id, name, kind: 'stake', url: URL, amount: held, symbol: 'ASTER', coin: 'ASTER', valueUsd: unit === null ? null : held * unit, paidUsd: null, resultUsd: null, wayOut, ...(waitDays === undefined ? {} : { waitDays }), freeOn: null, notes: [] }] : [];
      result.shares.push(...row('staked', 'Staked ASTER', amount(staking.totalStakedAmount) + amount(staking.totalPendingStakeAmount), 'At the end of the lock. Leaving early costs part of the stake'), ...row('leaving', 'ASTER on its way out of staking', amount(staking.totalPendingUnstakeAmount), 'At the end of the waiting time'), ...row('rewards', 'Staking rewards waiting', amount(staking.totalUnclaimedRewards), 'At any time', 0));
    }
    return result;
  };
}
