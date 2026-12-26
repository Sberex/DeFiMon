import { expect, it, vi } from 'vitest';
// The owner changes the limits in config.json. These tests use fixed ones.
vi.mock('../src/app-config', async original => { const found = await original<typeof import('../src/app-config')>(); return { ...found, lendingLimits: found.defaultLendingLimits }; });
import { zeroAddress, type Address } from 'viem';
import type { ExitReading } from '../src/exits';
import { clearDangers, saleCaution, saleDanger, sizeDangers, type LendingFacts } from '../src/lending-quality';
import { comparisonId, leftOutMarkets, type MarketAlternative, type MarketSearch } from '../src/market-comparison';
import type { RecommendationPosition } from '../src/recommendations';
import { createLendingCheck, marketFacts, saleTester, vaultFacts } from '../server/lending-check';
import type { ChainClient } from '../server/rpc';
const loan = '0x1111111111111111111111111111111111111111' as Address, meme = '0x2222222222222222222222222222222222222222' as Address, core = '0x3333333333333333333333333333333333333333' as Address;
const healthy: LendingFacts = { lent: 1_000_000, free: 100_000, uncovered: 0, broken: 0, backing: [{ token: meme, symbol: 'COIN', price: 2, limit: .86, loans: 900_000 }] };
const row = (market: string, supplyApr: number, lending?: LendingFacts, changes: Partial<MarketAlternative> = {}): MarketAlternative => ({ targetId: 'usds', protocol: 'Morpho', network: 'ethereum', market, label: `Market ${market}`, supplyApr, borrowApr: null, lltv: null, block: '1', url: 'https://example.com', note: '', ...(lending ? { lending, liquidity: { amount: lending.free, symbol: 'USDS', token: loan, note: '', decimals: 18 } } : {}), ...changes });
const nobody = {} as ChainClient, prices = async () => new Map([[loan, 1]]);

it('names what is wrong with the market of the owner’s screenshot: 800%, full, loans of $1,415 behind coins worth less than a cent', async () => {
  // Market 0x74812bbe… on 24 December 2026: 1,415.05 USDS lent and borrowed, against BOBO that Morpho’s price source counts at $0.000000012.
  const client = { readContract: async ({ functionName, address }: any) => functionName === 'decimals' ? 18 : functionName === 'symbol' ? 'BOBO' : functionName === 'balanceOf' ? 227_370_000n * 10n ** 18n : address === meme ? 0n : 12_042n * 10n ** 24n } as unknown as ChainClient;
  const debt = 1_415_049_342_887_128_607_189n;
  const facts = await marketFacts(client, core, 1n, { params: { loanToken: loan, collateralToken: meme, oracle: zeroAddress, lltv: 625n * 10n ** 15n }, state: { totalSupplyAssets: debt, totalBorrowAssets: debt } });
  expect(facts.free).toBe(0); expect(facts.uncovered).toBeGreaterThan(.99); expect(facts.backing[0]).toMatchObject({ symbol: 'BOBO', limit: .625 });
  const found = clearDangers({ supplyApr: 8, borrowApr: null, lending: facts });
  expect(found).toHaveLength(3); expect(found.join(' ')).toMatch(/800% a year.*Every coin is lent out.*larger than everything pledged/s);
});
it('passes a healthy market, and refuses for each danger alone', () => {
  const dangers = (f: Partial<LendingFacts>, apr = .05) => clearDangers({ supplyApr: apr, borrowApr: null, lending: { ...healthy, ...f } });
  expect(dangers({})).toEqual([]);
  expect(dangers({}, 1.2)).toEqual([]); expect(dangers({}, 1.21)).toHaveLength(1);
  expect(dangers({ free: 999 })).toHaveLength(1); expect(dangers({ free: 1_001 })).toEqual([]);
  expect(dangers({ uncovered: .02 })).toHaveLength(1); expect(dangers({ broken: .02 })).toHaveLength(1);
  expect(dangers({ backing: [{ ...healthy.backing[0]!, price: null }] })).toEqual(['The lender has no price for the collateral.']);
  // A loan suggestion is only refused for the rate its collateral would earn.
  expect(clearDangers({ supplyApr: 0, borrowApr: .04, liquidity: { amount: 0, symbol: 'USDS', token: loan, note: '' } })).toEqual([]);
  expect(clearDangers({ supplyApr: 3, borrowApr: .04 })).toHaveLength(1);
});
it('refuses tiny places and says when a size is not known', () => {
  expect(sizeDangers({ lending: healthy }, 1)).toEqual([]);
  expect(sizeDangers({ lending: { ...healthy, lent: 1_415 } }, 1)).toEqual(['Only $1,415 is lent there.']);
  expect(sizeDangers({ lending: { ...healthy, free: 900 } }, 1)).toEqual(['Only $900 can be withdrawn right now.']);
  expect(sizeDangers({ lending: healthy }, null)).toEqual(['Its size in dollars is not known.']);
  // Unknown free coins of a pooled lender are not taken for zero.
  expect(sizeDangers({}, null)).toEqual([]);
});
it('looks through a vault to its markets', async () => {
  const market = async (id: string) => id === '0xbad' ? { apr: 8, facts: { ...healthy, free: 0 } } : { apr: .05, facts: id === '0xfull' ? { ...healthy, free: 0 } : healthy };
  const parts = (bad: bigint) => [{ id: '0xbad' as const, amount: bad }, { id: '0xfull' as const, amount: 300n }, { id: '0xgood' as const, amount: 600n - bad }];
  const f = await vaultFacts(1000n, parts(50n), 0, market);
  expect(f.broken).toBeCloseTo(.05); expect(f.free).toBe(100 + 550); expect(f.backing).toHaveLength(2);
  expect(clearDangers({ supplyApr: .05, borrowApr: null, lending: f })).toEqual(['5.0% of the vault is lent in markets that would be left out themselves.']);
  // A market that is only full for now does not make the vault bad.
  expect((await vaultFacts(1000n, parts(0n), 0, market)).broken).toBe(0);
});
const reading = (sale: ExitReading['sale'], redemption: ExitReading['redemption'] = { state: 'unknown', amount: null }): ExitReading => ({ network: 'ethereum', token: meme, checkedAt: '', redemption, sale });
it('tests a real sale against the part of the value at which the lender sells', async () => {
  const coin = healthy.backing[0]!, test = (r: ExitReading) => saleTester(async () => [r])(nobody, 'ethereum', core, coin, loan, 1);
  // The loans are $900,000, the test sells $100,000 worth of coins.
  const runs = vi.fn(async () => [reading({ state: 'quoted', usd: 99_000, fair: true })]);
  expect(await saleTester(runs)(nobody, 'ethereum', core, coin, loan, 1)).toEqual({ state: 'sells', symbol: 'COIN' });
  expect(runs).toHaveBeenCalledWith([{ network: 'ethereum', token: meme, amount: 50_000, inVault: false, holders: [core], into: loan.toLowerCase() }]);
  expect(await test(reading({ state: 'quoted', usd: 85_000, fair: false }))).toEqual({ state: 'thin', symbol: 'COIN', share: .85, limit: .86 });
  expect(await test(reading({ state: 'none', usd: null }))).toMatchObject({ state: 'none' });
  expect(await test(reading({ state: 'unknown', usd: null }))).toMatchObject({ state: 'unknown' });
  expect(await test({ ...reading({ state: 'none', usd: null }), elsewhere: { network: 'base', usd: 95_000 } })).toMatchObject({ state: 'sells' });
  expect(saleDanger({ state: 'thin', symbol: 'COIN', share: .06, limit: .77 })).toContain('brings 6.0% of the value the lender counts. Below 77%');
});
it('counts a redemption only when what it pays can be sold', async () => {
  const paysIn = '0x4444444444444444444444444444444444444444', coin = healthy.backing[0]!, open = { state: 'open' as const, amount: 50_000 };
  const client = (asset: string) => ({ readContract: async ({ functionName }: any) => functionName === 'asset' ? asset : functionName === 'decimals' ? 0 : 100_000n }) as unknown as ChainClient;
  const run = (paid: ExitReading['sale']) => async ([q]: any[]) => [q.token === paysIn ? reading(paid) : reading({ state: 'none', usd: null }, open)];
  expect(await saleTester(run({ state: 'none', usd: null }))(client(loan), 'ethereum', core, coin, loan, 1)).toMatchObject({ state: 'sells' });
  expect(await saleTester(run({ state: 'quoted', usd: 99_900 }))(client(paysIn), 'ethereum', core, coin, loan, 1)).toMatchObject({ state: 'sells' });
  // An issuer that pays in its own broken coin.
  expect(await saleTester(run({ state: 'quoted', usd: 4_000 }))(client(paysIn), 'ethereum', core, coin, loan, 1)).toMatchObject({ state: 'thin', share: .04 });
});
it('takes an issuer that pays back after a waiting time for a buyer, and says how long it takes', async () => {
  const wait = { state: 'wait' as const, amount: 50_000, days: 6.9 }, client = { readContract: async ({ functionName }: any) => functionName === 'asset' ? loan : functionName === 'decimals' ? 0 : 100_000n } as unknown as ChainClient;
  const test = await saleTester(async () => [reading({ state: 'none', usd: null }, wait)])(client, 'ethereum', core, healthy.backing[0]!, loan, 1);
  expect(test).toEqual({ state: 'issuer', symbol: 'COIN', days: 6.9 }); expect(saleDanger(test)).toBeNull(); expect(saleCaution(test)).toBe('COIN is bought back by its issuer, which takes about 7 days.');
});
it('suggests a coin that only its issuer buys back with a caution, but only in a market on the lender’s own list', async () => {
  const fund = (listed: boolean, changes: Partial<LendingFacts> = {}) => ({ ...healthy, backing: [{ ...healthy.backing[0]!, symbol: 'mGLO', ...(listed ? { listed } : {}) }], ...changes });
  for (const state of ['none', 'thin', 'unknown'] as const) {
    const check = createLendingCheck({ sales: async () => ({ state, symbol: 'mGLO', share: .03, limit: .915 }), prices: prices as never });
    const { kept, leftOut } = await check(nobody, 'ethereum', 1n, core, [row('listed', .049, fund(true)), row('unlisted', .05, fund(false)), row('listed but full', .06, fund(true, { free: 0 })), row('listed at 800%', 8, fund(true))]);
    expect(kept.map(m => m.market)).toEqual(['listed']); expect(kept[0]).toMatchObject({ backedBy: ['mGLO'], cautions: [expect.stringContaining('until its issuer buys it back')] });
    expect(leftOut.map(m => m.market).sort()).toEqual(['listed at 800%', 'listed but full', 'unlisted']);
  }
});
it('keeps an answer, but asks again soon after a service that did not answer', async () => {
  let now = 0; const runs = vi.fn(async () => [reading({ state: 'unknown', usd: null })]), sales = saleTester(runs, () => now), go = () => sales(nobody, 'ethereum', core, healthy.backing[0]!, loan, 1);
  await Promise.all([go(), go()]); expect(runs).toHaveBeenCalledTimes(1);
  now = 61_000; runs.mockResolvedValue([reading({ state: 'quoted', usd: 99_000 })]); expect((await go()).state).toBe('sells'); expect(runs).toHaveBeenCalledTimes(2);
  now += 20 * 60_000; await go(); expect(runs).toHaveBeenCalledTimes(2);
  now += 11 * 60_000; await go(); expect(runs).toHaveBeenCalledTimes(3);
});
it('sorts a search into suggestions and places left out, highest rates first', async () => {
  const sales = vi.fn(async (_c, _n, _core, coin: { symbol: string }) => coin.symbol === 'THIN' ? { state: 'thin' as const, symbol: 'THIN', share: .06, limit: .77 } : { state: 'sells' as const, symbol: coin.symbol });
  const check = createLendingCheck({ sales, prices: prices as never }), thin = { ...healthy, backing: [{ ...healthy.backing[0]!, symbol: 'THIN' }] };
  const pooled = row('aave', .03, undefined, { protocol: 'Aave v3' }), borrow = row('borrow', 0, undefined, { borrowApr: .04 });
  const { kept, leftOut } = await check(nobody, 'ethereum', 1n, core, [row('800', 8, { ...healthy, free: 0 }), row('thin', .09, thin), row('good', .05, healthy), pooled, borrow]);
  expect(kept.map(m => m.market).sort()).toEqual(['aave', 'borrow', 'good']); expect(leftOut.map(m => m.market)).toEqual(['800', 'thin']);
  expect(kept.find(m => m.market === 'good')).toMatchObject({ backedBy: ['COIN'] }); expect(kept.every(m => m.lending === undefined)).toBe(true);
  // The obvious cases are refused without asking for a price.
  expect(sales).toHaveBeenCalledTimes(2);
  sales.mockClear(); const many = await check(nobody, 'ethereum', 1n, core, Array.from({ length: 60 }, (_, i) => row(`m${i}`, i / 1000, healthy)));
  expect(many.kept[0]!.supplyApr).toBeCloseTo(.059); expect(many.kept.length).toBeLessThan(18); expect(sales.mock.calls.length).toBeLessThan(18);
});
it('never suggests what could not be checked in time or without a price', async () => {
  const slow = createLendingCheck({ sales: () => new Promise(() => {}), prices: prices as never, deadlineMs: 20 });
  expect(await slow(nobody, 'ethereum', 1n, core, [row('slow', .05, healthy)])).toMatchObject({ kept: [], leftOut: [{ reasons: [expect.stringContaining('could not be checked now')] }] });
  const read = vi.fn(async () => new Map<string, number>()), blind = createLendingCheck({ sales: async () => ({ state: 'sells', symbol: '' }), prices: read as never });
  expect((await blind(nobody, 'ethereum', 1n, core, [row('blind', .05, healthy)])).leftOut[0]!.reasons).toEqual(['Its size in dollars is not known.']); expect(read).toHaveBeenCalledTimes(2);
});
it('shows only the places left out that would have beaten the present rate', () => {
  const asset = { symbol: 'USDS', address: loan, supplied: 100, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .2336, note: '' } };
  const position = { key: 'sky:Ethereum:stusds', protocolId: 'sky', protocol: 'Sky', chain: 'Ethereum', label: 'stUSDS', vault: true, deposit: true, rows: [{ supplied: asset }] } as RecommendationPosition;
  const left = (market: string, supplyApr: number, targetId = comparisonId(position, 0)) => ({ targetId, protocol: 'Morpho', network: 'ethereum' as const, market, label: market, supplyApr, reasons: ['x'] });
  const search: MarketSearch = { checkedAt: '', alternatives: [], coverage: [], leftOut: [left('a', 8), left('b', .05), left('c', 8, 'other')] };
  expect(leftOutMarkets(position, 0, search).map(m => m.market)).toEqual(['a']); expect(leftOutMarkets(position, 0, null)).toEqual([]);
});
