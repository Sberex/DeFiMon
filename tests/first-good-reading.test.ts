import { expect, it, vi } from 'vitest';
import { firstGoodReading } from '../scripts/first-good-reading';
const ok = { status: 'ok', by: '' }, bad = { status: 'error', by: '' }, origins = ['here', 'render'];
const failed = () => [{ ...bad, by: 'none' }];
it('does not ask Render when the reading on this machine is good', async () => {
  const read = vi.fn(async (by: string) => [{ ...ok, by }, { status: 'inactive', by }]);
  expect((await firstGoodReading(origins, read, failed))[0]!.by).toBe('here');
  expect(read).toHaveBeenCalledTimes(1);
});
it('asks Render when the first reading fails, as a whole or for one position', async () => {
  expect((await firstGoodReading(origins, async by => { if (by === 'here') throw Error('refused'); return [{ ...ok, by }]; }, failed))[0]!.by).toBe('render');
  expect((await firstGoodReading(origins, async by => [{ ...ok, by }, by === 'here' ? { ...bad, by } : { ...ok, by }], failed))[0]!.by).toBe('render');
});
it('keeps the reading with the fewest errors, and stops at the time limit', async () => {
  expect((await firstGoodReading(origins, async by => { if (by === 'render') throw Error(); return [{ ...ok, by }, { ...bad, by }]; }, () => [bad, bad]))[0]!.by).toBe('here');
  const read = vi.fn(async (): Promise<{ status: string; by: string }[]> => { throw Error(); });
  expect(await firstGoodReading(origins, read, failed, () => true)).toEqual(failed()); expect(read).toHaveBeenCalledTimes(1);
});
