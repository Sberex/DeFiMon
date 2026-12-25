import { test, expect } from '@playwright/test';
import { emptyCookbook, updateCookbook } from '../src/cookbook';
import { example } from '../src/example';
import type { ExchangeResult, ExchangeShare } from '../src/exchanges';
import type { MerklProgramme } from '../src/merkl-programmes';
import type { PoolPosition, PoolResult } from '../src/pools';
import { snapshot } from '../tests/fixtures/cookbook';
/** Made-up positions in one pool that Merkl pays $100 a day: one in range, one out of range, and one that is younger than 30 days. */
const POOL = `0x${'5'.repeat(64)}`, coin = (address: string, symbol: string, balance: number, priceUsd: number) => ({ address, symbol, decimals: 18, balance, fees: 0, priceUsd, valueUsd: balance * priceUsd, feesUsd: 0 });
const one: PoolPosition = {
  id: '7', tokenId: '7', pool: POOL, liquidity: '100', activeLiquidity: '1000', tokens: [coin(`0x${'1'.repeat(40)}`, 'WETH', 2, 2500), coin(`0x${'2'.repeat(40)}`, 'USDC', 5000, 1)], liquidityUsd: 10_000, feesUsd: 0, netValueUsd: 10_000, feeTier: 500, inRange: true, tickLower: -10, tickUpper: 10, url: 'https://app.uniswap.org/positions/v4/monad/7', notes: [],
  profit: { days: 30, startBlock: '1', endBlock: '2', averageUsd: 10_000, resultUsd: 50, feesUsd: 60, impermanentLossUsd: -10 }, merklPaid: { usd: 200, days: 30, sameSize: true },
};
const away: PoolPosition = { ...one, id: '8', tokenId: '8', inRange: false, merklPaid: undefined }, young: PoolPosition = { ...one, id: '9', tokenId: '9', liquidity: '200', merklPaid: { usd: 12, days: 30, sameSize: false } };
const result: PoolResult = { network: 'monad', chain: 'Monad', exchange: 'uniswap', name: 'Uniswap v4', status: 'ok', blockNumber: '1000', coverage: 'All positions.', receiptTokens: [], positions: [one, away, young] };
const programme: MerklProgramme = { id: 'p1', opportunity: 'o1', name: 'Provide liquidity to WETH-USDC', url: 'https://app.merkl.xyz/opportunities/o1', chainId: 143, access: 'open', places: [`pool:143:${POOL}|supply`], netOf: [], apr: .1825, dailyUsd: 100, sharedUsd: 200_000, steady: false, startsAt: '2026-12-01T00:00:00Z', endsAt: '2099-01-02T00:00:00Z', above: [], aboveOpportunities: [], noDebtIn: [], excludedWallets: [], pool: { fees: .7, token0: .15, token1: .15, outOfRange: false } };
for (const width of [1440, 390]) test(`every pool position shows its own Merkl reward at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const merkl = { networks: [{ chain: 'Monad', status: 'ok', readAt: '2026-12-25T12:00:00Z' }], programmes: [programme], paid: [{ opportunity: 'o1', day: '2026-12-24', usd: 26 }] };
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, liquidity: [result], merkl } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', opportunities: [], networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const card = page.getByRole('article', { name: 'Uniswap v4 · Monad' }), row = (id: string) => card.locator('tbody > tr', { hasText: `#${id}` });
  // 0.7 × 10% of the liquidity + 0.3 × 5% of the money = 8.5% of $100 a day, on $10,000.
  for (const text of ['Merkl pays 31.03% a year now', 'About $258.54 a month', 'The average of this pool is 18.25%.', 'until 2 Jan 2099', 'Paid for your positions in this pool on 24 Dec: $26.00', 'Merkl rewards: +$200.00', '+$250.00 in 30 days']) await expect(row('7')).toContainText(text);
  await expect(row('7').getByRole('link', { name: 'Provide liquidity to WETH-USDC' })).toHaveAttribute('href', programme.url);
  await expect(row('8')).toContainText('+$50.00 in 30 days'); await expect(row('8')).toContainText('Merkl pays for this pool. This position is out of range, so it earns nothing now.'); await expect(row('8')).not.toContainText('a year now');
  // What was paid for another size stays out of the result.
  await expect(row('9')).toContainText('+$50.00 in 30 days'); await expect(row('9')).toContainText('Merkl paid $12.00 in 30 days. The position had another size then, so this is not in the result.');
  await expect(page.getByRole('table', { name: 'Merkl rewards in your rates' })).toContainText('2 positions');
  await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: `test-results/pool-rewards-${width}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
for (const width of [1440, 390]) test(`shares of exchanges show their Merkl reward, and Cookbook leaves out one that has ended, at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  const GM = `0x${'6'.repeat(40)}`, share: ExchangeShare = { id: GM, name: 'GM ETH/USD [WETH-USDC]', kind: 'pool', url: null, amount: 1_000, symbol: 'GM', coin: 'USDC', valueUsd: 12_000, paidUsd: null, resultUsd: null, wayOut: 'At once', freeOn: null, notes: [], token: { chain: 'Arbitrum', address: GM } };
  const paid: MerklProgramme = { ...programme, id: 'p2', opportunity: 'o2', name: 'Hold GM ETH/USD', chainId: 42161, places: [`token:42161:${GM}|supply`], dailyUsd: 100, sharedUsd: 730_000, apr: .05, pool: undefined };
  const exchanges: ExchangeResult[] = [{ exchange: 'gmx', url: 'https://app.gmx.io', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares: [share] }];
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, exchanges, merkl: { networks: [{ chain: 'Arbitrum', status: 'ok', readAt: '2026-12-25T12:00:00Z' }], programmes: [paid] } } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', opportunities: [], networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  const saved = snapshot(.4); saved.protocols[0]!.positions[0]!.assets[0]!.merklSupplyRate = { apr: .05, note: '', components: [{ id: 'x', name: 'Lend Collateral', listedApr: .05, appliedApr: .05, note: '', endsAt: '2026-12-01T00:00:00Z' }] };
  await page.route('**/api/cookbook', r => r.fulfill({ json: { data: updateCookbook(emptyCookbook(), saved), persistence: { mode: 'local', synced: true } } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const card = page.getByRole('region', { name: 'GMX', exact: true });
  for (const text of ['Merkl pays 5.00% a year now', 'About $50.00 a month', 'until 2 Jan 2099', 'are not in Monthly NPL, but what Merkl pays for them is']) await expect(card).toContainText(text);
  await expect(card).not.toContainText('The average of this pool');
  await card.scrollIntoViewIfNeeded(); await card.screenshot({ path: `test-results/share-rewards-${width}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
  await page.goto('/?section=cookbook'); const cookbook = page.getByRole('region', { name: 'Cookbook', exact: true }); await cookbook.locator('.cookbook-position-group summary').click();
  await expect(cookbook.locator('.cookbook-entry')).toContainText('The Merkl reward “Lend Collateral” ended on 1 Dec 2026, so the rates here leave it out. At the snapshot the position earned 50.00% APR.'); await expect(cookbook.locator('.cookbook-apr')).toHaveText('40.00% APR');
  await cookbook.locator('.cookbook-entry').screenshot({ path: `test-results/cookbook-ended-${width}.png` });
});
