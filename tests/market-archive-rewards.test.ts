import { expect, it } from 'vitest';
import { rewards } from '../server/market-archive/rewards.js';
import { dayOf } from '../server/market-archive/day.js';
it('converts percentages to fractions and keeps missing history unknown', async () => {
  const response = async (url: string) =>
    url.includes('records')
      ? []
      : [{ chainId: 1, id: 'x', type: 'LEND', apr: 4.5, earliestCampaignStart: 1, latestCampaignEnd: 4102444800 }];
  expect(await rewards(dayOf(), response)).toMatchObject([{ apr: 0.045, dollarsADay: null }]);
  expect(await rewards('2025-01-01', response)).toMatchObject([{ apr: null, size: null }]);
});
it('sums multiple daily campaign values and reads historical TVL from total', async () => {
  const get = async (url: string) =>
    url.includes('records')
      ? url.includes('daily-rewards')
        ? [1, 2].map((value) => ({ timestamp: 1735689600, value }))
        : [{ timestamp: '1735689600', apr: 2, total: 123 }]
      : [{ chainId: 1, id: 'x', earliestCampaignStart: 1, latestCampaignEnd: 4102444800 }];
  expect(await rewards('2025-01-01', get)).toMatchObject([{ apr: 0.02, size: 123, dollarsADay: 3 }]);
});
