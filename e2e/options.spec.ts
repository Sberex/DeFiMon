import { test, expect } from '@playwright/test';
test('unlisted paper research works without a wallet or a worker', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/')) calls.push(req.url());
  });
  await page.goto('/options/');
  await expect(page.getByRole('heading', { name: 'Price forecasts from options' })).toBeVisible();
  await expect(page.getByText('1.4%', { exact: true })).toBeVisible();
  await expect(page.getByText(/This profit can be luck/)).toBeVisible();
  await page.getByRole('button', { name: 'First method' }).click();
  await expect(page.getByRole('heading', { name: 'Price Range' })).toBeVisible();
  await expect(page.getByText('5.59%', { exact: true })).toBeVisible();
  await page.getByText('Later matches').click();
  await expect(page.getByText('1.04%', { exact: true })).toBeVisible();
  await page.getByText('Target calculator').click();
  await page.getByLabel('Illustrative capital').selectOption('100');
  await expect(page.getByText(/Annual profit needed \$30/)).toBeVisible();
  expect(calls.every((url) => url.includes('/api/options/'))).toBeTruthy();
  expect(await page.locator('meta[name=robots]').getAttribute('content')).toContain('noindex');
});
test('redacted published view, delayed state and mobile width', async ({ page }) => {
  const account = {
    initial: '1000',
    accountId: 'primary-1000',
    profit: '7.54207',
    equity: '1007.54207',
    risk: '0',
    available: '1007.54207',
    reserved: '0',
  };
  await page.route('**/api/options/v1/**', async (route) => {
    const api = new URL(route.request().url());
    const data = api.pathname.endsWith('overview')
      ? { account, accounts: [account], phase: 'delayed', counts: { settled: 1 }, health: [] }
      : api.pathname.endsWith('events')
        ? [
            {
              asset: 'BTC',
              end: Date.now() + 500000,
              asOf: Date.now(),
              slug: 'bitcoin-price-on-december-28-2026',
              spot: 50000,
              bins: [{ label: '48,000-50,000', p: 0.4, mid: 0.38, covered: true }],
            },
          ]
        : { rows: [], next: null };
    await route.fulfill({
      json: { runId: 'test', revision: '5', asOfUtc: '2026-12-27T04:00:00Z', stale: true, data },
    });
  });
  await page.goto('/options');
  await page.getByRole('button', { name: 'First method' }).click();
  await expect(page.getByText('40.00%', { exact: true })).toBeVisible();
  await expect(page.getByText(/heartbeat delayed/)).toBeVisible();
  for (const width of [320, 390, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByText('Paper journal').click();
  await expect(page.getByText('No attempts in this selection.')).toBeVisible();
});

test('unpublished report stops automatic polls until a manual refresh', async ({ page }) => {
  let requests = 0;
  await page.route('**/api/options/v2/**', async (route) => {
    requests++;
    await route.fulfill({ status: 404 });
  });
  await page.clock.install();
  await page.goto('/options/');
  await expect(page.getByText('This paper test has no published results yet.')).toBeVisible();
  const initial = requests;
  await page.clock.fastForward(310000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Refresh report' }).click();
  await expect.poll(() => requests).toBe(initial + 1);
});

test('improved method shows forecasts, bets and whether the advantage is real', async ({ page }) => {
  const now = Date.now(),
    end = now + 30 * 3600000;
  const account = {
    initial: '1000.00000',
    accountId: 'improved-1000',
    profit: '6.10000',
    equity: '1005.90000',
    risk: '5.20000',
    available: '1000.90000',
    reserved: '0.00000',
  };
  const event = (asset: string, kind: string, label: string, p: number | null) => ({
    asset,
    kind,
    end,
    asOf: now,
    slug: `${asset}-${kind}`.toLowerCase(),
    spot: 50000,
    bins: [
      { label, p, mid: 0.52, average: p === null ? null : (p + 0.52) / 2, covered: true },
      { label: 'Without a price', p: 0.1, mid: null, average: null, covered: true },
    ],
    candidate:
      kind === 'above'
        ? { side: asset === 'BTC' ? 'YES' : 'NO', label, price: 5.3, p: 0.6, shares: 10, expected: 0.7 }
        : null,
  });
  const group = (bets: number) => ({ bets, profit: bets ? 6.1 : 0, perShare: bets ? 0.0203 : null });
  await page.route('**/api/options/v2/**', async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').at(-1);
    const data = {
      overview: {
        account,
        accounts: [account],
        phase: 'observing',
        counts: { open: 1, settled: 30 },
        missed: 2,
        health: [],
      },
      events: [
        event('BTC', 'above', 'Above 50,000', 0.6),
        event('BTC', 'range', '50,000-52,000', null),
        event('ETH', 'above', 'Above 3,000', 0.4),
      ],
      journal: {
        next: null,
        rows: [
          {
            id: 'a',
            time: now,
            slug: 'btc-above',
            asset: 'BTC',
            label: 'Above 50,000',
            side: 'YES',
            shares: 10,
            state: 'skipped',
            reason: 'EDGE_GONE',
            first: { p: 0.6 },
          },
        ],
      },
      performance: {
        result: {
          days: 100,
          settled: 30,
          settledProfit: 6.1,
          settledCost: 160,
          tradingRoi: 0.038125,
          portfolioApr: 0.0223,
          apr95: [-0.31, 0.4],
          perShare: 0.0203,
          perShare95: [-0.02, 0.05],
          maxDrawdown: 0.012,
          groups: { above: group(30), range: group(0), BTC: group(30), ETH: group(0) },
          reviewDay: '2027-06-30',
          curve: [
            { date: '2026-12-29', profit: '0.00', equity: '1000.00' },
            { date: '2026-12-30', profit: '6.10', equity: '1005.90' },
          ],
        },
        forecast: {
          accuracy: {
            events: 200,
            loss: { market: 0.061, options: 0.0605, average: 0.0604, first: 0.0622 },
            better: { options: [-0.001, 0.002], average: [0.0001, 0.001], first: [-0.003, -0.0002] },
          },
          advantage: { contracts: 900, weeks: 14, needed: 12, share: 0.62, range: [0.1, 1.14] },
        },
      },
    }[name!];
    await route.fulfill({
      json: { runId: 'improved-v2', revision: '5', asOfUtc: new Date(now).toISOString(), stale: false, data },
    });
  });
  await page.goto('/options/');
  const row = page.getByRole('row', { name: /Above 50,000/ });
  await expect(row.getByRole('cell').nth(0)).toHaveText('56.0%');
  await expect(row.getByRole('cell').nth(1)).toHaveText('60.0%');
  await expect(row.getByRole('cell').nth(2)).toHaveText('52.0%');
  await expect(
    page
      .getByRole('row', { name: /Without a price/ })
      .getByRole('cell')
      .first(),
  ).toHaveText('—');
  await expect(page.getByText(/Bet to check · YES on Above 50,000/)).toBeVisible();
  // "Below" is the other side of the same contract, so nothing new is asked from the server.
  await page.getByRole('button', { name: 'Below a price' }).click();
  const other = page.getByRole('row', { name: /Below 50,000/ });
  await expect(other.getByRole('cell').nth(0)).toHaveText('44.0%');
  await expect(other.getByRole('cell').nth(1)).toHaveText('40.0%');
  await expect(other.getByRole('cell').nth(2)).toHaveText('48.0%');
  const unpriced = page.getByRole('row', { name: /Without a price/ });
  await expect(unpriced.getByRole('cell').nth(0)).toHaveText('—');
  await expect(unpriced.getByRole('cell').nth(1)).toHaveText('90.0%');
  await expect(page.getByText(/Bet to check · YES on Above 50,000/)).toBeVisible();
  await page.getByRole('button', { name: 'ETH', exact: true }).click();
  await expect(
    page
      .getByRole('row', { name: /Below 3,000/ })
      .getByRole('cell')
      .nth(1),
  ).toHaveText('60.0%');
  await expect(page.getByText(/Bet to check · Below 3,000 \(NO on Above 3,000\)/)).toBeVisible();
  await page.getByRole('button', { name: 'BTC', exact: true }).click();
  await page.getByRole('button', { name: 'Price ranges' }).click();
  await expect(
    page
      .getByRole('row', { name: /50,000-52,000/ })
      .getByRole('cell')
      .first(),
  ).toHaveText('—');
  await expect(page.getByText(/No bet: a share must cost/)).toBeVisible();
  await page.getByRole('button', { name: 'Results', exact: true }).click();
  await expect(page.getByText(/0\.62 of 1\. The true value is most likely between 0\.10 and 1\.14/)).toBeVisible();
  await expect(page.getByText(/between -31\.00% and 40\.00%/)).toBeVisible();
  await expect(page.getByRole('row', { name: /Our forecast \(average\)/ })).toContainText('Better');
  await expect(page.getByRole('row', { name: /First method/ })).toContainText('Worse');
  for (const width of [320, 390, 900, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  }
  await page.getByRole('button', { name: 'Paper bets' }).click();
  await page.getByText(/BTC Above 50,000 · YES · skipped/).click();
  await expect(page.getByText('Expected gain became too small')).toBeVisible();
});
