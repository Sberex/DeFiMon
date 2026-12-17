import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
// Hidden page /protocols: the list of protocols DeFiMon does not support (fixture: the two rebuilt wallets, 17 Dec 2026).
const fixture = JSON.parse(readFileSync(new URL('./fixtures/unsupported-protocols.json', import.meta.url), 'utf8'));

test('hidden protocols page lists unsupported protocols once and shows resolved ones separately', async ({ page }) => {
  await page.route('**/api/unsupported-protocols', route => route.fulfill({ json: fixture }));
  await page.goto('/protocols');
  await expect(page.getByRole('heading', { name: 'Protocols DeFiMon does not support' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  const table = page.getByRole('table');
  await expect(table.getByRole('rowheader', { name: /InsuranceCapitalLayer/ })).toBeVisible();
  await expect(table.getByRole('rowheader', { name: /VaultBundlesV1/ })).toHaveCount(0);
  await page.getByRole('button', { name: /Resolved \(1\)/ }).click();
  await expect(table.getByRole('rowheader', { name: /VaultBundlesV1/ })).toBeVisible();
  await expect(table.getByText('now Morpho, rebuilt in History')).toBeVisible();
  await table.locator('summary', { hasText: '2' }).first().click();
  await expect(table.getByText(/0x5929…f7b8/)).toBeVisible();
  await page.getByRole('button', { name: 'All' }).click();
  await page.getByRole('searchbox', { name: 'Search protocols' }).fill('insurance');
  await expect(table.locator('tbody tr')).toHaveCount(1);
});
