import { test, expect } from '@playwright/test';
import { combinedExample } from '../src/example';
import type { Portfolio } from '../src/types';

const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const portfolio: Portfolio = { ...combinedExample, wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', status: 'ok', chain: 'Ethereum', coverage: 'Ethereum main market', positions: [{ id: 'aave-main', label: 'Aave v3 · Main market', suppliedUsd: 3000, debtUsd: 0, healthFactor: null, risk: 'no-debt', notes: [], assets: [
  { symbol: 'USDC', address: usdc, supplied: 1000, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null },
  { symbol: 'WETH', address: weth, supplied: 1, borrowed: 0, priceUsd: 2000, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null },
] }] }] };

test('each position shows how much can be withdrawn now, capped by market liquidity', async ({ page }) => {
  const requests: unknown[] = [];
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: portfolio.address, status: 'ok', aprStatus: 'ok', updatedAt: portfolio.updatedAt, networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.route('**/api/pendle-safety-assets/*', r => r.fulfill({ json: { markets: [] } }));
  await page.route('**/api/withdrawable', r => { requests.push(r.request().postDataJSON()); return r.fulfill({ json: { network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', checkedAt: '2026-12-14T12:00:00Z', blockNumber: '123', assets: [
    { token: usdc, status: 'liquidity', amount: 5_000_000, note: 'Unborrowed cash held by this reserve.' },
    { token: weth, status: 'liquidity', amount: 0.25, note: 'Unborrowed cash held by this reserve.' },
  ] } }); });
  await page.goto('/');
  await page.getByLabel('Wallet address', { exact: true }).fill(portfolio.address);
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const table = page.locator('.consolidated-positions');
  await expect(table).toBeVisible();
  await table.getByRole('button', { name: /^Expand / }).first().click();
  const box = page.getByRole('region', { name: 'Withdrawable now' });
  await expect(box.locator('strong').first()).toHaveText('≈ $1,500.00');
  await expect(box).toContainText('Only 50.0% of your $3,000.00 supplied can leave the market right now.');
  await box.getByText('Withdrawable by asset').click();
  await expect(box).toContainText('WETH: 0.25 of 1');
  expect(requests).toEqual([{ address: portfolio.address, network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', tokens: [usdc, weth] }]);
});

test('Market Discovery shows utilization with a warning near 100%', async ({ page }) => {
  const loan = usdc, supply = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9';
  const market = (id: string, utilization: unknown) => ({ protocol: 'Morpho', network: 'ethereum', market: `0x${id.repeat(64)}`, label: 'Verified market', targetId: 'discovery-loans', supplyApr: 0, borrowApr: .04, lltv: .86, block: '123', url: 'https://app.morpho.org/', note: 'Native snapshot', supplyAsset: { address: supply, name: 'sUSDai', category: 'Savings stablecoin', intrinsicApr: .08 }, borrowAsset: { address: loan, name: 'USDC', category: 'Stablecoin' }, totalSupplyApr: .08, liquidity: { amount: Number(id) * 100, symbol: 'USDC', token: loan, note: 'Cash' }, liquidityUsd: Number(id) * 100, ...(utilization === undefined ? {} : { utilization }) });
  await page.route('**/api/market-discovery', r => r.fulfill({ json: { query: r.request().postDataJSON(), checkedAt: '2026-12-14T12:00:00Z', messages: [], coverage: [], markets: [market('3', { percent: 99.8, note: 'Borrowed ÷ supplied' }), market('2', { percent: 45.5, note: 'Borrowed ÷ supplied' }), market('1', null)] } }));
  await page.goto('/');
  const trigger = page.getByRole('button', { name: 'Open navigation' });
  if (await trigger.isVisible()) await trigger.click();
  await page.getByRole('button', { name: 'Market Discovery', exact: true }).click();
  const section = page.getByRole('region', { name: 'Market Discovery', exact: true });
  await section.getByRole('combobox', { name: 'Supply asset', exact: true }).fill('sUSDai');
  await section.getByRole('option').filter({ hasText: /^sUSDai/ }).click();
  await section.getByRole('button', { name: 'Search', exact: true }).click();
  const eth = section.getByRole('region', { name: 'Discovered markets on Ethereum', exact: true });
  await expect(eth.locator('thead th').nth(6)).toHaveText('Utilization');
  const cells = eth.locator('tbody tr td:nth-child(7)');
  await expect(cells.nth(0)).toContainText('99.80%');
  await expect(cells.nth(0)).toContainText('Fully borrowed');
  await expect(cells.nth(1)).toContainText('45.50%');
  await expect(cells.nth(2)).toContainText('Unavailable');
});
