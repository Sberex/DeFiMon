import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import type { PoolPosition, PoolResult } from '../src/pools';
/** Made-up pool positions, too small for a line of their own on Simple view. */
const coin = (n: number, symbol: string, usd: number) => ({ address: `0x${String(n).repeat(40)}`, symbol, decimals: 18, balance: usd, fees: 0, priceUsd: 1, valueUsd: usd, feesUsd: 0 });
const pool = (id: string, usd: number, over: Partial<PoolPosition> = {}): PoolPosition => ({ id, tokenId: id, pool: `0x${'5'.repeat(40)}`, liquidity: '100', tokens: [coin(1, 'WETH', usd / 2), coin(2, 'USDC', usd / 2)], liquidityUsd: usd, feesUsd: 0, netValueUsd: usd, feeTier: 500, inRange: true, stakedIn: 'the pool’s gauge', url: 'https://aero.xyz', notes: [], ...over });
const aero = (network: 'base' | 'ethereum', positions: PoolPosition[]): PoolResult => ({ network, chain: network === 'base' ? 'Base' : 'Ethereum', exchange: 'aero', name: 'Aero Slipstream', status: 'ok', blockNumber: '1000', coverage: 'All positions.', receiptTokens: [], positions });
const portfolio = { ...example, uniswap: [], liquidity: [aero('base', [pool('42', 90), pool('43', 60, { inRange: false })]), aero('ethereum', [pool('44', 50)])] };
for (const width of [1440, 390]) test(`liquidity pools stand in the table of positions and in Simple view at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio })); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', opportunities: [], networks: [] } }));
  await page.route('**/api/wallet-history/**', r => r.fulfill({ status: 404, json: {} })); await page.route('**/api/exits', r => r.fulfill({ status: 503, json: {} }));
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const table = page.getByRole('table', { name: /Checked lending, borrowing, deposit and liquidity pool/ }), rows = table.locator('.position-data-row');
  await page.getByLabel(/^Position type/).selectOption('pool'); await expect(rows).toHaveCount(3);
  await expect(rows.first()).toContainText('Aero Slipstream'); await expect(rows.first()).toContainText('WETH / USDC · #42'); await expect(rows.first()).toContainText('Staked · In range'); await expect(rows.nth(1)).toContainText('Staked · Out of range');
  await page.getByLabel('Search positions', { exact: true }).fill('#44'); await expect(rows).toHaveCount(1); await expect(rows).toContainText('Ethereum');
  await rows.getByRole('button', { name: 'Expand WETH / USDC · #44 on Ethereum' }).click(); await expect(table.locator('.position-detail-row')).toContainText('Swap fee: 0.05%');
  await page.getByLabel('Search positions', { exact: true }).fill(''); await page.locator('.positions-workspace').scrollIntoViewIfNeeded(); await page.locator('.positions-workspace').screenshot({ path: `test-results/pools-table-${width}.png` }); await fits();
  await page.goto(`/?wallet=${example.address}&section=simple`); await page.getByText('Where is the money?').click(); const inside = page.locator('.simple-places li details'); await inside.locator('summary').click();
  await expect(inside.locator('li').filter({ hasText: 'Aero Slipstream' }).first()).toContainText('Base, 2 positions'); await expect(inside.locator('li').filter({ hasText: 'Aero Slipstream' }).first()).toContainText('$150'); await expect(inside.locator('li').filter({ hasText: 'Aero Slipstream' }).nth(1)).toContainText('Ethereum, 1 position');
  await page.locator('.simple-places').screenshot({ path: `test-results/simple-inside-${width}.png` }); await fits();
});
