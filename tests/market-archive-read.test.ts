import { expect, it, vi } from 'vitest';
import { reader } from '../server/market-archive/read.js';
import type { Archive } from '../server/market-archive/store.js';
it('replays a synthetic 2026 loop from archive rows and exposes incomplete reward coverage', async () => {
  const db = {
    list: () => [],
    read: async (kind: string, d: string) => {
      const first = d === '2026-01-01',
        time = first ? 1 : 2592001;
      return {
        rows:
          kind === 'loans'
            ? [{ t: 'loan', id: 'm', net: 'base', lender: 'x', debt: [first ? 1 : Math.exp((0.05 * 30) / 365), time] }]
            : kind === 'rewards'
              ? first
                ? [{ t: 'reward', net: 'base', places: ['m'], apr: 0.04 }]
                : []
              : [{ t: 'yield', net: 'base', coin: 'x', source: 'test', time, value: first ? 1 : 1.01, price: 1, basePrice: 1 }],
      };
    },
  };
  const a = reader(async () => db as unknown as Archive);
  const loan = await a.loanCost({ net: 'base', lender: 'x', id: 'm' }, '2026-01-01', '2026-01-31');
  const savings = await a.coinYield({ net: 'base', coin: 'x' }, '2026-01-01', '2026-01-31');
  expect(2 * savings!.rate - loan!.rate).toBeCloseTo((2 * 0.01 * 365) / 30 - 0.05);
  expect(await a.rewardRate({ net: 'base', id: 'm' }, '2026-01-01', '2026-01-31')).toEqual({
    rate: 0.04,
    days: 1,
    saved: 31,
  });
});
it('opens the archive once and reads each file once, and asks again after a failure', async () => {
  const read = vi.fn(async () => ({ rows: [] })),
    open = vi.fn(async () => ({ read, list: () => [] }) as unknown as Archive);
  open.mockRejectedValueOnce(Error('Drive is away'));
  const a = reader(open);
  await expect(a.readDay('options', '2026-01-01')).rejects.toThrow('Drive is away');
  await a.optionPrice('BTC-A', '2026-01-01', 1, 'buy');
  await a.optionPrice('BTC-B', '2026-01-01', 1, 'sell');
  await a.readDay('loans', '2026-01-01');
  expect(open).toHaveBeenCalledTimes(2);
  expect(read.mock.calls).toEqual([
    ['options', '2026-01-01'],
    ['loans', '2026-01-01'],
  ]);
});
