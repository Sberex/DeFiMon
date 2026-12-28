import { test, expect } from '@playwright/test';
test('unlisted paper research works without a wallet or a worker', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/api/')) calls.push(req.url());
  });
  await page.goto('/options/');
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
  await page.route('**/api/options/v1/**', async (route) => {
    requests++;
    await route.fulfill({ status: 404 });
  });
  await page.clock.install();
  await page.goto('/options/');
  await expect(page.getByText('Forward testing has not been published.')).toBeVisible();
  const initial = requests;
  await page.clock.fastForward(310000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await page.getByRole('button', { name: 'Refresh report' }).click();
  await expect.poll(() => requests).toBe(initial + 1);
});
