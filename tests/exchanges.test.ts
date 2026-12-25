import { describe, expect, it } from 'vitest';
import { hyperliquidFixture as fixture } from '../e2e/fixtures/hyperliquid';
import { equityOf, exchangeTotals, exchangeValue, roomOf, roomRisk, tradeRoom, type ExchangeAccount, type ExchangeResult, type ExchangeTrade } from '../src/exchanges';
import { hyperliquidRooms, type HyperliquidAccount, type HyperliquidPerp } from '../src/hyperliquid';
import { afterFall, forcedSaleAt, monthRise, pieceRisk, pieces, scenarios, totalFall, tradingAccounts, type Fall } from '../src/losses';
import type { Portfolio } from '../src/types';
// docs/derivatives-specification.md, "How far to a forced close": five public accounts as they stood on 24 December 2026.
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
  const account = (cash: number, trades: ExchangeTrade[], waitingUsd = 0): ExchangeAccount => { const a = { id: '1', name: null, coins: [{ symbol: 'USDC', address: null, amount: cash, priceUsd: 1, valueUsd: cash }], trades, waitingUsd, equityUsd: 0, ownTotalUsd: null, month: null }; return { ...a, equityUsd: equityOf(a) }; };
  const result = (more: Partial<ExchangeResult>): ExchangeResult => ({ exchange: 'lighter', name: 'Lighter', url: '', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares: [], coins: [], ...more });
  it('counts coins, trades and waiting funding once, never the size, and nothing below zero', () => {
    const a = account(10_000, [trade('long', -1_500), trade('short', 700)], 20); expect(a.equityUsd).toBe(9_220);
    const r = result({ accounts: [a, account(100, [trade('long', -900)])] }); expect(exchangeValue(r)).toBe(9_220);
    expect(exchangeTotals([r])).toMatchObject({ open: true, partial: false, valueUsd: 9_220, positions: 3, exposureUsd: 150_000 });
  });
  it('says what is missing and never counts it as zero in silence', () => {
    const share = { id: 's', name: 'LLP', kind: 'pool' as const, url: null, amount: 1, symbol: 'LLP', valueUsd: null, paidUsd: null, resultUsd: null, wayOut: '', freeOn: null, notes: [] };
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
