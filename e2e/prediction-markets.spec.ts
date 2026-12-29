import { test, expect, type Page } from '@playwright/test';
import { day, hour, iso, missing, type Asset, type ForecastHistory } from '../src/prediction-markets/shared';
import config from '../config/config.json' with { type: 'json' };
import { limits, type Averages, type SignsAnswer } from '../src/prediction-markets/signs';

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
/** Ten finished weeks: the price was below the longer average in the last four of them. */
function longAverages(price: number, scale: number): Averages {
  const list = (values: number[]) => values.map((v) => v * scale);
  return {
    price,
    day: 64 * scale,
    week: 60 * scale,
    weeks: {
      through: '2026-12-27',
      price: list([70, 75, 80, 90, 85, 70, 55, 45, 28, 47]),
      day: list([60, 62, 64, 66, 68, 69, 68, 67, 66, 64]),
      week: list([51, 52, 53, 54, 55, 56, 57, 58, 59, 60]),
    },
  };
}
/** Every sign is off. The limits are the owner's, so the values are built from them. */
function calmSigns(): SignsAnswer {
  return {
    schemaVersion: '1',
    asOfUtc: iso(cutoff),
    facts: {
      broken: { btc: 14.5, eth: 4 },
      brokenBet: { now: 14.5, low: 0.4, high: 15, wholeWeek: true },
      sales: {
        strategy: { date: '2026-12-21', change: 1500, sold: false },
        bitmine: { date: '2026-12-27', change: 1106, sold: false },
        recent: [],
      },
      funds: {
        recent: -limits.outflowUsd / 2,
        months: ['2026-09', '2026-10', '2026-11'].map((month, i) => ({ month, usd: i ? -6.2e9 : 2.6e9 })),
        through: '2026-12-27',
      },
      ethInBtc: limits.ethInBtc * 1.2,
      trend: { price: 48000, average: 64000, days: 0 },
      swing: limits.swingPercent + 12,
      upgrade: { btc: 61, eth: 86 },
      btcAverages: longAverages(48000, 1000),
      ethAverages: longAverages(2400, 30),
    },
  };
}
async function setup(page: Page) {
  const state = {
    now: cutoff,
    eth: true,
    offline: false,
    history: 'ok' as 'ok' | 'empty' | 'down',
    results: null as Record<'model' | 'market', number> | null,
    requests: [] as string[],
    signs: calmSigns() as SignsAnswer | null,
  };
  await page.clock.setFixedTime(cutoff);
  page.on('request', (r) => {
    if (r.url().includes('/api/')) state.requests.push(new URL(r.url()).pathname + new URL(r.url()).search);
  });
  await page.route('**/api/prediction-markets/signs', async (route) => {
    expect(route.request().headers().referer).toBeUndefined();
    return state.signs ? route.fulfill({ json: state.signs }) : route.fulfill({ status: 503, json: {} });
  });
  await page.route('**/api/prediction-markets/history?*', async (route) => {
    expect(route.request().headers().referer).toBeUndefined();
    const asset = new URL(route.request().url()).searchParams.get('asset') as Asset;
    if (state.offline || state.history === 'down') return route.fulfill({ status: 503, json: {} });
    const empty = { ...savedHistory(asset), status: 'empty', firstDay: null, rows: [], accuracy: [] };
    const saved = savedHistory(asset);
    // Forty results for every date: enough to compare the methods.
    if (state.results)
      saved.accuracy = [0, 1, 2, 3, 4, 5, 6].flatMap((days) =>
        (['model', 'market'] as const).map((method) => ({
          ...saved.accuracy.find((a) => a.method === method)!,
          days,
          settled: 40,
          miss: state.results![method],
        })),
      );
    return route.fulfill({ json: state.history === 'empty' ? empty : saved });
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
    if (asset === 'BTC')
      s.touches = (
        [
          ['up', 50000, 0.35],
          ['down', 47000, 0.6],
        ] as const
      ).map(([direction, level, p]) => ({
        direction,
        level,
        startUtc: iso(cutoff - day),
        endUtc: '2027-01-04T05:00:00.000Z',
        rule: 'test',
        url: 'https://polymarket.com/event/test-touch',
        status: 'eligible' as const,
        weekly: true,
        quote: {
          conditionId: direction,
          yesTokenId: '1',
          strike: level,
          url: 'https://polymarket.com/event/test-touch',
          bid: p,
          ask: p,
          depthBid: 500,
          depthAsk: 500,
          bookUtc: iso(cutoff),
          rawProbability: p,
          fittedProbability: null,
          reasons: [],
        },
      }));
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
  await expect(page.locator('.pm-headline')).toHaveText([
    'Bitcoin today: most likely 47,988 to 48,012, middle 48,002',
    'Bitcoin tomorrow: most likely 47,989 to 48,013, middle 48,003',
  ]);
  const details = page.locator('.pm-technical');
  await expect(details.getByText('Model inputs', { exact: true })).toBeHidden();
  await details.locator('summary').first().click();
  await expect(details.getByText('Model inputs', { exact: true })).toBeVisible();
  const levels = page.getByRole('region', { name: 'Levels the price may reach' });
  await expect(levels.locator('.pm-near tbody tr')).toHaveText([
    /50,000.*4\.2%.*Jan 3.*35%/,
    /Price now.*48,000/,
    /47,000/,
  ]);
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
    '/api/prediction-markets/signs',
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
  expect(state.requests.every((x) => /^\/api\/prediction-markets(?:\/signs|(?:\/history)?\?asset=(?:BTC|ETH))$/.test(x))).toBe(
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
  await page.reload();
  await page.getByRole('button', { name: 'Ethereum' }).first().click();
  await expect(card).toContainText('No forecasts are saved yet');
  state.history = 'down';
  await page.reload();
  await expect(card).toContainText('unavailable right now');
  await expect(page.locator('.pm-spot')).toHaveText('1,520.00');
});
test('shows the method that missed less first, and warns when none beats no change', async ({ page }) => {
  const state = await setup(page);
  state.results = { model: 3, market: 1.5 };
  await page.goto('/?section=prediction-markets&asset=BTC');
  const market = page.getByRole('button', { name: 'Market consensus', exact: true });
  await expect(market).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.pm-headline').first()).toContainText('47,992 to 48,008');
  // The market has no range for the second date: the model stands in.
  await expect(page.locator('.pm-headline').last()).toContainText('47,989 to 48,013');
  const card = page.getByRole('region', { name: 'Past forecasts and accuracy' });
  await expect(card).toContainText('Market consensus misses least 1 day ahead so far.');
  await page.getByRole('button', { name: 'Model predictions' }).click();
  await expect(market).toHaveAttribute('aria-pressed', 'false');
  state.results = { model: 3, market: 4 };
  await page.reload();
  await expect(page.locator('.pm-chart')).toContainText('miss as much as assuming that the price stays the same');
  await expect(card).toContainText('No method beats');
});
test('shows the price against its long averages, and never an unknown one as a number', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/?section=prediction-markets');
  const card = page.getByRole('region', { name: 'Price against its long averages', exact: true });
  const btc = card.getByRole('region', { name: 'Bitcoin against its long averages' }),
    eth = card.getByRole('region', { name: 'Ethereum against its long averages' });
  const [short, long] = [`${limits.trendAverageDays}-day average`, `${config.longAverages.weeks}-week average`];
  await expect(btc).toContainText(`25% below${short}: $64,000`);
  await expect(btc).toContainText(`20% below${long}: $60,000`);
  await expect(btc).toContainText('below it in 40% of the weeks since October 2026, and further below in 30%.');
  await expect(eth).toContainText(`25% above${short}: $1,920`);
  await expect(eth).toContainText(`33% above${long}: $1,800`);
  // The arrow keys read the weeks. The readout starts with the newest one.
  await expect(btc.locator('.pm-readout')).toContainText('Dec 27, 2026');
  await btc.getByRole('img').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(btc.locator('.pm-readout')).toContainText(`Dec 20, 2026 Price 28,000 ${short} 66,000 ${long} 59,000`);
  for (const width of [320, 375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  // One coin could not be read, and an older API does not send the other one.
  state.signs!.facts.btcAverages = null;
  delete state.signs!.facts.ethAverages;
  await page.reload();
  await expect(card.getByText('Not known. The prices could not be read right now.')).toHaveCount(2);
  await expect(card.locator('.pm-standing')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Stop signs' })).toContainText('0 of 5 on');
});
test('shows the stop signs and good signs, and never an unknown one as off', async ({ page }) => {
  const state = await setup(page);
  await page.goto('/?section=prediction-markets');
  const card = page.getByRole('region', { name: 'Signs for the months ahead' });
  const stop = card.getByRole('region', { name: 'Stop signs' }),
    good = card.getByRole('region', { name: 'Good signs' });
  await expect(stop).toContainText('0 of 5 on');
  await expect(good).toContainText('0 of 4 on');
  await expect(stop.locator('.pm-sign')).toHaveText(Array(5).fill('Off'));
  await expect(good.locator('.pm-sign')).toHaveText(Array(4).fill('Not yet'));
  await expect(stop).toContainText('14.5% now, between under 1% and 15%');
  await expect(stop).toContainText('Strategy bought 1,500 BTC (Dec 21), BitMine bought 1,106 ETH (Dec 27)');
  await expect(stop).toContainText('In the ' + limits.outflowDays + ' days up to Dec 27:');
  await expect(good).toContainText('September: $2.6 billion came in, October: $6.2 billion left');
  await expect(good).toContainText('BTC is 25% below the average of $64,000');
  for (const width of [320, 375, 768, 1024, 1440, 1920]) {
    await page.setViewportSize({ width, height: 800 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  const { facts } = state.signs!;
  facts.sales = {
    ...facts.sales!,
    strategy: { date: '2026-12-26', change: -2000, sold: true },
    recent: ['strategy'],
  };
  facts.swing = limits.swingPercent - 5;
  facts.funds = null;
  await page.reload();
  await expect(stop).toContainText('1 of 5 on, 1 not known');
  await expect(stop.locator('li.on')).toContainText('Strategy sold 2,000 BTC (Dec 26)');
  await expect(stop.locator('.pm-sign')).toHaveText(['Off', 'Off', 'On', 'Not known', 'Off']);
  await expect(good).toContainText('1 of 4 on, 1 not known');
  await expect(good.locator('.pm-sign')).toHaveText(['Not yet', 'Not known', 'On', 'Not yet']);
  facts.sales = { ...facts.sales!, bitmine: null, recent: [] };
  await page.reload();
  await expect(stop).toContainText('BitMine: not known');
  await expect(stop.locator('.pm-sign')).toHaveText(['Off', 'Off', 'Not known', 'Not known', 'Off']);
  state.signs = null;
  await page.reload();
  await expect(card).toContainText('The signs could not be read');
  await expect(card.locator('.pm-sign')).toHaveText(Array(9).fill('Not known'));
  await expect(page.locator('.pm-spot')).toHaveText('48,000.00');
});
