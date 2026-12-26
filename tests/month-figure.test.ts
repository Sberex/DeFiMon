import { expect, it } from 'vitest';
import { portfolioMonth, positionMonth, positionMonthApr, supplyMonth } from '../src/month-figure';
import { inOneForm, simpleYearlyRate } from '../src/simple-rate';
import type { Asset, IntrinsicRate, Position, ProtocolResult, WalletBalances } from '../src/types';
// Manifest rules 95 and 96: one form of rate, and what the last 30 days paid beside today's rates.
const asset = (more: Partial<Asset>): Asset => ({ symbol: 'X', address: `0x${'a'.repeat(40)}`, supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ...more });
const rate = (apr: number | null) => ({ apr, note: '' }), own = (apr: number, more: Partial<IntrinsicRate> = {}): IntrinsicRate => ({ apr, note: '', source: { chain: 'Ethereum', oracle: '' }, ...more });
const position = (suppliedUsd: number, debtUsd: number, assets: Asset[], more: Partial<Position> = {}): Position => ({ id: 'p', label: 'p', suppliedUsd, debtUsd, healthFactor: null, risk: 'lower', notes: [], assets, ...more });

it('turns a yearly rate with compounding into what one month pays, times the months of a year', () => {
  expect(simpleYearlyRate(0)).toBe(0); expect(simpleYearlyRate(0.1534)).toBeCloseTo(0.1436, 4);
  // One month at the simple rate, compounded over a year, is the rate that was named.
  expect((1 + simpleYearlyRate(0.1534) * 30 / 365) ** (365 / 30)).toBeCloseTo(1.1534, 9);
});
it('brings the PT rate of an older snapshot into the same form once', () => {
  const old = asset({ supplied: 1, supplyRate: { ...rate(0.1534), pendlePt: { network: 'ethereum', marketAddress: null, expiry: null, updatedAt: null } } }), now = inOneForm(old);
  expect(now.supplyRate).toMatchObject({ apr: simpleYearlyRate(0.1534), impliedApy: 0.1534 }); expect(inOneForm(now)).toBe(now);
  const plain = asset({ supplied: 1, supplyRate: rate(0.1534) }); expect(inOneForm(plain)).toBe(plain);
});
it('takes every rate of a loan from the same 30 days', () => {
  // The example of the specification: weETH that grew by 2.72%, and a WETH loan that costs 1.91% today and cost 2.17%.
  const weeth = asset({ supplied: 232.9, collateral: true, supplyRate: rate(0), supplyRate30d: 0, intrinsicSupplyRate: own(0.0272) }), weth = asset({ borrowed: 214.8, borrowRate: rate(0.0191), borrowRate30d: 0.0217 });
  expect(positionMonthApr(position(232.9, 214.8, [weeth, weth]))).toBeCloseTo((232.9 * 0.0272 - 214.8 * 0.0217) / 18.1, 9);
  // One rate that is not known, and the whole figure is not known: today's rate never takes its place.
  expect(positionMonth(position(232.9, 214.8, [weeth, { ...weth, borrowRate30d: null }]))).toBeNull(); expect(positionMonth(position(232.9, 214.8, [weeth, asset({ borrowed: 214.8, borrowRate: rate(0.0191) })]))).toBeNull();
});
it('knows which supply rates belong to the last 30 days', () => {
  expect(supplyMonth(asset({ supplied: 1, supplyRate: rate(0.05), supplyRate30d: 0.03 }))).toBe(0.03); expect(supplyMonth(asset({ supplied: 1, supplyRate: rate(0.05) }))).toBeNull();
  // Collateral that is not lent out earns only what the coin earns itself.
  expect(supplyMonth(asset({ supplied: 1, collateral: true, supplyRate: rate(0), intrinsicSupplyRate: own(0.04) }))).toBe(0.04);
  // Lido publishes seven days. Its 30 days are read apart, and today's figure is no replacement.
  expect(supplyMonth(asset({ supplied: 1, supplyRate: rate(0), intrinsicSupplyRate: own(0.026, { apr30d: 0.028 }) }))).toBe(0.028); expect(supplyMonth(asset({ supplied: 1, supplyRate: rate(0), intrinsicSupplyRate: own(0.026, { apr30d: null }) }))).toBeNull();
  const pendlePt = { network: 'ethereum', marketAddress: null, expiry: 1, updatedAt: null } as const; expect(supplyMonth(asset({ supplied: 1, supplyRate: { ...rate(0.1), pendlePt } }))).toBeNull(); expect(supplyMonth(asset({ supplied: 1, supplyRate: { ...rate(0), pendlePt } }))).toBe(0);
  // The counter of a failed market grows on paper. Nobody pays it.
  const failed = asset({ supplied: 1, supplyRate: rate(0), supplyRate30d: 8 }); expect(positionMonth(position(1, 0, [failed], { covered: { part: 0.1, claim: 10, symbol: 'X', paperApr: 8 } }))).toEqual({ netUsd: 1, yearUsd: 0 });
});
it('names the part of a wallet that its figure stands for', () => {
  const known = position(100, 0, [asset({ supplied: 100, supplyRate: rate(0.05), supplyRate30d: 0.04, merklSupplyRate: { apr: 0.02, note: '', components: [] } })]), unknown = position(50, 0, [asset({ supplied: 50, supplyRate: rate(0.05), supplyRate30d: null })]);
  const protocol: ProtocolResult = { id: 'aave-v3', name: '', status: 'ok', coverage: '', positions: [known, unknown] };
  const wallet = { chain: 'Ethereum', status: 'ok', pricedValueUsd: 50, unpricedCount: 0, coverage: '', tokens: [{ address: '0x1', symbol: 'sUSDS', category: 'Savings stablecoin', balance: 40, valueUsd: 40, priceUsd: 1, interestBearing: true, intrinsicSupplyRate: own(0.1) }, { address: '0x2', symbol: 'ETH', category: 'Other', balance: 10, valueUsd: 10, priceUsd: 1 }] } as unknown as WalletBalances;
  const month = portfolioMonth({ protocols: [protocol], wallets: [wallet] }, 200); expect(month.apr).toBeCloseTo((4 + 4) / 150, 9); expect(month.known).toBe(0.75); expect(month.rewards).toBe(true);
  // Too little of it is known to speak for the wallet.
  expect(portfolioMonth({ protocols: [{ ...protocol, positions: [unknown] }], wallets: [] }, 50)).toEqual({ apr: null, known: 0, rewards: false }); expect(portfolioMonth({ protocols: [], wallets: [] }, null).apr).toBeNull();
});
