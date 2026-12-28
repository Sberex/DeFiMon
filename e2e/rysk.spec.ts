import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import { ryskFixture } from './fixtures/rysk';
test('A settled option moves out of the open positions, also when its payout was not read in time', async ({ page }) => {
  const settled = { ...ryskFixture.positions[0], state: 'settled' as const, quantity: 0, locked: 0, grossUsd: 0, liabilityUsd: 0, netUsd: 0 };
  await page.route('**/api/portfolio/*', (r) =>
    r.fulfill({ json: { ...example, rysk: [{ ...ryskFixture, warnings: ['Rysk check timed out. Verified positions are shown.'], positions: [settled] }] } }),
  );
  await page.route('**/api/rewards/*', (r) =>
    r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }),
  );
  await page.route('**/api/safety-grades', (r) => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const card = page.getByRole('region', { name: 'Rysk Finance' });
  await expect(card).not.toContainText(/unresolved/i);
  await card.getByText('Settled positions (1)').click();
  await expect(card.getByRole('cell', { name: /^Settled/ })).toBeVisible();
  await card.getByText('Position details').click();
  await expect(card).toContainText('The payout transaction could not be verified this time.');
});
for (const width of [1440, 390])
  test('Rysk options remain separate from lending at ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.route('**/api/portfolio/*', (r) =>
      r.fulfill({
        json: {
          ...example,
          rysk: [
            {
              ...ryskFixture,
              status: 'ok',
              warnings: [],
              positions: [{ ...ryskFixture.positions[0], netUsd: 3100, liabilityUsd: 0, exercised: false }],
            },
            { ...ryskFixture, network: 'hyperevm', chain: 'HyperEVM', status: 'ok', warnings: [], positions: [] },
          ],
        },
      }),
    );
    await page.route('**/api/rewards/*', (r) =>
      r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }),
    );
    await page.route('**/api/safety-grades', (r) => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
    await page.goto('/?section=overview');
    await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
    await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
    const card = page.getByRole('region', { name: 'Rysk Finance' });
    await expect(card).toContainText('WETH covered call');
    await expect(card).toContainText('60 USDC');
    await expect(card).toContainText('Net value $3,100');
    await expect(card).toContainText('3,200 USDC per WETH');
    await expect(card).toContainText('Options seller · Call · European');
    await expect(card).toContainText('At or below strike: valued as 1 WETH returned');
    await expect(card.getByText(/HyperEVM · Block/)).toBeHidden();
    await card.getByText('Position details').click();
    await expect(card.getByText(/Full exercise/)).toBeVisible();
    await page.route('**/api/wallet-history/*/alerts',route=>{
      const rule=route.request().postDataJSON()
      expect(rule.rules.rysk).toEqual({enabled:true,proximityPercent:3,overdueHours:3})
      return route.fulfill({json:{wallet:{address:example.address,lastCheckedAt:'2026-12-20T17:00:00.000Z',manualLiquidationPrices:[],alerts:[{...rule,updatedAt:'2026-12-20T17:00:00.000Z'}]},persistence:{mode:'github',synced:true}}})
    })
    await card.getByLabel('Strike proximity (%)').fill('3')
    await card.getByRole('button',{name:'Enable Rysk alerts'}).click()
    await expect(card.getByRole('button',{name:'Disable Rysk alerts'})).toBeVisible()
  });
