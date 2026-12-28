import { test, expect, type Page } from '@playwright/test';
import { day, hour, iso, missing, type Asset, type ForecastHistory } from '../src/prediction-markets/shared';

const cutoff = Date.parse('2026-12-28T16:59:00Z');
/** Ten saved days, forecasts for the same and the next day. The last settlement is still open. */
function savedHistory(asset: Asset): ForecastHistory {
  const base = asset === 'BTC' ? 48000 : 1500;
  const first = Date.parse('2026-12-18T03:00:00Z');
  const rows = [0, 1].flatMap((days) =>
    Array.from({ length: 10 }, (_, i) => {
      const at = first + i * day,
        end = at + 14 * hour + days * day,
        median = base * (1 + i / 1000);
      return {
        date: iso(end).slice(0, 10),
        madeUtc: iso(at),
        settleUtc: iso(end),
        days,
        spot: base,
        close: i === 9 ? null : i === 4 ? base * 1.09 : base * 1.01,
        missed: i === 6,
        prices:
          i === 6
            ? {}
            : {
                model: {
                  median,
                  range90: [median * 0.95, median * 1.05] as [number, number],
                  range95: [median * 0.93, median * 1.07] as [number, number],
                },
                market: { median: median + 1, range90: null, range95: null },
              },
      };
    }),
  );
  const of = (days: number, method: 'model' | 'market') => ({
    method,
    days,
    settled: 8,
    miss: 1.5,
    spotMiss: 2,
    in90: method === 'model' ? 7 : 0,
    of90: method === 'model' ? 8 : 0,
    in95: method === 'model' ? 7 : 0,
    of95: method === 'model' ? 8 : 0,
    width90: method === 'model' ? 10 : null,
  });
  return {
    schemaVersion: '1',
    asset,
    status: 'ok',
    generatedUtc: iso(cutoff),
    firstDay: '2026-12-18',
    rows,
    accuracy: [0, 1].flatMap((d) => [of(d, 'model'), of(d, 'market')]),
  };
}
async function setup(page: Page) {
  const state = {
    now: cutoff,
    eth: true,
    offline: false,
    history: 'ok' as 'ok' | 'empty' | 'down',
    requests: [] as string[],
  };
  await page.clock.setFixedTime(cutoff);
  page.on('request', (r) => {
    if (r.url().includes('/api/')) state.requests.push(new URL(r.url()).pathname + new URL(r.url()).search);
  });
  await page.route('**/api/prediction-markets/history?*', async (route) => {
    expect(route.request().headers().referer).toBeUndefined();
    const asset = new URL(route.request().url()).searchParams.get('asset') as Asset;
    if (state.offline || state.history === 'down') return route.fulfill({ status: 503, json: {} });
    const empty = { ...savedHistory(asset), status: 'empty', firstDay: null, rows: [], accuracy: [] };
    return route.fulfill({ json: state.history === 'empty' ? empty : savedHistory(asset) });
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
  const svg = page.locator('.pm-chart .pm-plot svg');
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
    '/api/prediction-markets/history?asset=BTC',
    '/api/prediction-markets/history?asset=ETH',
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
  expect(state.requests.every((x) => /^\/api\/prediction-markets(?:\/history)?\?asset=(?:BTC|ETH)$/.test(x))).toBe(
    true,
  );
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
test('shows saved forecasts against the real price, and says plainly when there are none', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/?section=prediction-markets&asset=BTC');
  const card = page.getByRole('region', { name: 'Past forecasts and accuracy' });
  await expect(card).toContainText('Saved since Dec 18, 2026');
  await expect(card).toContainText('7 of 8 (88%)');
  await expect(card).toContainText('Only 8 results so far');
  const table = card.getByRole('region', { name: 'Saved forecasts' });
  await expect(table.locator('tbody tr')).toHaveCount(10);
  await expect(table.locator('tbody tr').first()).toContainText('Waiting');
  await expect(table).toContainText('Above the range');
  await expect(table).toContainText('Not saved');
  // The day without a forecast splits the line and both ranges.
  await expect(card.locator('polygon')).toHaveCount(4);
  await card.locator('.pm-plot svg').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(card.locator('.pm-readout')).toContainText('Dec 27, 2026');
  await expect(card.locator('.pm-readout')).toContainText('48,480.00');
  await card.getByLabel('Method', { exact: false }).and(card.locator('select')).selectOption('market');
  await expect(table).toContainText('No range');
  await expect(card.locator('polygon')).toHaveCount(0);
  await card.getByLabel('Forecast made').selectOption('5');
  await expect(card).toContainText('No saved forecast for this choice yet.');
  await card.getByLabel('Forecast made').selectOption('0');
  await card.getByText('Compare all methods').click();
  await expect(card.getByRole('region', { name: 'Accuracy of every method' })).toContainText('Market consensus');
  for (const width of [320, 768, 1440]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  state.history = 'empty';
  await page.getByRole('button', { name: 'Ethereum' }).first().click();
  await expect(card).toContainText('No forecasts are saved yet');
  state.history = 'down';
  await page.reload();
  await expect(card).toContainText('unavailable right now');
  await expect(page.locator('.pm-spot')).toHaveText('1,520.00');
});
