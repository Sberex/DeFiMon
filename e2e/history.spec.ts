import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import type { HistoryPoint } from '../src/history-summary';

const address = example.address.toLowerCase();
function points(): HistoryPoint[] {
  const out: HistoryPoint[] = [], start = Date.parse('2026-12-14T00:04:00.000Z');
  for (let h = 0; h <= 40; h++) {
    if (h >= 20 && h <= 22) continue; // missed saves: a gap, never filled in
    const savedAt = new Date(start + h * 3_600_000).toISOString(), partial = h === 30;
    out.push({ file: `${address}-${savedAt.replace(/[:.]/g, '-')}.json`, savedAt, reason: h === 35 ? 'manual' : 'scheduled', netValueUsd: partial ? 500 : 1000 + h * 10, suppliedUsd: 2000 + h * 10, borrowedUsd: 1000, monthlyNplUsd: 10 + h / 10, apr: (10 + h / 10) * 12 / (1000 + h * 10), lowestHealthFactor: 1.5 - h / 100, partial, issues: partial ? ['Euler · Base: not fully checked', ...['Ethereum', 'Plasma', 'Arbitrum', 'Base', 'Binance Smart Chain', 'Monad', 'HyperEVM'].flatMap(n => [`Wallet tokens · ${n}: not fully checked`, `Pendle · ${n}: not fully checked`])] : [], positions: [] });
  }
  return out;
}
test.beforeEach(async ({ page }) => {
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: { address, lastCheckedAt: '2026-12-15T16:00:00.000Z', manualLiquidationPrices: [], historySchedule: { enabled: true, intervalHours: 1, enabledAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z' } }, persistence: { mode: 'github', synced: true } } } }));
});
test('History sits under Wallet Overview and shows changes, a chart and the snapshot log from saved summaries', async ({ page }) => {
  await page.route('**/api/wallet-history/*/summary', route => route.fulfill({ json: { version: 1, address, updatedAt: '2026-12-15T17:00:00.000Z', points: points() } }));
  await page.goto('/'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const portfolio = page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('group', { name: 'Portfolio', exact: true }).getByRole('button');
  await expect(portfolio.nth(1)).toHaveAccessibleName('History');
  await portfolio.nth(1).click();
  await expect(page).toHaveURL(/section=history/);
  const history = page.getByRole('region', { name: 'History', exact: true });
  await expect(history.getByText('Saved every 1 hour · 38 snapshots since 14 Dec · 1 partial')).toBeVisible();
  await history.getByRole('button', { name: '24H' }).click();
  const net = history.getByRole('region', { name: 'Net value', exact: true });
  await expect(net.locator('strong')).toHaveText('$1,400.00');
  // Start of the last 24 hours (16:04 on 14 Dec) is $1,160.
  await expect(net.locator('small')).toContainText('+$240.00 (+20.69%)');
  await history.getByRole('button', { name: 'All' }).click();
  await expect(net.locator('small')).toContainText('+$400.00 (+40.00%)');
  await expect(history.getByRole('region', { name: 'Lowest health factor', exact: true }).locator('strong')).toHaveText('1.1000');
  await expect(history.locator('.history-canvas .missed').first()).toHaveAttribute('d', /M.+L/);
  await expect(history.locator('.history-canvas .partial')).toHaveCount(1);
  await history.getByRole('button', { name: 'Lowest health factor' }).click();
  await expect(history.locator('.history-canvas .threshold')).toHaveCount(1);
  const log = history.getByRole('region', { name: 'Saved snapshots', exact: true });
  await expect(log.locator('tbody tr')).toHaveCount(38);
  const gapRow = log.locator('tbody tr').filter({ hasText: 'Partial · extra gap' });
  // The row shows only the badge; the list of missing checks opens in a pop-up.
  await expect(gapRow).not.toContainText('Euler · Base: not fully checked');
  await gapRow.getByRole('button', { name: /Partial · extra gap/ }).click();
  const pop = page.getByRole('dialog', { name: 'What was not fully checked' });
  await expect(pop).toContainText('Euler · Base: not fully checked');
  await expect(pop).toContainText('Pendle · HyperEVM: not fully checked');
  await page.keyboard.press('Escape');
  await expect(pop).toHaveCount(0);
  await expect(log.locator('tbody tr').filter({ hasText: 'Check or Refresh' })).toHaveCount(1);
  await expect(log.locator('tbody tr').first().locator('td').nth(5)).toHaveText('1.1000');
  await page.setViewportSize({ width: 1440, height: 1500 });
  // Short columns stay on one line even next to a long Coverage note; only Coverage wraps.
  const lines = (cells: string) => log.evaluate((el, sel) => Array.from(el.querySelectorAll(sel)).slice(0, -1).map(c => { const r = document.createRange(); r.selectNodeContents(c); return new Set(Array.from(r.getClientRects()).map(b => Math.round(b.top))).size; }), cells);
  expect(new Set(await lines('thead th'))).toEqual(new Set([1]));
  expect(new Set(await log.locator('tbody tr').filter({ hasText: 'Partial · extra gap' }).evaluate(tr => Array.from(tr.querySelectorAll('td')).slice(0, -1).map(c => { const r = document.createRange(); r.selectNodeContents(c); return new Set(Array.from(r.getClientRects()).map(b => Math.round(b.top))).size; })))).toEqual(new Set([1]));
  await log.screenshot({ path: 'test-results/history-log-desktop.png' });
  await gapRow.getByRole('button', { name: /Partial · extra gap/ }).click();
  await expect(pop).toBeVisible();
  await page.screenshot({ path: 'test-results/history-popup-desktop.png', clip: { x: 0, y: Math.max(0, (await gapRow.boundingBox())!.y - 120), width: 1440, height: 520 } });
  await page.keyboard.press('Escape');
  await page.setViewportSize({ width: 1440, height: 1500 });
  await history.getByRole('button', { name: 'Net value', exact: true }).click();
  await history.getByRole('button', { name: '7D' }).click();
  await page.screenshot({ path: 'test-results/history-desktop.png', fullPage: false });
  await page.setViewportSize({ width: 390, height: 1600 });
  await page.screenshot({ path: 'test-results/history-mobile.png', fullPage: false });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('History explains how to start when nothing is saved yet', async ({ page }) => {
  await page.route('**/api/wallet-history/*/summary', route => route.fulfill({ json: { version: 1, address, updatedAt: null, points: [] } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const history = page.getByRole('region', { name: 'History', exact: true });
  await expect(history.getByText(/Saving is on \(every 1 hour\)/)).toBeVisible();
  await history.getByRole('button', { name: 'Open Alerts' }).click();
  await expect(page).toHaveURL(/section=alerts/);
});
