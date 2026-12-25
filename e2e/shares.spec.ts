import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import { ryskShares } from './fixtures/shares';
for (const width of [1440, 390]) test(`Shares of option vaults are shown and counted at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, protocols: [], wallets: [], uniswap: [], liquidity: [ryskShares] } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto(`/?section=overview&wallet=${example.address}`);
  const card = page.getByRole('article', { name: 'Rysk vaults · HyperEVM' }), rows = card.locator('tbody > tr'), one = rows.filter({ hasText: 'Accumulator HYPE' });
  await expect(card).toContainText('Net value: $115,709.13'); await expect(page.getByText('$115,709.13').first()).toBeVisible();
  for (const text of ['Not collected yet: 1,500 shares', 'Buy 1,800 HYPE at 55 USDC each', 'Until 1 January 2027, 08:00 UTC', 'Deposit that waits for the next round', 'Ready to collect', '+5.26%', '+$5,000.00 since 30 November 2026', 'Against keeping USDC']) await expect(one).toContainText(text);
  await expect(rows.filter({ hasText: 'Hyperion' })).toContainText('Counts as used today'); await expect(rows.filter({ hasText: 'Hyperion' })).toContainText('−$500.00 in 14 days');
  await one.getByText('Position details').click(); const facts = card.locator('.yb-details'); for (const text of ['$66.67', 'The product’s own price: $66.34, set on 18 December 2026', '95,000 USDC', '21.4%', '−10.80%, −36.00%', 'Rysk handles withdrawals on Fridays']) await expect(facts).toContainText(text);
  expect((await facts.locator('dl').boundingBox())!.width).toBeLessThanOrEqual((await card.boundingBox())!.width);
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}-shares-${width}.png` });
  // The same holding in the table of positions, with nothing borrowed.
  const table = page.getByRole('region', { name: 'Positions workspace' }), row = table.locator('.position-data-row', { hasText: 'Accumulator HYPE' }); await expect(row).toContainText('No loan of your own'); await expect(row).toContainText('$5,000.00');
  await row.getByRole('button').first().click(); await expect(table.getByRole('region', { name: 'Accumulator HYPE', exact: true })).toContainText('Your part of the promise to buy');
  if (process.env.SHOT) await table.screenshot({ path: `${process.env.SHOT}-table-${width}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.goto(`/?section=simple&wallet=${example.address}`); await expect(page.getByRole('region', { name: 'Simple view' })).toContainText('$115,709');
});
