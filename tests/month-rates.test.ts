import { describe, expect, it, vi } from 'vitest';
import { averageRate, createMonthRates, type DebtCounter } from '../server/month-rates.js';
import type { ChainClient } from '../server/rpc.js';
// Manifest rule 39: what a loan's market charged over the last 30 days, from two readings of its own debt counter.
const DAY = 86_400, NOW = 1_800_000_000, A = `0x${'a'.repeat(40)}` as const, ID = `0x${'1'.repeat(64)}` as const;
const node = (answers: Record<string, [then: unknown, now: unknown]>) => { const readContract = vi.fn(async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => { const found = answers[functionName]; if (!found) throw new Error('no old blocks'); return found[blockNumber === 1n ? 0 : 1]; }); return { client: { readContract } as unknown as ChainClient, readContract }; };
const at = (client: ChainClient) => ({ client, chainName: 'Ethereum', start: { number: 1n, timestamp: BigInt(NOW - 30 * DAY) }, end: { number: 2n, timestamp: BigInt(NOW) } }) as never;
const grown = (rate: number, days = 30) => BigInt(Math.round(1e15 * Math.exp(rate * days / 365))) * 10n ** 12n;
const aave: DebtCounter = { kind: 'aave', pool: A, token: A };

describe('the 30-day average of a loan rate', () => {
  it('is the growth of the counter over the time between the two readings', async () => {
    const { client } = node({ getReserveNormalizedVariableDebt: [grown(0), grown(0.05)] });
    expect(await createMonthRates(async () => at(client))('ethereum', aave)).toBeCloseTo(0.05, 6);
  });
  it('measures from the last move of a counter that only moves when a market is used', async () => {
    const market = (debt: bigint, last: number) => [0n, 0n, debt, 10n ** 21n, BigInt(last), 0n], { client } = node({ market: [market(10n ** 15n, NOW - 32 * DAY), market(grown(0.08, 31) / 10n ** 12n, NOW - DAY)] });
    expect(await createMonthRates(async () => at(client))('ethereum', { kind: 'morpho', core: A, id: ID })).toBeCloseTo(0.08, 5);
  });
  it('is not known for a market without a loan 30 days ago', async () => {
    const { client } = node({ market: [[0n, 0n, 0n, 0n, 0n, 0n], [0n, 0n, 10n ** 15n, 10n ** 21n, BigInt(NOW), 0n]] });
    expect(await createMonthRates(async () => at(client))('base', { kind: 'morpho', core: A, id: ID })).toBeNull();
    expect(averageRate({ value: 1, time: NOW - 5 * DAY }, { value: 1.01, time: NOW })).toBeNull(); expect(averageRate({ value: 2, time: NOW - 30 * DAY }, { value: 1, time: NOW })).toBeNull();
  });
  it('asks a node with old blocks once when the usual one has none, and keeps the answer', async () => {
    const old = node({ getReserveNormalizedVariableDebt: [grown(0), grown(0.03)] }), poor = node({}), snapshot = vi.fn(async (_: string, fallback?: boolean) => at(fallback ? old.client : poor.client)), rates = createMonthRates(snapshot, () => 0);
    expect(await rates('ethereum', aave)).toBeCloseTo(0.03, 6); await rates('ethereum', aave); expect(old.readContract).toHaveBeenCalledTimes(2); expect(snapshot.mock.calls.map(c => c[1])).toEqual([false, true]);
  });
  it('counts what an Aave v4 position pays on top of its hub, without mixing positions up', async () => {
    const { client } = node({ getAssetDrawnIndex: [grown(0), grown(0.04)] }), rates = createMonthRates(async () => at(client)), v4 = (factor: number): DebtCounter => ({ kind: 'aave-v4', hub: A, assetId: 1n, factor });
    expect(await rates('ethereum', v4(1.5))).toBeCloseTo(0.06, 6); expect(await rates('ethereum', v4(1))).toBeCloseTo(0.04, 6);
  });
});

describe('the 30-day growth of staked coins and of Fluid’s collateral', () => {
  it('reads the coin’s own contract, and the counter of the right side', async () => {
    const { client, readContract } = node({ stEthPerToken: [grown(0), grown(0.03)], convertSnBnbToBnb: [grown(0), grown(0.02)], getVaultEntireData: [{ exchangePricesAndRates: { vaultBorrowExchangePrice: grown(0), vaultSupplyExchangePrice: grown(0) } }, { exchangePricesAndRates: { vaultBorrowExchangePrice: grown(0.05), vaultSupplyExchangePrice: grown(0.01) } }] }), rates = createMonthRates(async () => at(client));
    expect(await rates('ethereum', { kind: 'staked-lent', contract: A, read: 'stEthPerToken' })).toBeCloseTo(0.03, 6); expect(readContract.mock.calls[0]![0]).toMatchObject({ address: A, args: [] });
    expect(await rates('bsc', { kind: 'staked-lent', contract: A, read: 'convertSnBnbToBnb' })).toBeCloseTo(0.02, 6);
    expect(await rates('ethereum', { kind: 'fluid-lent', vault: A })).toBeCloseTo(0.01, 6); expect(await rates('ethereum', { kind: 'fluid', vault: A })).toBeCloseTo(0.05, 6);
  });
});

describe('the 30-day average of a place to lend', () => {
  /** Answers a whole request at once, as the shared contract does. */
  const shared = (answers: Record<string, [then: unknown, now: unknown] | 'refused'>) => { const multicall = vi.fn(async ({ contracts, blockNumber }: { contracts: { functionName: string; address: string }[]; blockNumber: bigint }) => contracts.map(c => { const found = answers[c.address] ?? answers[c.functionName]; return !found || found === 'refused' || found[blockNumber === 1n ? 0 : 1] === undefined ? { status: 'failure' } : { status: 'success', result: found[blockNumber === 1n ? 0 : 1] }; })); return { client: { multicall, readContract: vi.fn() } as unknown as ChainClient, multicall }; };
  const at30 = (rate: number) => [grown(0), grown(rate)] as [bigint, bigint], B = `0x${'b'.repeat(40)}` as const;
  it('reads all suggestions of a network in one request for each of the two moments', async () => {
    const market = (assets: bigint, debt: bigint) => [assets, 10n ** 21n, debt, 10n ** 21n, BigInt(NOW), 0n], comet = (supply: bigint, borrow: bigint) => ({ baseSupplyIndex: supply, baseBorrowIndex: borrow, lastAccrualTime: NOW });
    const then = (row: unknown[]) => [...row.slice(0, 4), BigInt(NOW - 30 * DAY), 0n];
    const { client, multicall } = shared({ getReserveNormalizedIncome: at30(.03), previewRemoveByShares: at30(.02), market: [then(market(10n ** 15n, 10n ** 15n)), market(grown(.05) / 10n ** 12n, grown(.06) / 10n ** 12n)], totalsBasic: [{ ...comet(grown(0), grown(0)), lastAccrualTime: NOW - 30 * DAY }, comet(grown(.01), grown(.04))] });
    const rates = createMonthRates(async () => at(client)), found = await rates.many('base', [{ kind: 'aave-lent', pool: A, token: A }, { kind: 'aave-v4-lent', hub: A, assetId: 4n }, { kind: 'morpho-lent', core: A, id: ID }, { kind: 'morpho', core: A, id: ID }, { kind: 'comet-lent', market: A }, { kind: 'comet', market: A }]);
    [.03, .02, .05, .06, .01, .04].forEach((rate, i) => expect(found[i]).toBeCloseTo(rate, 5)); expect(multicall).toHaveBeenCalledTimes(2);
    await rates.many('base', [{ kind: 'comet', market: A }]); expect(multicall).toHaveBeenCalledTimes(2);
  });
  it('shows a vault that lost money below zero, and does not know a younger one', async () => {
    const { client } = shared({ [A]: at30(-.12), [B]: [undefined, grown(0)] });
    const [lost, young] = await createMonthRates(async () => at(client)).many('base', [{ kind: 'shares', vault: A }, { kind: 'shares', vault: B }]);
    expect(lost).toBeCloseTo(-.12, 5); expect(young).toBeNull();
  });
  it('asks a busy provider once more, and only for the request that got no answer at all', async () => {
    const { client, multicall } = shared({ [A]: at30(.03), [B]: 'refused' }), answer = multicall.getMockImplementation()!;
    multicall.mockImplementationOnce(async ({ contracts }) => contracts.map(() => ({ status: 'failure' })));
    expect((await createMonthRates(async () => at(client)).many('base', [{ kind: 'shares', vault: A }]))[0]).toBeCloseTo(.03, 6); expect(multicall).toHaveBeenCalledTimes(3);
    multicall.mockClear(); multicall.mockImplementation(answer);
    const [read, unread] = await createMonthRates(async () => at(client)).many('base', [{ kind: 'shares', vault: A }, { kind: 'shares', vault: B }]);
    expect(read).toBeCloseTo(.03, 6); expect(unread).toBeNull(); expect(multicall).toHaveBeenCalledTimes(2);
  });
  it('asks the node with old blocks when the usual one has none', async () => {
    const old = shared({ convertToAssets: at30(.03) }), poor = shared({ convertToAssets: 'refused' }), snapshot = vi.fn(async (_: string, fallback?: boolean) => at(fallback ? old.client : poor.client)), counter = { kind: 'shares', vault: A } as const;
    expect((await createMonthRates(snapshot).many('ethereum', [counter]))[0]).toBeCloseTo(.03, 6); expect(snapshot.mock.calls.map(c => c[1])).toEqual([false, true]);
    expect(await createMonthRates(snapshot).many('base', [counter])).toEqual([null]);
  });
});
