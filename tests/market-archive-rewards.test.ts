import { expect, it } from 'vitest';
import { rewards } from '../server/market-archive/rewards.js';
import { dayOf } from '../server/market-archive/day.js';
const day = '2025-01-01',
  midnight = 1735689600,
  noon = midnight + 43200;
const campaign = (id: string, opportunityId: string, more = {}) => ({
  id,
  opportunityId,
  type: 'ERC20LOGPROCESSOR',
  computeChainId: 1,
  params: { targetToken: '0x' + 'aB'.repeat(20) },
  startTimestamp: 1,
  endTimestamp: noon + 10,
  Opportunity: { type: 'ERC20LOGPROCESSOR', chainId: 1 },
  ...more,
});
/** Merkl with these campaigns, and records that a test can change. */
const merkl = (campaigns: unknown[], records: (field: string, page: number, id: string) => unknown) => async (url: string) => {
  const u = new URL(url),
    page = Number(u.searchParams.get('page'));
  if (u.pathname.endsWith('/count')) return campaigns.length > 1 ? 201 : 1;
  const [, id, field] = /opportunities\/(\w+)\/([\w-]+)-records/.exec(u.pathname) ?? [];
  if (field) return records(field, page, id);
  // Hidden entries leave an empty page in the middle of the list.
  return page === 0 ? campaigns.slice(0, 1) : page === 1 ? [] : campaigns.slice(1);
};
it('converts percentages to fractions and reads every page of the live list', async () => {
  const get = async (url: string) =>
    url.includes('/count') ? 201 : url.includes('page=1&') ? [] : [{ chainId: 1, id: url.includes('page=0&') ? 'x' : 'y', type: 'LEND', apr: 4.5, latestCampaignEnd: 4102444800 }];
  expect(await rewards(dayOf(), get)).toMatchObject([{ id: 'x', apr: 0.045, dollarsADay: null }, { id: 'y' }]);
});
it('finds the programmes that ran on a past day and leaves out the others', async () => {
  const get = merkl(
    [
      campaign('1', 'ended'),
      campaign('2', 'later', { startTimestamp: noon + 1 }),
      campaign('3', 'over', { endTimestamp: noon }),
      campaign('4', 'hidden', { type: 'INVALID' }),
      campaign('5', 'ended', { endTimestamp: noon + 20 }),
    ],
    (field) => [{ timestamp: String(midnight), apr: 2, total: 123, value: 1 }].filter(() => field !== 'none'),
  );
  expect(await rewards(day, get)).toEqual([
    {
      t: 'reward',
      id: 'ended',
      type: 'ERC20LOGPROCESSOR',
      net: 'ethereum',
      places: ['token:1:0x' + 'ab'.repeat(20) + '|supply'],
      apr: 0.02,
      size: 123,
      dollarsADay: 1,
      ends: noon + 20,
    },
  ]);
});
it('adds up the campaigns of a day over all pages and keeps a missing record unknown', async () => {
  const page = (value: number, timestamp: number) => Array.from({ length: 200 }, () => ({ timestamp, value }));
  const get = merkl([campaign('1', 'x')], (field, n) =>
    field !== 'daily-rewards' ? [] : n === 0 ? page(5, midnight + 86400) : n === 1 ? page(1, midnight) : [{ timestamp: midnight, value: 3 }],
  );
  expect(await rewards(day, get)).toMatchObject([{ apr: null, size: null, dollarsADay: 203 }]);
});
it('refuses the day when many records do not come, instead of saving them as unknown', async () => {
  const get = merkl([campaign('1', 'x')], (field) => {
    if (field === 'apr') throw Error('Source unavailable');
    return [];
  });
  await expect(rewards(day, get)).rejects.toThrow('History unavailable');
});
