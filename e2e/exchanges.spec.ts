import { test, expect, type Locator } from '@playwright/test';
import { example } from '../src/example';
import { arcusFixture, asterFixture, borosFixture, gmxFixture, lighterFixture, unreadFixture, verantaFixture } from './fixtures/exchanges';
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
for (const width of [1440, 390]) test(`Trades with money of their own, rate swaps and pools are shown at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, protocols: [], wallets: [], exchanges: [gmxFixture, borosFixture, verantaFixture] } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto(`/?section=overview&wallet=${example.address}`);
  const [gmx, boros, veranta] = ['GMX', 'Boros', 'Veranta'].map(name => page.getByRole('region', { name, exact: true })) as [Locator, Locator, Locator];
  await expect(gmx).toContainText('Net value $7,950.00'); await expect(boros).toContainText('Net value $20,300.00'); await expect(veranta).toContainText('Net value $1,590.00'); await expect(page.getByText('$29,840.00').first()).toBeVisible();
  const trade = gmx.getByRole('table', { name: 'Open positions on GMX' }).locator('tbody tr').first(); await expect(trade).toContainText('Worth $4,900.00 with its $4,000.00 in WBTC'); await expect(trade).toContainText('Closing it now costs about $14.20'); await expect(trade).toContainText('-$100.00 not settled yet'); await expect(gmx).toContainText('Funding that is ready to collect: +$50.00');
  await expect(gmx.getByRole('table', { name: 'Pools, vaults and staking on GMX' })).toContainText('Holds WETH 55%, USDC 45%');
  const swaps = boros.getByRole('table', { name: 'Rate swaps on Boros' }).locator('tbody tr'); await expect(boros).toContainText('2 rate swaps on $580,000.00'); await expect(boros).not.toContainText('open position'); await expect(boros).toContainText('The rate swaps need 7.39% of this money.');
  await expect(swaps.first()).toContainText('Long: pays the fixed rate'); await expect(swaps.first()).toContainText('When the market’s rate falls to -42.00%'); await expect(swaps.nth(1)).toContainText('Far away');
  await expect(veranta.getByRole('table', { name: 'Coins on Veranta' })).toContainText('Waits in open orders');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOT) for (const [name, card] of [['gmx', gmx], ['boros', boros], ['veranta', veranta]] as const) await card.screenshot({ path: `${process.env.SHOT}-${name}-${width}.png` });
  await page.goto(`/?section=risk&wallet=${example.address}`);
  const accounts = page.getByRole('region', { name: 'What could you lose?', exact: true }).getByRole('region', { name: 'Trading accounts' }), row = accounts.locator('tbody tr').filter({ hasText: 'Boros' }).first();
  await expect(row).toContainText('By rates, not by prices'); await expect(row).toContainText('They need 7.4% of the money'); if (process.env.SHOT) await accounts.screenshot({ path: `${process.env.SHOT}-risk2-${width}.png` });
  await page.goto(`/?section=simple&wallet=${example.address}`); await expect(page.getByRole('region', { name: 'Simple view' })).toContainText('Its rate swaps need 7.4% of this money');
  if (process.env.SHOT) await page.getByRole('region', { name: 'Simple view' }).screenshot({ path: `${process.env.SHOT}-simple2-${width}.png` });
});
