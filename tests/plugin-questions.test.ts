import { expect, test, vi } from 'vitest';
import { recentReadings } from '../server/chatgpt/answers.js';
import { betterRates, loanId, loansOf, tryStep } from '../server/chatgpt/loans.js';
import { findCoin, findMarkets } from '../server/chatgpt/markets.js';
import { discoveryTargets } from '../server/market-discovery.js';
import { expandTargets, largestVaults } from '../server/market-readers.js';
import type { ChainClient } from '../server/rpc.js';
import { configuredTokenRegistry } from '../server/token-registry.js';
import { parseAppConfig, defaultMarketSearch, riskLevelBands } from '../src/app-config.js';
import type { ComparisonTarget, MarketAlternative, MarketSearch } from '../src/market-comparison.js';
import { linesThrough, type LoanRateModel } from '../src/loan-rate.js';
import type { DiscoveryMarket, DiscoveryResult } from '../src/market-discovery.js';
import type { Asset, ChainName, Portfolio, Position } from '../src/types.js';

const address = '0x5cA1ab1e0000000000000000000000000000beef', updatedAt = '2026-12-23T12:00:00Z';
const contract = (id: string) => configuredTokenRegistry[id].addresses.ethereum!;
const asset = (id: string, change: Partial<Asset> = {}): Asset => ({ symbol: id, address: contract(id), supplied: 0, borrowed: 0, collateral: false, priceUsd: 1, liquidationThreshold: null, liquidationPriceUsd: null, ...change });
/** $100,000 of WETH at 2,000, against a loan of 40,000 USDC at 8%. The lender counts 80%. */
const position = (id: string, debt = 40_000, change: Partial<Position> = {}): Position => ({
  id, label: `Morpho · WETH / USDC · ${id}`, suppliedUsd: 100_000, debtUsd: debt, healthFactor: 80_000 / debt, risk: 'lower', notes: ['private note'], marketAddress: `0x${'9'.repeat(63)}${id.length}`,
  assets: [asset('WETH', { supplied: 50, priceUsd: 2_000, collateral: true, liquidationThreshold: 0.8, supplyRate: { apr: 0.01, note: '' } }), asset('USDC', { borrowed: debt, borrowRate: { apr: 0.08, note: '' } })], ...change });
const wallet = (positions: Position[], change: Partial<Portfolio> = {}): Portfolio => ({ address, updatedAt, chain: 'Ethereum', blockNumber: '1',
  protocols: [{ id: 'morpho', name: 'Morpho', chain: 'Ethereum', coverage: '', status: 'ok', positions }], ...change });
/** A pool that is half lent at this rate. Up to 90% the rate stays the same, from there it rises to 90% at 100%. */
const pool = (apr: number, supplied = 10_000_000): LoanRateModel => ({ model: 'lines', pool: 'pool', borrowed: supplied / 2, supplied, today: apr, curve: linesThrough([[0, apr], [.9, apr], [1, .9]]) });
const offer = (target: ComparisonTarget, change: Partial<MarketAlternative> & { available?: number | null } = {}): MarketAlternative => {
  const { available = 1_000_000, ...rest } = change;
  return { targetId: target.id, loanRate: pool(change.borrowApr ?? 0.05), protocol: 'Aave v3', network: 'ethereum', market: 'main', label: 'Main market', supplyApr: 0.01, borrowApr: 0.05, lltv: 0.8, block: '1', url: 'https://app.aave.com/', note: '', liquidity: available === null ? null : { amount: available, symbol: 'USDC', token: contract('USDC'), note: '' }, ...rest };
};
const answers = (make: (target: ComparisonTarget) => MarketAlternative[]) => vi.fn(async (targets: ComparisonTarget[]): Promise<MarketSearch> => ({ checkedAt: updatedAt, alternatives: targets.flatMap(make), coverage: [{ protocol: 'Euler', network: 'base', status: 'error', message: 'private provider error' }] }));

test('better rates gives the gain a year, what fits and the health factor there', async () => {
  const search = answers(t => [offer(t), offer(t, { market: 'small', label: 'Small', borrowApr: 0.03, available: 10_000 }), offer(t, { market: 'dust', borrowApr: 0.01, available: 500 }),
    offer(t, { market: 'tight', borrowApr: 0.02, lltv: 0.35 }), offer(t, { market: 'poor', borrowApr: 0.079, supplyApr: 0 }), offer(t, { market: 'dear', borrowApr: 0.09 }), offer(t, { market: 'unknown', label: 'Unknown', borrowApr: 0.06, available: null }),
    offer(t, { market: 'unread', label: 'Unread', borrowApr: 0.01, loanRate: null })]);
  const result = await betterRates(loansOf(wallet([position('one')])), {}, search);
  expect(result).toMatchObject({ loansFound: 1, networksCompared: 'all networks DeFiMon reads', notFullySearched: ['Euler · Base'] });
  const [loan] = result.loans;
  // 40,000 × 8% = 3,200 a year now.
  expect(loan).toMatchObject({ loanId: 'Ethereum:one', borrowAprPercent: 8, paidPerYearUsd: 3_200, result: 'better rates found',
    leftOut: { cheaperOnlyBeforeTheLoan: 0, cheaperLoanButWorseOverall: 1, loanTooLargeForItsLimit: 1, tooLittleToBorrowForTheWholeLoan: 2 } });
  expect(loan).not.toHaveProperty('comparedByLargestCollateralOnly');
  // The whole loan comes before an unknown rate, an unknown amount and one that only fits a part. An unknown rate gives no gain.
  expect(loan.alternatives!.map(a => [a.market, a.gainPerYearUsd, a.enoughToBorrowForWholeLoan, a.healthFactorThere, a.riskLabelThere])).toEqual([
    ['Main market', 1_200, true, 2, 'Lower risk'], ['Unread', null, true, 2, 'Lower risk'], ['Unknown', 800, null, 2, 'Lower risk'], ['Small', null, false, 2, 'Lower risk']]);
  expect(loan.alternatives![1]).toMatchObject({ borrowAprPercent: null, borrowAprBeforeLoanPercent: 1, cheaperByPercentagePoints: null });
  expect(loan.alternatives![3]).toMatchObject({ borrowAprPercent: null, borrowAprBeforeLoanPercent: 3, cheaperForUpToUsd: 10_000 });
  expect(JSON.stringify(result)).not.toContain('private');
});

test('better rates counts the loan itself: a small pool that is cheaper today is no better', async () => {
  // 40,000 more fills 90% of the first pool, where the rate still stands at 2%, and 95% of the second, where it is halfway to 90%.
  const at = (supplied: number, lent: number, change: Partial<LoanRateModel> = {}) => ({ ...pool(0.02, supplied), borrowed: lent, ...change }), moves = { target: .8, speed: 50, atTarget: .02, lowest: .001, highest: 2 };
  const search = answers(t => [offer(t, { market: 'fits', label: 'Fits', borrowApr: 0.02, loanRate: at(100_000, 50_000, { moves }), available: 50_000 }), offer(t, { market: 'filled', borrowApr: 0.02, loanRate: at(100_000, 55_000), available: 45_000 }), offer(t, { market: 'roomy', label: 'Roomy', borrowApr: 0.03, loanRate: pool(0.03) })]);
  const [loan] = (await betterRates(loansOf(wallet([position('one')])), {}, search)).loans;
  expect(loan).toMatchObject({ leftOut: { cheaperOnlyBeforeTheLoan: 1 }, alternatives: [{ market: 'Roomy', gainPerYearUsd: 2_000 }, { market: 'Fits', borrowAprPercent: 2, borrowAprBeforeLoanPercent: 2, gainPerYearUsd: 2_400, borrowAprLater: { days: 7 } }] });
  expect(loan.alternatives![1].borrowAprLater!.percent!).toBeGreaterThan(2);
  // Cheaper, but over two limits: it is said, and it stands behind the market that crosses none.
  expect(loan.alternatives![1]).toMatchObject({ overLimits: ['It would fill the pool to 90%. Above 80% the rate climbs steeply.', 'You would owe 44% of everything lent out there.'] }); expect(loan.alternatives![0]).not.toHaveProperty('overLimits');
});

test('better rates moves only the part of a loan that a supply cap leaves room for', async () => {
  // Room for 10 of the 50 WETH: a fifth of the loan at the same health factor.
  const search = answers(t => [offer(t, { market: 'part', label: 'Part', borrowApr: 0.03, supplyRoom: { free: 10, cap: 900 } }), offer(t, { market: 'full', borrowApr: 0.01, supplyRoom: { free: 0.00001, cap: 900 } }), offer(t, { market: 'unread', label: 'Unread cap', borrowApr: 0.05, supplyRoom: null })]);
  const [loan] = (await betterRates(loansOf(wallet([position('one')])), {}, search)).loans;
  expect(loan.leftOut).toMatchObject({ noRoomUnderTheSupplyCap: 1 });
  expect(loan.alternatives).toMatchObject([{ market: 'Unread cap', supplyCapNotKnown: true, enoughToBorrowForWholeLoan: true },
    { market: 'Part', limitedBySupplyCap: true, enoughToBorrowForWholeLoan: false, cheaperForUpToUsd: 8_000, collateralToMove: { coin: 'WETH', amount: 10 }, borrowAprPercent: 3, gainPerYearUsd: 400, healthFactorThere: 2, healthFactorOfTheRest: 2 }]);
});

test('better rates compares at most four loans at once, each on its own network, and any other by its id', async () => {
  const reading = loansOf(wallet([1, 2, 3, 4, 5].map(n => position('x'.repeat(n), n * 10_000)))), search = answers(t => [offer(t)]);
  const many = await betterRates(reading, {}, search), asked = search.mock.calls[0][0];
  expect(asked).toHaveLength(4); expect(asked.every(t => t.ownNetworkOnly)).toBe(true);
  expect(many.loans.map(l => l.borrowedUsd)).toEqual([50_000, 40_000, 30_000, 20_000]);
  expect(many.loansNotCompared).toEqual([{ loanId: 'Ethereum:x', network: 'Ethereum', protocol: 'Morpho', borrowedCoin: 'USDC', borrowedUsd: 10_000 }]);
  const one = await betterRates(reading, { loan: 'Ethereum:x' }, search);
  expect(search.mock.calls[1][0]).toHaveLength(1); expect(search.mock.calls[1][0][0].ownNetworkOnly).toBeUndefined(); expect(one.loans[0].loanId).toBe('Ethereum:x');
  await expect(betterRates(reading, { loan: 'Ethereum:other' }, search)).rejects.toThrow('no loan with this loan id');
});

test('better rates never turns an unknown into a number', async () => {
  const plain = position('one'), [weth, usdc] = plain.assets, search = answers(t => [offer(t)]);
  const unread = await betterRates(loansOf(wallet([{ ...plain, assets: [weth, { ...usdc, borrowRate: undefined }] }])), {}, search);
  expect(unread.loans[0]).toMatchObject({ borrowAprPercent: null, paidPerYearUsd: null, result: expect.stringContaining('not compared') }); expect(search).not.toHaveBeenCalled();
  const noInterest = await betterRates(loansOf(wallet([{ ...plain, assets: [{ ...weth, supplyRate: undefined }, usdc] }])), {}, search);
  expect(noInterest.loans[0].alternatives![0].gainPerYearUsd).toBeNull();
  // With a second collateral coin only the loan itself is counted, and the answer says that it is not the whole picture.
  const mixed = await betterRates(loansOf(wallet([{ ...plain, assets: [weth, asset('wstETH', { supplied: 1, priceUsd: 2_500, collateral: true, liquidationThreshold: 0.8 }), usdc] }])), {}, search);
  expect(mixed.loans[0]).toMatchObject({ collateralCoin: 'WETH', alsoSupplied: ['wstETH'], comparedByLargestCollateralOnly: true, alternatives: [{ gainPerYearUsd: 1_200 }] });
  expect(mixed.loans[0].alternatives![0]).not.toHaveProperty('healthFactorThere');
  const none = await betterRates(loansOf(wallet([])), {}, search); expect(none).toMatchObject({ loansFound: 0, loans: [], ratesCheckedAt: null });
});

test('a step is tested on the largest loan, or on the one that is named', () => {
  const { highBelow, watchBelow } = riskLevelBands.standard;
  const reading = loansOf(wallet([position('one', 20_000), position('three')])), result = tryStep(reading, { step: 'borrow', amountUsd: 30_000 });
  expect(result).toMatchObject({ possible: true, loan: { loanId: 'Ethereum:three', borrowedUsd: 40_000, healthFactor: 2 }, chosen: expect.stringContaining('largest'), testedFallPercent: 20, otherLoans: [{ loanId: 'Ethereum:one' }],
    // 80,000 ÷ 70,000 after the step, and 100,000 × 80% ÷ the limit − 40,000 fits.
    ifYouDont: { healthFactor: 2, riskLabel: 'Lower risk', forcedSale: false }, ifYouDo: { riskLabel: 8 / 7 < highBelow ? 'High risk' : 'Watch closely', forcedSale: true }, lowerRisk: { startsAtHealthFactor: watchBelow, mostAmountToStayThereUsd: expect.closeTo(80_000 / watchBelow - 40_000, 2) } });
  const done = result as unknown as { ifYouDo: { healthFactor: number }; summary: string }; expect(done.ifYouDo.healthFactor).toBeCloseTo(8 / 7, 9); expect(done.summary).toContain('a 20% fall would lead to a forced sale');
  expect(tryStep(reading, { step: 'repay', amountUsd: 5_000, loan: 'Ethereum:one', fallPercent: 50 })).toMatchObject({ loan: { loanId: 'Ethereum:one' }, testedFallPercent: 50, lowerRisk: { leastAmountToReachItUsd: 0 } });
  const refused = tryStep(reading, { step: 'borrow', amountUsd: 60_000 }); expect(refused).toMatchObject({ possible: false, whyNot: expect.stringContaining('refuse') }); expect(refused).not.toHaveProperty('ifYouDo');
  expect(() => tryStep(reading, { step: 'borrow', amountUsd: 1, loan: 'Ethereum:other' })).toThrow('no loan with this loan id');
  expect(() => tryStep(loansOf(wallet([position('one', 1, { healthFactor: null })])), { step: 'add', amountUsd: 1, loan: loanId('Ethereum', { id: 'one' }) })).toThrow('distance to a forced sale is not known');
});

test('missing networks are said with the loans, and read again soon', () => {
  const partly = wallet([], { networks: [{ chain: 'Base', status: 'error' }] as never, protocols: [{ id: 'fluid', name: 'Fluid', chain: 'Base' as ChainName, coverage: '', status: 'error', positions: [] }] }), reading = loansOf(partly);
  expect(reading).toMatchObject({ failed: true, warning: expect.stringMatching(/^Base could not be read\..*Loans can be missing/) }); expect(reading.warning).not.toContain('Fluid');
  expect(() => tryStep(reading, { step: 'add', amountUsd: 1 })).toThrow(/found no loan.*Base could not be read/);
  expect(loansOf(wallet([position('one')]))).toMatchObject({ failed: false, warning: null });
  // A coin without a price is said, but reading again would not help.
  expect(loansOf(wallet([position('one', 40_000, { suppliedUsd: null })]))).toMatchObject({ failed: false, warning: expect.stringContaining('no known value') });
});

test('a reading is shared and kept for five minutes, a partly failed one for half a minute', async () => {
  let now = 0; const kept = recentReadings<{ failed: boolean; n: number }>(() => now), read = vi.fn(async () => ({ failed: false, n: 1 }));
  const both = await Promise.all([kept.get(address, read), kept.get(address, read)]); expect(both[0]).toBe(both[1]); expect(read).toHaveBeenCalledTimes(1);
  now = 299_000; await kept.get(address, read); expect(read).toHaveBeenCalledTimes(1);
  now = 301_000; await kept.get(address, read); expect(read).toHaveBeenCalledTimes(2);
  await kept.keep(address, Promise.resolve({ failed: true, n: 2 })); expect((await kept.get(address, read)).n).toBe(2);
  now += 31_000; expect((await kept.get(address, read)).n).toBe(1);
  // A failure is not kept.
  const other = `0x${'1'.repeat(40)}` as const; await expect(kept.get(other, async () => { throw Error('down'); })).rejects.toThrow('down'); expect((await kept.get(other, read)).n).toBe(1);
});

test('a coin is found by the names people use, and never guessed', () => {
  expect(['USDC', 'usdc', ' susde ', 'ETH', 'weth', contract('sUSDe').toUpperCase().replace('0X', '0x')].map(name => findCoin(name))).toEqual(['USDC', 'USDC', 'sUSDe', 'WETH', 'WETH', 'sUSDe']);
  expect(() => findCoin('nothing-like-this')).toThrow('doesn’t know a coin called nothing-like-this');
  expect(() => findCoin(`0x${'1'.repeat(40)}`)).toThrow('contract address');
  const pt = (n: number, month: string) => ({ id: `pt-${n}`, symbol: `PT-sUSDe-1${month}2027`, network: 'ethereum' as const, address: `0x${String(n).repeat(40)}`, expiry: '2027-02-01T00:00:00Z' }) as never;
  expect(findCoin('pt-susde-1FEB2027', [pt(1, 'FEB'), pt(2, 'MAY')])).toBe('pt-1'); expect(findCoin('PT-sUSDe', [pt(1, 'FEB')])).toBe('pt-1');
  expect(() => findCoin('PT-sUSDe', [pt(1, 'FEB'), pt(2, 'MAY')])).toThrow(/Several Pendle coins fit.*PT-sUSDe-1FEB2027.*PT-sUSDe-1MAY2027/);
});

const coin = (id: string) => ({ address: contract(id), name: id, category: 'Stablecoin' as const });
const market = (label: string, change: Partial<DiscoveryMarket> = {}): DiscoveryMarket => ({ targetId: 't', protocol: 'Morpho', network: 'ethereum', market: label, label, supplyApr: 0.04, borrowApr: 0.05, lltv: 0.9, block: '1', url: 'https://app.morpho.org/', note: '',
  supplyAsset: coin('sUSDe'), borrowAsset: coin('USDC'), totalSupplyApr: 0.04, liquidityUsd: 500_000, liquidity: { amount: 500_000, symbol: 'USDC', token: contract('USDC'), note: '' }, loanRate: pool(change.borrowApr ?? 0.05), ...change });
const found = (markets: DiscoveryMarket[]) => vi.fn(async (query: DiscoveryResult['query']): Promise<DiscoveryResult> => ({ query, checkedAt: updatedAt, markets, messages: ['private message'], coverage: [{ protocol: 'Fluid', network: 'base', status: 'partial', message: 'private provider error' }] }));

test('where to borrow: the cheapest first, without markets that have too little', async () => {
  const mode = (id: number, lltv: number) => ({ id, label: `Mode ${id}`, ltv: lltv - 0.02, lltv });
  const search = found([market('dear', { borrowApr: 0.07 }), market('cheap'), market('empty', { borrowApr: 0.01, liquidityUsd: 9_000 }), market('unknown', { borrowApr: 0.06, liquidityUsd: null }), market('lend', { borrowAsset: null, borrowApr: null }),
    market('aave', { protocol: 'Aave v3', borrowApr: 0.055, liquidityUsd: 40_000, borrowingModes: [mode(1, 0.8), mode(2, 0.93)] })]);
  const all = await findMarkets({ supply: 'susde', borrow: 'usdc' }, { search });
  expect(search).toHaveBeenCalledWith({ supply: 'sUSDe', borrow: 'USDC' }, {});
  expect(all).toMatchObject({ question: 'Where to borrow USDC against sUSDe', networks: 'all networks DeFiMon reads', matches: 4, leftOutAsTooSmall: 1, notFullySearched: ['Fluid · Base'] });
  expect((all.markets as { market: string; borrowAprPercent?: number; availableToBorrowUsd?: number }[]).map(m => [m.market, m.borrowAprPercent, m.availableToBorrowUsd])).toEqual([['cheap', 5, 500_000], ['aave', 5.5, 40_000], ['unknown', 6, null], ['dear', 7, 500_000]]);
  expect(all.markets[1]).toMatchObject({ needsBorrowingMode: 'Mode 2', liquidationLimitPercent: 93 });
  expect(JSON.stringify(all)).not.toContain('private');
  // Someone who wants $100,000 has no use for a market with 40,000. One with an unknown amount stays, but last: its rate with the loan is unknown too.
  expect((await findMarkets({ supply: 'sUSDe', borrow: 'USDC', amountUsd: 100_000, network: 'ethereum', limit: 3 }, { search }))).toMatchObject({ matches: 3, networks: 'Ethereum', markets: [{ market: 'cheap' }, { market: 'dear' }, { market: 'unknown', borrowAprPercent: null }] });
  expect(search).toHaveBeenLastCalledWith({ supply: 'sUSDe', borrow: 'USDC' }, { networks: ['ethereum'] });
  await expect(findMarkets({ supply: 'USDC', borrow: 'usdc' }, { search })).rejects.toThrow('are the same');
});

test('where to borrow with an amount: the rate holds the loan, and an unknown one is said last', async () => {
  const search = found([market('small pool', { borrowApr: 0.03, loanRate: { ...pool(0.03, 1_000_000), borrowed: 850_000 } }), market('large pool'), market('unread', { borrowApr: 0.01, loanRate: null }), market('no price', { borrowApr: 0.02, liquidityUsd: null })]);
  const row = (m: object) => { const { market, borrowAprPercent, borrowAprBeforeLoanPercent } = m as Record<string, unknown>; return [market, borrowAprPercent, borrowAprBeforeLoanPercent]; };
  const result = await findMarkets({ supply: 'sUSDe', borrow: 'USDC', amountUsd: 100_000 }, { search });
  // 100,000 more takes the small pool from 85% to 95%, halfway from 3% to 90%.
  expect(result.markets.map(row)).toEqual([['large pool', 5, 5], ['small pool', 46.5, 3], ['unread', null, 1], ['no price', null, 2]]); expect(result.note).toContain('not known');
  const before = await findMarkets({ supply: 'sUSDe', borrow: 'USDC' }, { search }); expect(before.markets.map(row)[0]).toEqual(['unread', 1, undefined]); expect(before.note).toContain('pass it as amountUsd');
});

test('where to lend: the highest rate first, without small vaults', async () => {
  const lend = (label: string, apr: number, change: Partial<DiscoveryMarket> = {}) => market(label, { supplyAsset: coin('USDC'), borrowAsset: null, borrowApr: null, totalSupplyApr: apr, ...change });
  const search = found([lend('steady', 0.04), lend('best', 0.09, { liquidityUsd: null, vaultUsd: 2_000_000 }), lend('tiny', 0.5, { liquidityUsd: null, vaultUsd: 900 }), market('a loan')]);
  const result = await findMarkets({ supply: 'USDC' }, { search });
  expect(search).toHaveBeenCalledWith({ supply: 'USDC', borrow: null }, { depositsOnly: true });
  expect(result.markets.map(m => [m.market, m.supplyAprPercent])).toEqual([['best', 9], ['steady', 4]]);
  expect(result.markets[0]).toMatchObject({ availableToTakeOutUsd: null, vaultHoldsUsd: 2_000_000 }); expect(result.markets[0]).not.toHaveProperty('borrowAprPercent'); expect(result.leftOutAsTooSmall).toBe(1);
});

test('the narrower searches read less, and the page’s own search is unchanged', () => {
  const query = { supply: 'USDC', borrow: null };
  expect(discoveryTargets(query, 'ethereum').map(t => [t.id, t.largestOnly])).toEqual([['discovery-loans', undefined], ['discovery-deposits', undefined]]);
  expect(discoveryTargets(query, 'ethereum', [], { depositsOnly: true })).toMatchObject([{ id: 'discovery-deposits', largestOnly: true, anyBorrow: false }]);
  expect(discoveryTargets(query, 'ethereum', [], { networks: ['base'] })).toEqual([]);
  const target = { id: 'loan', network: 'ethereum' as const, supplied: contract('WETH'), borrowed: contract('USDC') };
  expect(expandTargets([target], 'base')).toHaveLength(1); expect(expandTargets([{ ...target, ownNetworkOnly: true }], 'base')).toEqual([]); expect(expandTargets([{ ...target, ownNetworkOnly: true }], 'ethereum')).toHaveLength(1);
});

test('only the vaults that hold the most are read, and an unread or empty one is no vault', async () => {
  const vaults = [1, 2, 3, 4, 5].map(n => `0x${String(n).repeat(40)}` as const), held = [5n, 50n, 0n, null, 20n];
  const client = { multicall: async ({ contracts }: { contracts: unknown[] }) => contracts.map((_, i) => held[i] === null ? { status: 'failure' } : { status: 'success', result: held[i] }) } as unknown as ChainClient;
  expect([...await largestVaults(client, 1n, vaults, 2)]).toEqual([[vaults[1], 50n], [vaults[4], 20n]]); expect((await largestVaults(client, 1n, [])).size).toBe(0);
});

test('the limits of the market search are checked', () => {
  const base = { cookbook: { minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 }, testCases: { minimumPositions: 3 } };
  expect(parseAppConfig(base).marketSearch).toEqual(defaultMarketSearch);
  const own = { largestVaults: 5, minimumVaultUsd: 0, minimumAvailableUsd: 1, reuseMinutes: 0, minimumPartialMoveUsd: 5 }; expect(parseAppConfig({ ...base, marketSearch: own }).marketSearch).toEqual(own);
  for (const bad of [{ largestVaults: 0 }, { largestVaults: 1.5 }, { minimumVaultUsd: -1 }, { minimumAvailableUsd: '5' }, { reuseMinutes: -1 }, { reuseMinutes: 61 }, { reuseMinutes: '5' }, { minimumPartialMoveUsd: -1 }]) expect(() => parseAppConfig({ ...base, marketSearch: { ...own, ...bad } })).toThrow('marketSearch');
});
