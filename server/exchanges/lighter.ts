import type { ExchangeAccount, ExchangeCoin, ExchangeId, ExchangeResult, ExchangeShare, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf, exchangeNames } from '../../src/exchanges.js';
import { amount, differs, dollars, EXCHANGES, factsOf, known, label, need, num, Refused, remember, type Ask } from './client.js';
import { isDollarCoin, type DollarPrice } from './dollar-coins.js';
/**
 * Lighter, on its own network and on Robinhood Chain: two exchanges with separate accounts. `total_asset_value` is the
 * trading account alone. Coins that are not margin, pool shares and staked LIT stand beside it and are added here.
 */
const PLACES = {
  lighter: { api: 'https://mainnet.zklighter.elliot.ai/api/v1/', app: 'https://app.lighter.xyz', settles: 'USDC' },
  'lighter-robinhood': { api: 'https://api.rh.lighter.xyz/api/v1/', app: 'https://rh.lighter.xyz', settles: 'USDG' },
} as const satisfies Partial<Record<ExchangeId, unknown>>;
export type LighterId = keyof typeof PLACES;
const NO_ACCOUNT = /account not found/i, DAY = 86_400_000, FUNDINGS_A_YEAR = 3 * 365, MAIN = 0, SUB = 1;
interface RawMarket { market_id: number; market_type?: string; maintenance_margin_fraction: number; base_interest_rate?: string; mark_price?: string; index_price?: string; daily_quote_token_volume?: number }
interface RawAsset { asset_id: number; symbol: string; l1_address?: string; index_price: string; liquidation_threshold: string }
interface RawPosition { market_id: number; symbol: string; sign: number; position: string; avg_entry_price: string; position_value: string; unrealized_pnl: string; realized_pnl: string; liquidation_price: string; total_funding_paid_out?: string; margin_mode: number; allocated_margin: string; initial_margin_fraction: string }
interface RawShare { public_pool_index: number; shares_amount: number | string; principal_amount: string }
interface RawAccount {
  account_type: number; index: number; name?: string; total_asset_value: string; positions?: RawPosition[]; shares?: RawShare[]; bo_positions?: unknown[]; pending_unlocks?: { unlock_timestamp: number; asset_index: number; amount: string }[];
  assets?: { symbol: string; asset_id: number; balance: string; margin_balance: string; margin_mode: string }[]; pool_info?: { total_shares: number | string };
}
interface RawPool { account_index: number; name: string; operator_fee: string; total_asset_value: string; total_spot_value: string; total_shares: number | string }
interface Pnl { timestamp: number; trade_pnl: number; inflow: number; outflow: number }
const sum = (all: number[]) => all.reduce((s, x) => s + x, 0);

export function createLighter(id: LighterId, ask: Ask, dollarPrice: DollarPrice, now: () => number = Date.now) {
  const place = PLACES[id], get = <T,>(path: string) => ask<T>(place.api + path), keep = EXCHANGES.marketsMinutes * 60_000, stale = 3 * keep;
  const markets = remember(keep, async () => new Map((await get<{ order_book_details: RawMarket[] }>('orderBookDetails')).order_book_details.map(m => [m.market_id, m])), stale, now);
  const assets = remember(keep, async () => new Map((await get<{ asset_details: RawAsset[] }>('assetDetails')).asset_details.map(a => [a.asset_id, a])), stale, now);
  const funding = remember(keep, async () => new Map((await get<{ funding_rates: { market_id: number; exchange: string; rate: number }[] }>('funding-rates')).funding_rates.filter(f => f.exchange === 'lighter').map(f => [f.market_id, f.rate])), stale, now);
  const system = remember(keep, () => get<{ liquidity_pool_index: number; staking_pool_index: number; liquidity_pool_cooldown_period: number; staking_pool_lockup_period: number }>('systemConfig'), stale, now);
  const staking = remember(keep, async () => (await get<{ accounts: RawAccount[] }>(`account?by=index&value=${(await system()).staking_pool_index}`)).accounts[0]!, stale, now);
  const pools = new Map<number, () => Promise<RawPool>>();
  // The list starts just below the asked index, so the answer is checked for the pool that was meant.
  const pool = (index: number) => { if (!pools.has(index)) pools.set(index, remember(keep, async () => { const found = (await get<{ public_pools: RawPool[] }>(`publicPoolsMetadata?filter=all&index=${index + 1}&limit=1`)).public_pools.find(p => p.account_index === index); if (!found) throw new Error('Pool not found'); return found; }, stale, now)); return pools.get(index)!(); };

  /** The last 30 days, from the exchange's own daily record. It counts from the first day, so a younger account starts at zero. */
  async function month(index: number, price: number): Promise<ExchangeAccount['month']> {
    const end = now(), start = Math.floor(end / DAY) * DAY - 30 * DAY, { pnl } = await get<{ pnl: Pnl[] }>(`pnl?by=index&value=${index}&resolution=1d&start_timestamp=${Math.floor(start / 1000)}&end_timestamp=${Math.floor(end / 1000)}&count_back=32&ignore_transfers=false`);
    const all = [...pnl].sort((a, b) => a.timestamp - b.timestamp), last = all.at(-1), first = all[0]; if (!last || !first) return null;
    const young = first.timestamp * 1000 > start + 2 * DAY, from = young ? { trade_pnl: 0, inflow: 0, outflow: 0 } : first, days = Math.max(1, Math.round((end - first.timestamp * 1000) / DAY));
    const resultUsd = (last.trade_pnl - from.trade_pnl) * price, movedUsd = (last.inflow - last.outflow - from.inflow + from.outflow) * price; return Number.isFinite(resultUsd) && Number.isFinite(movedUsd) ? { days: Math.min(30, days), resultUsd, movedUsd } : null;
  }

  return async function readLighter(address: string): Promise<ExchangeResult> {
    const name = exchangeNames[id], result: ExchangeResult = { exchange: id, url: place.app, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    let raw: RawAccount[];
    try { raw = (await get<{ accounts: RawAccount[] }>(`account?by=l1_address&value=${address}`)).accounts; }
    catch (error) { if (error instanceof Refused && NO_ACCOUNT.test(error.body)) return result; throw error; }
    // Pools the wallet runs are left out: their money belongs to everyone who paid in.
    const own = raw.filter(a => a.account_type === MAIN || a.account_type === SUB), live = (a: RawAccount) => Math.abs(num(a.total_asset_value)) > 0 || !!a.positions?.some(p => num(p.position)) || !!a.shares?.length || !!a.pending_unlocks?.length || !!a.bo_positions?.length || !!a.assets?.some(c => num(c.balance) + num(c.margin_balance) > 0);
    const all = own.filter(live).sort((a, b) => num(b.total_asset_value) - num(a.total_asset_value)); if (!all.length) return result;
    if (all.length > EXCHANGES.mostAccounts) miss(`${all.length - EXCHANGES.mostAccounts} smaller accounts are not read.`);
    const [price, marketOf, assetOf, rates] = await Promise.all([dollarPrice(place.settles), markets(), assets(), funding().catch(() => new Map<number, number>())]);
    if (price === null) throw new Error(`No dollar price for ${place.settles}`);
    const assetPrice = (asset: RawAsset | undefined) => !asset ? null : asset.symbol === place.settles ? price : (p => p !== null && p > 0 ? p * price : null)(known(num(asset.index_price)));

    for (const a of all.slice(0, EXCHANGES.mostAccounts)) {
      const coins = (a.assets ?? []).flatMap((c): ExchangeCoin[] => {
        const free = need(c.balance, `the ${c.symbol} balance`), margin = need(c.margin_balance, `the ${c.symbol} margin`), held = free + margin; if (!held) return [];
        const asset = assetOf.get(c.asset_id), unit = assetPrice(asset), settles = c.symbol === place.settles, counts = settles ? 1 : asset ? amount(asset.liquidation_threshold) : 0;
        if (unit === null) miss(`No price for ${c.symbol}. It is left out of the total.`);
        return [{ symbol: c.symbol, address: asset?.l1_address && /^0x0*[1-9a-f]/i.test(asset.l1_address) ? asset.l1_address.toLowerCase() : null, amount: held, priceUsd: unit, valueUsd: unit === null ? null : held * unit, backs: margin / held * counts, stable: settles || isDollarCoin(c.symbol) }];
      });
      const trades = (a.positions ?? []).filter(p => num(p.position) !== 0).map((p): ExchangeTrade => {
        const size = Math.abs(need(p.position, p.symbol)), sizeUsd = Math.abs(need(p.position_value, p.symbol)) * price, open = need(p.unrealized_pnl, p.symbol) * price, side = p.sign < 0 ? 'short' : 'long';
        const market = marketOf.get(p.market_id), alone = p.margin_mode === 1, posted = alone ? need(p.allocated_margin, p.symbol) * price : 0, fraction = num(market?.maintenance_margin_fraction), rate = rates.get(p.market_id), close = num(p.liquidation_price), needs = num(p.initial_margin_fraction), realized = known(num(p.realized_pnl)), paid = known(num(p.total_funding_paid_out)), entry = known(num(p.avg_entry_price));
        if (!Number.isFinite(fraction)) miss(`The limit for ${p.symbol} is missing, so the distance to a forced close is not known.`);
        return {
          id: String(p.market_id), market: label(p.symbol), coin: label(p.symbol), kind: market?.base_interest_rate === '0.0100' ? 'crypto' : 'other', side, size, sizeUsd, entryPrice: entry && entry * price, markPrice: sizeUsd / size, valueUsd: open + posted, isolatedUsd: alone ? posted + open : null,
          maintenanceUsd: Number.isFinite(fraction) ? sizeUsd * fraction / 10_000 : null, closePrice: close > 0 ? close * price : null, leverage: needs > 0 ? 100 / needs : null, priceUsd: realized === null ? null : realized * price + open, fundingUsd: paid === null ? null : paid * price,
          fundingApr: rate === undefined || !Number.isFinite(rate) ? null : rate * FUNDINGS_A_YEAR * (side === 'long' ? -1 : 1), ...(market ? { facts: factsOf(num(market.daily_quote_token_volume) * price, num(market.mark_price), num(market.index_price)) } : {}),
        };
      }).sort((x, y) => y.sizeUsd - x.sizeUsd);
      const equityUsd = equityOf({ coins, trades, waitingUsd: 0 }), theirs = need(a.total_asset_value, 'the account') * price, beside = sum(coins.filter(c => c.symbol !== place.settles).map(c => c.valueUsd ?? 0)) + sum((a.assets ?? []).filter(c => c.symbol === place.settles).map(c => num(c.balance) * price)), ownTotalUsd = theirs + beside;
      if (differs(equityUsd, ownTotalUsd)) miss(`${name} counts ${dollars(ownTotalUsd)} for the same account, DeFiMon ${dollars(equityUsd)}.`);
      if (a.bo_positions?.length) miss('Yes/no bets are not read yet and are left out.');
      if (Math.abs(equityUsd) >= EXCHANGES.smallestUsd || trades.length) {
        const past = Math.abs(equityUsd) >= 1 || trades.length ? await month(a.index, price).catch(() => null) : null;
        result.accounts.push({ id: String(a.index), name: a.account_type === MAIN ? null : label(a.name) || `Sub-account ${a.index}`, coins, trades, waitingUsd: 0, equityUsd, ownTotalUsd, month: past });
      }
      result.shares.push(...await sharesOf(a, price, assetPrice, assetOf, miss));
    }
    return result;
  };

  async function sharesOf(a: RawAccount, price: number, assetPrice: (asset: RawAsset | undefined) => number | null, assetOf: Map<number, RawAsset>, miss: (text: string) => void): Promise<ExchangeShare[]> {
    const shares = a.shares?.filter(s => num(s.shares_amount) > 0) ?? [], unlocks = a.pending_unlocks ?? []; if (!shares.length && !unlocks.length) return [];
    if (shares.length > EXCHANGES.mostPools) miss(`${shares.length - EXCHANGES.mostPools} more pool shares are not read.`);
    const config = await system().catch(() => null), days = (ms: number) => ms >= DAY ? `${Math.round(ms / DAY)} days` : `${Math.round(ms / 60_000)} minutes`, minutes = config?.liquidity_pool_cooldown_period ?? 0, lock = config?.staking_pool_lockup_period ?? 0;
    const rows = await Promise.all(shares.slice(0, EXCHANGES.mostPools).map(async (s): Promise<ExchangeShare> => {
      const base = { id: `${a.index}-${s.public_pool_index}`, freeOn: null, notes: [] as string[] }, put = known(num(s.principal_amount));
      try {
        if (config && s.public_pool_index === config.staking_pool_index) {
          const all = await staking(), held = all.assets?.find(c => num(c.balance) > 0), asset = held && assetOf.get(held.asset_id), unit = assetPrice(asset);
          const coins = need(s.shares_amount, 'staked shares') / need(all.pool_info?.total_shares, 'all staked shares') * need(held?.balance, 'staked coins'), symbol = held!.symbol, reward = put === null ? null : coins - put;
          if (unit === null) miss(`No price for ${symbol}. The stake is left out of the total.`);
          return { ...base, name: `Staked ${symbol}`, kind: 'stake', url: `${place.app}/staking`, amount: coins, symbol, coin: symbol, valueUsd: unit === null ? null : coins * unit, paidUsd: null, resultUsd: null, wayOut: lock ? `${days(lock)} after you ask for it` : 'At any time', waitDays: lock / DAY, notes: reward !== null && reward > 0 ? [`${reward.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${symbol} of it are rewards.`] : [] };
        }
        const p = await pool(s.public_pool_index), gross = need(s.shares_amount, 'pool shares') / need(p.total_shares, 'all shares of the pool') * (need(p.total_asset_value, 'the pool') + amount(p.total_spot_value)) * price, paidUsd = put === null ? null : put * price;
        const fee = amount(p.operator_fee) / 100, valueUsd = paidUsd === null ? gross : gross - fee * Math.max(0, gross - paidUsd), main = config?.liquidity_pool_index === s.public_pool_index; if (!Number.isFinite(valueUsd)) throw new Error('No value');
        const notes = fee > 0 ? [paidUsd === null ? `The manager takes ${amount(p.operator_fee)}% of the profit. It is not subtracted, because what was paid in is not known.` : `After the manager's ${amount(p.operator_fee)}% of the profit.`] : [];
        return { ...base, name: main ? 'Lighter’s own pool (LLP)' : label(p.name) || `Pool ${s.public_pool_index}`, kind: 'pool', url: `${place.app}/public-pools/${s.public_pool_index}`, amount: num(s.shares_amount), symbol: 'shares', coin: place.settles, valueUsd, paidUsd, resultUsd: paidUsd === null ? null : valueUsd - paidUsd, wayOut: main && minutes ? `${days(minutes)} after paying in` : 'At any time', waitDays: main ? minutes / DAY : 0, notes };
      } catch { miss('A pool share could not be valued. It is left out of the total.'); return { ...base, name: `Pool ${s.public_pool_index}`, kind: 'pool', url: `${place.app}/public-pools/${s.public_pool_index}`, amount: num(s.shares_amount), symbol: 'shares', coin: place.settles, valueUsd: null, paidUsd: put === null ? null : put * price, resultUsd: null, wayOut: 'Not known', notes: [] }; }
    }));
    return [...rows, ...unlocks.flatMap((u, i): ExchangeShare[] => {
      const asset = assetOf.get(u.asset_index), coins = num(u.amount), unit = assetPrice(asset), time = u.unlock_timestamp < 1e12 ? u.unlock_timestamp * 1000 : u.unlock_timestamp; if (!(coins > 0)) return [];
      const symbol = asset?.symbol ?? 'coin'; if (unit === null) miss(`No price for ${symbol} on its way out of staking.`);
      return [{ id: `${a.index}-out-${i}`, name: `${symbol} on its way out of staking`, kind: 'stake', url: `${place.app}/staking`, amount: coins, symbol, coin: symbol, valueUsd: unit === null ? null : coins * unit, paidUsd: null, resultUsd: null, wayOut: 'On the date shown', freeOn: time, notes: [] }];
    })];
  }
}
