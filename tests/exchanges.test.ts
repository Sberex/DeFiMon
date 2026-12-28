import { describe, expect, it } from 'vitest';
import { hyperliquidFixture as fixture } from '../e2e/fixtures/hyperliquid';
import { activeDerivativePositionCount } from '../server/test-cases';
import { arcusFixture, asterFixture, borosFixture, gmxFixture, lighterFixture, unreadFixture, verantaFixture } from '../e2e/fixtures/exchanges';
import { closeAt, equityOf, exchangeRooms, exchangesUsed, exchangeTotals, exchangeValue, marginOf, roomOf, roomRisk, settledCoins, tradeRoom, type ExchangeAccount, type ExchangeResult, type ExchangeTrade } from '../src/exchanges';
import { hyperliquidRooms, type HyperliquidAccount, type HyperliquidPerp } from '../src/hyperliquid';
import { afterFall, forcedSaleAt, monthRise, pieceRisk, pieces, scenarios, totalFall, tradingAccounts, type Fall } from '../src/losses';
import { netPositionSummary } from '../src/net-position';
import { networkNetValues } from '../src/network-net-values';
import { portfolioTotals } from '../src/portfolio-totals';
import type { Portfolio } from '../src/types';
// docs/derivatives/derivatives-specification.md, "How far to a forced close": five public accounts as they stood on 24 December 2026.
const pool = (equity: number, longs: number, shorts: number, maintenance: number) => roomOf({ equity, maintenance, net: longs - shorts, gross: longs + shorts });
const move = (x: number): Fall => c => c.moves === 'stable' ? 0 : x;

describe('how far to a forced close', () => {
  it('gives the figures of the specification', () => {
    const short = pool(208_550, 0, 806_600, 24_198); expect(short.rises).toBeCloseTo(0.222, 3); expect(short.allWrong).toBeCloseTo(0.222, 3); expect(short).toMatchObject({ falls: null, label: 'watch' });
    const both = pool(97_859, 385_250, 413_898, 33_752); expect(both.rises).toBeCloseTo(1.027, 2); expect(both.allWrong).toBeCloseTo(0.077, 3); expect(both.label).toBe('lower');
    expect(pool(314_265, 0, 1_098_430, 70_231).rises).toBeCloseTo(0.209, 3);
    const thin = pool(86_535, 347_241, 877_672, 34_253); expect(thin.rises).toBeCloseTo(0.093, 3); expect(thin.allWrong).toBeCloseTo(0.042, 3); expect(thin.label).toBe('watch');
    expect(pool(1_946_977, 372_069, 4_891_487, 103_378).rises).toBeCloseTo(0.399, 2);
  });
  it('uses the bands of the health factor and knows the two ends', () => {
    expect([0.0909, 0.091, 0.2307, 0.231, 0, null].map(roomRisk)).toEqual(['high', 'watch', 'watch', 'lower', 'liquidatable', 'unknown']);
    expect(pool(1_000, 5_000, 0, 1_000).label).toBe('liquidatable'); expect(pool(1_000, 0, 0, 0)).toMatchObject({ falls: null, rises: null, label: 'no-debt' });
    // Money for a fall of 125% : a common fall cannot do it, and a long never fails when prices rise.
    expect(pool(1_250, 1_000, 0, 20)).toMatchObject({ falls: null, rises: null, label: 'lower' });
  });
  it('measures one trade from its own price of a forced close', () => {
    expect(tradeRoom({ side: 'long', markPrice: 100, closePrice: 80 })).toBeCloseTo(0.2); expect(tradeRoom({ side: 'short', markPrice: 100, closePrice: 130 })).toBeCloseTo(0.3);
    expect(tradeRoom({ side: 'short', markPrice: 100, closePrice: 90 })).toBe(0); expect(tradeRoom({ side: 'long', markPrice: 100, closePrice: null })).toBeNull();
  });
});

describe('the common form', () => {
  const trade = (side: 'long' | 'short', valueUsd: number): ExchangeTrade => ({ id: side, market: 'BTC', coin: 'BTC', kind: 'crypto', side, size: 1, sizeUsd: 50_000, entryPrice: 1, markPrice: 50_000, valueUsd, isolatedUsd: null, maintenanceUsd: 500, closePrice: null, leverage: null, priceUsd: null, fundingUsd: null, fundingApr: null });
  const account = (cash: number, trades: ExchangeTrade[], waitingUsd = 0): ExchangeAccount => { const a = { id: '1', name: null, coins: [{ symbol: 'USDC', address: null, amount: cash, priceUsd: 1, valueUsd: cash, backs: 1, stable: true }], trades, waitingUsd, equityUsd: 0, ownTotalUsd: null, month: null }; return { ...a, equityUsd: equityOf(a) }; };
  const result = (more: Partial<ExchangeResult>): ExchangeResult => ({ exchange: 'lighter', url: '', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares: [], ...more });
  it('counts coins, trades and waiting funding once, never the size, and nothing below zero', () => {
    const a = account(10_000, [trade('long', -1_500), trade('short', 700)], 20); expect(a.equityUsd).toBe(9_220);
    const r = result({ accounts: [a, account(100, [trade('long', -900)])] }); expect(exchangeValue(r)).toBe(9_220);
    expect(exchangeTotals([r])).toMatchObject({ open: true, partial: false, valueUsd: 9_220, positions: 3, exposureUsd: 150_000 });
  });
  it('says what is missing and never counts it as zero in silence', () => {
    const share = { id: 's', name: 'LLP', kind: 'pool' as const, url: null, amount: 1, symbol: 'LLP', valueUsd: null, paidUsd: null, resultUsd: null, wayOut: '', freeOn: null, notes: [], coin: 'USDC' };
    expect(exchangeTotals([result({ shares: [share] })])).toMatchObject({ partial: true, open: true }); expect(exchangeTotals([result({ status: 'error' })])).toMatchObject({ partial: true, hasKnown: false, open: false });
    expect(exchangeTotals()).toMatchObject({ open: false, partial: false, valueUsd: 0 });
  });
});

describe('rising and falling prices on Hyperliquid', () => {
  const base = fixture.accounts[0]!, perp = (coin: string, side: 'long' | 'short', valueUsdc: number, needsUsdc: number, more: Partial<HyperliquidPerp> = {}): HyperliquidPerp => ({ ...base.perps[0]!, coin, side, valueUsdc, needsUsdc, markPrice: 100, liquidationPrice: null, isolated: false, pool: 0, ...more });
  const account = (equity: number, perps: HyperliquidPerp[], more: Partial<HyperliquidAccount> = {}): HyperliquidAccount => ({ ...base, perpUsdc: equity, netUsdc: equity, officialUsdc: equity, balances: [], loans: [], loanHealthFactor: null, vaults: [], staked: null, perps, pools: [{ equityUsdc: equity, needsUsdc: perps.reduce((s, p) => s + (p.pool === 0 ? p.needsUsdc : 0), 0), balances: false }], ...more });
  const portfolio = (accounts: HyperliquidAccount[]) => ({ address: base.address, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [], wallets: [], hyperliquid: { ...fixture, accounts } }) as unknown as Portfolio;
  it('finds the same forced close by formula and by trying falls', () => {
    const a = account(30_000, [perp('ETH', 'short', 100_000, 1_500), perp('SOL', 'short', 20_000, 500)]), rooms = hyperliquidRooms(a), all = pieces(portfolio([a]));
    expect(rooms.rises).toBeCloseTo(28_000 / 122_000, 6); expect(rooms).toMatchObject({ falls: null, label: 'watch' });
    expect(forcedSaleAt(all, () => true, true)!.fall).toBeCloseTo(rooms.rises!, 4); expect(forcedSaleAt(all, () => true)).toBeNull();
    // ETH alone: 100,000 of size and 1,500 of margin that grows with it.
    expect(forcedSaleAt(all, c => c.coin === 'ETH', true)!.fall).toBeCloseTo(28_000 / 101_500, 4);
  });
  it('takes the whole account when it is closed, and never more', () => {
    const [p] = pieces(portfolio([account(30_000, [perp('ETH', 'short', 100_000, 1_500), perp('SOL', 'short', 20_000, 500)])]));
    expect(afterFall(p!, move(-0.1))).toMatchObject({ loss: 12_000, forcedSale: false }); const closed = afterFall(p!, move(-0.24)); expect(closed.forcedSale).toBe(true); expect(closed.loss).toBeCloseTo(30_000, 4); expect(afterFall(p!, move(-1)).loss).toBe(30_000);
    expect(afterFall(p!, move(0.1))).toMatchObject({ loss: 0, gain: 12_000 }); expect(pieceRisk(p!).badCase).toMatchObject({ event: 'Crypto prices rise fast', loss: 30_000 });
  });
  it('sets a hedge against what it protects', () => {
    const one = pieces(portfolio([account(100_000, [perp('ETH', 'long', 50_000, 500)]), account(100_000, [perp('ETH', 'short', 50_000, 500)], { address: '0x' + 'b'.repeat(40) })]));
    expect(totalFall(one, move(0.3)).loss).toBeCloseTo(0, 6); expect(totalFall(one, move(-0.3)).loss).toBeCloseTo(0, 6); expect(totalFall(one.slice(0, 1), move(0.3)).loss).toBeCloseTo(15_000, 6);
  });
  it('keeps isolated money apart, and names the nearest close of all trades', () => {
    const a = account(10_000, [perp('BTC', 'long', 10_000, 100), perp('SOL', 'short', 5_000, 50, { isolated: true, pool: null, marginUsdc: 1_000, liquidationPrice: 118 })]), rooms = hyperliquidRooms(a);
    expect(rooms.rises).toBeCloseTo(0.18, 6); expect(rooms.allWrong).toBeCloseTo(0.18, 6); expect(rooms.label).toBe('watch');
    const [p] = pieces(portfolio([a])); expect(afterFall(p!, c => c.coin === 'SOL' ? -0.5 : 0)).toMatchObject({ loss: 1_000, forcedSale: true });
    expect(hyperliquidRooms(account(10_000, [perp('SOL', 'long', 5_000, 50, { isolated: true, pool: null })], { pools: [] })).label).toBe('unknown');
  });
  it('lists the nearest account first and tests a month of rising prices only for who can lose from it', () => {
    const far = account(50_000, [perp('BTC', 'long', 10_000, 100)]), near = account(30_000, [perp('ETH', 'short', 100_000, 1_500)], { address: '0x' + 'b'.repeat(40), name: 'Shorts' }), p = portfolio([far, near]);
    expect(tradingAccounts(p).map(a => [a.note, a.longs, a.shorts, a.label])).toEqual([['Shorts', 0, 100_000, 'lower'], ['Main account', 10_000, 0, 'lower']]);
    const names = (all: Portfolio) => scenarios(pieces(all), 80_000).map(s => s.name); expect(names(p)).toContain('A month of fast rising prices'); expect(names(portfolio([far]))).not.toContain('A month of fast rising prices');
    expect(monthRise({ moves: 'stable' } as never, false)).toBe(0); expect(monthRise({ moves: 'commodity' } as never, false)).toBe(0);
  });
});

describe('the other exchanges in every total', () => {
  const all = [lighterFixture, asterFixture, arcusFixture, unreadFixture], portfolio = (exchanges: ExchangeResult[]) => ({ address: '0x' + 'a'.repeat(40), chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [], wallets: [], exchanges }) as unknown as Portfolio;
  it('enters net value once, by exchange, and makes APR a partial figure', () => {
    const t = portfolioTotals(portfolio(all), null); expect(t.netPortfolioValue).toBeCloseTo(65_620, 2); expect(t.partialApr).toBe(true);
    expect(networkNetValues(portfolio(all)).map(r => [r.chain, Math.round(r.netValueUsd)])).toEqual([['Lighter', 54_900], ['Arcus', 6_000], ['Aster', 4_720]]);
    expect(portfolioTotals(portfolio([unreadFixture]), null)).toMatchObject({ netPortfolioValue: null, partialCoverage: true }); expect(exchangesUsed(portfolio(all))).toEqual(['Lighter', 'Aster', 'Arcus']); expect(activeDerivativePositionCount(portfolio(all))).toBe(13);
  });
  it('puts the result of open trades to the dollar coin, and loans to what is owed', () => {
    const coins = settledCoins(lighterFixture.accounts[0]!); expect(coins.find(c => c.symbol === 'USDC')).toMatchObject({ valueUsd: 42_000, amount: 42_000 }); expect(settledCoins({ coins: [], trades: [], waitingUsd: 5 })).toMatchObject([{ symbol: 'USDC', valueUsd: 5 }]);
    const { rows, incomplete } = netPositionSummary(portfolio(all)), row = (symbol: string, chain: string) => rows.find(r => r.symbol === symbol && r.chain === chain);
    expect(incomplete).toBe(true); expect(row('USDC', 'Lighter')).toMatchObject({ walletUsd: 42_000, category: 'Stablecoin' }); expect(row('USD1', 'Aster')).toMatchObject({ borrowedUsd: 300, walletUsd: 0 }); expect(row('USDT', 'Aster')).toMatchObject({ walletUsd: 5_020 });
    expect(rows.filter(r => r.suppliedUsd > 0).map(r => r.symbol)).toEqual(['LIT']); expect(row('BTC', 'Arcus')).toBeUndefined();
  });
  it('measures the distance of shared and isolated trades', () => {
    const a = lighterFixture.accounts[0]!, m = marginOf(a)!, rooms = exchangeRooms(a); expect(m).toMatchObject({ equity: 41_000 - 0.0025 + 0.0025, maintenance: 2_420, net: -119_000, gross: 121_000 });
    expect(rooms.rises).toBeCloseTo((41_000 - 2_420) / (119_000 + 2_420), 4); expect(rooms.falls).toBeCloseTo(0.18); expect(rooms.nearest).toBeCloseTo(0.18); expect(rooms.label).toBe('watch');
    const eth = a.trades[0]!, sol = a.trades[1]!; expect(closeAt(a, eth)).toEqual({ price: 131.4, own: true }); expect(closeAt(a, sol)).toMatchObject({ own: false }); expect(closeAt(a, sol)!.price).toBeCloseTo(100 * (1 + 38_580 / 20_400), 2);
    expect(exchangeRooms({ ...a, trades: a.trades.map(t => ({ ...t, maintenanceUsd: null })) }).label).toBe('unknown'); expect(exchangeRooms({ ...a, trades: [] }).label).toBe('no-debt');
  });
  it('counts a coin behind the trades for less, and moves it with its price', () => {
    const base = lighterFixture.accounts[0]!, coin = { symbol: 'BTC', address: null, amount: 1, priceUsd: 10_000, valueUsd: 10_000, backs: 0.8, stable: false }, a = { ...base, coins: [coin], trades: [base.trades[1]!], waitingUsd: 0, equityUsd: 9_500 };
    expect(marginOf(a)).toEqual({ equity: 7_500, maintenance: 400, net: -20_000 + 8_000, gross: 20_000 });
  });
  it('lists accounts and pToken shares by distance, and loses no more than there is', () => {
    expect(tradingAccounts(portfolio(all)).map(a => [a.name, a.note, a.label])).toEqual([['Lighter', 'Main account', 'watch'], ['Arcus', 'Shares of an account: pBTC3x', 'lower']]);
    const list = pieces(portfolio(all)), of = (label: string) => list.find(p => p.label === label)!; expect(list.reduce((s, p) => s + p.own, 0)).toBeCloseTo(65_620, 2);
    expect(of('pBTC3x')).toMatchObject({ kind: 'trading', protocol: 'Arcus', closesAfter: 0.32 }); expect(afterFall(of('pBTC3x'), move(0.1)).loss).toBeCloseTo(1_800); expect(afterFall(of('pBTC3x'), move(0.4))).toMatchObject({ loss: 6_000, forcedSale: true });
    const trading = of('Trading account'); expect(afterFall(trading, move(-0.1)).loss).toBeCloseTo(12_000 - 500 - 100, 0); expect(afterFall(trading, move(-0.5)).loss).toBeCloseTo(41_000 - 2_500, -3); expect(afterFall(trading, move(-0.5)).forcedSale).toBe(true);
    expect(of('Staked LIT').coins[0]).toMatchObject({ coin: 'LIT', moves: 'other' }); expect(of('Coins')).toMatchObject({ kind: 'loan', debt: 300, own: 4_720 });
  });
});

describe('trades with money of their own, swaps of rates and pools', () => {
  const all = [gmxFixture, borosFixture, verantaFixture], portfolio = (exchanges: ExchangeResult[]) => ({ address: '0x' + 'a'.repeat(40), chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [], wallets: [], exchanges }) as unknown as Portfolio, piece = (of: ExchangeResult, label: string) => pieces(portfolio([of])).find(p => p.label === label)!;
  it('counts every place once and keeps swaps out of the bets on prices', () => {
    expect(all.map(r => exchangeTotals([r]).valueUsd)).toEqual([7_950, 20_300, 1_590]); expect(exchangeTotals(all)).toMatchObject({ positions: 3, swaps: 2, swapsUsd: 580_000, longsUsd: 24_000, shortsUsd: 7_200 }); expect(portfolioTotals(portfolio(all), null).netPortfolioValue).toBeCloseTo(29_840);
    expect(pieces(portfolio(all)).reduce((s, p) => s + p.own, 0)).toBeCloseTo(29_840);
  });
  it('puts a result to the coin behind the trade, and the coins of a pool to the wallet’s coins', () => {
    const { rows } = netPositionSummary(portfolio(all)), of = (symbol: string, chain: string) => rows.find(r => r.symbol === symbol && r.chain === chain);
    expect(of('WBTC', 'GMX')).toMatchObject({ walletUsd: 4_900 }); expect(of('USDC', 'GMX')).toMatchObject({ suppliedUsd: 900, category: 'Stablecoin' }); expect(of('WETH', 'GMX')).toMatchObject({ suppliedUsd: 1_100 }); expect(of('GMX', 'GMX')).toMatchObject({ suppliedUsd: 1_000 });
    expect(of('WETH', 'Boros')).toMatchObject({ walletUsd: 20_300, category: 'Other' }); expect(of('USDC', 'Veranta')).toMatchObject({ walletUsd: 1_190 });
  });
  it('lets BTC behind a BTC trade fall with it, and never takes the same money twice', () => {
    const p = piece(gmxFixture, 'Trading account (Arbitrum)'), a = gmxFixture.accounts[0]!, rooms = exchangeRooms(a); expect(p.debt).toBe(0);
    // 4,900 less 100 against 20,000 + 4,000 of BTC less 0.5% of the size: closed after a fall of 20.1%.
    expect(rooms.falls).toBeCloseTo(4_800 / 23_900, 4); expect(rooms.label).toBe('watch'); expect(p.closesAfter).toBeCloseTo(rooms.falls!); expect(rooms.rises).toBeNull();
    expect(afterFall(p, move(0.1)).loss).toBeCloseTo(2_000 + 490); expect(afterFall(p, move(0.1)).forcedSale).toBe(false); expect(afterFall(p, move(0.5))).toMatchObject({ loss: 4_900, forcedSale: true });
  });
  it('says of rate swaps how much of the money they need, not a price', () => {
    const p = piece(borosFixture, 'Trading account (Margin in WETH)'), [row] = tradingAccounts(portfolio([borosFixture])); expect(p).toMatchObject({ kind: 'trading' }); expect(p.bets).toBeUndefined(); expect(p.closesAfter).toBeUndefined(); expect(p.swapsUse).toBeCloseTo(1_500 / 20_300);
    expect(row).toMatchObject({ longs: 0, shorts: 0, falls: null, rises: null, label: 'lower', swaps: { usd: 580_000 } }); expect(afterFall(p, move(0.1))).toMatchObject({ forcedSale: false }); expect(afterFall(p, move(0.1)).loss).toBeCloseTo(2_030);
  });
  it('closes each trade of an account alone, and leaves metals out of a fall of crypto', () => {
    const p = piece(verantaFixture, 'Trading account'), rooms = exchangeRooms(verantaFixture.accounts[0]!); expect(rooms.falls).toBeCloseTo(63 / 2_000); expect(rooms.rises).toBeCloseTo(330 / 3_600); expect(rooms.label).toBe('high');
    const crash = afterFall(p, c => c.moves === 'stable' || c.moves === 'commodity' ? 0 : 0.3); expect(crash).toMatchObject({ loss: 200, forcedSale: true }); expect(piece(gmxFixture, 'GM ETH/USD [WETH-USDC]').coins.map(c => [c.symbol, c.moves, c.usd])).toEqual([['WETH', 'ETH', 1_100], ['USDC', 'stable', 900]]);
  });
});
