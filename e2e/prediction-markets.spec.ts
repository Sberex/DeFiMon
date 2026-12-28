import { test, expect, type Page } from '@playwright/test';
import { iso, missing, type Asset } from '../src/prediction-markets/shared';

const cutoff = Date.parse('2026-12-28T16:59:00Z');
async function setup(page: Page) {
  const state = { now: cutoff, eth: true, offline: false, requests: [] as string[] };
  await page.clock.setFixedTime(cutoff);
  page.on('request', (r) => {
    if (r.url().includes('/api/')) state.requests.push(new URL(r.url()).pathname + new URL(r.url()).search);
  });
  await page.route('**/api/prediction-markets?*', async (route) => {
    const request = route.request();
    expect(request.headers().referer).toBeUndefined();
    if (state.offline) return route.abort();
    const asset = new URL(request.url()).searchParams.get('asset') as Asset;
    const s = missing(asset, state.now);
    if (asset === 'ETH' && !state.eth) return route.fulfill({ status: 503, json: s });
    s.warnings = [];
    s.status = 'partial';
    s.expiresUtc = iso(state.now + 300000);
    const spot = asset === 'BTC' ? 48000 : 1520;
    s.spot = spot;
    s.spotStatus = 'ok';
    s.spotAsOfUtc = iso(state.now);
    for (const [i, r] of s.dates.entries()) {
      const m = spot + i;
      r.aboveUrl = 'https://polymarket.com/event/test-above';
      r.binUrl = 'https://polymarket.com/event/test-range';
      r.reasons = i === 1 ? ['QUOTE_GAP'] : [];
      if (i !== 1) {
        r.median = m;
        r.range90 = [m - 8, m + 8];
        r.range95 = [m - 10, m + 10];
        r.quality = 'ok';
      }
      Object.assign(r.forecast, {
        status: i === 1 ? 'fallback' : 'estimated',
        median: m + 2,
        range90: [m - 12, m + 12],
        range95: [m - 16, m + 16],
        fallbackFields: i === 1 ? ['median', 'range90', 'range95'] : [],
        reasons: [],
      });
    }
    return route.fulfill({ json: s });
  });
  return state;
}
test('Research opens public BTC and ETH tables with independent graph and table controls', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/');
  await page.getByRole('group', { name: 'Research' }).getByRole('button', { name: 'Prediction markets' }).click();
  await expect(page.locator('.pm-spot')).toHaveText('48,000.00');
  await expect(page.locator('.pm-prices tbody tr')).toHaveCount(14);
  const btc = page.locator('.pm-week').first();
  await expect(btc.locator('tbody tr').first()).toContainText('48,002');
  await expect(btc.getByText('Model fallback')).toHaveCount(3);
  const svg = page.locator('.pm-plot svg');
  await expect(svg.locator('polyline')).toHaveCount(2);
  await expect(svg.locator('polygon')).toHaveCount(4);
  const axis = await svg.locator('text').allTextContents();
  await page.getByLabel('90% band').uncheck();
  await expect(svg.locator('polygon')).toHaveCount(2);
  expect(await svg.locator('text').allTextContents()).toEqual(axis);
  await page.getByLabel('Model overlay').check();
  await expect(svg.locator('polyline')).toHaveCount(3);
  await page.getByRole('button', { name: 'Market consensus', exact: true }).click();
  await expect(btc.locator('tbody tr').first()).toContainText('48,000');
  await expect(btc.locator('tbody tr').nth(1)).toContainText('—');
  await svg.getByRole('button').first().press('ArrowRight');
  await expect(svg.getByRole('button').nth(1)).toBeFocused();
  await expect(page).toHaveURL(/date=2026-12-29/);
  await page.getByRole('button', { name: 'Ethereum ETH' }).click();
  await expect(page).toHaveURL(/asset=ETH.*date=2026-12-29/);
  await expect(page.locator('.pm-spot')).toHaveText('1,520.00');
  await page.goBack();
  await expect(page.locator('.pm-spot')).toHaveText('48,000.00');
  await expect(page.locator('.pm-card a').first()).toHaveAttribute('rel', /noreferrer/);
  expect(state.requests.filter((x) => x.startsWith('/api/prediction-markets')).sort()).toEqual([
    '/api/prediction-markets?asset=BTC',
    '/api/prediction-markets?asset=ETH',
  ]);
});
test('strips wallet details, survives a single-asset outage, then rolls over offline on mobile', async ({
  page,
}) => {
  const state = await setup(page);
  state.eth = false;
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto('/?section=prediction-markets&wallet=alice.eth&tokens=foo&date=2020-01-01');
  await expect(page.locator('.pm-spot')).toHaveText('48,000.00');
  await expect(page.locator('.pm-week').last()).toContainText('Source unavailable');
  expect(page.url()).not.toMatch(/alice|wallet|tokens/);
  await expect(page.getByText(/outside the next seven dates/)).toHaveCount(1);
  expect(state.requests.every((x) => /^\/api\/prediction-markets\?asset=(?:BTC|ETH)$/.test(x))).toBe(true);
  for (const width of [320, 390, 800]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  state.eth = true;
  await page.locator('.pm-refresh').click();
  await expect(page.locator('.pm-week').last()).toContainText('1,522');
  state.offline = true;
  state.now += 60001;
  await page.clock.setFixedTime(state.now);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('.pm-prices tbody tr').first()).toContainText('Dec 29');
  await expect(page.locator('.pm-prices tbody tr').last()).toContainText('Jan 4');
  await expect(page.locator('.pm-spot')).toHaveText('—');
  await expect(page.locator('.pm-prices tbody tr')).toHaveCount(14);
  state.offline = false;
  await page.locator('.pm-refresh').click();
  await expect(page.locator('.pm-spot')).toHaveText('48,000.00');
});
