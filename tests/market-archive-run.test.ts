import { it, expect, vi } from 'vitest';
import { dates, run } from '../server/market-archive/run.js';
import { settings } from '../server/market-archive/types.js';
import { shift, planned } from '../server/market-archive/day.js';
import type { Archive } from '../server/market-archive/store.js';
it('runs options first, repairs past days without options, and fails unresolved parts at 22 UTC', async () => {
  const day = '2026-12-31';
  const save = vi.fn(async (..._args: unknown[]) => 1);
  const db = { list: () => [{ day: '2026-01-01' }], save } as unknown as Archive;
  const last = shift(day, -settings.repairDays);
  const repair = dates(db, undefined, 1, day);
  expect(repair).toHaveLength(settings.repairDays + 1);
  expect(dates(db, shift(last, -7), 7, day)).toEqual([shift(last, -7)]);
  await run(db, repair, false, undefined, () => planned(day) * 1000);
  expect(save.mock.calls.slice(0, 4).map((args) => args[0])).toEqual(['options', 'loans', 'yields', 'rewards']);
  expect(save.mock.calls.filter((args) => args[0] === 'options')).toHaveLength(1);
  await expect(run(db, [day], false, undefined, () => (planned(day) + 36000) * 1000)).rejects.toThrow();
});
