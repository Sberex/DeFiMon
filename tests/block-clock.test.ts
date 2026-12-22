import { describe, expect, it } from 'vitest';
import type { Rpc } from '../server/tx-history/rpc.js';
import { createBlockClock } from '../server/tx-history/scan.js';
// A made-up chain whose block time went from 2 seconds to half a second, as Base and Arbitrum did in their own way.
const START = 1_700_000_000, SWITCH = 10_000_000, LATEST = 60_000_000, DAY = 86_400;
const chain = (first = START) => {
  let calls = 0; const timeOf = (b: number) => b === 0 ? 0 : b <= SWITCH ? first + b * 2 : first + SWITCH * 2 + (b - SWITCH) * 0.5;
  const rpc = { call: async (method: string, params: unknown[]) => { calls++; return method === 'eth_blockNumber' ? `0x${LATEST.toString(16)}` : { timestamp: `0x${Math.floor(timeOf(parseInt(params[0] as string, 16))).toString(16)}` }; } } as unknown as Rpc;
  return { rpc, timeOf, calls: () => calls };
};
describe('the block of a past day', () => {
  it('is right to half an hour on a chain that changed its block time', async () => {
    const c = chain(), at = createBlockClock(c.rpc), days = Array.from({ length: 400 }, (_, i) => START + 5 * DAY + i * DAY);
    const blocks = await Promise.all(days.map(at)); expect(Math.max(...blocks.map((b, i) => Math.abs(c.timeOf(b) - days[i]!)))).toBeLessThanOrEqual(1_800);
    // A straight line from the first block to the last would have been months off, and every day costs only a few requests.
    const middle = days[200]!, line = (middle - START) / (c.timeOf(LATEST) - START) * LATEST; expect(Math.abs(c.timeOf(line) - middle)).toBeGreaterThan(30 * DAY); expect(c.calls()).toBeLessThan(400 * 4);
  });
  it('is the first block before the chain started, although that block carries no real time, and the latest one after the end', async () => {
    const at = createBlockClock(chain().rpc); expect(await at(START - 100 * DAY)).toBe(0); expect(await at(START + 9_999 * DAY)).toBe(LATEST);
  });
  it('asks again after a failed request', async () => {
    const c = chain(); let fail = true; const at = createBlockClock({ call: async (m: string, p: unknown[]) => { if (fail) throw new Error('busy'); return (c.rpc.call as (m: string, p: unknown[]) => Promise<unknown>)(m, p); } } as unknown as Rpc);
    await expect(at(START + DAY)).rejects.toThrow('busy'); fail = false; expect(Math.abs(c.timeOf(await at(START + DAY)) - START - DAY)).toBeLessThanOrEqual(1_800);
  });
});
