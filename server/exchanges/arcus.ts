import { erc20Abi, parseAbi, type Address } from 'viem';
import type { ExchangeAccount, ExchangeCoin, ExchangeResult, ExchangeShare, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf, exchangeRooms } from '../../src/exchanges.js';
import { networkExplorers } from '../../src/networks.js';
import type { ChainClient } from '../rpc.js';
import { amount, differs, dollars, EXCHANGES, factsOf, known, label, need, num, Refused, remember, type Ask } from './client.js';
import { isDollarCoin, type DollarPrice } from './dollar-coins.js';
/**
 * Arcus on Robinhood Chain. Its own total (`equity`) leaves out funding since the last change of each trade, which is
 * added here. A pToken is a share of an account that holds one trade: it is worth its part of that account now, not the
 * contract's own figure, which stands still between deposits.
 */
const API = 'https://api.arcus.xyz/v1/', APP = 'https://arcus.xyz', SETTLES = 'USDG', FACTORY: Address = '0x9c3663fa9ab976e67b42939486ec4966cb41a0bb', NONE = /access whitelist|no activity/i, HOURS_A_YEAR = 8760;
const USDG = '0x5fc5360d0400a0fd4f2af552add042d716f1d168', factoryAbi = parseAbi(['function pTokenCount() view returns (uint256)', 'function pTokenAt(uint256) view returns (address)']);
interface RawPosition { marketId: number; marketDisplayName: string; side: string; size: string; averageEntryPrice: string; cumulativeFunding: { sinceOpen?: string; sinceChange?: string }; leverage?: string; marginMode: string; borrowedCapital: string; marginUsed: string; unrealizedPnl: string; markPx: string }
interface RawAccount { accountIndex: number; isVault?: boolean; netQuoteBalance: string; equity: string; unsettledInterest?: string; pendingDeposits?: string; pendingWithdrawals?: string; positions?: Record<string, RawPosition>; spotPositions?: Record<string, { spotAssetId: number; spotAssetDisplayName: string; size: string; oraclePrice: string; multiplier: string }> }
interface RawMarket { marketId: number; baseAsset: string; category: string; maintenanceMarginFraction: string; fundingRate: string; markPrice?: string; oraclePrice?: string; volume24hNotional?: string }
export interface PToken { address: Address; symbol: string; supply: number }
const total = (all: number[]) => all.reduce((s, x) => s + x, 0);

export function createArcus(ask: Ask, dollarPrice: DollarPrice, chain: () => ChainClient, now: () => number = Date.now) {
  const keep = EXCHANGES.marketsMinutes * 60_000, stale = 3 * keep;
  const markets = remember(keep, async () => new Map((await ask<{ markets: RawMarket[] }>(`${API}markets`)).markets.map(m => [m.marketId, m])), stale, now);
  const coinsOf = remember(keep, async () => new Map((await ask<{ spotAssets: { spotAssetId: number; contractId: string; ltvMaintenance: string }[] }>(`${API}spotAssets`)).spotAssets.map(a => [a.spotAssetId, a])), stale, now);
  const pTokens = remember(keep, async (): Promise<PToken[]> => {
    const client = chain(), count = Number(await client.readContract({ address: FACTORY, abi: factoryAbi, functionName: 'pTokenCount' }));
    const all = await client.multicall({ allowFailure: false, contracts: Array.from({ length: Math.min(count, 200) }, (_, i) => ({ address: FACTORY, abi: factoryAbi, functionName: 'pTokenAt', args: [BigInt(i)] }) as const) });
    const facts = await client.multicall({ allowFailure: false, contracts: all.flatMap(address => [{ address, abi: erc20Abi, functionName: 'symbol' }, { address, abi: erc20Abi, functionName: 'decimals' }, { address, abi: erc20Abi, functionName: 'totalSupply' }] as const) });
    return all.map((address, i) => ({ address, symbol: label(facts[3 * i]), supply: Number(facts[3 * i + 2]) / 10 ** Number(facts[3 * i + 1]) })).filter(t => t.supply > 0);
  }, stale, now);
  const raw = async (address: string, index: number): Promise<RawAccount | null> => {
    try { return await ask<RawAccount>(`${API}account?address=${address}&accountIndex=${index}`); }
    catch (error) { if (error instanceof Refused && (error.status === 403 || error.status === 404) && NONE.test(error.body)) return null; throw error; }
  };

  async function account(a: RawAccount, price: number, miss: (text: string) => void): Promise<ExchangeAccount> {
    const open = Object.values(a.positions ?? {}).filter(p => num(p.size) !== 0), held = Object.values(a.spotPositions ?? {}).filter(s => num(s.size) !== 0);
    const [marketOf, assetOf] = await Promise.all([open.length ? markets() : new Map<number, RawMarket>(), held.length ? coinsOf() : new Map<number, { contractId: string; ltvMaintenance: string }>()]);
    const trades = open.map((p): ExchangeTrade => {
      const market = marketOf.get(p.marketId), size = Math.abs(need(p.size, p.marketDisplayName)), mark = need(p.markPx, p.marketDisplayName) * price, side = num(p.size) < 0 ? 'short' : 'long', profit = need(p.unrealizedPnl, p.marketDisplayName) * price, alone = p.marginMode === 'ISOLATED', posted = alone ? need(p.marginUsed, p.marketDisplayName) * price : 0;
      const waits = amount(p.cumulativeFunding.sinceChange) * price, fraction = num(market?.maintenanceMarginFraction), rate = num(market?.fundingRate), entry = known(num(p.averageEntryPrice)), paid = known(num(p.cumulativeFunding.sinceOpen));
      if (!Number.isFinite(fraction)) miss(`The limit for ${label(p.marketDisplayName)} is missing, so the distance to a forced close is not known.`);
      return {
        id: String(p.marketId), market: label(p.marketDisplayName), coin: label(market?.baseAsset ?? p.marketDisplayName.replace(/-USD$/, '')), kind: market?.category === 'CRYPTO' ? 'crypto' : 'other', side, size, sizeUsd: size * mark, entryPrice: entry && entry * price, markPrice: mark, valueUsd: profit + posted, isolatedUsd: alone ? posted + profit + waits : null,
        maintenanceUsd: Number.isFinite(fraction) ? size * mark * fraction : null, closePrice: null, leverage: known(num(p.leverage)), priceUsd: profit, fundingUsd: paid === null ? null : paid * price, fundingApr: Number.isFinite(rate) ? rate * HOURS_A_YEAR * (side === 'long' ? -1 : 1) : null, ...(market ? { facts: factsOf(num(market.volume24hNotional) * price, num(market.markPrice), num(market.oraclePrice)) } : {}),
      };
    }).sort((x, y) => y.sizeUsd - x.sizeUsd);
    // The account's cash already holds what every trade was opened with, so that part is taken out again.
    const cash = need(a.netQuoteBalance, 'the cash') - total(open.map(p => need(p.borrowedCapital, p.marketDisplayName) + (p.marginMode === 'ISOLATED' ? need(p.marginUsed, p.marketDisplayName) : 0)));
    const coins: ExchangeCoin[] = [...cash ? [{ symbol: SETTLES, address: USDG, amount: cash, priceUsd: price, valueUsd: cash * price, backs: 1, stable: true }] : [], ...held.map((s): ExchangeCoin => {
      const symbol = label(s.spotAssetDisplayName.replace(/-USD-SPOT$/, '')), size = need(s.size, symbol), asset = assetOf.get(s.spotAssetId), unit = need(s.oraclePrice, symbol) * (s.multiplier === undefined ? 1 : need(s.multiplier, symbol)) * price;
      return { symbol, address: asset?.contractId?.toLowerCase() ?? null, amount: size, priceUsd: unit, valueUsd: size * unit, backs: amount(asset?.ltvMaintenance), stable: isDollarCoin(symbol) };
    })];
    const funding = total(open.map(p => amount(p.cumulativeFunding.sinceChange))) * price, waitingUsd = funding - amount(a.unsettledInterest) * price, equityUsd = equityOf({ coins, trades, waitingUsd }), ownTotalUsd = need(a.equity, 'the account') * price;
    if (differs(equityUsd - funding, ownTotalUsd)) miss(`Arcus counts ${dollars(ownTotalUsd)} for the same account, DeFiMon ${dollars(equityUsd - funding)} without the funding that is not booked yet.`);
    const moving = [amount(a.pendingDeposits) > 0 && `a deposit of ${dollars(amount(a.pendingDeposits) * price)}`, amount(a.pendingWithdrawals) > 0 && `a withdrawal of ${dollars(amount(a.pendingWithdrawals) * price)}`].filter(Boolean); if (moving.length) miss(`On its way and not in the total: ${moving.join(' and ')}.`);
    return { id: String(a.accountIndex), name: a.accountIndex ? `Sub-account ${a.accountIndex}` : null, coins, trades, waitingUsd, equityUsd, ownTotalUsd, month: null };
  }

  async function month(address: string, index: number, price: number): Promise<ExchangeAccount['month']> {
    const { data } = await ask<{ data: [string, { accountEquityHistory: [number, string][]; pnlHistory: [number, string][] }][] }>(`${API}portfolio?address=${address}&accountIndex=${index}`), all = data.find(d => d[0] === 'totalMonth')?.[1];
    const first = all?.accountEquityHistory[0], last = all?.accountEquityHistory.at(-1), from = all?.pnlHistory[0], to = all?.pnlHistory.at(-1); if (!first || !last || !from || !to) return null;
    const result = num(to[1]) - num(from[1]), grew = num(last[1]) - num(first[1]); return Number.isFinite(result) && Number.isFinite(grew) ? { days: Math.max(1, Math.min(30, Math.round((last[0] - first[0]) / 86_400_000_000))), resultUsd: result * price, movedUsd: (grew - result) * price } : null;
  }

  async function shares(address: string, price: number, miss: (text: string) => void): Promise<ExchangeShare[]> {
    const tokens = await pTokens(); if (!tokens.length) return [];
    const held = await chain().multicall({ allowFailure: false, contracts: tokens.flatMap(t => [{ address: t.address, abi: erc20Abi, functionName: 'balanceOf', args: [address as Address] }, { address: t.address, abi: erc20Abi, functionName: 'decimals' }] as const) });
    const mine = tokens.flatMap((t, i) => { const units = Number(held[2 * i]) / 10 ** Number(held[2 * i + 1]); return units > 0 ? [{ ...t, units }] : []; });
    return Promise.all(mine.map(async (t): Promise<ExchangeShare> => {
      const base = { id: t.address, name: t.symbol, kind: 'vault' as const, token: { chain: 'Robinhood Chain', address: t.address }, url: `${networkExplorers['Robinhood Chain']}/token/${t.address}`, amount: t.units, symbol: t.symbol, coin: SETTLES, paidUsd: null, resultUsd: null, wayOut: 'Sell it, or ask for the money back and collect it later. There is no fixed time', freeOn: null };
      try {
        const live = await raw(t.address, 0); if (!live) throw new Error('No account');
        const a = await account(live, price, miss), part = t.units / t.supply, trade = a.trades[0], rooms = exchangeRooms(a);
        return { ...base, coin: trade?.coin ?? SETTLES, valueUsd: Math.max(0, a.equityUsd) * part, notes: ['Worth its part of the account that trades for it, at this moment.'], ...(a.trades.length === 1 && trade ? { bet: { coin: trade.coin, kind: trade.kind, side: trade.side, sizeUsd: trade.sizeUsd * part, room: rooms.nearest } } : {}) };
      } catch { miss(`${t.symbol} could not be valued. It is left out of the total.`); return { ...base, valueUsd: null, notes: [] }; }
    }));
  }

  return async function readArcus(address: string): Promise<ExchangeResult> {
    const result: ExchangeResult = { exchange: 'arcus', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const price = await dollarPrice(SETTLES); if (price === null) throw new Error(`No dollar price for ${SETTLES}`);
    const [main, tokens] = await Promise.all([raw(address, 0), shares(address, price, miss).catch(() => { miss('Arcus pTokens could not be checked.'); return []; })]); result.shares = tokens;
    // The account of a pToken belongs to everyone who holds the token.
    if (!main || main.isVault) return result;
    const more = (await Promise.all(Array.from({ length: EXCHANGES.mostAccounts - 1 }, (_, i) => raw(address, i + 1).catch(() => { miss('A sub-account on Arcus could not be read.'); return null; })))).filter(a => a !== null);
    for (const a of [main, ...more]) {
      const read = await account(a, price, miss); if (Math.abs(read.equityUsd) < EXCHANGES.smallestUsd && !read.trades.length) continue;
      result.accounts.push({ ...read, month: await month(address, a.accountIndex, price).catch(() => null) });
    }
    return result;
  };
}
