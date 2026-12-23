import { describe, expect, it } from 'vitest';
import { agrees, cheaperPart, growthAfter, linesThrough, loanCost, movingCurve, rateAfter, rateAtUse, type LoanRateModel } from '../src/loan-rate';
import { defaultLoanRates, loanRates, parseAppConfig } from '../src/app-config';
/** 80% of the pool is lent at 4%. Up to 90% the rate rises by 1 point for every 20% of use, from there to 60% at 100%. */
const pool = (change: Partial<LoanRateModel> = {}): LoanRateModel => ({ model: 'lines', pool: 'pool', borrowed: 800, supplied: 1000, today: .04, curve: linesThrough([[0, 0], [.9, .045], [1, .6]]), ...change });

describe('the rate after a loan', () => {
  it('two lines: the loan pushes use over the target, where the rate climbs', () => {
    expect(rateAfter(.04, pool(), 0)).toBe(.04);
    expect(rateAfter(.04, pool(), 100)).toBeCloseTo(.045, 12);
    expect(rateAfter(.04, pool(), 150)).toBeCloseTo(.045 + .555 / 2, 12);
    expect(rateAfter(.04, pool(), 200)).toBeCloseTo(.6, 12);
  });
  it('three lines, and a pool that can lend more than its lenders put in', () => {
    const three = pool({ curve: linesThrough([[0, 0], [.8, .04], [.93, .1], [1, .5]]) });
    expect(rateAfter(.04, three, 130)).toBeCloseTo(.1, 12); expect(rateAfter(.04, three, 165)).toBeCloseTo(.3, 12);
    expect(rateAfter(.04, pool(), 210)).toBeCloseTo(.6 + .0555, 12);
  });
  it('steep and exponential curves', () => {
    const steep = pool({ curve: [{ a: .01, b: .006, c: 1 }] });
    expect(rateAtUse(steep, .8)).toBeCloseTo(.04, 12); expect(rateAfter(.04, steep, 100)).toBeCloseTo(.07, 12); expect(rateAfter(.04, steep, 200)).toBeNull();
    expect(rateAfter(.04, { ...steep, cap: .9 }, 200)).toBeCloseTo(.9, 12);
    const growing = pool({ curve: [{ a: .01, k: Math.log(4) / .8 }] });
    expect(rateAfter(.04, growing, 200)).toBeCloseTo(.01 * 4 ** 1.25, 12);
  });
  it('a moving curve costs four times its target rate when full, and moves on by itself', () => {
    const moves = { target: .9, speed: 50, atTarget: .04, lowest: .001, highest: 2 }, morpho = pool({ borrowed: 900, today: .04, curve: movingCurve(.04, .9, 4), moves });
    expect(rateAfter(.04, morpho, 100)).toBeCloseTo(.16, 12); expect(rateAtUse(morpho, 0)).toBeCloseTo(.01, 12);
    // At the target it stands still, at 100% it grows by e^(50 × 7/365), at 0% it shrinks as fast.
    expect(growthAfter(moves, .9, 7)).toBe(1); expect(growthAfter(moves, 1, 7)).toBeCloseTo(Math.exp(350 / 365), 12); expect(growthAfter(moves, 0, 7)).toBeCloseTo(Math.exp(-350 / 365), 12);
    expect(rateAfter(.04, morpho, 100, 7)).toBeCloseTo(.16 * Math.exp(350 / 365), 12);
    expect(growthAfter({ ...moves, highest: .06 }, 1, 365)).toBeCloseTo(1.5, 12); expect(growthAfter({ ...moves, lowest: .02 }, 0, 365)).toBeCloseTo(.5, 12);
    const lido = { ...morpho, cap: .0447 }; expect(rateAfter(.04, lido, 100)).toBeCloseTo(.0447, 12); expect(rateAfter(.04, lido, 100, 7)).toBeCloseTo(.0447, 12);
  });
  it('keeps the lender’s own surcharge and the rewards paid today', () => {
    // A 10% surcharge for risky collateral grows with the rate. A reward of 1% a year is taken off before and after.
    const risky = pool({ today: .044, factor: 1.1 }); expect(rateAfter(.034, risky, 100)).toBeCloseTo(.045 * 1.1 - .01, 12);
    expect(rateAfter(.05, pool({ today: .05, surcharge: .01 }), 100)).toBeCloseTo(.055, 12);
  });
  it('starts from the rate the contract would set, not from an old one it still shows', () => {
    // The market shows 3% because nobody used it for weeks. The loan refreshes it.
    expect(rateAfter(.03, pool({ today: .03 }), 100)).toBeCloseTo(.045, 12);
  });
  it('is unknown without a model, and a model that misses today’s rate is refused', () => {
    expect(rateAfter(.04, null, 100)).toBeNull(); expect(rateAfter(NaN, pool(), 100)).toBeNull(); expect(rateAfter(.04, pool(), -1)).toBeNull();
    expect(agrees(pool())).toBe(true); expect(agrees(pool(), .0405)).toBe(true); expect(agrees(pool(), .042)).toBe(false); expect(agrees(pool(), NaN)).toBe(false);
  });
});

it('finds the part of a loan that stays cheaper', () => {
  expect(cheaperPart(.04, pool(), .045, 200)).toBeCloseTo(100, 6);
  expect(cheaperPart(.04, pool(), .9, 150)).toBe(150); expect(cheaperPart(.04, pool(), .04, 150)).toBe(0); expect(cheaperPart(.04, null, .05, 150)).toBeNull();
});

it('gives what a page needs: rate and use before and after, and a week later', () => {
  expect(loanCost({ borrowApr: .04, loanRate: pool() }, 100)).toMatchObject({ now: .04, after: expect.closeTo(.045, 12), useNow: .8, useAfter: .9, later: null, samePool: false, estimated: false });
  const moves = { target: .8, speed: 50, atTarget: .04, lowest: .001, highest: 2 }, cost = loanCost({ borrowApr: .04, loanRate: pool({ curve: movingCurve(.04, .8, 4), moves, estimated: true }) }, 200)!;
  expect(cost).toMatchObject({ days: loanRates.laterDays, estimated: true }); expect(cost.later!).toBeGreaterThan(cost.after!);
  expect(loanCost({ borrowApr: .04 }, 100)).toMatchObject({ now: .04, after: null, useNow: null, useAfter: null, later: null }); expect(loanCost({ borrowApr: null }, 100)).toBeNull();
});

it('a loan that only moves inside one pool doesn’t raise its rate, and one that is partly there raises it by the rest', () => {
  expect(loanCost({ borrowApr: .04, loanRate: pool() }, 100, new Map([['pool', 100]]))).toMatchObject({ after: .04, useAfter: .8, samePool: true });
  expect(loanCost({ borrowApr: .04, loanRate: pool() }, 150, new Map([['pool', 50]]))).toMatchObject({ after: expect.closeTo(.045, 12), samePool: false });
  expect(loanCost({ borrowApr: .04, loanRate: pool() }, 100, new Map([['other', 100]]))!.after).toBeCloseTo(.045, 12);
});

it('checks its settings', () => {
  const base = { cookbook: { minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 }, uniswap: { capitalValuationPeriodHours: 12 }, testCases: { minimumPositions: 3 } }, own = { laterDays: 30, toleranceShare: .01, tolerancePoints: .05 };
  expect(parseAppConfig(base).loanRates).toEqual(defaultLoanRates); expect(parseAppConfig({ ...base, loanRates: own }).loanRates).toEqual(own);
  for (const bad of [{ laterDays: 0 }, { laterDays: 1.5 }, { toleranceShare: 1 }, { tolerancePoints: -1 }, { tolerancePoints: '1' }]) expect(() => parseAppConfig({ ...base, loanRates: { ...own, ...bad } })).toThrow('loanRates');
});
