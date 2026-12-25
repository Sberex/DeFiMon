import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import { arcusFixture, asterFixture, lighterFixture, unreadFixture } from './fixtures/exchanges';
for (const width of [1440, 390]) test(`Exchanges are shown and counted at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, protocols: [], wallets: [], exchanges: [lighterFixture, asterFixture, arcusFixture, unreadFixture] } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto(`/?section=overview&wallet=${example.address}`);
  const lighter = page.getByRole('region', { name: 'Lighter', exact: true }), aster = page.getByRole('region', { name: 'Aster', exact: true }), arcus = page.getByRole('region', { name: 'Arcus', exact: true });
  await expect(lighter).toContainText('Net value $54,900.00'); await expect(aster).toContainText('Net value $4,720.00'); await expect(arcus).toContainText('Net value $6,000.00');
  // 42,000 on trading accounts, 12,900 in pool and stake, 4,720 and 6,000 elsewhere. The size of the trades is not in it.
  await expect(page.getByText('$65,620.00').first()).toBeVisible();
  await expect(page.getByText('Lighter on Robinhood Chain did not answer.')).toBeVisible();
  const trades = lighter.getByRole('table', { name: 'Open positions on Lighter' }); await expect(trades.locator('tbody tr')).toHaveCount(10);
  await lighter.getByRole('button', { name: 'Show all 13 positions' }).click(); await expect(trades.locator('tbody tr')).toHaveCount(13);
  await expect(trades.locator('tbody tr').first()).toContainText('31.40% away'); await expect(lighter.getByRole('table', { name: 'Pools, vaults and staking on Lighter' })).toContainText('12.5 LIT of it are rewards.');
  await expect(aster).toContainText('No price for NOPE'); await expect(arcus).toContainText('Long BTC, $18,000.00. Forced close 32.00% away');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOT) { await lighter.screenshot({ path: `${process.env.SHOT}-lighter-${width}.png` }); await arcus.screenshot({ path: `${process.env.SHOT}-arcus-${width}.png` }); await aster.screenshot({ path: `${process.env.SHOT}-aster-${width}.png` }); }
  await page.goto(`/?section=risk&wallet=${example.address}`);
  const accounts = page.getByRole('region', { name: 'What could you lose?', exact: true }).getByRole('region', { name: 'Trading accounts' });
  await expect(accounts.locator('tbody tr').filter({ hasText: 'pBTC3x' }).first()).toContainText('Prices fall 32%'); await expect(accounts.locator('tbody tr').filter({ hasText: 'Lighter' }).first()).toContainText('fall 18%');
  await expect(page.getByRole('region', { name: 'Lighter', exact: true })).not.toContainText('Pools, vaults and staking');
  if (process.env.SHOT) await accounts.screenshot({ path: `${process.env.SHOT}-risk-${width}.png` });
  await page.goto(`/?section=simple&wallet=${example.address}`); await expect(page.getByRole('region', { name: 'Simple view' })).toContainText('Lighter on Robinhood Chain could not be read');
  if (process.env.SHOT) await page.getByRole('region', { name: 'Simple view' }).screenshot({ path: `${process.env.SHOT}-simple-${width}.png` });
});
