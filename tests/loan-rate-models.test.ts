import { describe, expect, it } from 'vitest';
import { aaveLoanRate, compoundLoanRate, createFluidLoanRates, curveLoanRates, curveThrough, eulerLoanRates, lidoLoanRate, listaLoanRate, morphoLoanRate, v4LoanRate } from '../server/loan-rate-models';
import { LIDO_LEND } from '../server/deployments/lido-lend';
import { EULER_YEAR_SECONDS } from '../server/euler';
import { loanRateDescription } from '../server/protocol-descriptions';
import { perSecondApr } from '../server/rates';
import type { ChainClient } from '../server/rpc';
import { rateAfter, rateAtUse } from '../src/loan-rate';
/** The rate contracts of every lender, played by a table of answers. */
const A = `0x${'a'.repeat(40)}` as const, B = `0x${'b'.repeat(40)}` as const, TOKEN = `0x${'c'.repeat(40)}` as const, RAY = 10n ** 27n, WAD = 10n ** 18n;
type Answer = unknown | ((args: any[]) => unknown);
const chain = (answers: Record<string, Answer>) => {
  const answer = async ({ functionName, args = [] }: any) => { if (!(functionName in answers)) throw Error(`no answer for ${functionName}`); const a = answers[functionName]; return typeof a === 'function' ? a(args) : a; };
  return { readContract: answer, multicall: async ({ contracts }: any) => Promise.all(contracts.map((c: any) => answer(c).then(result => ({ status: 'success', result }), error => ({ status: 'failure', error })))) } as unknown as ChainClient;
};
const perSecond = (apr: number) => BigInt(Math.round(apr / perSecondApr(WAD) * 1e18));
/** What a contract says for this many whole coins of a coin with 6 decimals. Loans and models are in whole coins. */
const raw = (coins: number) => BigInt(coins) * 10n ** 6n;
const state = (borrowed: number, supplied: number, unit = 10n ** 6n) => ({ totalBorrowAssets: BigInt(borrowed) * unit, totalSupplyAssets: BigInt(supplied) * unit });

describe('Aave and SparkLend', () => {
  const settings = { target: 9000, start: 0, slope1: 500, slope2: 4000 };
  it('reads the two lines and the free coins of Aave v3', async () => {
    const client = chain({ getInterestRateStrategyAddress: B, getInterestRateDataBps: settings, getVirtualUnderlyingBalance: raw(200) }), at = { data: A, pool: B, token: TOKEN, decimals: 6, ownCount: true };
    const model = await aaveLoanRate(client, 'ethereum', at, raw(800), .8 / .9 * .05, 1n);
    expect(model).toMatchObject({ model: 'lines', borrowed: 800, supplied: 1000 }); expect(rateAfter(model!.today, model, 100)).toBeCloseTo(.05, 12); expect(rateAfter(model!.today, model, 200)).toBeCloseTo(.45, 12);
    expect(await aaveLoanRate(chain({}), 'ethereum', at, raw(800), .04, 1n)).toBeNull();
  });
  it('reads SparkLend’s own rate contract and the coins its receipt token holds', async () => {
    const client = chain({ getInterestRateStrategyAddress: B, OPTIMAL_USAGE_RATIO: RAY * 9n / 10n, getBaseVariableBorrowRate: 0n, getVariableRateSlope1: RAY / 20n, getVariableRateSlope2: RAY * 2n / 5n, getReserveTokensAddresses: [A, A, A], balanceOf: raw(200) });
    const model = await aaveLoanRate(client, 'ethereum', { data: A, pool: B, token: TOKEN, decimals: 6, ownCount: false }, raw(800), .8 / .9 * .05, 1n);
    expect(rateAfter(model!.today, model, 200)).toBeCloseTo(.45, 12);
  });
  it('counts what an Aave v4 hub lent on as supplied', async () => {
    const model = await v4LoanRate(chain({ getInterestRateData: settings }), 'ethereum', A, 3, { strategy: B, decimals: 6, free: raw(100), reinvested: raw(100), drawn: 800e6 }, .8 / .9 * .05, 1n);
    expect(model).toMatchObject({ pool: `aave4:ethereum:${A}/3`, supplied: 1000 }); expect(rateAfter(model!.today, model, 100)).toBeCloseTo(.05, 12);
  });
});

it('Compound counts from its own totals and goes on above 100%', async () => {
  const client = chain({ decimals: 6, totalSupply: raw(1000), totalBorrow: raw(900), borrowKink: WAD * 9n / 10n, borrowPerSecondInterestRateBase: perSecond(.015), borrowPerSecondInterestRateSlopeLow: perSecond(.03), borrowPerSecondInterestRateSlopeHigh: perSecond(3) });
  const model = await compoundLoanRate(client, 'base', A, .042, 1n);
  expect(rateAfter(.042, model, 100)).toBeCloseTo(.342, 6); expect(rateAfter(.042, model, 150)).toBeCloseTo(.492, 6);
});

describe('moving curves', () => {
  const irm = loanRateDescription('morpho', 'moving').contracts!.ethereum![0]!;
  it('Morpho needs no extra reads: today’s rate and use say where its curve stands', () => {
    const model = morphoLoanRate('ethereum', A, `0x${'1'.repeat(64)}`, irm, state(900, 1000), 6, .04);
    expect(rateAfter(.04, model, 100)).toBeCloseTo(.16, 9); expect(model!.moves).toMatchObject({ target: .9, atTarget: expect.closeTo(.04, 12) });
    const below = morphoLoanRate('ethereum', A, `0x${'1'.repeat(64)}`, irm, state(450, 1000), 6, .025); expect(rateAfter(.025, below, 450)).toBeCloseTo(.04, 9);
  });
  it('Morpho with an unknown rate contract is unknown, and one without a rate contract is free', () => {
    expect(morphoLoanRate('ethereum', A, `0x${'1'.repeat(64)}`, B, state(900, 1000), 6, .04)).toBeNull();
    expect(rateAfter(0, morphoLoanRate('ethereum', A, `0x${'1'.repeat(64)}`, `0x${'0'.repeat(40)}`, state(900, 1000), 6, 0), 100)).toBe(0);
  });
  it('Lido Lend stops at its ceiling, and other settings are not guessed', async () => {
    const d = loanRateDescription('lido-lend', 'moving'), [own, settings] = d.contracts!.ethereum as [string, string], stored = perSecond(.03);
    const model = await lidoLoanRate(chain({ marketIrm: own, marketCurveConfig: settings, rateAtTarget: stored }), state(900, 1000, 10n ** 18n), .03, 1n);
    expect(rateAfter(.03, model, 100)).toBeCloseTo(d.parameters!.cap!, 9); expect(model!.pool).toContain(LIDO_LEND.id.toLowerCase());
    expect(await lidoLoanRate(chain({ marketIrm: own, marketCurveConfig: A, rateAtTarget: stored }), state(900, 1000, 10n ** 18n), .03, 1n)).toBeNull();
    expect(await lidoLoanRate(chain({ marketIrm: B, marketCurveConfig: settings, rateAtTarget: stored }), state(900, 1000, 10n ** 18n), .03, 1n)).toBeNull();
  });
  it('Lista has a lowest and a highest rate in each market, and markets with one rate', async () => {
    const own = loanRateDescription('lista', 'moving').contracts!.bsc![0] as typeof A, fixed = loanRateDescription('lista', 'fixed').contracts!.bsc![0] as typeof A, id = `0x${'2'.repeat(64)}` as const;
    const client = (cap: number, floor: number, atTarget: number) => chain({ rateCap: cap ? perSecond(cap) : 0n, rateFloor: floor ? perSecond(floor) : 0n, rateAtTarget: perSecond(atTarget) });
    expect(rateAfter(.03, await listaLoanRate(client(.05, 0, .03), 'bsc', A, id, own, state(900, 1000), 6, .03, 1n), 100)).toBeCloseTo(.05, 6);
    expect(rateAfter(.1, await listaLoanRate(client(0, 0, .1), 'bsc', A, id, own, state(900, 1000), 6, .1, 1n), 100)).toBeCloseTo(.3, 6);
    // At its ceiling today's rate says nothing about the curve underneath, so the stored rate is used.
    const hidden = await listaLoanRate(client(.05, 0, .06), 'bsc', A, id, own, state(900, 1000), 6, .05, 1n); expect(hidden!.moves!.atTarget).toBeCloseTo(.06, 6); expect(rateAfter(.05, hidden, 100)).toBeCloseTo(.05, 6);
    expect(rateAfter(.02, await listaLoanRate(chain({}), 'bsc', A, id, fixed, state(900, 1000), 6, .02, 1n), 100)).toBe(.02);
    expect(await listaLoanRate(chain({}), 'bsc', A, id, B, state(900, 1000), 6, .02, 1n)).toBeNull();
  });
});

describe('Euler', () => {
  const eulerLoanRate = async (client: ChainClient, cash: number, borrowed: number, rateNow: number) => (await eulerLoanRates(client, 'base', [{ address: A, decimals: 6, cash: raw(cash), borrowed: raw(borrowed), rateNow }], 1n))[0]!;
  const FULL = 2 ** 32 - 1, rate = (apr: number) => BigInt(Math.round(apr / EULER_YEAR_SECONDS * 1e27)), address = (n: number) => `0x${String(n).repeat(40)}` as const;
  it('reads two lines from the rate contract', async () => {
    const kink = Math.round(.9 * FULL), client = chain({ interestRateModel: address(1), baseRate: 0n, slope1: rate(.045 / kink), slope2: rate(.555 / (FULL - kink)), kink: BigInt(kink) });
    // The contract holds whole numbers, so the slopes are rounded.
    const model = await eulerLoanRate(client, 200, 800, .04); expect(model!.model).toBe('lines'); expect(rateAfter(.04, model, 200)!).toBeCloseTo(.6, 2);
  });
  it('asks a contract of an unknown kind, and says that it is an estimate', async () => {
    const curve = (use: number) => .01 + .2 * use ** 4, client = chain({ interestRateModel: address(2), computeInterestRateView: ([, cash, debt]: bigint[]) => rate(curve(Number(debt) / Number(cash! + debt!))) });
    const model = await eulerLoanRate(client, 2000, 8000, curve(.8)); expect(model).toMatchObject({ model: 'asked', estimated: true }); expect(rateAfter(curve(.8), model, 1000)).toBeCloseTo(curve(.9), 6);
  });
  it('reads the rate contracts of all vaults together, and each contract’s numbers once', async () => {
    const kink = Math.round(.9 * FULL); let batches = 0;
    const plain = chain({ interestRateModel: address(3), baseRate: 0n, slope1: rate(.045 / kink), slope2: rate(.555 / (FULL - kink)), kink: BigInt(kink) }) as any, client = { ...plain, multicall: (q: any) => { batches++; return plain.multicall(q); } } as ChainClient;
    const vaults = [A, B].map(a => ({ address: a, decimals: 6, cash: raw(200), borrowed: raw(800), rateNow: .04 })), models = await eulerLoanRates(client, 'base', vaults, 1n);
    expect(models.map(m => m!.pool)).toEqual([`euler:base:${A}`, `euler:base:${B}`]); expect(batches).toBe(2);
    await eulerLoanRates(client, 'base', vaults, 2n); expect(batches).toBe(3); expect(await eulerLoanRates(client, 'base', [], 1n)).toEqual([]);
  });
  it('a vault without a rate contract is free, and one that can’t be read is unknown', async () => {
    expect((await eulerLoanRate(chain({ interestRateModel: `0x${'0'.repeat(40)}` }), 2, 8, 0))!.model).toBe('none');
    expect(await eulerLoanRate(chain({}), 2, 8, .04)).toBeNull();
  });
});

describe('Fluid', () => {
  const answer = { borrowRate: 400n, totalBorrow: raw(800), totalSupply: raw(1000), rateData: { version: 2n, rateDataV1: {}, rateDataV2: { kink1: 8000n, kink2: 9300n, rateAtUtilizationZero: 0n, rateAtUtilizationKink1: 400n, rateAtUtilizationKink2: 1000n, rateAtUtilizationMax: 5000n } } };
  it('all vaults share the pool of a coin, which is read once', async () => {
    let reads = 0; const rates = createFluidLoanRates(chain({ decimals: 6, getOverallTokenData: () => { reads++; return answer; } }), 'ethereum', 1n);
    const one = await rates(TOKEN, .044, { pair: false, magnifier: 11000, withoutInterest: false }), pair = await rates(TOKEN, .05, { pair: true, magnifier: 0, withoutInterest: false });
    expect(reads).toBe(1); expect(one!.pool).toBe(pair!.pool);
    expect(rateAfter(.044, one, 130)).toBeCloseTo(.11, 12); expect(rateAfter(.05, pair, 130)).toBeCloseTo(.11, 12); expect(rateAtUse(pair!, 1)).toBeCloseTo(.51, 12);
  });
  it('is unknown on a network without the resolver and with a rate that doesn’t fit', async () => {
    expect(await createFluidLoanRates(chain({ decimals: 6, getOverallTokenData: answer }), 'optimism', 1n)(TOKEN, .04, { pair: false, magnifier: 10000, withoutInterest: false })).toBeNull();
    expect(await createFluidLoanRates(chain({ decimals: 6, getOverallTokenData: answer }), 'ethereum', 1n)(TOKEN, .08, { pair: false, magnifier: 10000, withoutInterest: false })).toBeNull();
  });
});

describe('Curve', () => {
  const curveLoanRate = async (client: ChainClient, version: 1 | 2) => (await curveLoanRates(client, 'ethereum', [{ controller: A, version, decimals: 6, borrowed: raw(800), supplied: raw(1000), rateNow: .09 }], 1n))[0]!;
  const levels = [0, .5, .8, .9, .95, 1], through = (curve: (use: number) => number) => curveThrough(levels.map(use => [use, curve(use)] as const))!;
  it('recognises the shape from the contract’s answers', () => {
    expect(through(() => .03).model).toBe('fixed'); expect(through(u => .01 * Math.exp(3 * u)).model).toBe('exponential'); expect(through(u => .02 + .005 / (1.06 - u)).model).toBe('steep');
    expect(through(u => .01 + u ** 3)).toMatchObject({ model: 'asked', estimated: true }); expect(curveThrough([[0, .01]])).toBeNull();
  });
  it('works from what the contract would set now, and finds markets that take no new loans', async () => {
    const client = chain({ monetary_policy: B, future_rate: (args: any[]) => perSecond(.01 * Math.exp(3 * (800 + Number(args.at(-1)) / 1e6) / 1000)) });
    const { model, closed } = await curveLoanRate(client, 1);
    expect(closed).toBe(false); expect(model!.model).toBe('exponential'); expect(rateAfter(.09, model, 100)).toBeCloseTo(.01 * Math.exp(2.7), 6);
    const shut = chain({ monetary_policy: B, future_rate: () => { throw Error('execution reverted: borrowing disabled'); } });
    expect(await curveLoanRate(shut, 1)).toEqual({ model: null, closed: true });
    expect(await curveLoanRate(chain({}), 2)).toEqual({ model: null, closed: false });
  });
  it('asks a known shape five times, and an unknown one at every level', async () => {
    let asked = 0; const at = (curve: (use: number) => number) => chain({ monetary_policy: B, future_rate: (args: any[]) => { asked++; return perSecond(curve((800 + Number(args.at(-1)) / 1e6) / 1000)); } });
    await curveLoanRate(at(u => .02 + .005 / (1.06 - u)), 2); expect(asked).toBe(5);
    asked = 0; const { model } = await curveLoanRate(at(u => .01 + u ** 3), 2); expect(asked).toBe(13); expect(model).toMatchObject({ model: 'asked', estimated: true }); expect(rateAfter(.09, model, 50)).toBeCloseTo(.01 + .85 ** 3, 6);
  });
});
