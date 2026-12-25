import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { accountParts, createBoros } from '../server/exchanges/boros';
import type { Ask } from '../server/exchanges/client';
import { createGmx, gmxAbi, gmxKeys } from '../server/exchanges/gmx';
import { createVeranta, verantaAbi } from '../server/exchanges/veranta';
import { closeAt, exchangeRooms, exchangeTotals, settledCoins } from '../src/exchanges';
import { fakeChain, type Answer, type Say } from './fixtures/chain';
const WALLET = '0x' + 'a1'.repeat(20), a = (n: number) => `0x${n.toString(16).padStart(40, '0')}`, NOW = Date.UTC(2026, 11, 25, 9), NOW_S = NOW / 1000;

describe('GMX', () => {
  // Two markets. BTC at $50,000, ETH at $1,599 to $1,601, USDC at $0.9998, GMX at $15.
  const [btc, wbtc, weth, usdc, btcPool, ethPool, glv, zero] = [a(1), '0x2f2a2543b76a4166549f7aab2e75bef0aefc5b0f', '0x82af49447d8a07e3bd95bd0d56f35241523fbab1', '0xaf88d065e77c8cc2239327c5edb3a432268e5831', a(5), a(6), a(7), '0x' + '0'.repeat(40)], gmx = '0xfc5a1a6eb076a2c7ad06ed22c90d7e710e35ad0a', staked = '0x908c4d94d34924765f1edc22a1dd098397c59dd4';
  const at = (usd: number, decimals: number) => (BigInt(Math.round(usd * 1e6)) * 10n ** BigInt(24 - decimals)).toString(), rate = (year: number) => (BigInt(Math.round(year * 1e6)) * 10n ** 24n).toString(), usd = (n: number) => BigInt(Math.round(n * 1e6)) * 10n ** 24n, units = (n: number, decimals: number) => BigInt(Math.round(n * 1e6)) * 10n ** BigInt(decimals) / 1_000_000n;
  const service: Ask = async <T,>(url: string) => (url.endsWith('markets/info') ? { markets: [
    { name: 'BTC/USD [WBTC.b-USDC]', marketToken: btcPool, indexToken: btc, longToken: wbtc, shortToken: usdc, netRateLong: rate(0.2), netRateShort: rate(-0.05), poolAmountLong: String(units(3, 8)), poolAmountShort: String(units(50_000, 6)) },
    { name: 'ETH/USD [WETH-USDC]', marketToken: ethPool, indexToken: weth, longToken: weth, shortToken: usdc, netRateLong: rate(0.1), netRateShort: rate(0.03), poolAmountLong: String(units(100, 18)), poolAmountShort: String(units(40_000, 6)) }] }
    : url.endsWith('tokens') ? { tokens: [{ symbol: 'BTC', address: btc, decimals: 8 }, { symbol: 'WBTC.b', address: wbtc, decimals: 8 }, { symbol: 'ETH', address: weth, decimals: 18 }, { symbol: 'USDC', address: usdc, decimals: 6 }, { symbol: 'GMX', address: gmx, decimals: 18 }] }
    : url.endsWith('glvs/info') ? { glvs: [{ name: 'GLV [WETH-USDC]', glvToken: glv, longToken: weth, shortToken: usdc, markets: [{ address: ethPool, balanceUsd: String(usd(1000)) }] }] }
    : url.endsWith('prices/tickers') ? [[btc, 50_000, 50_000, 8], [wbtc, 50_000, 50_000, 8], [weth, 1_599, 1_601, 18], [usdc, 0.9998, 1, 6], [gmx, 15, 15, 18], [glv, 1.2, 1.3, 18]].map(([t, min, max, d]) => ({ tokenAddress: t, minPrice: at(Number(min), Number(d)), maxPrice: at(Number(max), Number(d)) })) : null) as T;
  const position = (market: string, token: string, sizeUsd: number, size: bigint, collateral: bigint, isLong: boolean) => ({ addresses: { account: WALLET, market, collateralToken: token }, numbers: { sizeInUsd: usd(sizeUsd), sizeInTokens: size, collateralAmount: collateral, pendingImpactAmount: 0n, realizedUncappedPnlUsd: 0n, realizedPnlUsd: 0n, cappedPnlPoolTokenAmount: 0n, borrowingFactor: 0n, fundingFeeAmountPerSize: 0n, longTokenClaimableFundingAmountPerSize: 0n, shortTokenClaimableFundingAmountPerSize: 0n, increasedAtTime: 0n, decreasedAtTime: 0n, cappedPnlReferencePoolPnlUsd: 0n, cappedPnlAllowancePerPrice: 0n }, flags: { isLong } });
  const long = position(btcPool, wbtc, 9_000, units(0.2, 8), units(0.02, 8), true), short = position(ethPool, usdc, 8_500, units(5, 18), units(500, 6), false);
  const info = (p: typeof long, profit: number, fees: { funding?: bigint; claim?: bigint; borrow?: number; fee?: bigint; impact?: number } = {}) => ({
    positionKey: '0x' + '0'.repeat(64), position: p, executionPriceResult: { priceImpactUsd: 0n, executionPrice: 0n, balanceWasImproved: false, proportionalPendingImpactUsd: 0n, totalImpactUsd: usd(fees.impact ?? 0), priceImpactDiffUsd: 0n }, basePnlUsd: usd(profit), uncappedBasePnlUsd: usd(profit), pnlAfterPriceImpactUsd: 0n, positionValueInUsd: 0n,
    fees: { referral: { referralCode: '0x' + '0'.repeat(64), affiliate: zero, trader: zero, totalRebateFactor: 0n, affiliateRewardFactor: 0n, adjustedAffiliateRewardFactor: 0n, traderDiscountFactor: 0n, totalRebateAmount: 0n, traderDiscountAmount: 0n, affiliateRewardAmount: 0n }, pro: { traderTier: 0n, traderDiscountFactor: 0n, traderDiscountAmount: 0n }, funding: { fundingFeeAmount: fees.funding ?? 0n, claimableLongTokenAmount: 0n, claimableShortTokenAmount: fees.claim ?? 0n, latestFundingFeeAmountPerSize: 0n, latestLongTokenClaimableFundingAmountPerSize: 0n, latestShortTokenClaimableFundingAmountPerSize: 0n },
      borrowing: { borrowingFeeUsd: usd(fees.borrow ?? 0), borrowingFeeAmount: 0n, borrowingFeeReceiverFactor: 0n, borrowingFeeAmountForFeeReceiver: 0n }, ui: { uiFeeReceiver: zero, uiFeeReceiverFactor: 0n, uiFeeAmount: 0n }, liquidation: { liquidationFeeUsd: 0n, liquidationFeeAmount: 0n, liquidationFeeReceiverFactor: 0n, liquidationFeeAmountForFeeReceiver: 0n }, collateralTokenPrice: { min: 0n, max: 0n }, positionFeeFactor: 0n, protocolFeeAmount: 0n, positionFeeReceiverFactor: 0n, feeReceiverAmount: 0n, feeAmountForPool: 0n, positionFeeAmountForPool: 0n, positionFeeAmount: fees.fee ?? 0n, totalCostAmountExcludingFunding: 0n, totalCostAmount: 0n, totalDiscountAmount: 0n, balanceWasImproved: false },
  });
  const store = new Map<string, bigint>([[gmxKeys.leastUsd, usd(1)], [gmxKeys.leastPart(btcPool), usd(0.005)], [gmxKeys.leastPart(ethPool), usd(0.005)], [gmxKeys.claimable(ethPool, usdc, WALLET), units(20, 6)], [gmxKeys.inside(WALLET, usdc), units(100, 6)]]);
  const wallet: Record<string, bigint> = { [ethPool]: units(100, 18), [glv]: units(10, 18), [btcPool]: units(0.001, 18) };
  const order = (orderType: number, token: string, amount: bigint) => ({ orderKey: '0x' + '0'.repeat(64), order: { addresses: { account: WALLET, receiver: WALLET, cancellationReceiver: zero, callbackContract: zero, uiFeeReceiver: zero, market: ethPool, initialCollateralToken: token, swapPath: [] }, dataList: [], flags: { isLong: true, shouldUnwrapNativeToken: false, isFrozen: false, autoCancel: false },
    numbers: { orderType, decreasePositionSwapType: 0, sizeDeltaUsd: 0n, initialCollateralDeltaAmount: amount, triggerPrice: 0n, acceptablePrice: 0n, executionFee: 0n, callbackGasLimit: 0n, minOutputAmount: 0n, uiFeeFactor: 0n, updatedAtTime: 0n, validFromTime: 0n, srcChainId: 0n } } });
  const say: Say = (target, fn, args): Answer | undefined => fn === 'getAccountOrders' ? [] : fn === 'getAccountPositions' ? [long, short] : fn === 'getAccountPositionInfoList' ? [info(long, 1_000, { funding: units(0.0001, 8), claim: units(3, 6), borrow: 10, fee: units(0.0001, 8), impact: -2 }), info(short, 495)]
    : fn === 'getUint' ? store.get(args[0] as string) ?? 0n : fn === 'balanceOf' ? wallet[target] ?? 0n : fn === 'depositBalances' ? target === staked && String(args[1]).toLowerCase() === gmx ? units(50, 18) : 0n : fn === 'pendingUnstakeAmount' ? units(20, 18) : fn === 'unstakeDelay' ? 15_552_000n : fn === 'unstakeRequestKeys' ? ['0x' + '1'.repeat(64)] as never : fn === 'getUnstakeRequest' ? { amount: units(20, 18), requestedAt: BigInt(NOW_S) }
    : fn === 'getMarketTokenPrice' ? [usd(1.5), { poolValue: 0n, longPnl: 0n, shortPnl: 0n, netPnl: 0n, longTokenAmount: 0n, shortTokenAmount: 0n, longTokenUsd: 0n, shortTokenUsd: 0n, totalBorrowingFees: 0n, borrowingFeePoolFactor: 0n, impactPoolAmount: 0n, lentImpactPoolAmount: 0n }] : 0n;
  const read = (s: Say) => createGmx(service, () => fakeChain(gmxAbi, s, () => NOW_S), ['arbitrum'], () => NOW)(WALLET);
  it('counts the money of each trade with its profit, less what waits, and closing costs beside it', async () => {
    const r = await read(say), acc = r.accounts[0]!, [one, two] = acc.trades; expect(r).toMatchObject({ status: 'ok', warnings: [] });
    // BTC long: 0.02 WBTC ($1,000) + 1,000 profit − 10 for borrowing − 5 funding. The fee of $5 and the $2 it moves the price are not taken off.
    expect(one).toMatchObject({ market: 'BTC/USD [WBTC.b-USDC]', coin: 'BTC', side: 'long', kind: 'crypto', entryPrice: 45_000, fundingWaits: true, closeWorkedOut: true, margin: { stable: false, sameCoin: true } });
    expect(one!.isolatedUsd).toBeCloseTo(1_985); expect(one!.valueUsd).toBeCloseTo(985); expect(one!.closingCostUsd).toBeCloseTo(7); expect(one!.maintenanceUsd).toBeCloseTo(45); expect(one!.fundingUsd).toBeCloseTo(3 * 0.9998 - 15); expect(one!.fundingApr).toBeCloseTo(-0.2);
    // 0.2199 BTC belong to the trade: what it is long and its own money. At this price they pay for the size, the fees and the limit.
    expect(0.2199 * one!.closePrice!).toBeCloseTo(9_000 + 45 + 17, 4); expect(closeAt(acc, one!)!.own).toBe(false);
    expect(two).toMatchObject({ side: 'short', entryPrice: 1_700 }); expect(two!.markPrice).toBeCloseTo(1_601); expect(two!.isolatedUsd).toBeCloseTo(500 * 0.9998 + 495);
    // 3 USDC wait with the trade and 20 from before. 100 USDC lie in the GMX account and back nothing.
    expect(acc.waitingUsd).toBeCloseTo(23 * 0.9998); expect(acc.coins.map(c => [c.symbol, c.backs])).toEqual([['WBTC', 1], ['USDC', 1], ['USDC', 0]]); expect(acc.equityUsd).toBeCloseTo(1_985 + 994.9 + 23 * 0.9998 + 99.98, 2);
    const settled = settledCoins(acc); expect(settled.find(c => c.symbol === 'WBTC')!.valueUsd).toBeCloseTo(1_985); expect(settled.reduce((s, c) => s + c.valueUsd!, 0)).toBeCloseTo(acc.equityUsd);
    const rooms = exchangeRooms(acc); expect(rooms.falls).toBeCloseTo(1 - (9_062 / 0.2199) / 50_000, 2); expect(rooms.rises).toBeGreaterThan(0.1); expect(rooms.label).toBe('watch');
  });
  it('counts coins that wait in orders, but not those that an order to close would take from the trade', async () => {
    // Orders to buy at a limit (3 and 8) hold their coins. A stop-loss (6) names an amount that still lies in the trade.
    const orders = [order(3, usdc, units(300, 6)), order(8, usdc, units(100, 6)), order(1, weth, units(0.5, 18)), order(6, usdc, units(500, 6))], waits = (asked: Answer | null): Say => (t, fn, args, b) => fn === 'getAccountOrders' ? asked as Answer : say(t, fn, args, b);
    const before = (await read(say)).accounts[0]!, r = await read(waits(orders as Answer)), account = r.accounts[0]!; expect(r.status).toBe('ok'); expect(account.equityUsd - before.equityUsd).toBeCloseTo(400 * 0.9998 + 0.5 * 1_599);
    expect(account.coins.filter(c => c.note).map(c => [c.symbol, c.amount, c.backs, c.note])).toEqual([['WETH', 0.5, 0, 'Waits in open orders'], ['USDC', 400, 0, 'Waits in open orders']]);
    const nothing: Say = (t, fn, args, b) => fn === 'getAccountOrders' ? [order(3, usdc, units(300, 6))] as Answer : fn === 'getAccountPositions' ? [] : ['getUint', 'balanceOf', 'depositBalances', 'pendingUnstakeAmount'].includes(fn) ? 0n : say(t, fn, args, b); expect((await read(nothing)).accounts[0]!.equityUsd).toBeCloseTo(300 * 0.9998);
    const blind = await read(waits(null)); expect(blind).toMatchObject({ status: 'partial' }); expect(blind.warnings[0]).toContain('Money that waits in them is not in the total');
  });
  it('values pools by what the contracts and GMX say, leaves dust out, and does not count rewards that may never come', async () => {
    const { shares } = await read(say); expect(shares.map(s => [s.name, Math.round(s.valueUsd! * 100) / 100])).toEqual([['Staked GMX on Arbitrum', 750], ['GM ETH/USD [WETH-USDC]', 150], ['GLV [WETH-USDC]', 12]]);
    expect(shares[0]).toMatchObject({ kind: 'stake', wayOut: '180 days after you ask for it' }); expect(shares[0]!.notes[0]).toContain('$90'); expect(shares[0]!.notes[1]).toContain('You asked for 20 of your stake back. The first part is free on 23 June 2027.');
    expect(shares[1]!.token?.chain).toBe('Arbitrum'); expect(shares[1]!.token?.address).toBe(shares[1]!.id);
    expect(shares[1]!.holds!.map(h => [h.symbol, h.stable])).toEqual([['WETH', false], ['USDC', true]]); expect(shares[1]!.holds!.reduce((s, h) => s + h.usd, 0)).toBeCloseTo(150);
  });
  it('is silent about a wallet without anything, and never takes a missing answer for nothing', async () => {
    expect(await read((t, fn, args) => fn === 'getAccountPositions' || fn === 'getAccountOrders' ? [] : fn === 'getUint' || fn === 'balanceOf' || fn === 'depositBalances' || fn === 'pendingUnstakeAmount' ? 0n : say(t, fn, args, 1n))).toMatchObject({ status: 'ok', accounts: [], shares: [] });
    await expect(read((t, fn, args) => fn === 'getAccountPositions' ? null : say(t, fn, args, 1n))).rejects.toThrow('GMX did not answer');
    const partly = await read((t, fn, args) => fn === 'balanceOf' && t === glv ? null : say(t, fn, args, 1n)); expect(partly.status).toBe('partial'); expect(partly.warnings[0]).toContain('The total may be too low');
  });
});

describe('Veranta', () => {
  const HELPER = '0xa7cfc43872f4d7b0e6141ee8c36f1f7fee5d099e', VAULT = '0x944766f715b51967e56afde5f0aa76ceacc9e7f9', big = (n: number, d: number) => BigInt(Math.round(n * 1e4)) * 10n ** BigInt(d - 4);
  const markets = [['ETH', 'USD', 0, 1_600, 100], ['BTC', 'USD', 0, 50_000, 100], ['XAU', 'USD', 3, 3_600, 50_000]] as const;
  const trade = (pairIndex: number, index: number, buy: boolean, put: number, open: number, size: number, isPnl = false) => ({ trade: { trader: WALLET, pairIndex: BigInt(pairIndex), index: BigInt(index), initialPosToken: big(put, 6), positionSizeUSDC: 0n, openPrice: big(open, 10), buy, leverage: big(size * open / put, 10), tp: 0n, sl: 0n, timestamp: 0n }, tradeInfo: { openInterestUSDC: 0n, tpLastUpdated: 0n, slLastUpdated: 0n, beingMarketClosed: false, lossProtection: 0n }, rolloverFee: 0n, liquidationPrice: 0n, isPnl, coinExposure: big(size, 10) });
  const order = { order: { trader: WALLET, pairIndex: 0n, index: 0n, positionSize: big(250, 6), buy: true, leverage: 0n, tp: 0n, sl: 0n, price: 0n, slippageP: 0n, block: 0n, executionFee: 0n }, liquidationPrice: 0n, orderType: 0, coinExposure: 0n };
  const held: Record<number, [ReturnType<typeof trade>[], (typeof order)[]]> = { 0: [[trade(0, 0, true, 1_000, 1_500, 5)], [order]], 2: [[trade(2, 0, false, 500, 3_500, 2, true), trade(2, 1, true, 100, 4_000, 1)], []] };
  const say: Say = (_, fn, args): Answer | undefined => {
    const i = Number(args[0]), m = markets[i]!;
    switch (fn) {
      case 'pairsCount': return 3n; case 'maxTradesPerPair': return 40n; case 'balanceOf': return big(100, 6); case 'convertToAssets': return big(1.44, 6); case 'previewRedeem': return big(1.4328, 6); case 'liqThreshold': return 85n;
      case 'openTradesCount': return BigInt(held[Number(args[1])]?.[0].length ?? 0); case 'openLimitOrdersCount': return BigInt(held[Number(args[1])]?.[1].length ?? 0); case 'getPositionsForPairIndexes': return held[Number(args[1])]!;
      case 'getDynamicDataForPosition': return Number(args[1]) === 0 ? [big(1_333.5, 10), big(2, 6), big(3, 6)] : [big(3_700, 10), 0n, big(-4, 6)];
      case 'pairFundingFees': return [0n, 0n, BigInt(NOW_S - m[4]), big(m[3], 10)]; case 'getPendingAccFundingFees': return [0n, 0n]; case 'pairRolloverFees': return [0n, 0n, BigInt(NOW_S - m[4])]; case 'getPendingAccRolloverFees': return [0n, 0n];
      case 'pairData': return [m[0], m[1], 0n]; case 'pairGroupIndex': return BigInt(m[2]); case 'groups': return [i === 3 ? 'COMMODITIES' : 'CRYPTO 1', 0n, false]; case 'getPnlBasedFee': return big(12, 6); default: return undefined;
    }
  };
  const chain = (s: Say = say) => fakeChain(verantaAbi, s, () => NOW_S), dollar = async () => 0.999;
  it('adds each trade’s own money, its price result and what it owes, at the price in the contract', async () => {
    const c = chain(), r = await createVeranta(() => c, dollar, () => NOW)(WALLET), acc = r.accounts[0]!, eth = acc.trades.find(t => t.coin === 'ETH')!, gold = acc.trades.filter(t => t.coin === 'XAU'); expect(r).toMatchObject({ status: 'ok', warnings: [] });
    // Long 5 ETH from 1,500 to 1,600: 1,000 + 500 − 2 − 3 dollars of USDC. A forced close leaves 15% of the money.
    expect(eth).toMatchObject({ side: 'long', kind: 'crypto', entryPrice: 1_500, markPrice: 1_600, closePrice: 1_333.5, closingCostUsd: null }); expect(eth.isolatedUsd).toBeCloseTo(1_495 * 0.999); expect(eth.maintenanceUsd).toBeCloseTo(150 * 0.999); expect(eth.fundingUsd).toBeCloseTo(-5 * 0.999);
    // Gold has had no price for 14 hours, because its market is closed. The last one counts.
    const [short, lost] = [gold.find(t => t.side === 'short')!, gold.find(t => t.side === 'long')!]; expect(short).toMatchObject({ kind: 'other', markPrice: 3_600 }); expect(short.isolatedUsd).toBeCloseTo((500 - 200 + 4) * 0.999); expect(short.closingCostUsd).toBeCloseTo(12 * 0.999);
    // More than its own money can't be lost.
    expect(lost.isolatedUsd).toBe(0); expect(lost.valueUsd).toBeCloseTo(-100 * 0.999);
    expect(acc.coins.map(x => [x.amount, x.backs, x.note])).toEqual([[1_600, 1, undefined], [250, 0, 'Waits in open orders']]); expect(acc.equityUsd).toBeCloseTo((1_495 + 304 + 250) * 0.999); expect(r.shares[0]).toMatchObject({ name: 'avUSDC', wayOut: 'At once, for 0.5% less' }); expect(r.shares[0]!.valueUsd).toBeCloseTo(144 * 0.999);
    // Only markets with something in them are asked for positions: all at once is more than a node allows.
    expect(c.asked.filter(x => x === `getPositionsForPairIndexes@${HELPER}`)).toHaveLength(2);
  });
  it('leaves a trade without a fresh price out and says so', async () => {
    const old: Say = (t, fn, args, b) => fn === 'pairFundingFees' && args[0] === 0n ? [0n, 0n, BigInt(NOW_S - 2 * 3_600), big(1_600, 10)] : say(t, fn, args, b), r = await createVeranta(() => chain(old), dollar, () => NOW)(WALLET);
    expect(r.status).toBe('partial'); expect(r.warnings).toEqual(['ETH/USD has no price now. The money put into it, $999.00, is not in the total.']); expect(r.accounts[0]!.trades.some(t => t.coin === 'ETH')).toBe(false);
    const missing: Say = (t, fn, args, b) => fn === 'openTradesCount' && args[1] === 2n ? 3n : say(t, fn, args, b); expect((await createVeranta(() => chain(missing), dollar, () => NOW)(WALLET)).warnings[0]).toContain('left out some trades');
  });
  it('is silent about an empty wallet and gives up when the contract does not answer', async () => {
    const none: Say = (t, fn, args, b) => ['balanceOf', 'openTradesCount', 'openLimitOrdersCount'].includes(fn) ? 0n : say(t, fn, args, b); expect(await createVeranta(() => chain(none), dollar, () => NOW)(WALLET)).toMatchObject({ status: 'ok', accounts: [], shares: [] });
    await expect(createVeranta(() => chain((t, fn, args, b) => t === VAULT && fn === 'balanceOf' ? null : say(t, fn, args, b)), dollar, () => NOW)(WALLET)).rejects.toThrow('did not answer'); await expect(createVeranta(() => chain(), async () => null, () => NOW)(WALLET)).rejects.toThrow('No dollar price');
  });
});

describe('Boros', () => {
  // Answers for test wallets 25 and 26 on 25 December 2026, cut down to what is read.
  const saved = JSON.parse(readFileSync(new URL('./fixtures/boros.json', import.meta.url), 'utf8')) as { at: number; wallets: Record<string, Record<string, unknown>> }, [several, swaps] = Object.keys(saved.wallets) as [string, string], assets = saved.wallets[several]!.assets;
  const ask = (wallet: string, more: Record<string, unknown> = {}): Ask => async <T,>(url: string) => { const key = url.split('/apis/v1/')[1]!.split('?')[0]!, found = { assets, ...saved.wallets[wallet], ...more }[key]; if (!found) throw new Error(`Not expected: ${url}`); return structuredClone(found) as T; };
  const read = (wallet: string, more = {}) => createBoros(ask(wallet, more), () => saved.at)(wallet);
  it('counts every margin coin apart, in that coin, and gets Boros’s own total', async () => {
    const r = await read(swaps); expect(r).toMatchObject({ status: 'ok', warnings: [], shares: [] }); expect(r.accounts).toHaveLength(3); for (const x of r.accounts) { expect(Math.abs(x.equityUsd - x.ownTotalUsd!)).toBeLessThan(0.01); expect(x.trades.length).toBeGreaterThan(0); expect(new Set(x.trades.map(t => t.swap!.sizeCoin)).size).toBe(1); }
    const eth = r.accounts.find(x => x.name === 'Margin in WETH')!, first = eth.trades[0]!; expect(first).toMatchObject({ side: 'long', closePrice: null, isolatedUsd: null, swap: { sizeCoin: 'WETH' } }); expect(first.sizeUsd).toBeCloseTo(first.size * first.markPrice); expect(first.swap!.fixed).toBeCloseTo(0.0301, 3); expect(first.swap!.ends).toBe(Date.UTC(2027, 0, 29));
    // No price closes a swap by force. What counts is how much of the money the swaps need.
    const rooms = exchangeRooms(eth), needs = eth.trades.reduce((s, t) => s + t.maintenanceUsd!, 0); expect(rooms).toMatchObject({ falls: null, rises: null, nearest: null, allWrong: null, label: 'lower' }); expect(rooms.used).toBeCloseTo(needs / eth.equityUsd); expect(rooms.used).toBeLessThan(0.1); expect(closeAt(eth, first)).toBeNull();
    expect(exchangeRooms({ ...eth, equityUsd: needs * 1.05 }).label).toBe('high'); expect(exchangeRooms({ ...eth, equityUsd: needs }).label).toBe('liquidatable');
    // The value of the swaps goes to the coin they are counted in, and their size is no bet on prices.
    expect(settledCoins(eth)).toHaveLength(1); expect(settledCoins(eth)[0]).toMatchObject({ symbol: 'WETH' }); expect(settledCoins(eth)[0]!.valueUsd).toBeCloseTo(eth.equityUsd); expect(exchangeTotals([r])).toMatchObject({ positions: 0, exposureUsd: 0, longsUsd: 0 }); expect(exchangeTotals([r]).swaps).toBe(r.accounts.reduce((s, x) => s + x.trades.length, 0));
  });
  it('keeps money of one market apart and values pool shares, also after the market has ended', async () => {
    const r = await read(several); expect(r.status).toBe('ok'); expect(r.accounts.some(x => x.name!.includes('only for'))).toBe(true); expect(r.shares).toHaveLength(2); for (const s of r.shares) { expect(s.valueUsd! / s.paidUsd!).toBeCloseTo(0.985, 1); expect(s.holds).toHaveLength(1); expect(s.wayOut).toBe('At once. The market has ended'); }
    expect(accountParts('0x' + 'a'.repeat(40) + '00' + '0003' + 'ffffff')).toEqual({ token: 3, market: null }); expect(accountParts('0x' + 'a'.repeat(40) + '00' + '0002' + '000023')).toEqual({ token: 2, market: 35 });
  });
  it('says what has no price and when the sums differ, and is silent about an unknown wallet', async () => {
    const blind = await read(swaps, { assets: { results: (assets as { results: { symbol: string }[] }).results.map(x => ({ ...x, usdPrice: '0' })) } }); expect(blind.status).toBe('partial'); expect(blind.accounts.every(x => x.coins[0]!.valueUsd === null)).toBe(true); expect(exchangeTotals([blind])).toMatchObject({ partial: true, valueUsd: 0 });
    const infos = structuredClone(saved.wallets[swaps]!['accounts/market-acc-infos-by-root']) as { results: { netBalance: string }[] }; infos.results[0]!.netBalance = '1'; expect((await read(swaps, { 'accounts/market-acc-infos-by-root': infos })).warnings[0]).toContain('Boros counts');
    expect(await read(swaps, { 'accounts/market-acc-infos-by-root': { results: [] }, 'accounts/amm-states': { results: [] } })).toMatchObject({ status: 'ok', accounts: [], shares: [] });
  });
});
