import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { blockAt, due, planned, shift } from '../server/market-archive/day.js';
import { json } from '../server/market-archive/types.js';
import { averageRate, rateBetween } from '../server/month-rates.js';
it('matches workflow windows across year boundaries', () => {
  const yml = readFileSync('.github/workflows/market-archive.yml', 'utf8');
  const pattern = new RegExp(yml.match(/=~ (\S+)/)![1]);
  for (let i = 0; i < 2880; i++) {
    const d = new Date(Date.UTC(2026, 11, 31, 0, i));
    expect(due(d)).toBe(pattern.test(d.toISOString().slice(11, 16).replace(':', '')));
  }
  expect(shift('2026-12-31', 1)).toBe('2027-01-01');
  expect(() => planned('2027-02-29')).toThrow();
});
it('chooses the last block at noon and shares the monthly formula', async () => {
  const client = {
    getBlockNumber: async () => 500n,
    getBlock: async ({ blockNumber: n }: { blockNumber: bigint }) => ({ timestamp: n * 12n }),
  };
  expect((await blockAt(client as never, 121n)).number).toBe(10n);
  const a = { time: 10, value: 1 },
    b = { time: 2592010, value: 1.01 };
  expect(rateBetween(a, b)).toBeCloseTo((Math.log(1.01) * 365) / 30);
  expect(rateBetween(a, b)).toBe(averageRate(a, b));
  expect(rateBetween(a, a)).toBeNull();
});
it('gives a long repair its own queue, so that it never holds up the reading at noon', () => {
  const yml = readFileSync('.github/workflows/market-archive.yml', 'utf8');
  expect(yml).toContain("group: market-archive${{ inputs.from && '-repair' || '' }}");
  expect(yml).toContain('timeout-minutes: ${{ inputs.from && 330 || 60 }}');
});
it('asks a busy source again and gives up on a refusal', async () => {
  const answers = [new Response('', { status: 429 }), new Response('{"a":1}'), new Response('', { status: 404 })];
  const request = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => answers.shift()!);
  const wait = vi.fn(async () => {});
  expect(await json('https://example.com', 3, wait)).toEqual({ a: 1 });
  await expect(json('https://example.com', 3, wait)).rejects.toThrow('Source unavailable');
  expect(wait).toHaveBeenCalledTimes(1);
  request.mockRestore();
});
