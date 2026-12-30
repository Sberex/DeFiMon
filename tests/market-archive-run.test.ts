import { it, expect, vi } from 'vitest';
import { dates, firstBlock, run, strict } from '../server/market-archive/run.js';
import { settings } from '../server/market-archive/types.js';
import { shift, planned } from '../server/market-archive/day.js';
import type { Archive } from '../server/market-archive/store.js';
it('runs options first, repairs past days without options, and fails unresolved parts at 22 UTC', async () => {
  const day = '2026-12-31';
  const save = vi.fn(async (..._args: unknown[]) => 1);
  const db = { list: () => [{ day: '2026-01-01' }], save } as unknown as Archive;
  const noon = planned(day) * 1000;
  const last = shift(day, -settings.repairDays);
  const repair = dates(db, undefined, 1, noon);
  expect(repair).toHaveLength(settings.repairDays + 1);
  expect(dates(db, shift(last, -7), 7, noon)).toEqual([shift(last, -7)]);
  await run(db, repair, false, undefined, () => planned(day) * 1000);
  expect(save.mock.calls.slice(0, 4).map((args) => args[0])).toEqual(['options', 'loans', 'yields', 'rewards']);
  expect(save.mock.calls.filter((args) => args[0] === 'options')).toHaveLength(1);
  await expect(run(db, [day], false, undefined, () => (planned(day) + 36000) * 1000)).rejects.toThrow();
});
it('does not read today before noon, so that a morning reading never takes the place of the one at noon', () => {
  const db = { list: () => [{ day: '2026-12-30' }] } as unknown as Archive;
  const noon = planned('2026-12-31') * 1000;
  expect(dates(db, undefined, 1, noon - 1000)).toEqual(['2026-12-30']);
  expect(dates(db, undefined, 1, noon)).toEqual(['2026-12-31', '2026-12-30']);
});
it('takes a request that failed as a whole for an error and not for unknown markets', async () => {
  const whole = [{ status: 'failure', error: { functionName: 'aggregate3' } }],
    single = [{ status: 'failure', error: { functionName: 'price' } }];
  const multicall = vi.fn().mockResolvedValueOnce(whole).mockResolvedValueOnce(single).mockResolvedValue(whole);
  const client = strict({ multicall } as never);
  expect(await client.multicall({ contracts: [] })).toBe(single);
  await expect(client.multicall({ contracts: [] })).rejects.toThrow('Request failed');
  expect(multicall).toHaveBeenCalledTimes(4);
});
it('takes the block from the first node that finds it and stops asking the slow ones', async () => {
  const node = (wait: number, lost = false) => ({
    getBlockNumber: async () => 500n,
    getBlock: vi.fn(async ({ blockNumber: n }: { blockNumber: bigint }) => {
      await new Promise((done) => setTimeout(done, wait));
      if (lost && n < 500n) throw Error('Block not found');
      return { timestamp: n * 12n };
    }),
  });
  const slow = node(40),
    clients = [node(0, true), slow, node(0)];
  const found = await firstBlock(clients.map((c) => Promise.resolve(c as never)), 121, 'ethereum');
  expect(found).toEqual({ number: 10n, timestamp: 120n });
  await new Promise((done) => setTimeout(done, 100));
  expect(slow.getBlock.mock.calls.length).toBeLessThan(3);
  await expect(firstBlock([Promise.resolve(node(0, true) as never)], 121, 'ethereum')).rejects.toThrow();
});
