import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { linesThrough, movingCurve, type LoanRateModel } from '../src/loan-rate.js';
import { LOSSES, RISK_RATES, afterFall, breakLoss, coinFacts, concentrations, forcedSaleAt, isCrypto, loanRoom, lossSummary, monthFall, pieceRisk, pieces, poolLoans, scenarios, totalFall, usualLoss } from '../src/losses.js';
import { parseTokenRegistry } from '../server/token-registry.js';
import type { Asset, Portfolio, Position } from '../src/types.js';
// Manifest, section Risk: three numbers for every position. Checked on made-up positions that can be worked out by hand.
const tokens = JSON.parse(readFileSync(new URL('../config/token-matches.json', import.meta.url), 'utf8'));
const at = (group: string) => tokens[group].ethereum as string, WALLET = '0x5ca1ab1e0000000000000000000000000000beef';
const asset = (symbol: string, a: Partial<Asset>, address = at(symbol)): Asset => ({ symbol, address, supplied: 0, borrowed: 0, priceUsd: 1, collateral: !!a.supplied, liquidationThreshold: null, liquidationPriceUsd: null, ...a });
const position = (label: string, supplied: number, debt: number, assets: Asset[], more: Partial<Position> = {}): Position => ({ id: label, label, suppliedUsd: supplied, debtUsd: debt, healthFactor: null, risk: 'lower', notes: [], assets, ...more });
const portfolio = (positions: Position[], more: Partial<Portfolio> = {}): Portfolio => ({ address: WALLET, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [{ id: 'morpho', name: 'Morpho', chain: 'Ethereum', status: 'ok', coverage: '', positions }], ...more } as Portfolio);
const rate = (apr: number) => ({ apr, note: '' });
/** One million USDC, 80% lent out at 7.5%. Past 90% the rate climbs to 40%. */
const pool = (change: Partial<LoanRateModel> = {}): LoanRateModel => ({ model: 'lines', pool: 'usdc', borrowed: 800_000, supplied: 1_000_000, today: 0.075, curve: linesThrough([[0, 0], [0.8, 0.075], [0.9, 0.1], [1, 0.4]]), ...change });
/** $100,000 of USD3 with $88,000 borrowed against it: health 100,000 × 0.915 / 88,000. */
const loop = position('USD3 / USDC', 100_000, 88_000, [asset('USD3', { supplied: 100_000, liquidationThreshold: 0.915, supplyRate: rate(0), intrinsicSupplyRate: rate(0.07) as Asset['intrinsicSupplyRate'] }), asset('USDC', { borrowed: 88_000, borrowRate: rate(0.075), loanRate: pool() })], { healthFactor: 100_000 * 0.915 / 88_000, morphoMarket: { loanAsset: { address: '', symbol: 'USDC' }, collateralAsset: null, supplyOnly: false } });
/** $30,000 of BTC and $10,000 of ETH behind a loan of $20,000. */
const crypto = position('BTC and ETH', 40_000, 20_000, [asset('WBTC', { supplied: 30_000, liquidationThreshold: 0.8 }), asset('WETH', { supplied: 10_000, liquidationThreshold: 0.8 }), asset('USDC', { borrowed: 20_000 })], { healthFactor: 1.6 });
// The chances are measured again every month, so the expected figures follow the file.
const { coinBreak, hack, badMonth, worstMonth } = RISK_RATES, chance = (...r: { percentAYear: number }[]) => r.reduce((s, x) => s + x.percentAYear, 0) / 100, held = 1 - coinBreak.lostPercent / 100;
const one = (p: Position) => pieces(portfolio([p]))[0]!;

describe('what a coin is', () => {
  it('knows the issuer, the backing and what moves the price', () => {
    expect(coinFacts('Ethereum', at('USD3'), 'USD3')).toMatchObject({ coin: 'USD3', issuer: '3Jane', backing: 'credit', moves: 'stable' });
    expect(coinFacts('Ethereum', at('WBTC'), 'WBTC')).toMatchObject({ issuer: 'BitGo', moves: 'BTC' });
    expect(coinFacts('Ethereum', at('wstETH'), 'wstETH')).toMatchObject({ issuer: 'Lido', moves: 'ETH' });
    expect(coinFacts('Arbitrum', 'native', 'ETH')).toMatchObject({ moves: 'ETH', issuer: null }); expect(coinFacts('Monad', 'native', 'MON').moves).toBe('other');
    // Lenders such as Fluid name a network's own coin by this address.
    const plain = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE'; expect(coinFacts('Ethereum', plain, 'ETH').moves).toBe('ETH'); expect(coinFacts('Polygon', plain, 'POL').moves).toBe('other'); expect(coinFacts('Robinhood Chain', 'native', 'ETH').moves).toBe('ETH');
  });
  it('counts a Pendle part as the coin inside, and never mixes reUSD (Re) with REUSD (Resupply)', () => {
    const nowhere = '0x1000000000000000000000000000000000000001';
    for (const name of ['PT-reUSD-20MAY2027', 'PT reUSD (USDC)', 'YT-reUSD-20MAY2027']) expect(coinFacts('Ethereum', nowhere, name)).toMatchObject({ coin: 'reUSD', issuer: 'Re' });
    expect(coinFacts('Ethereum', nowhere, 'PT-REUSD-20MAY2027').issuer).toBe('Resupply');
    // Names prove nothing for any other coin: an unknown contract stays unknown.
    expect(coinFacts('Ethereum', nowhere, 'USDC')).toEqual({ coin: 'USDC', issuer: null, backing: null, moves: 'other' });
  });
  it('refuses facts it cannot use', () => {
    const base = { _category: 'Stablecoin', ethereum: '0x3000000000000000000000000000000000000003' };
    expect(() => parseTokenRegistry({ X: { ...base, _issuer: 'Somebody', _backing: 'cash', _crashFallPercent: 14 } })).not.toThrow();
    expect(() => parseTokenRegistry({ X: { ...base, _issuer: ' ' } })).toThrow('_issuer'); expect(() => parseTokenRegistry({ X: { ...base, _backing: 'hope' } })).toThrow('_backing'); expect(() => parseTokenRegistry({ X: { ...base, _crashFallPercent: 0 } })).toThrow('_crashFallPercent');
  });
});

describe('three numbers for a position', () => {
  it('a loop loses all of your own money when its coin breaks, and never more', () => {
    const p = one(loop); expect(p.own).toBe(12_000); expect(breakLoss(p, 'USD3')).toBe(12_000);
    const r = pieceRisk(p); expect(r.badCase).toEqual({ loss: 12_000, event: 'USD3 breaks' }); expect(r.most).toBe(12_000);
    // Your own money × (the chance of a hack + the chance that a coin not backed by cash breaks).
    expect(r.usual.value).toBeCloseTo(12_000 * chance(hack, coinBreak.other), 6); expect(r.usual.low).toBeCloseTo(120 * (hack.low + coinBreak.other.low), 6); expect(r.usual.high).toBeCloseTo(120 * (hack.high + coinBreak.other.high), 6);
  });
  it('a plain holder keeps part, a cash-backed coin breaks less often, and coins in the wallet have no hack chance', () => {
    const wallet = (symbol: string) => pieces(portfolio([], { wallets: [{ chain: 'Ethereum', status: 'ok', tokens: [{ address: at(symbol), symbol, balance: 10_000, priceUsd: 1, valueUsd: 10_000 }], pricedValueUsd: 10_000, unpricedCount: 0, coverage: '' }] }))[0]!;
    expect(breakLoss(wallet('USDC'), 'USDC')).toBeCloseTo(10_000 * (1 - held), 6); expect(usualLoss(wallet('USDC')).value).toBeCloseTo(10_000 * (1 - held) * chance(coinBreak.cash), 6); expect(usualLoss(wallet('USDe')).value).toBeCloseTo(10_000 * (1 - held) * chance(coinBreak.other), 6);
    expect(usualLoss(wallet('WBTC')).value).toBe(0);
  });
  it('bought yield can lose everything, because it ends at zero', () => {
    const yt = pieces(portfolio([], { wallets: [{ chain: 'Ethereum', status: 'ok', tokens: [{ address: '0x1000000000000000000000000000000000000001', symbol: 'YT-reUSD-20MAY2027', balance: 1, priceUsd: 5_000, valueUsd: 5_000, pendle: {} as never }], pricedValueUsd: 5_000, unpricedCount: 0, coverage: '' }] }))[0]!;
    expect(yt.protocol).toBe('Pendle'); expect(breakLoss(yt, 'reUSD')).toBe(5_000);
  });
  it('leaves out what has no price instead of calling it safe', () => {
    const s = lossSummary(portfolio([loop, { ...crypto, suppliedUsd: null }]), 12_000); expect(s.pieces).toHaveLength(1); expect(s.unknown).toBe(1);
  });
});

describe('when prices fall', () => {
  it('takes the fall out of your own money and moves the health factor with it', () => {
    const r = afterFall(one(crypto), c => isCrypto(c) ? 0.2 : 0);
    expect(r).toMatchObject({ prices: 8_000, sales: 0, forcedSale: false }); expect(r.healthFactor).toBeCloseTo(1.28, 9);
  });
  it('adds the cost of a forced sale once the loan is no longer covered', () => {
    const r = afterFall(one(crypto), c => isCrypto(c) ? 0.4 : 0); expect(r.forcedSale).toBe(true); expect(r.prices).toBeCloseTo(16_000, 6); expect(r.sales).toBeCloseTo(20_000 * LOSSES.forcedSalePercent / 100, 6);
    expect(afterFall(one(crypto), c => isCrypto(c) ? 0.9 : 0).loss).toBe(20_000);
    expect(forcedSaleAt([one(crypto)], isCrypto)!.fall).toBeCloseTo(0.375, 9); expect(forcedSaleAt([one(crypto)], c => c.moves === 'ETH')).toBeNull();
  });
  it('a debt in the same coin falls too', () => {
    const p = one(position('wstETH / WETH', 50_000, 45_000, [asset('wstETH', { supplied: 50_000, liquidationThreshold: 0.95 }), asset('WETH', { borrowed: 45_000 })], { healthFactor: 1.0556 }));
    const r = afterFall(p, c => c.moves === 'ETH' ? 0.5 : 0); expect(r.loss).toBeCloseTo(2_500, 6); expect(r.healthFactor).toBeCloseTo(1.0556, 9); expect(r.forcedSale).toBe(false);
  });
  it('uses the discount of the Morpho market for dollar loops', () => {
    // 4% down: the loan is worth 87,840 to the lender, less than the 88,000 owed.
    const r = afterFall(one(loop), (c, owed) => !owed && c.moves === 'stable' ? 0.04 : 0); expect(r.prices).toBeCloseTo(4_000, 6); expect(r.sales).toBeCloseTo(88_000 * (1 / (0.3 * 0.915 + 0.7) - 1), 6);
  });
  it('a sold put starts to lose below its strike', () => {
    const rysk = [{ network: 'ethereum', chain: 'Ethereum', block: '1', timestamp: 0, status: 'ok', warnings: [], unknownVaults: [], positions: [{ id: 'put', put: true, state: 'active', quantity: 0.1, strikeUsd: 40_000, netUsd: 4_000, underlying: { address: at('WBTC'), symbol: 'WBTC', decimals: 8, priceUsd: 50_000 }, collateral: { address: at('USDC'), symbol: 'USDC', decimals: 6, priceUsd: 1 } }] }];
    const p = pieces(portfolio([], { rysk: rysk as unknown as Portfolio['rysk'] })); expect(totalFall(p, c => c.moves === 'BTC' ? 0.1 : 0).loss).toBe(0); expect(totalFall(p, c => c.moves === 'BTC' ? 0.4 : 0).loss).toBeCloseTo(1_000, 6);
  });
});

describe('the whole wallet', () => {
  const all = pieces(portfolio([loop, crypto])), net = 32_000;
  it('groups your own money by issuer and by protocol, and marks what is over the limit', () => {
    const rows = concentrations(all, net), find = (name: string) => rows.find(r => r.name === name)!;
    expect(find('3Jane')).toMatchObject({ own: 12_000, ifBreaks: 12_000, overLimit: true, coins: ['USD3'] }); expect(find('BitGo')).toMatchObject({ own: 15_000, ifBreaks: 0 });
    expect(find('Morpho')).toMatchObject({ kind: 'protocol', own: 32_000, share: 1, overLimit: true }); expect(rows.some(r => r.name === 'WETH')).toBe(false);
  });
  it('tests named events, and stable coins that fell in the last crash fall again', () => {
    const [bad, worst, month, full, broken] = scenarios(all, net);
    // $30,000 of BTC and $10,000 of ETH; the loan is closed by force after a fall of 37.5%.
    const falls = (m: typeof badMonth) => 300 * m.fallPercent.BTC + 100 * m.fallPercent.ETH; expect(bad!.loss).toBeCloseTo(falls(badMonth) + (falls(badMonth) > 15_000 ? 1_000 : 0), 6); expect(worst!.loss).toBeCloseTo(Math.min(20_000, falls(worstMonth) + (falls(worstMonth) > 15_000 ? 1_000 : 0)), 6);
    // Five points more for a month on both loans. The full pool is tested only where the pool is known, and the rest is said.
    expect(month!.loss).toBeCloseTo(108_000 * 0.05 * 30 / 365, 6); expect(full!.loss).toBeCloseTo(88_000 * (Math.exp(0.4 * 7 / 365) - Math.exp(0.075 * 7 / 365)), 6);
    expect(full).toMatchObject({ name: 'Every pool you borrow from is full for 7 days', forcedSales: 0, detail: expect.stringContaining('1 loan is not in it') }); expect(broken).toMatchObject({ name: '3Jane breaks', loss: 12_000 });
    const st = pieces(portfolio([position('stUSDS', 10_000, 0, [asset('USDS', { supplied: 10_000 })], { receiptTokens: [at('stUSDS')] })])); expect(st[0]!.coins[0]).toMatchObject({ coin: 'stUSDS', crashFall: 21 });
    expect(totalFall(st, monthFall(RISK_RATES.worstMonth)).loss).toBeCloseTo(2_100, 6); expect(totalFall(st, monthFall(RISK_RATES.badMonth)).loss).toBe(0);
  });
  it('says how far a loan rate can rise and how long the cushion lasts', () => {
    const r = loanRoom(all[0]!); expect(r.net).toBeCloseTo(400, 6); expect(r.room).toBeCloseTo(400 / 88_000, 9);
    expect(r.known).toBe(true); expect(r.full!.now).toBeCloseTo(0.4, 12); expect(r.full!.later).toBeCloseTo(0.4, 12); expect(r.days).toBeCloseTo(Math.log(100_000 * 0.915 / 88_000) / (0.4 - 0.07) * 365, 6);
    // An unknown rate is not a zero rate, and an unknown pool is not a safe one.
    expect(loanRoom(all[1]!)).toMatchObject({ net: null, room: null, known: false, days: null });
  });
  it('a moving curve closes the loan sooner, and a ceiling can keep it open', () => {
    const moves = { target: 0.9, speed: 50, atTarget: 0.075, lowest: 0.001, highest: 2 }, morpho = pool({ borrowed: 900_000, curve: movingCurve(0.075, 0.9, 4), moves });
    const at = (model: LoanRateModel | null) => loanRoom({ ...all[0]!, loans: [{ ...all[0]!.loans![0]!, model }] }), fast = at(morpho), k = 50 / 365;
    // ln(HF) = 0.3 × (e^(k·t) − 1) ÷ (k × 365) − 0.07 × t ÷ 365
    const t = fast.days!; expect(0.3 * (Math.exp(k * t) - 1) / (k * 365) - 0.07 * t / 365).toBeCloseTo(Math.log(100_000 * 0.915 / 88_000), 9); expect(t).toBeLessThan(loanRoom(all[0]!).days!);
    expect(fast.full!.later).toBeCloseTo(0.3 * Math.exp(7 * k), 9);
    expect(at({ ...morpho, cap: 0.06, today: 0.075 })).toMatchObject({ known: true, days: null }); expect(at(null)).toMatchObject({ known: false, days: null });
    expect(loanRoom({ ...all[0]!, healthFactor: 1 }).days).toBe(0);
  });
  it('adds up what you owe in one pool, and says when it is too much of it', () => {
    const small = pool({ borrowed: 160_000, supplied: 200_000 }), withPool = { ...all[0]!, loans: [{ ...all[0]!.loans![0]!, model: small }] };
    expect(poolLoans([withPool])).toMatchObject([{ pool: 'usdc', coin: 'USDC', owed: 88_000, use: 0.8, share: 0.55, overLimit: true }]); expect(poolLoans([withPool, { ...withPool, id: 'two' }])[0]).toMatchObject({ owed: 176_000, share: 1 });
    expect(poolLoans(all)).toMatchObject([{ share: 0.11, overLimit: false }]); expect(poolLoans([all[1]!])).toEqual([]);
  });
});
it('every stable coin with an issuer page names its issuer and backing, and each measured chance has its sample', () => {
  for (const [name, g] of Object.entries(tokens as Record<string, Record<string, unknown>>)) if (g['Safety Score'] && /table/i.test(String(g._category))) { expect(g._issuer, name).toBeTruthy(); expect(g._backing, name).toBeTruthy(); }
  for (const r of [RISK_RATES.coinBreak.cash, RISK_RATES.coinBreak.other]) { expect(r.low).toBeLessThanOrEqual(r.percentAYear); expect(r.high).toBeGreaterThan(r.percentAYear); expect(r.events).toBeGreaterThan(0); }
  expect(Date.parse(RISK_RATES.measured)).toBeGreaterThan(0);
});
