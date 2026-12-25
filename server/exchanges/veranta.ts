import { parseAbi, type Address } from 'viem';
import type { ExchangeAccount, ExchangeCoin, ExchangeResult, ExchangeTrade } from '../../src/exchanges.js';
import { equityOf } from '../../src/exchanges.js';
import { networkExplorers } from '../../src/networks.js';
import prices from '../../config/config.json' with { type: 'json' };
import { readAll, reader, split, whole, type Read } from '../liquidity/reads.js';
import type { ChainClient } from '../rpc.js';
import { EXCHANGES, label } from './client.js';
import type { DollarPrice } from './dollar-coins.js';
/**
 * Veranta, formerly Avantis, on Base. Trades, fees and prices are all in its contracts, so nobody learns which address is looked
 * at. The price is the one that the exchange itself last wrote down for its funding: about two minutes old for crypto, and the
 * last price of the day for shares, metals and currencies while their markets are closed.
 */
const APP = 'https://www.veranta.xyz', HELPER: Address = '0xA7cFc43872F4D7B0E6141ee8c36f1F7FEe5d099e', PAIRS: Address = '0x5db3772136e5557EFE028Db05EE95C84D76faEC4', FEES: Address = '0x81F22d0Cc22977c91bEfE648C9fddf1f2bd977e5', TRADES: Address = '0x8a311D7048c35985aa31C131B9A13e03a5f7422d', VAULT: Address = '0x944766f715b51967E56aFdE5f0Aa76cEaCc9E7f9';
const USDC = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', MONEY = 6, PRICE = 10, YEAR = 31_536_000, CRYPTO = /^CRYPTO/, MOST_AT_ONCE = 60;
const TRADE = '(address trader, uint256 pairIndex, uint256 index, uint256 initialPosToken, uint256 positionSizeUSDC, uint256 openPrice, bool buy, uint256 leverage, uint256 tp, uint256 sl, uint256 timestamp)', ORDER = '(address trader, uint256 pairIndex, uint256 index, uint256 positionSize, bool buy, uint256 leverage, uint256 tp, uint256 sl, uint256 price, uint256 slippageP, uint256 block, uint256 executionFee)';
export const verantaAbi = parseAbi([
  'function pairsCount() view returns (uint256)', 'function maxTradesPerPair() view returns (uint256)', 'function openTradesCount(address, uint256) view returns (uint256)', 'function openLimitOrdersCount(address, uint256) view returns (uint256)',
  `function getPositionsForPairIndexes(address, uint256 first, uint256 end, uint256 most) view returns ((${TRADE} trade, (uint256 openInterestUSDC, uint256 tpLastUpdated, uint256 slLastUpdated, bool beingMarketClosed, uint256 lossProtection) tradeInfo, uint256 rolloverFee, uint256 liquidationPrice, bool isPnl, uint256 coinExposure)[], (${ORDER} order, uint256 liquidationPrice, uint8 orderType, uint256 coinExposure)[])`,
  'function getDynamicDataForPosition(address, uint256, uint256) view returns (uint256 liquidationPrice, uint256 rolloverFee, int256 unrealisedFundingFee)', 'function liqThreshold() view returns (uint256)', 'function pairFundingFees(uint256) view returns (int256 accPerOiLong, int256 accPerOiShort, uint256 lastUpdate, uint256 lastUpdatePrice)',
  'function getPendingAccFundingFees(uint256, uint256) view returns (int256, int256)', 'function pairRolloverFees(uint256) view returns (uint256 accPerOiLong, uint256 accPerOiShort, uint256 lastUpdate)', 'function getPendingAccRolloverFees(uint256) view returns (uint256, uint256)',
  'function pairData(uint256) view returns (string, string, uint256)', 'function pairGroupIndex(uint256) view returns (uint256)', 'function groups(uint256) view returns (string, uint256, bool)', 'function getPnlBasedFee(uint256, uint256, int256) view returns (uint256)',
  'function balanceOf(address) view returns (uint256)', 'function convertToAssets(uint256) view returns (uint256)', 'function previewRedeem(uint256) view returns (uint256)',
]);
const ask = reader(verantaAbi);
interface RawTrade { trade: { pairIndex: bigint; index: bigint; initialPosToken: bigint; openPrice: bigint; buy: boolean; leverage: bigint }; rolloverFee: bigint; isPnl: boolean; coinExposure: bigint }
interface RawOrder { order: { positionSize: bigint } }
type Fees = readonly [bigint, bigint, bigint, bigint];
const money = (x: bigint) => whole(x, MONEY), total = (all: number[]) => all.reduce((s, x) => s + x, 0);

export function createVeranta(chain: () => ChainClient, dollarPrice: DollarPrice, now: () => number = Date.now) {
  return async function readVeranta(address: string): Promise<ExchangeResult> {
    const wallet = address as Address, client = chain(), result: ExchangeResult = { exchange: 'veranta', url: APP, status: 'ok', updatedAt: new Date(now()).toISOString(), warnings: [], accounts: [], shares: [] };
    const miss = (text: string) => { result.status = 'partial'; if (!result.warnings.includes(text)) result.warnings.push(text); };
    const block = await client.getBlock(), at = block.number, [markets, most, units, one, paidOut, threshold] = await readAll(client, [ask(PAIRS, 'pairsCount'), ask(TRADES, 'maxTradesPerPair'), ask(VAULT, 'balanceOf', [wallet]), ask(VAULT, 'convertToAssets', [10n ** BigInt(MONEY)]), ask(VAULT, 'previewRedeem', [10n ** BigInt(MONEY)]), ask(FEES, 'liqThreshold')], at) as [bigint | null, bigint | null, bigint | null, bigint | null, bigint | null, bigint | null];
    if (markets === null || most === null || units === null) throw new Error('Veranta did not answer');
    // Its helper runs out of gas when it is asked for all markets at once, so only the markets with something in them are asked.
    const every = Array.from({ length: Number(markets) }, (_, i) => BigInt(i)), counts = await readAll(client, [...every.map(i => ask(TRADES, 'openTradesCount', [wallet, i])), ...every.map(i => ask(TRADES, 'openLimitOrdersCount', [wallet, i]))], at) as (bigint | null)[];
    if (counts.includes(null)) throw new Error('Veranta did not answer');
    const used = every.filter((_, i) => counts[i]! + counts[i + every.length]! > 0n), found = await readAll(client, used.map(i => ask(HELPER, 'getPositionsForPairIndexes', [wallet, i, i + 1n, most])), at, 5) as (readonly [RawTrade[], RawOrder[]] | null)[];
    if (found.includes(null)) throw new Error('Veranta did not answer');
    const open = found.flatMap(f => f![0]), orders = found.flatMap(f => f![1]); if (open.length + orders.length !== Number(counts.reduce((s: bigint, n) => s + n!, 0n))) miss('Veranta’s contract left out some trades or orders. They are not in the total.');
    if (!open.length && !orders.length && units === 0n) return result;
    const dollar = await dollarPrice('USDC'); if (dollar === null) throw new Error('No dollar price for USDC');

    const pairs = [...new Set(open.map(p => p.trade.pairIndex))], groupsOf: Read[][] = [open.map(p => ask(HELPER, 'getDynamicDataForPosition', [wallet, p.trade.pairIndex, p.trade.index])), pairs.map(i => ask(FEES, 'pairFundingFees', [i])), pairs.map(i => ask(PAIRS, 'pairData', [i])), pairs.map(i => ask(PAIRS, 'pairGroupIndex', [i])), pairs.map(i => ask(FEES, 'pairRolloverFees', [i])), pairs.map(i => ask(FEES, 'getPendingAccRolloverFees', [i]))];
    const [live, funds, names, groupIds, rolls, rollsNow] = split(await readAll(client, groupsOf.flat(), at, MOST_AT_ONCE), groupsOf.map(g => g.length)) as [([bigint, bigint, bigint] | null)[], (Fees | null)[], ([string, string, bigint] | null)[], (bigint | null)[], ([bigint, bigint, bigint] | null)[], ([bigint, bigint] | null)[]];
    const kinds = [...new Set(groupIds.filter(g => g !== null))], change = (p: RawTrade, mark: bigint) => (p.trade.buy ? 1n : -1n) * (mark - p.trade.openPrice) * p.trade.leverage * 100n / p.trade.openPrice, markOf = (p: RawTrade) => funds[pairs.indexOf(p.trade.pairIndex)]?.[3] ?? null;
    const later: Read[][] = [kinds.map(g => ask(PAIRS, 'groups', [g])), pairs.map((i, n) => ask(FEES, 'getPendingAccFundingFees', [i, funds[n]?.[3] ?? 0n])), open.map(p => { const mark = markOf(p); return ask(PAIRS, 'getPnlBasedFee', [p.trade.pairIndex, p.trade.initialPosToken, p.isPnl && mark ? change(p, mark) : 0n]); })];
    const [groups, fundsNow, cuts] = split(await readAll(client, later.flat(), at, MOST_AT_ONCE), later.map(g => g.length)) as [([string, bigint, boolean] | null)[], ([bigint, bigint] | null)[], (bigint | null)[]];

    const trades = open.flatMap((p, i): ExchangeTrade[] => {
      const n = pairs.indexOf(p.trade.pairIndex), [from, to] = names[n] ?? [`Market ${p.trade.pairIndex}`, 'USD'], market = label(`${from}/${to}`), fund = funds[n], facts = live[i], group = groupIds[n] === null ? null : groups[kinds.indexOf(groupIds[n]!)]?.[0] ?? null, crypto = group === null || CRYPTO.test(group), put = money(p.trade.initialPosToken) * dollar;
      const age = fund ? Number(block.timestamp - fund[2]) / 60 : Infinity;
      if (!fund || fund[3] <= 0n || !facts || age > (crypto ? prices.prices.oldestMinutes : EXCHANGES.closedMarketHours * 60)) { miss(`${market} has no price now. The money put into it, ${put.toLocaleString('en-US', { style: 'currency', currency: 'USD' })}, is not in the total.`); return []; }
      const mark = whole(fund[3], PRICE), entry = whole(p.trade.openPrice, PRICE), size = whole(p.coinExposure, PRICE), long = p.trade.buy, profit = (long ? 1 : -1) * size * (mark - entry) * dollar, waits = (money(facts[1]) + money(facts[2])) * dollar, worth = Math.max(0, put + profit - waits), needs = threshold === null ? null : put * (1 - Number(threshold) / 100), sizeUsd = size * mark * dollar;
      // What the fees grew by since the exchange last wrote them down, spread over a year.
      const side = long ? 0 : 1, seconds = Number(block.timestamp - fund[2]), rolled = rolls[n], rollSeconds = rolled ? Number(block.timestamp - rolled[2]) : 0, paysFunding = fundsNow[n] && seconds > 0 ? Number(fundsNow[n]![side] - fund[side]) / 1e30 / 10 ** MONEY / mark * 10 ** PRICE / seconds : null, paysRoll = rolled && rollsNow[n] && rollSeconds > 0 ? Number(rollsNow[n]![side] - rolled[side]) / 10 ** PRICE / rollSeconds : null;
      if (needs === null) miss('Veranta’s limit is missing, so the distance to a forced close is not known.');
      return [{
        id: `${p.trade.pairIndex}:${p.trade.index}`, market, coin: label(from.replace(/_(UPSIDE|DOWNSIDE)$/, '')), kind: crypto ? 'crypto' : 'other', side: long ? 'long' : 'short', size, sizeUsd, entryPrice: entry, markPrice: mark, valueUsd: worth - put, isolatedUsd: worth, maintenanceUsd: needs, closePrice: whole(facts[0], PRICE) || null, leverage: worth > 0 ? sizeUsd / worth : null,
        priceUsd: profit, fundingUsd: -waits, fundingWaits: true, fundingApr: paysFunding === null || paysRoll === null ? null : -(paysFunding + paysRoll) * YEAR, margin: { symbol: 'USDC', usd: put, stable: true, sameCoin: false }, closingCostUsd: p.isPnl && cuts[i] !== null ? money(cuts[i]!) * dollar : null,
      }];
    }).sort((x, y) => y.sizeUsd - x.sizeUsd);
    const coin = (amount: number, backs: number, note?: string): ExchangeCoin[] => amount > 0 ? [{ symbol: 'USDC', address: USDC, amount, priceUsd: dollar, valueUsd: amount * dollar, backs, stable: true, ...(note ? { note } : {}) }] : [];
    const coins = [...coin(total(trades.map(t => t.margin!.usd)) / dollar, 1), ...coin(total(orders.map(o => money(o.order.positionSize))), 0, 'Waits in open orders')], account: ExchangeAccount = { id: 'main', name: null, coins, trades, waitingUsd: 0, equityUsd: equityOf({ coins, trades, waitingUsd: 0 }), ownTotalUsd: null, month: null };
    if (trades.length || coins.length) result.accounts.push(account);
    if (units > 0n) {
      const amount = money(units), value = one === null ? null : amount * money(one) * dollar; if (value === null) miss('avUSDC could not be valued. It is left out of the total.');
      if (value === null || value >= EXCHANGES.smallestUsd) result.shares.push({ id: VAULT.toLowerCase(), name: 'avUSDC', kind: 'pool', url: `${networkExplorers.Base}/token/${VAULT}`, amount, symbol: 'avUSDC', coin: 'USDC', valueUsd: value, paidUsd: null, resultUsd: null, wayOut: one && paidOut ? `At once, for ${((1 - Number(paidOut) / Number(one)) * 100).toFixed(1)}% less` : 'At once, for a fee', waitDays: 0, freeOn: null, notes: ['It earns the traders’ fees and stands against their trades.'], token: { chain: 'Base', address: VAULT } });
    }
    return result;
  };
}
