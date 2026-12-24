import { describe, expect, it, vi } from 'vitest';
import { linesThrough, movingCurve, type LoanRateModel } from '../src/loan-rate';
import type { MarketAlternative } from '../src/market-comparison';
import { curveTerms, lentPool, marketTerms, rateWithDeposit, vaultTerms } from '../server/deposit-rate';
import { createLendingCheck, partsOf } from '../server/lending-check';
import type { Target } from '../server/market-readers';
import { searchMarkets } from '../server/market-search';
import { asksDeposit, rateFacts, withDeposits, withMonths, type FoundMarket } from '../server/rate-facts';
import type { ChainClient } from '../server/rpc';
/** 900 of 1,000 coins are lent at 4%, the target of a Morpho market. Lenders get 3.6%. */
const market = (change: Partial<LoanRateModel> = {}): LoanRateModel => ({ model: 'moving', pool: 'pool', borrowed: 900, supplied: 1000, today: .04, curve: movingCurve(.04, .9, 4), ...change });
const vault = `0x${'a'.repeat(40)}` as const, ID = `0x${'1'.repeat(64)}` as const;

describe('what a place to lend pays with your deposit in it', () => {
  it('falls twice: borrowers pay less in an emptier pool, and more coins share it', () => {
    // 1,000 more coins: use 45%, so borrowers pay 0.04 × (1 − ¾ × ½) = 2.5%, and lenders get 45% of that.
    expect(rateWithDeposit(.036, marketTerms(market()), 1000)).toEqual({ apr: expect.closeTo(.025 * .45, 12), use: { now: .9, after: .45 } });
    expect(rateWithDeposit(.036, marketTerms(market()), 0).apr).toBeCloseTo(.036, 12);
  });
  it('keeps the part that the lender takes, which follows from today’s rate', () => {
    expect(rateWithDeposit(.0324, marketTerms(market()), 1000).apr).toBeCloseTo(.025 * .45 * .9, 12);
  });
  it('starts from the rate the contract would set where the shown one is old', () => {
    // The market still charges 2%, and the deposit refreshes it.
    expect(rateWithDeposit(.018, marketTerms(market({ today: .02 })), 1000).apr).toBeCloseTo(.025 * .45, 12);
  });
  it('takes 35% on a small full market for what it is', () => {
    const spike = market({ borrowed: 157_600, supplied: 159_224, today: .356, curve: movingCurve(.092, .9, 4) }), after = rateWithDeposit(.3529, marketTerms(spike), 100_000);
    // Use falls from 99% to 60.8%: 0.092 × (1 − ¾ × (0.9 − 0.608) ÷ 0.9) × 0.608.
    expect(after.apr!).toBeCloseTo(.0424, 4); expect(after.use!.after).toBeCloseTo(.608, 3);
  });
  it('is not known without a model, or when the model does not explain today’s rate', () => {
    expect(rateWithDeposit(.036, null, 1000)).toEqual({ apr: null }); expect(rateWithDeposit(NaN, marketTerms(market()), 1000)).toEqual({ apr: null });
    // Units mixed up: lenders would get twice what borrowers pay.
    expect(rateWithDeposit(.08, marketTerms(market()), 1000)).toEqual({ apr: null });
    expect(rateWithDeposit(.036, marketTerms(market({ curve: [] })), 1000)).toEqual({ apr: null });
    expect(marketTerms(null)).toBeNull(); expect(lentPool(null)).toBeNull(); expect(curveTerms(null)).toBeNull();
  });
  it('stays at zero in a market without loans', () => {
    expect(rateWithDeposit(0, marketTerms(market({ borrowed: 0, today: .01 })), 1000).apr).toBe(0);
  });
  it('shares a fixed bonus with the deposit', () => {
    // 1% a year on 500 coins is 5 coins a year; with 500 more coins that is half a percent.
    expect(rateWithDeposit(.046, { ...marketTerms(market())!, bonus: { apr: .01, coins: 500 } }, 500).apr).toBeCloseTo(.04 * (1 - .75 * (.9 - .6) / .9) * .6 + .005, 12);
  });
  it('leaves a rate alone that the lender sets itself', () => {
    expect(rateWithDeposit(.0373, { pools: [], fixed: true }, 1e9)).toEqual({ apr: .0373, fixed: true });
  });
  it('reads Compound’s own curve for lenders', () => {
    const lenders = market({ today: .03, curve: linesThrough([[0, 0], [.9, .03], [1, .2]]) });
    expect(rateWithDeposit(.03, curveTerms(lenders), 1000)).toEqual({ apr: expect.closeTo(.015, 12), use: { now: .9, after: .45 } });
  });
  it('divides a deposit in a vault as the vault divides its money, and lets idle coins earn nothing', () => {
    const large = market({ borrowed: 900_000, supplied: 1_000_000 }), parts = [{ part: .5, model: market(), borrowersPay: .036 }, { part: .3, model: large, borrowersPay: .036 }];
    // 80% is lent at 3.6% and the vault keeps a tenth. The small market gets 500 coins of the deposit, the large one 300.
    const after = rateWithDeposit(.8 * .036 * .9, vaultTerms(parts), 1000), small = .04 * (1 - .75 * (.9 - .6) / .9) * .6;
    expect(after.spread).toBe(true); expect(after.use).toBeUndefined(); expect(after.apr!).toBeCloseTo(.9 * (.5 * small + .3 * .036), 4);
  });
  it('does not know the rate of a vault with a large part it can’t read, and passes over a tiny one', () => {
    expect(vaultTerms([{ part: .9, model: market(), borrowersPay: .036 }, { part: .1, model: null, borrowersPay: .02 }])).toBeNull();
    expect(rateWithDeposit(.036, vaultTerms([{ part: .995, model: market(), borrowersPay: .036 }, { part: .005, model: null, borrowersPay: .036 }]), 0).apr).toBeCloseTo(.036, 12);
    expect(partsOf({ total: 1000n, parts: [{ id: ID, amount: 200n }, { id: ID, amount: 300n }] })).toEqual([{ id: ID, part: .5 }]);
  });
});

const target = (change: Partial<Target> = {}) => ({ id: 'usdc', network: 'ethereum', supplied: vault, supplies: [vault], borrows: [], allSupplies: [], allBorrows: [], deposit: 1000, ...change }) as Target;
const row = (change: Partial<FoundMarket> = {}): FoundMarket => ({ targetId: 'usdc', protocol: 'Morpho', network: 'ethereum', market: vault, label: 'Vault', supplyApr: .036, borrowApr: null, lltv: null, block: '1', url: '', note: '', ...change });
describe('the two numbers beside a suggestion', () => {
  it('are asked for only where they are shown', () => {
    const counter = { kind: 'shares', vault } as const;
    expect(rateFacts(target({ discovery: true }), counter)).toEqual({}); expect(rateFacts(target({ borrowed: vault }), counter)).toEqual({ counter });
    expect(rateFacts(target({ deposit: undefined }), counter)).toEqual({ counter }); expect(rateFacts(target(), counter)).toEqual({ counter, terms: null });
    expect(asksDeposit([target()], () => true)).toBe(true); expect(asksDeposit([target({ borrowed: vault }), target({ deposit: undefined }), target({ discovery: true })], () => true)).toBe(false);
  });
  it('are worked out with the amount of each position', () => {
    const [known, unknown, loan] = withDeposits([row({ terms: marketTerms(market()) }), row({ terms: null }), row({ targetId: 'loan', borrowApr: .04 })], [target(), { id: 'loan' }]);
    expect(known!.afterDeposit!.apr).toBeCloseTo(.01125, 12); expect(unknown!.afterDeposit).toEqual({ apr: null }); expect(loan).not.toHaveProperty('afterDeposit'); expect(known).not.toHaveProperty('terms');
  });
  it('arrive without the contracts they were read from, and never hold up a search', async () => {
    const counted = [row({ counter: { kind: 'aave-v4-lent', hub: vault, assetId: 4n } }), row(), row({ counter: { kind: 'shares', vault } })];
    const found = await withMonths('ethereum', counted, { many: async (_n, counters) => counters.map((_, i) => i ? null : .05) });
    expect(found.map(r => r.monthApr)).toEqual([.05, undefined, null]); expect(() => JSON.stringify(found)).not.toThrow(); expect(JSON.stringify(found)).not.toContain('counter');
    expect((await withMonths('ethereum', counted, { many: () => new Promise(() => {}) }, 10)).map(r => r.monthApr)).toEqual([null, undefined, null]);
    expect((await withMonths('ethereum', counted, { many: async () => { throw new Error('provider'); } })).map(r => r.monthApr)).toEqual([null, undefined, null]);
  });
  it('decide which places are tested first: a small market with a spike comes after a steady one', async () => {
    const lending = { lent: 1e6, free: 1e5, uncovered: 0, broken: 0, backing: [{ token: vault, symbol: 'COIN', price: 2, limit: .86, loans: 9e5 }] }, liquidity = { amount: 1e5, symbol: 'USDC', token: vault, note: '', decimals: 6 };
    const sales = vi.fn(async () => ({ state: 'sells' as const, symbol: 'COIN' })), check = createLendingCheck({ sales, prices: (async () => new Map([[vault, 1]])) as never });
    const spikes = Array.from({ length: 30 }, (_, i) => row({ market: `spike${i}`, supplyApr: .3, afterDeposit: { apr: .001 }, lending, liquidity }));
    const { kept } = await check({} as ChainClient, 'ethereum', 1n, vault, [...spikes, row({ market: 'steady', supplyApr: .05, afterDeposit: { apr: .049 }, lending, liquidity })]);
    expect(kept.map(k => k.market)).toContain('steady');
  });
  it('ask for the averages once for each network, after every lender has answered', async () => {
    const client = (network: string) => ({ getChainId: async () => network === 'base' ? 8453 : 1, getBlockNumber: async () => 100n }) as unknown as ChainClient, steps: string[] = [];
    const reader = (name: string, wait: number) => ({ name, read: async (_c: unknown, network: string) => { await new Promise(done => setTimeout(done, wait)); steps.push(`${name} ${network}`); return [row({ protocol: name, market: name, network: network as never, counter: { kind: 'shares', vault } })]; } });
    const sources = { 'aave-v3': reader('Aave v3', 1), compound: reader('Compound', 20) }, same = { ethereum: vault, base: vault };
    const { alternatives } = await searchMarkets([{ id: 'usdc', network: 'ethereum', supplied: vault, deposit: 1000 }], client, sources as never, async () => ({ matches: { [`ethereum:${vault}`]: same }, reports: [] }) as never, async (_c, _n, _b, _core, kept) => ({ kept, leftOut: [] }), { many: async (network, counters) => { steps.push(`averages ${network} ${counters.length}`); return counters.map(() => .03); }, prepare: () => {} });
    expect(alternatives.length).toBeGreaterThan(1); expect(alternatives.every(a => a.monthApr === .03)).toBe(true);
    const first = steps.findIndex(s => s.startsWith('averages')); expect(steps.slice(0, first)).toHaveLength(alternatives.length); expect(new Set(steps.slice(first)).size).toBe(steps.length - first);
  });
  it('reach the page through a whole search', async () => {
    const client = () => ({ getChainId: async () => 1, getBlockNumber: async () => 100n }) as unknown as ChainClient, asked: Target[] = [];
    const sources = { morpho: { name: 'Morpho', read: async (_c: unknown, _n: unknown, _b: unknown, targets: Target[]) => { asked.push(...targets); return [row({ protocol: 'Aave v3', ...rateFacts(targets[0]!, { kind: 'shares', vault }, marketTerms(market())) })]; } } };
    const prepare = vi.fn(), result = await searchMarkets([{ id: 'usdc', network: 'ethereum', supplied: vault, deposit: 1000, ownNetworkOnly: true }], client, sources as never, async () => ({ matches: {}, reports: [] }), undefined, { many: async () => [.031], prepare });
    expect(asked[0]!.deposit).toBe(1000); expect(prepare).toHaveBeenCalledWith('ethereum');
    expect(result.alternatives).toEqual([{ ...row({ protocol: 'Aave v3' }), monthApr: .031, afterDeposit: { apr: expect.closeTo(.01125, 12), use: { now: .9, after: .45 } } }] satisfies MarketAlternative[]);
  });
});
