import { test, expect, type Locator } from '@playwright/test';
import { example } from '../src/example';
import type { HyperliquidResult } from '../src/hyperliquid';
import { gainsFixture, lighterFixture, ostiumFixture } from './fixtures/exchanges';
import { hyperliquidFixture } from './fixtures/hyperliquid';
/** A second account that bets on falling prices: 30,000 of its own money, short 100,000 ETH and 20,000 SOL. */
const short = (coin: string, valueUsdc: number, needsUsdc: number) => ({ coin, dex: null, kind: 'crypto' as const, side: 'short' as const, size: 1, entryPrice: valueUsdc, markPrice: valueUsdc, liquidationPrice: valueUsdc * 1.2, valueUsdc, unrealizedPnlUsdc: 0, marginUsdc: 2_000, leverage: 10, isolated: false, needsUsdc, pool: 0, fundingUsdc: 0, fundingApr: 0.05 });
const row = (table: Locator, text: string) => table.locator('tbody tr').filter({ hasText: text }).first();
const result: HyperliquidResult = { ...hyperliquidFixture, accounts: [hyperliquidFixture.accounts[0]!, { ...hyperliquidFixture.accounts[0]!, address: '0x' + 'b'.repeat(40), name: 'Shorts', perpUsdc: 30_000, netUsdc: 30_000, officialUsdc: 30_000, balances: [], loans: [], loanHealthFactor: null, vaults: [], staked: null, pools: [{ equityUsdc: 30_000, needsUsdc: 2_000, balances: false }], perps: [short('ETH', 100_000, 1_500), short('SOL', 20_000, 500)] }] };
for (const width of [1440, 390]) test(`Risk assessment shows falling and rising prices at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, protocols: [], wallets: [], hyperliquid: result } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.goto(`/?section=risk&wallet=${example.address}`);
  const view = page.getByRole('region', { name: 'What could you lose?', exact: true });
  const accounts = view.getByRole('region', { name: 'Trading accounts' });
  // Spare money 28,000 against 120,000 of shorts plus 2,000 of margin that grows with them: 23.0%.
  await expect(row(accounts, 'Shorts')).toContainText('Prices rise 23%');
  await expect(row(accounts, 'Shorts')).toContainText('Watch closely');
  await expect(row(accounts, 'Main account')).toContainText('Prices fall 50% or rise 50%');
  const rising = view.getByRole('region', { name: 'Losses if prices rise' });
  await expect(row(rising, 'ETH')).toContainText('Rises 28%');
  await expect(row(rising, 'SOL')).toContainText('−$2,000');
  await expect(view.getByRole('region', { name: 'Scenarios' })).toContainText('A month of fast rising prices');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOT) await view.screenshot({ path: `${process.env.SHOT}-${width}.png` });
});
for (const width of [1440, 390]) test(`Risk assessment adds up every bet and says when the money is free at ${width}`, async ({ page }) => {
  const wbtc = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', btc = { ...lighterFixture.accounts[0]!.trades[0]!, id: 'BTC', market: 'BTC', coin: 'BTC', sizeUsd: 90_000, closePrice: null, maintenanceUsd: 1_800 };
  // A bad day of 9,000, a market that trades 300,000 a day, and a price 1.6% above the price outside.
  const [sol] = lighterFixture.accounts[0]!.trades.slice(1, 2), badDay = { known: 1, days: 365, usd: 9_000, worst: { usd: 14_000, on: '2026-02-05' } };
  const lighter = { ...lighterFixture, accounts: [{ ...lighterFixture.accounts[0]!, badDay, trades: [{ ...btc, facts: { day: 300_000, apart: 0.0004 } }, { ...sol!, facts: { day: 5_000_000, apart: 0.016 } }] }] };
  const tradingDays = { worst: { on: '2026-02-05', moves: { BTC: 0.12, SOL: 0.16 }, missing: [] }, crash: { on: '2025-10-10', moves: { BTC: -0.14, SOL: -0.31 }, missing: [] } };
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...example, tradingDays, protocols: [], wallets: [{ chain: 'Ethereum', status: 'ok', tokens: [{ address: wbtc, symbol: 'WBTC', balance: 1, priceUsd: 100_000, valueUsd: 100_000 }], pricedValueUsd: 100_000, unpricedCount: 0, coverage: '' }], exchanges: [lighter, gainsFixture, ostiumFixture] } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: example.address, status: 'ok', aprStatus: 'ok', networks: [] } }));
  await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.route('**/api/exits', r => r.fulfill({ json: { exits: [{ network: 'ethereum', token: wbtc, checkedAt: '2026-12-25T09:00:00.000Z', redemption: { state: 'unknown', amount: null }, sale: { state: 'quoted', usd: 99_900, fair: true, source: 'an exchange' } }] } }));
  await page.goto(`/?section=risk&wallet=${example.address}`);
  const bets = page.getByRole('region', { name: 'What your wallet really bets on', exact: true });
  await expect(row(bets.getByRole('region', { name: 'What your wallet bets on, by coin' }), 'BTC')).toContainText('$10,000');
  await expect(bets).toContainText('BTC: you own $100,000 and are short $90,000. Together you gain or lose like $10,000 of BTC. 90% of the larger side is hedged.');
  await expect(bets).toContainText('The exchange can’t see the BTC that you hold elsewhere.');
  await expect(row(bets.getByRole('region', { name: 'Spare money by trading account' }), 'Lighter')).toContainText('Prices rise');
  const spare = row(bets.getByRole('region', { name: 'Spare money by trading account' }), 'Lighter');
  await expect(spare).toContainText('−$9,000'); await expect(spare).toContainText('bad days');
  await expect(bets).toContainText('One day in 40 should be as bad as these worst days. DeFiMon checks this every month with');
  await expect(bets).toContainText('the worst day for these trades was 5 February 2026. They would have lost $14,000.');
  await expect(bets).toContainText('BTC on Lighter: your short of $90,000 is 30% of what its market trades in a day.');
  await expect(bets).toContainText('SOL on Lighter: the exchange’s price is 1.6% above the price outside.');
  const scenarios = page.getByRole('region', { name: 'Scenarios' });
  await expect(scenarios).toContainText('5 February 2026 again');
  await expect(scenarios).not.toContainText('10 October 2025 again'); // These trades gain on that day.
  const free = page.getByRole('region', { name: 'When can you have it?', exact: true });
  await expect(free).toContainText('Within a week'); await expect(row(free, 'Locked gUSDC')).toContainText('Locked until');
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOT) { await bets.screenshot({ path: `${process.env.SHOT}-bets-${width}.png` }); await page.getByRole('region', { name: 'What could you lose?', exact: true }).screenshot({ path: `${process.env.SHOT}-lose-${width}.png` }); await free.screenshot({ path: `${process.env.SHOT}-free-${width}.png` }); }
});
