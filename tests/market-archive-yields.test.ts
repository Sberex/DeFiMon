import { expect, it } from 'vitest';
import { pendle } from '../server/market-archive/yields.js';
import { dayOf } from '../server/market-archive/day.js';
import { settings } from '../server/market-archive/types.js';
it('selects daily history without carrying current yield back', async () => {
  const market = {
    chainId: 1,
    address: '0xAA',
    underlyingAsset: '1-0xAB',
    expiry: '2099-01-01',
    details: { liquidity: settings.pendleMinimumUsd, impliedApy: 0.11 },
  };
  const get = async (url: string) =>
    url.includes('historical')
      ? {
          // The money in the trading pool alone would leave this market out.
          results: [{ timestamp: '2026-01-01', impliedApy: 0.06, tvl: 1, totalTvl: settings.pendleMinimumUsd }].filter(() =>
            url.includes('totalTvl'),
          ),
        }
      : { total: 1, results: [market] };
  expect(await pendle(dayOf(), get)).toMatchObject([{ fixedRate: 0.11, coin: '0xab', baseRate: null }]);
  expect(await pendle('2026-01-01', get)).toMatchObject([{ fixedRate: 0.06, id: '0xaa' }]);
});
