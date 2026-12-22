import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
// Measured again every month: the expected figures follow the file.
const rates = JSON.parse(readFileSync('config/risk-rates.json', 'utf8')), btcFall = rates.badMonth.fallPercent.BTC, broken = rates.coinBreak.other;
const address = '0x5ca1ab1e0000000000000000000000000000beef', usd3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', wbtc = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
const asset = (symbol: string, token: string, supplied: number, borrowed: number, limit: number | null, apr: number) => ({ symbol, address: token, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, liquidationThreshold: limit, liquidationPriceUsd: null, ...(borrowed ? { borrowRate: { apr, note: '' } } : { supplyRate: { apr, note: '' } }) });
const position = (id: string, label: string, suppliedUsd: number, debtUsd: number, healthFactor: number, assets: object[]) => ({ id, label, suppliedUsd, debtUsd, risk: 'lower', healthFactor, notes: [], assets });
const portfolio = { address, chain: 'Ethereum', updatedAt: new Date().toISOString(), blockNumber: '1', wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', chain: 'Ethereum', status: 'ok', coverage: '', positions: [
  position('loop', 'USD3 / USDC', 100_000, 88_000, 1.0398, [asset('USD3', usd3, 100_000, 0, 0.915, 0.07), asset('USDC', usdc, 0, 88_000, null, 0.075)]),
  position('btc', 'WBTC / USDC', 40_000, 20_000, 1.6, [asset('WBTC', wbtc, 40_000, 0, 0.8, 0), asset('USDC', usdc, 0, 20_000, null, 0.05)]) ] }] };
for (const width of [1440, 390]) test(`Risk Assessment shows possible losses in dollars, ${width}px wide`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio })); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } })); await page.route('**/api/safety-grades', r => r.fulfill({ status: 503, json: {} })); await page.route('**/api/exits', r => r.fulfill({ status: 503, json: {} }));
  await page.goto(`/?wallet=${address}&section=risk`);
  const section = page.getByRole('region', { name: 'What could you lose?', exact: true }), table = (name: string) => section.getByRole('region', { name, exact: true });
  const summary = section.locator('.loss-summary'); await expect(summary).toContainText(`In a bad month for crypto$${(400 * btcFall).toLocaleString('en-US')}${Math.round(400 * btcFall / 320)}% of your net value`); await expect(summary).toContainText('If 3Jane breaks$12,000'); await expect(summary).toContainText('Over 25% in one place3BitGo 63%, 3Jane 38%, Aave v3 100%');
  await expect(table('Scenarios').locator('tbody tr')).toHaveCount(4); await expect(table('Scenarios')).toContainText('3Jane breaks');
  const behind = table('Your money by issuer and protocol').locator('tbody tr'); await expect(behind.filter({ hasText: '3Jane' })).toContainText('Loans to companies'); await expect(behind.filter({ hasText: 'BitGo' })).toContainText('Not measured');
  const falls = table('Losses if crypto prices fall').locator('tbody tr'); await expect(falls.first()).toContainText('−$4,000'); await expect(falls.first()).toContainText('Falls 38%');
  await expect(section).toContainText('Of every $100 behind these loans, $88 is borrowed. A $2 fall comes out of your $12.');
  await expect(table('Losses if the coins behind dollar loans fall').locator('tbody tr').nth(1)).toContainText('−$1,000');
  await section.getByText('If loan rates rise').click(); await expect(table('Room for loan rates to rise').locator('tbody tr').nth(1)).toContainText('0.5 points');
  await section.getByText('Every position: three numbers').click(); await expect(table('Possible losses by position').locator('tbody tr').first()).toContainText('USD3 breaks');
  await section.getByText('Where these chances come from').click(); await expect(table('Measured chances')).toContainText(`${broken.percentAYear}%, likely ${broken.low}% to ${broken.high}%`); await expect(section).toContainText(`measured on ${new Date(rates.measured).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
