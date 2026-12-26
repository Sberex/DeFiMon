import { expect, it } from 'vitest';
import { readPools, withPools } from '../server/position-pools';
import type { ChainClient } from '../server/rpc';
import { countPoolLosses, paidByPool, poolLossText } from '../src/pool-loss';
import type { Asset, Position, ProtocolResult } from '../src/types';
// Manifest rule 88 in a shared pool: the lender's own books name what was never paid back.
const A = `0x${'a'.repeat(40)}` as const, WETH = `0x${'d'.repeat(40)}` as const, raw = (coins: number) => BigInt(coins) * 10n ** 6n;
const asset = (more: Partial<Asset>): Asset => ({ symbol: 'WETH', address: WETH, supplied: 0, borrowed: 0, priceUsd: 2000, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ...more });
const position = (assets: Asset[], more: Partial<Position> = {}): Position => ({ id: 'aave-main', label: 'Aave', marketAddress: A, suppliedUsd: assets.reduce((s, a) => s + a.supplied * (a.priceUsd ?? 0), 0), debtUsd: 0, healthFactor: null, risk: 'no-debt', notes: [], assets, ...more });
it('counts in full while the whole deposit can be taken out, and never less than what is left for every coin owed', () => {
  expect(paidByPool(100, 0.3, 100)).toBe(1); expect(paidByPool(100, 0.3, 90)).toBe(0.9); expect(paidByPool(100, 0.3, 10)).toBeCloseTo(0.7);
  // From 99% on it counts as all, and a loss larger than the pool leaves nothing.
  expect(paidByPool(100, 0.009, 0)).toBe(1); expect(paidByPool(100, 1.2, 0)).toBe(0); expect(paidByPool(0, 0.3, 0)).toBe(1);
});
it('takes only the missing part out of net value, and leaves the lender’s health factor its own count', () => {
  const held = position([asset({ supplied: 1000, collateral: true, poolLoss: 0.3, poolFree: 50 }), asset({ symbol: 'USDC', address: A, supplied: 10, priceUsd: 1, poolLoss: 0, poolFree: 0 })]), counted = countPoolLosses(held);
  expect(counted.assets[0]).toMatchObject({ supplied: 700, collateralSupplied: 1000 }); expect(counted.assets[0]!.uncovered).toBeCloseTo(300); expect(counted.suppliedUsd).toBeCloseTo(1_400_010); expect(counted.assets[1]).toBe(held.assets[1]);
  expect(poolLossText(counted.assets[0]!)).toBe('30% of all WETH lent in this pool is lost: those loans were never paid back, and nobody has made up for it yet. The pool has less left than your deposit, so 70% of it is counted.');
  // Unknown stays unknown.
  expect(countPoolLosses(position([asset({ supplied: 10, priceUsd: null, poolLoss: 0.3, poolFree: 0 })], { suppliedUsd: null })).suppliedUsd).toBeNull();
});
it('says it although the deposit counts in full', () => {
  const free = position([asset({ supplied: 10, poolLoss: 0.295, poolFree: 14_729 })]); expect(countPoolLosses(free)).toBe(free);
  expect(poolLossText(free.assets[0]!)).toBe('29.5% of all WETH lent in this pool is lost: those loans were never paid back, and nobody has made up for it yet. You can take your whole deposit out now, so it counts in full. Whoever comes last gets less.');
  for (const quiet of [asset({ supplied: 10, poolLoss: 0.005 }), asset({ supplied: 10, poolLoss: null }), asset({ supplied: 10 }), asset({ borrowed: 10, poolLoss: 0.3 })]) expect(poolLossText(quiet)).toBeNull();
});
const chain = (answers: Record<string, unknown>) => ({ readContract: async ({ functionName }: { functionName: string }) => { if (!(functionName in answers)) throw Error(`no answer for ${functionName}`); return answers[functionName]; } } as unknown as ChainClient);
const read = async (id: string, answers: Record<string, unknown>, assets: Asset[], more: Partial<Position> = {}) => { const p: ProtocolResult = { id, name: id, chain: 'Ethereum', status: 'ok', coverage: '', positions: [position(assets, more)] }; return withPools(p, await readPools(chain(answers), 'ethereum', 1n, [p], async () => 0.01)).positions[0]!; };
const token = { decimals: 6, symbol: 'WETH' };
it('Aave v3: the deficit of the reserve against all deposits. SparkLend’s older version has no such count', async () => {
  const answers = { ...token, getPoolDataProvider: A, getReserveData: [0n, 0n, raw(1000), 0n, raw(600), 0n, 0n, 0n, 0n, 0n, 0n, 0], getVirtualUnderlyingBalance: raw(100), getReserveDeficit: raw(300) };
  const found = await read('aave-v3', answers, [asset({ supplied: 200 })]); expect(found.assets[0]).toMatchObject({ supplied: 140, poolLoss: 0.3, poolFree: 100 }); expect(found.suppliedUsd).toBe(280_000);
  const { getReserveDeficit: _, ...silent } = answers; expect((await read('aave-v3', silent, [asset({ supplied: 200 })])).assets[0]).toMatchObject({ supplied: 200, poolLoss: null });
  expect((await read('spark', { ...answers, getReserveTokensAddresses: [A, A, A], balanceOf: raw(100) }, [asset({ supplied: 200 })], { id: 'spark-main' })).assets[0]).not.toHaveProperty('poolLoss');
});
it('Compound: reserves below zero. Reserves above zero are a cushion', async () => {
  const answers = { ...token, balanceOf: raw(50), totalSupply: raw(1000) };
  expect((await read('compound', { ...answers, getReserves: -raw(100) }, [asset({ supplied: 200 })])).assets[0]).toMatchObject({ supplied: 180, poolLoss: 0.1 });
  expect((await read('compound', { ...answers, getReserves: raw(100) }, [asset({ supplied: 200 })])).assets[0]).toMatchObject({ supplied: 200, poolLoss: 0 });
});
it('Aave v4: the deficit of every hub that holds a part of the deposit', async () => {
  const hub = { liquidity: raw(20), realizedFees: 0n, decimals: 6, addedShares: 0n, swept: 0n, premiumOffsetRay: 0n, drawnShares: 0n, premiumShares: 0n, liquidityFee: 0, drawnIndex: 10n ** 27n, drawnRate: 0n, lastUpdateTimestamp: 0, underlying: WETH, irStrategy: A, reinvestmentController: A, feeReceiver: A, deficitRay: raw(250) * 10n ** 27n };
  const found = await read('aave-v4', { getAsset: hub, getAddedAssets: raw(1000), getAssetDrawnIndex: 10n ** 27n, getAssetDrawnRate: 0n }, [asset({ supplied: 100, v4Reserves: [{ hub: A, assetId: '1', supplied: 100, borrowed: 0 }] })]);
  expect(found.assets[0]).toMatchObject({ supplied: 75, poolLoss: 0.25, poolFree: 20 });
});
