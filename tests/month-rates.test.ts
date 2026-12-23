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
