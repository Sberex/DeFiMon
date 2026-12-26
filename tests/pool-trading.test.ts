import { expect, it } from 'vitest';
import { createFluidTrading, type SharePool } from '../server/fluid-trading';
import { readPools, withPools } from '../server/position-pools';
import type { ChainClient } from '../server/rpc';
import { positionDetails } from '../server/chatgpt/positions';
import { positionMonthlyInterest } from '../src/monthly-interest';
import { tradingIncome, tradingTotal, type SharesInVault } from '../src/pool-trading';
import { positionMonth, positionMonthApr } from '../src/month-figure';
import type { Asset, IntrinsicRate, Position } from '../src/types';
// Fluid loans in shares of a trading pool: what the trades brought, on a line of its own (Manifest rules 42, 43 and 47).
const A = `0x${'a'.repeat(40)}` as const, B = `0x${'b'.repeat(40)}` as const, VAULT = `0x${'c'.repeat(40)}` as const, POOL = `0x${'d'.repeat(40)}` as const, E6 = 1_000_000n, E12 = 10n ** 12n;
const asset = (address: string, more: Partial<Asset>): Asset => ({ symbol: address === A ? 'AAA' : 'BBB', address, supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: 0.05, note: '' }, borrowRate: { apr: 0.04, note: '' }, ...more });
const loan = (more: Partial<Position> = {}): Position => ({ id: 'fluid-nft-7', label: 'Vault 1', suppliedUsd: 2_000, debtUsd: 1_000, healthFactor: 1.5, risk: 'lower', notes: [], assets: [asset(A, { supplied: 1_200, borrowed: 400, collateral: true }), asset(B, { supplied: 800, borrowed: 600, collateral: true })], ...more });
const month = (a: [number, number], b: [number, number], interest: [number, number], vaultApr: number | null = 0): SharesInVault => ({ days: 30, vaultApr, coins: [{ address: A, then: a[0], now: a[1], interest: interest[0] }, { address: B, then: b[0], now: b[1], interest: interest[1] }] });

it('collateral: the growth of a share against keeping its coins, without the interest that is in the rate already', () => {
  // 2.000 became 2.012: 0.006 of it is interest, so trades brought 0.3% in 30 days.
  const [side] = tradingIncome(loan({ poolShares: { collateral: month([1, 1.5], [1, 0.512], [0.004, 0.002]) } }));
  expect(side).toMatchObject({ side: 'collateral', days: 30 }); expect(side!.apr).toBeCloseTo(0.003 * 365 / 30, 9); expect(side!.monthlyUsd).toBeCloseTo(2_000 * 0.0365 / 12, 6);
});
it('loan: a debt that grew by less than its interest was partly paid by the trades', () => {
  const total = tradingTotal(loan({ poolShares: { loan: month([1, 1.4], [1, 0.606], [0.005, 0.005]) } }));
  if (!total || total === 'unknown') throw Error('not read');
  expect(total.sides[0]!.apr).toBeCloseTo(0.002 * 365 / 30, 9); expect(total.monthlyUsd).toBeCloseTo(1_000 * total.sides[0]!.apr / 12, 6);
});
it('a coin whose price moved is no income: the pool that sold it on the way up lost', () => {
  const rising = loan({ assets: [asset(A, { supplied: 100, priceUsd: 2, collateral: true }), asset(B, { supplied: 200, collateral: true })], poolShares: { collateral: month([1, 0.7], [1, 1.45], [0, 0]) } });
  expect(tradingIncome(rising)[0]!.apr).toBeCloseTo((0.7 * 2 + 1.45 - 3) / 3 * 365 / 30, 9); expect(tradingIncome(rising)[0]!.monthlyUsd).toBeLessThan(0);
});
it('one side that can’t be read makes the whole figure Not known, and a loan without pool shares has none', () => {
  const good = month([1, 1], [1, 1.01], [0, 0]);
  expect(tradingTotal(loan({ poolShares: { collateral: good, loan: null } }))).toBe('unknown'); expect(tradingTotal(loan())).toBeNull();
  expect(tradingTotal(loan({ poolShares: { collateral: good }, assets: loan().assets.map(a => ({ ...a, priceUsd: null })) }))).toBe('unknown');
  expect(positionDetails(loan({ poolShares: { collateral: good, loan: null } }))).toMatchObject({ poolTradingIncome: null }); expect(positionDetails(loan())).not.toHaveProperty('poolTradingIncome');
  expect(positionDetails(loan({ poolShares: { collateral: good } })).poolTradingIncome).toMatchObject({ measuredOverDays: 30 });
});

it('the rate of the last 30 days goes by the coins a share stood for in those days, and today’s figures stay without the trades', () => {
  // The pool sold half of a savings coin that grew by 1% in these 30 days. Who takes today's coins alone counts too little growth.
  const saving: IntrinsicRate = { apr: 0.01 * 365 / 30, note: '', source: { chain: 'Ethereum', oracle: '' } }, shares = month([1, 0.5], [0, 0.5], [0, 0.0], -0.01);
  const p = loan({ assets: [asset(A, { supplied: 1_000, collateral: true, intrinsicSupplyRate: saving }), asset(B, { supplied: 1_000, borrowed: 1_000, borrowRate30d: 0.06, collateral: true })], poolShares: { collateral: shares } });
  expect(positionMonth(p)!.yearUsd).toBeCloseTo(2_000 * (0.01 * 365 / 30 - 0.01) - 1_000 * 0.06, 6); expect(tradingTotal(p)).toMatchObject({ monthlyUsd: 0 });
  expect(positionMonthlyInterest(p).nplUsd).toBeCloseTo(positionMonthlyInterest({ ...p, poolShares: undefined }).nplUsd!, 9);
  // The debt of a pair: its growth is the interest less what the trades paid.
  const debt = { ...p, assets: p.assets.map(a => ({ ...a, intrinsicSupplyRate: undefined, supplyRate30d: 0.05, supplyRate: { apr: 0.05, note: '' } })), poolShares: { loan: month([1, 1.5], [1, 0.51], [0.01, 0.01], 0.02) } };
  expect(positionMonthApr(debt)).toBeCloseTo((2_000 * 0.05 - 1_000 * (0.005 * 365 / 30 + 0.02)) / 1_000, 9);
  for (const poolShares of [{ collateral: null }, { collateral: { ...shares, vaultApr: null } }]) expect(positionMonth({ ...p, poolShares })).toBeNull();
});

const token = (supply: bigint, borrow: bigint) => ({ supplyExchangePrice: supply, borrowExchangePrice: borrow });
/** Each block has its own coins in a share, and its own counters. */
const chain = (coins: Record<string, [bigint, bigint]>, index: Record<string, bigint>, more: object = {}) => ({
  simulateContract: async ({ blockNumber }: { blockNumber: bigint }) => { const [a, b] = coins[String(blockNumber)]!; return { result: { token0PerSupplyShare: a, token1PerSupplyShare: b, token0PerBorrowShare: a, token1PerBorrowShare: b } }; },
  readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => {
    const now = index[String(blockNumber)]!, rows = { liquidityTokenData0: token(now, now), liquidityTokenData1: token(now, now) }, yes = { modeWithInterest: true }, no = { modeWithInterest: false };
    if (functionName === 'getUserSupplyData') return { ...rows, liquidityUserSupplyDataToken0: yes, liquidityUserSupplyDataToken1: no };
    if (functionName === 'getUserBorrowData') return { ...rows, liquidityUserBorrowDataToken0: yes, liquidityUserBorrowDataToken1: yes };
    throw Error(functionName);
  }, ...more,
}) as unknown as ChainClient;
const moments = (client: ChainClient, days = 30) => async () => ({ client, start: { number: 1n, timestamp: 0n }, end: { number: 2n, timestamp: BigInt(days * 86_400) } }) as never;
const share: SharePool = { side: 'collateral', pool: POOL, vault: VAULT, coins: [A, B] };
it('reads one share at two blocks, and the interest only of coins that earn it', async () => {
  const client = chain({ 1: [E6, 10n ** 18n], 2: [E6 * 2n, 10n ** 17n] }, { 1: E12, 2: E12 * 101n / 100n }), read = createFluidTrading(moments(client), Date.now, async (_, coin) => coin === A ? 6 : 18);
  const collateral = await read('arbitrum', share); expect(collateral).toMatchObject({ days: 30, coins: [{ address: A, then: 1, now: 2 }, { address: B, then: 1, now: 0.1, interest: 0 }] }); expect(collateral!.coins[0]!.interest).toBeCloseTo(0.01, 9);
  expect((await read('arbitrum', { ...share, side: 'loan' }))!.coins.map(c => Number(c.interest.toFixed(6)))).toEqual([0.01, 0.01]);
});
it('a pool that is too young, or that the reader could not work out, is Not known', async () => {
  const units = async () => 6, index = { 1: E12, 2: E12 };
  expect(await createFluidTrading(moments(chain({ 1: [0n, 0n], 2: [E6, E6] }, index)), Date.now, units)('arbitrum', share)).toBeNull();
  expect(await createFluidTrading(moments(chain({ 1: [E6, E6], 2: [E6, E6] }, index), 1), Date.now, units)('arbitrum', share)).toBeNull();
  expect(await createFluidTrading(async () => { throw Error('no old blocks'); }, Date.now, units)('arbitrum', share)).toBeNull();
});
it('a wallet check asks only for the sides that are counted in shares', async () => {
  const vault = (col: boolean, debt: boolean) => [{}, { vault: VAULT, isSmartCol: col, isSmartDebt: debt, constantVariables: { supply: POOL, borrow: B, supplyToken: { token0: A, token1: B }, borrowToken: { token0: B, token1: A } }, exchangePricesAndRates: { borrowRateVault: 0n }, configs: { borrowRateMagnifier: 10_000 } }];
  const ask = async (col: boolean, debt: boolean, known = true) => {
    const asked: SharePool[] = [], p = { id: 'fluid', name: 'Fluid', chain: 'Ethereum' as const, status: 'ok' as const, coverage: '', positions: [loan()] };
    const client = { readContract: async ({ functionName }: { functionName: string }) => { if (functionName === 'positionByNftId') return vault(col, debt); throw Error(functionName); } } as unknown as ChainClient;
    const facts = await readPools(client, 'ethereum', 1n, [p], async () => 0.01, async (_, s) => { asked.push(s); return known ? month([1, 1], [1, 1], [0, 0]) : null; });
    return { asked, shares: withPools(p, facts).positions[0]!.poolShares };
  };
  expect(await ask(true, false)).toMatchObject({ asked: [{ side: 'collateral', pool: POOL, coins: [A, B] }], shares: { collateral: { days: 30, vaultApr: 0.01 } } });
  const both = await ask(true, true, false); expect(both.asked.map(s => s.side)).toEqual(['collateral', 'loan']); expect(both.shares).toEqual({ collateral: null, loan: null });
  expect(await ask(false, false)).toEqual({ asked: [], shares: undefined });
});
