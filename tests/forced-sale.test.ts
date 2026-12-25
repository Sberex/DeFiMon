import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { forcedSaleCost, morphoPenalty, weightedPenalty, type ForcedSaleRule } from '../src/forced-sale.js';
import { LOSSES, RISK_RATES, afterFall, forcedSaleAt, isCrypto, monthRise, pieces, scenarios, untested } from '../src/losses.js';
import { roomOf } from '../src/simple-view.js';
import { planStep, steppable } from '../src/planned-step.js';
import type { Asset, Portfolio, Position } from '../src/types.js';
// Manifest rules 90, 93 and 94. Every figure can be worked out by hand.
const tokens = JSON.parse(readFileSync(new URL('../config/token-matches.json', import.meta.url), 'utf8'));
const asset = (symbol: string, a: Partial<Asset>): Asset => ({ symbol, address: tokens[symbol].ethereum, supplied: 0, borrowed: 0, priceUsd: 1, collateral: !!a.supplied, liquidationThreshold: null, liquidationPriceUsd: null, ...a });
const loan = (assets: Asset[], more: Partial<Position> = {}): Position => { const sum = (k: 'supplied' | 'borrowed') => assets.reduce((s, a) => s + a[k] * a.priceUsd!, 0); return { id: 'loan', label: 'loan', suppliedUsd: sum('supplied'), debtUsd: sum('borrowed'), healthFactor: null, risk: 'lower', notes: [], assets, ...more }; };
const all = (positions: Position[], id = 'aave-v3', name = 'Aave v3') => pieces({ address: '0x5ca1ab1e0000000000000000000000000000beef', chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: [{ id, name, chain: 'Ethereum', status: 'ok', coverage: '', positions }] } as Portfolio);
const one = (p: Position) => all([p])[0]!;
const half = (penalty: number): ForcedSaleRule => ({ penalty, closes: 'half', allUnderUsd: 2000 });

describe('what a forced sale costs', () => {
  it('closes half of an Aave loan at the limit, and all of it when it is late or small', () => {
    // A loan of $10,000 with a limit of 80%, just under a health factor of 1: $5,000 is closed at 1%.
    expect(forcedSaleCost(half(0.01), 0.9999, 10_000, 12_498.75)).toBeCloseTo(50, 6);
    expect(forcedSaleCost(half(0.01), 0.95, 10_000, 11_875)).toBeCloseTo(100, 6);
    expect(forcedSaleCost(half(0.01), 0.9999, 1_999, 2_500)).toBeCloseTo(19.99, 6);
    expect(forcedSaleCost({ penalty: 0.01, closes: 'half' }, 0.9999, 1_000, 1_250)).toBeCloseTo(5, 6);
  });
  it('takes a second half when the first was not enough', () => {
    // Limit 95%, health 0.96. After the first half: 2 × 0.96 − 1.01 × 0.95 = 0.9605. What is over 0.9595 doubles each time, so it takes seven halves to pass 1.
    expect(forcedSaleCost({ penalty: 0.01, closes: 'half' }, 0.96, 100_000, 100_000 * 0.96 / 0.95)).toBeCloseTo(1_000 * (1 - 1 / 2 ** 7), 6);
  });
  it('closes only what is needed, where the lender does so', () => {
    // Fluid: owed 100, counted 98 at a limit of 90%. Closing x leaves (98 − x × 1.02 × 0.9) = 100 − x, so x = 2 ÷ 0.082.
    const fluid: ForcedSaleRule = { penalty: 0.02, closes: 'needed', target: 1, lostBelow: 0.9 / 0.95 };
    expect(forcedSaleCost(fluid, 0.98, 100, 98 / 0.9)).toBeCloseTo(2 / 0.082 * 0.02, 9);
    // Past the highest limit the protocol takes over all of it: your own money in it is gone.
    expect(forcedSaleCost(fluid, 0.94, 100, 94 / 0.9)).toBeCloseTo(94 / 0.9 - 100, 9);
    // Aave v4: back to a health factor of 1.24, with a bonus that goes from 5.4% to 6% at 0.9.
    const v4: ForcedSaleRule = { penalty: 0.06, closes: 'needed', target: 1.24, grows: { from: 0.054, fullAt: 0.9 } };
    expect(forcedSaleCost(v4, 0.95, 100, 95 / 0.8)).toBeCloseTo(100 * (1.24 - 0.95) / (1.24 - 0.8 * 1.057) * 0.057, 9);
    expect(forcedSaleCost(v4, 0.5, 100, 50 / 0.8)).toBeCloseTo(6, 9);
  });
  it('Euler asks for what the loan is short, Compound takes a share of everything behind it', () => {
    const euler: ForcedSaleRule = { penalty: 1 / 0.85 - 1, closes: 'all', grows: 'late' };
    expect(forcedSaleCost(euler, 0.98, 1_000, 1_100)).toBeCloseTo(1_000 * (1 / 0.98 - 1), 9); expect(forcedSaleCost(euler, 0.5, 1_000, 600)).toBeCloseTo(1_000 * (1 / 0.85 - 1), 9);
    expect(forcedSaleCost({ penalty: 0.07, closes: 'collateral' }, 0.99, 8_000, 10_000)).toBeCloseTo(700, 9);
    expect(morphoPenalty(0.915)).toBeCloseTo(0.0262, 4); expect(morphoPenalty(0.86)).toBeCloseTo(0.0438, 4);
  });
  it('weighs the penalties of several coins, and has no rule when one of them is not known', () => {
    expect(weightedPenalty([{ usd: 3_000, penalty: 0.05 }, { usd: 1_000, penalty: 0.09 }])).toBeCloseTo(0.06, 9);
    expect(weightedPenalty([{ usd: 3_000, penalty: 0.05 }, { usd: 1_000, penalty: null }])).toBeUndefined(); expect(weightedPenalty([{ usd: null, penalty: 0.05 }])).toBeUndefined(); expect(weightedPenalty([])).toBeUndefined();
  });
});

describe('every loan is tested for a forced sale (rule 93)', () => {
  /** weETH worth $233,150 at Aave against $214,800 of WETH, limit 95%. */
  const staked = loan([asset('weETH', { supplied: 233_150, liquidationThreshold: 0.95 }), asset('WETH', { borrowed: 214_800 })], { healthFactor: 233_150 * 0.95 / 214_800, forcedSale: half(0.01) });
  const only = (x: number) => (_: unknown, owed: boolean) => owed ? 0 : x;
  it('a loan in efficiency mode closes after its own small fall', () => {
    const p = one(staked); expect(roomOf(p)).toBeCloseTo(0.0302, 4);
    expect(afterFall(p, only(0.03)).forcedSale).toBe(false); const r = afterFall(p, only(0.0303)); expect(r.forcedSale).toBe(true); expect(r.sales).toBeCloseTo(1_074, 0);
    // Checks saved before this rule existed carry the limit in another field. They are tested too.
    const saved = one({ ...staked, forcedSale: undefined, assets: [{ ...staked.assets[0]!, liquidationThreshold: null, lltv: 0.95 }, staked.assets[1]!] });
    const old = afterFall(saved, only(0.0303)); expect(old.forcedSale).toBe(true); expect(old.sales).toBeCloseTo(214_800 * LOSSES.forcedSalePercent / 100, 6);
    expect(steppable(saved)).toBe(true); expect(planStep(saved, 'repay', 100_000, 0.05).without.forcedSale).toBe(true);
  });
  it('without a readable limit the health factor still falls with the coin', () => {
    const p = one({ ...staked, assets: [{ ...staked.assets[0]!, liquidationThreshold: null }, staked.assets[1]!] }); expect(afterFall(p, only(0.03)).forcedSale).toBe(false); expect(afterFall(p, only(0.0303)).forcedSale).toBe(true);
  });
  /** $1,000 of USDC with a limit of 80% against $500 of ETH: ETH can rise 60%. */
  const short = loan([asset('USDC', { supplied: 100_000, liquidationThreshold: 0.8 }), asset('WETH', { borrowed: 50_000 })], { healthFactor: 1.6, forcedSale: half(0.05) });
  it('a loan in a coin that rises is tested for the rise, also without any trade', () => {
    expect(forcedSaleAt([one(short)], isCrypto, true)!.fall).toBeCloseTo(0.6, 6); expect(forcedSaleAt([one(short)], isCrypto)).toBeNull();
    const row = scenarios([one(short)], 50_000).find(s => s.name === 'A month of fast rising prices')!; expect(row.loss).toBeCloseTo(afterFall(one(short), monthRise).loss, 6); expect(row.loss).toBeGreaterThanOrEqual(50_000 * RISK_RATES.risingMonth.risePercent.ETH / 100 - 1e-6);
    // ETH against staked ETH: both rise, so nothing is lost and nothing is said.
    expect(scenarios([one(staked)], 18_350).some(s => s.name === 'A month of fast rising prices')).toBe(false);
  });
  it('Curve: the exchange starts at the upper price, costs more on the way down, and is never called safe', () => {
    const curve = loan([asset('sUSDe', { supplied: 110_000 }), asset('CRVUSD', { borrowed: 100_000 })], { risk: 'high', liquidationModel: 'unavailable', exchangeBand: { start: 0.04, end: 0.06 }, forcedSale: { penalty: 0.02, closes: 'all' } });
    const [p] = all([curve], 'curve-llamalend', 'Curve LlamaLend'); expect(p!.healthFactor).toBeNull(); expect(untested(p!)).toBe(false); expect(roomOf(p!)).toBeCloseTo(0.04, 9);
    expect(afterFall(p!, only(0.039))).toMatchObject({ forcedSale: false, sales: 0 }); expect(afterFall(p!, only(0.05))).toMatchObject({ forcedSale: true, prices: 5_500, sales: expect.closeTo(1_000, 4) }); expect(afterFall(p!, only(0.06)).sales).toBeCloseTo(2_000, 4);
    expect(afterFall(p!, only(0.5)).loss).toBe(10_000); expect(forcedSaleAt([p!], c => c.coin === 'sUSDe')!.fall).toBeCloseTo(0.04, 6);
    // Both dollar coins fall alike: nothing changes between them.
    expect(afterFall(p!, () => 0.2).forcedSale).toBe(false);
    const [now] = all([{ ...curve, exchangeBand: { start: -0.01, end: 0.02 } }], 'curve-llamalend'); expect(afterFall(now!, () => 0).forcedSale).toBe(true); expect(roomOf(now!)).toBe(0);
    const [dark] = all([{ ...curve, exchangeBand: undefined }], 'curve-llamalend'); expect(untested(dark!)).toBe(true); expect(roomOf(dark!)).toBeNull();
  });
});
