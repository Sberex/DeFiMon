import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import type { PoolPosition, PoolResult } from '../src/pools';
const CBBTC = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', CRVUSD = '0xf939e0a03fb07f59a73314e73794be0e57ac1b4e', YB = '0x01791f726b4103694969820be083196cc7c045ff';
/** The simplest public test wallet of docs/amms/yieldbasis-specification.md, and a staked share and locked YB made up beside it. */
const share: PoolPosition = {
  id: '0x00000000000000000000000000000000000000a8', pool: '0x00000000000000000000000000000000000000b8', name: 'cbBTC market 8', liquidity: '1', liquidityUsd: 954976.23, feesUsd: 0, netValueUsd: 954976.23, feeTier: null, inRange: null, feesInside: true, url: 'https://yieldbasis.com/market/8', notes: ['To take out all coins yourself, you bring 1,482,329 crvUSD. That works at any size.'],
  tokens: [{ address: CBBTC, symbol: 'cbBTC', decimals: 8, balance: 50.389735, fees: 0, priceUsd: 48270.41, valueUsd: 2432333, feesUsd: 0 }, { address: CRVUSD, symbol: 'crvUSD', decimals: 18, balance: -1482329.25, fees: 0, priceUsd: 0.99665, valueUsd: -1477356.77, feesUsd: 0 }],
  loan: { market: 8, coin: 'cbBTC', amount: 19.783887, bookUsd: 1286284.33, strength: 2.547, paysUsd: 865804.71, smallCost: 0.0291, middle: 0.519, reserve: 0.00051, falls: Array.from({ length: 20 }, (_, i) => Math.max(0, [1, 0.87, 0.739, 0.605, 0.467, 0.327, 0.183, 0.036][i] ?? 0)), gone: 0.362 },
  profit: { days: 30, averageUsd: 1057803.86, resultUsd: -205655.25, feesUsd: 10115.47, impermanentLossUsd: -215770.72, startBlock: '1', endBlock: '2' },
};
const staked: PoolPosition = { ...share, id: '0x00000000000000000000000000000000000000a9', name: 'cbBTC market 4', stakedIn: 'the Yieldbasis gauge', netValueUsd: 1000100, liquidityUsd: 1000000, rewards: [{ address: YB, symbol: 'YB', amount: 1000, priceUsd: 0.1, valueUsd: 100 }], loan: { ...share.loan!, paysUsd: null, closed: true }, profit: { ...share.profit!, rewardsUsd: 11335.63 } };
const locked: PoolPosition = { ...share, id: '0x00000000000000000000000000000000000000aa', name: 'Locked YB', loan: undefined, profit: undefined, locked: true, liquidityUsd: 5682, netValueUsd: 5682, tokens: [{ address: YB, symbol: 'YB', decimals: 18, balance: 104530.34, fees: 0, priceUsd: 0.05436, valueUsd: 5682, feesUsd: 0 }], notes: ['Locked until 27 December 2029.'] };
const result: PoolResult = { network: 'ethereum', chain: 'Ethereum', exchange: 'yieldbasis', name: 'Yieldbasis', status: 'ok', blockNumber: '26699747', coverage: 'Every market.', receiptTokens: [], positions: [staked, share, locked] };
for (const width of [1440, 390]) test(`Yieldbasis is a protocol of its own at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, liquidity: [result] } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const card = page.getByRole('article', { name: 'Yieldbasis · Ethereum' }), rows = card.locator('tbody > tr'), one = rows.filter({ hasText: 'cbBTC market 8' });
  await expect(card).toContainText('Net value: $1,960,758.23'); await expect(rows).toHaveCount(3); await expect(one).toContainText('Not staked'); await expect(one).toContainText('Weakened');
  for (const text of ['$954,976.23', '19.783887 cbBTC', '−17.72%', '−$205,655.25 in 30 days', 'Trading fees after costs: +$10,115.47, 9.61% a year', '$865,804.71', 'Yieldbasis shows: $1,286,284.33']) await expect(one).toContainText(text);
  // The gap can close again, so it never gets a yearly rate.
  await expect(one.getByText('Change of the exit gap')).toHaveText('Change of the exit gap: −$215,770.72');
  // The same card and table as every other exchange, over the whole width.
  const pools = card.getByRole('table', { name: 'Yieldbasis positions on Ethereum' }); await expect(pools.getByRole('columnheader')).toHaveText(['Position', 'Balance', 'Unclaimed fees and rewards', 'Net value (USD)', 'A normal withdrawal pays', 'Against holding']);
  expect((await pools.boundingBox())!.width).toBeGreaterThanOrEqual((await card.boundingBox())!.width - 2);
  await expect(card.getByText('Your part of the pool’s loan')).toBeHidden(); await one.getByText('Position details').click(); const facts = card.locator('.yb-details'); await expect(facts).toContainText('1,482,329 crvUSD'); await expect(facts).toContainText('−26%, −53%, −82%'); await expect(facts).toContainText('51.9% above the market');
  // On a phone the table scrolls, and the facts stay as wide as the card.
  expect((await facts.locator('dl').boundingBox())!.width).toBeLessThanOrEqual((await card.boundingBox())!.width);
  const other = rows.filter({ hasText: 'cbBTC market 4' }); await expect(other).toContainText('Staked'); await expect(other).toContainText('Closed for new deposits: move or withdraw.'); await expect(other).toContainText('Refused'); await expect(other).toContainText('YB rewards: +$11,335.63');
  await expect(rows.filter({ hasText: 'Locked YB' })).toContainText('Locked until 27 December 2029.');
  // One row for each holding in the table, with its own filter, and nothing borrowed.
  const table = page.getByRole('region', { name: 'Positions workspace' }), row = table.locator('.position-data-row', { hasText: 'cbBTC market 8' }); await expect(row).toContainText('$0.00'); await expect(row).toContainText('Last 30 days, against keeping the coin'); await expect(row).toContainText('No loan of your own');
  await row.getByRole('button').first().click(); const opened = table.getByRole('region', { name: 'cbBTC market 8', exact: true }); await expect(opened).toContainText('Against keeping cbBTC'); await expect(opened).toContainText('−$205,655.25'); await expect(opened).toContainText('−17.72% in 30 days'); await expect(opened).toContainText('Your part of the pool’s loan'); await row.getByRole('button').first().click();
  await table.locator('summary', { hasText: /^Protocol/ }).click(); await table.getByLabel('Yieldbasis').check(); await expect(table.locator('.position-data-row')).toHaveCount(3);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
test('Simple view does not judge income it cannot see', async ({ page }) => {
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, protocols: [], wallets: [], liquidity: [result] } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.goto(`/?section=simple&wallet=${example.address}`);
  const simple = page.locator('#simple-view-panel');
  await expect(simple).toContainText('What your pools made or lost with fees and prices is not in here. It is on Wallet overview.');
  await expect(simple).not.toContainText('costs more than it earns');
});
