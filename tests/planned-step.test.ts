import { describe, expect, it } from 'vitest';
import { linesThrough, type LoanRateModel } from '../src/loan-rate.js';
import type { Piece } from '../src/losses.js';
import { riskLevelBands } from '../src/app-config.js';
import { afterStep, amountAtLowerRisk, bridgeRisk, planStep, poolAnswer, safeHealth, stepAnswer, steppable, swapRisk, testStep, usualFall, type StepKind } from '../src/planned-step.js';
/** Where Lower risk starts for these loans. */
const LOWER = riskLevelBands.standard.watchBelow;
// The Manifest's example: $100,000 of collateral, $70,000 owed, the lender counts 90% and a buyer gets 5% in a forced sale.
const coin = (symbol: string, usd: number, limit = 0) => ({ coin: symbol, issuer: null, backing: null, moves: 'ETH' as const, symbol, usd, limit });
/** A million USDC, 80% lent out at 5%. Past 90% the rate climbs to 45%. */
const pool = (change: Partial<LoanRateModel> = {}): LoanRateModel => ({ model: 'lines', pool: 'usdc', borrowed: 800_000, supplied: 1_000_000, today: 0.05, curve: linesThrough([[0, 0.01], [0.8, 0.05], [0.9, 0.055], [1, 0.45]]), ...change });
const loan = (change: Partial<Piece> = {}): Piece => ({ id: 'Ethereum:loan', chain: 'Ethereum', protocol: 'Aave v3', label: 'WETH / USDC', kind: 'loan', tokens: [], coins: [coin('WETH', 100_000, 0.9)], owed: [{ ...coin('USDC', 70_000), moves: 'stable' }], owned: 100_000, debt: 70_000, own: 30_000, healthFactor: 90 / 70, saleCost: 0.05, earns: 3_000, costs: 3_500, loans: [{ coin: 'USDC', coins: 70_000, price: 1, rate: 0.05, model: pool() }], ...change });

describe('a planned step is tested twice', () => {
  it('borrowing more: the same fall, once with it and once without', () => {
    const { without, with: then, refused } = planStep(loan(), 'borrow', 15_000, 0.08, 1);
    expect(refused).toBeNull(); expect(without.saleAt).toBeCloseTo(0.2222, 4); expect(then.saleAt).toBeCloseTo(0.0556, 4);
    expect(without).toMatchObject({ loss: 8_000, forcedSale: false }); expect(without.repay).toBe(0);
    // Closed in full: 5% of 85,000 on top of the fall.
    expect(then.loss).toBeCloseTo(8_000 + 4_250, 6); expect(then.saleLoss).toBeCloseTo(4_250, 6); expect(then.forcedSale).toBe(true);
    // 85,000 − 92,000 × 90%.
    expect(then.repay).toBeCloseTo(2_200, 6);
  });
  it('the amount to repay follows the health factor you want', () => {
    // 70,000 − 80,000 × 90% ÷ 1.3
    expect(testStep(loan(), 0.2, 1.3).repay).toBeCloseTo(70_000 - 80_000 * 0.9 / 1.3, 6);
  });
  it('repaying, adding, taking out and looping move the limits the way a lender counts them', () => {
    expect(afterStep(loan(), 'repay', 20_000).healthFactor).toBeCloseTo(90 / 50, 9); expect(afterStep(loan(), 'add', 10_000).healthFactor).toBeCloseTo(99 / 70, 9);
    expect(afterStep(loan(), 'take', 10_000)).toMatchObject({ owned: 90_000, own: 20_000 }); expect(afterStep(loan(), 'loop', 50_000).healthFactor).toBeCloseTo(135 / 120, 9);
    expect(afterStep(loan(), 'loop', 50_000).own).toBe(30_000);
    // Coins that do not back the loan are not touched, and interest follows the amounts.
    const mixed = afterStep(loan({ coins: [coin('WETH', 100_000, 0.9), coin('GHO', 5_000)], owned: 105_000, own: 35_000 }), 'add', 100_000);
    expect(mixed.coins.map(c => c.usd)).toEqual([200_000, 5_000]); // The new rate is paid on the old debt too: 5.35% on 140,000.
    expect(afterStep(loan(), 'borrow', 70_000).costs).toBeCloseTo(140_000 * 0.0535, 6); expect(afterStep(loan(), 'add', 10).costs).toBe(3_500);
  });
  it('says what more borrowing really costs, on everything owed in the pool', () => {
    const plan = planStep(loan(), 'borrow', 10_000, 0.1), more = 80_000 * 0.0505 - 3_500; expect(plan.pools[0]).toMatchObject({ coin: 'USDC', rateNow: 0.05, pastBend: null, overShare: false, elsewhere: 0 }); expect(plan.pools[0]!.yearly).toBeCloseTo(more, 6); expect(plan.with.rate).toBeCloseTo(0.0505, 9);
    expect(poolAnswer(plan, 10_000)).toEqual({ cost: 'Your interest rises by $540 a year, which is 5.4% of what you borrow. The rate goes from 5.00% to 5.05% on all you owe in this pool.', warnings: [] });
    // Another loan of the wallet in the same pool gets dearer too.
    const other = loan({ id: 'Ethereum:other' }), both = planStep(loan(), 'borrow', 10_000, 0.1, undefined, [loan(), other]); expect(both.pools[0]!.yearly).toBeCloseTo(more + 35, 6); expect(both.pools[0]!.elsewhere).toBe(70_000);
    expect(poolAnswer(both, 10_000).cost).toContain('also on $70,000 of your other loans');
    const back = planStep(loan(), 'repay', 70_000, 0.1); expect(back.pools[0]!.yearly).toBeCloseTo(-3_500, 6); expect(back.pools[0]!.rateAfter).toBeNull(); expect(planStep(loan(), 'add', 5_000, 0.1).pools).toEqual([]);
  });
  it('warns at the steep part and at a large share, and never guesses an unknown cost', () => {
    const small = loan({ healthFactor: 3, loans: [{ coin: 'USDC', coins: 70_000, price: 1, rate: 0.05, model: pool({ borrowed: 160_000, supplied: 200_000 }) }] });
    expect(poolAnswer(planStep(small, 'borrow', 30_000, 0.1), 30_000).warnings).toEqual(['It would fill the pool of USDC to 95%. Above 90% the rate climbs steeply. Your limit is to stop there.', 'You would owe 52.6% of everything lent out in the pool of USDC. Your limit is 35%.']);
    expect(planStep(small, 'borrow', 50_000, 0.1).refused).toBe('The pool has only $40,000 of USDC left to borrow.');
    const unknown = loan({ loans: [{ coin: 'USDC', coins: 70_000, price: 1, rate: 0.05, model: null }] }), plan = planStep(unknown, 'borrow', 10_000, 0.1); expect(plan.with).toMatchObject({ yearly: null, rate: null, days: null, daysKnown: false }); expect(poolAnswer(plan, 10_000)).toEqual({ cost: expect.stringContaining('not known'), warnings: [] });
  });
  it('paying it all back leaves nothing to sell', () => {
    const { with: then } = planStep(loan(), 'repay', 70_000, 0.5); expect(then).toMatchObject({ healthFactor: null, risk: 'no-debt', saleAt: null, forcedSale: false, repay: 0, days: null }); expect(then.loss).toBe(50_000);
  });
  it('says when a lender would refuse, and when there is less than that', () => {
    expect(planStep(loan(), 'borrow', 20_000, 0.1).refused).toContain('refuse'); expect(planStep(loan(), 'take', 30_000, 0.1).refused).toContain('refuse');
    expect(planStep(loan(), 'repay', 80_000, 0.1).refused).toContain('owe less'); expect(planStep(loan(), 'take', 120_000, 0.1).refused).toContain('less collateral');
    // Saving a loan that is over its limit is never refused.
    expect(planStep(loan({ healthFactor: 0.99 }), 'add', 10, 0.1).refused).toBeNull();
  });
  it('uses the tighter bands for coins with the same peg, and only offers loans it can test', () => {
    expect(safeHealth(loan())).toBe(LOWER); expect(safeHealth(loan({ pegged: true }))).toBe(riskLevelBands.pegged.watchBelow); expect(safeHealth(loan({ limits: { highBelow: 1.05, watchBelow: 1.12 } }))).toBe(1.12);
    expect(testStep(loan({ healthFactor: 1.05, pegged: true }), 0, 1).risk).toBe('lower'); expect(testStep(loan({ healthFactor: 1.05 }), 0, 1).risk).toBe('high');
    expect(steppable(loan())).toBe(true); expect(steppable(loan({ healthFactor: null }))).toBe(false); expect(steppable(loan({ debt: 0 }))).toBe(false); expect(steppable(loan({ coins: [coin('WETH', 1)] }))).toBe(false);
  });
});
describe('how much fits', () => {
  it('the amount for Lower risk ends exactly at its health factor', () => {
    const roomy = loan({ debt: 50_000, own: 50_000, healthFactor: 90 / 50 });
    for (const kind of ['borrow', 'loop', 'take'] as StepKind[]) { const most = amountAtLowerRisk(roomy, kind)!; expect(most).toBeGreaterThan(0); expect(afterStep(roomy, kind, most).healthFactor, kind).toBeCloseTo(LOWER, 9); }
    // 70,000 − 90,000 ÷ the limit, and the limit × 70,000 ÷ 90% − 100,000.
    expect(amountAtLowerRisk(loan(), 'repay')).toBeCloseTo(70_000 - 90_000 / LOWER, 6); expect(amountAtLowerRisk(loan(), 'add')).toBeCloseTo(LOWER * 70_000 / 0.9 - 100_000, 6);
  });
  it('is nothing on the wrong side, and unknown without a health factor', () => {
    expect((['borrow', 'loop', 'take'] as StepKind[]).map(k => amountAtLowerRisk(loan(), k))).toEqual([0, 0, 0]);
    const roomy = loan({ healthFactor: 2 }); expect(amountAtLowerRisk(roomy, 'repay')).toBe(0); expect(amountAtLowerRisk(roomy, 'add')).toBe(0);
    expect(amountAtLowerRisk(loan({ healthFactor: null }), 'borrow')).toBeNull();
  });
  it('the answer names the forced sale first, and never makes a lost loan look cheaper', () => {
    expect(stepAnswer(planStep(loan(), 'borrow', 15_000, 0.08), 0.08)).toEqual({ headline: 'After this step, an 8% fall would lead to a forced sale.', difference: 'With an 8% fall you would lose $4,250 more in this loan.' });
    expect(stepAnswer(planStep(loan(), 'repay', 10_000, 0.08), 0.08)).toEqual({ headline: 'This step moves a forced sale further away.', difference: '' });
    expect(stepAnswer(planStep(loan(), 'borrow', 15_000, 0.5), 0.5).difference).toBe('A 50% fall would take all of your own money in this loan, with this step and without it.');
    expect(usualFall(loan())).toBe(0.2); expect(usualFall(loan({ pegged: true }))).toBe(0.02);
  });
});
describe('steps without a loan', () => {
  it('a swap can lose its amount times the limit, a bridge all of it', () => {
    expect(swapRisk(1_780_000, 0.1)).toEqual({ canLose: 1_780, atRule: 17.8 });
    expect(bridgeRisk(60_000, 200_000)).toEqual({ share: 0.3, most: 20_000, parts: 3 }); expect(bridgeRisk(20_000, 200_000).parts).toBe(1);
  });
});
