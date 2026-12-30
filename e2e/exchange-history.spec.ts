import { expect, test } from '@playwright/test';
import { example } from '../src/example';
import { exchangeReport } from '../tests/fixtures/exchange-report';
import { gmxInJanuary } from '../tests/fixtures/own-readings-report';
// What trades on an exchange brought, month by month, on History.
const address = example.address.toLowerCase(), report = exchangeReport(600, address);
for (const width of [1440, 390]) test(`History names funding, closed trades, fees and open trades at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/recent', route => route.fulfill({ json: { address, since: report.to, checkedAt: report.to, rows: [], failedNetworks: [] } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report }));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: { address, lastCheckedAt: report.to, manualLiquidationPrices: [], historySchedule: { enabled: true, intervalHours: 24, enabledAt: report.from, updatedAt: report.from } }, persistence: { mode: 'github', synced: true } } } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const statement = page.getByRole('region', { name: 'Statement', exact: true }), row = (name: string) => statement.getByRole('row', { name: new RegExp(`^${name}`) });
  await expect(row('Funding received')).toContainText('+$100.00'); await expect(row('Funding paid')).toContainText('−$45.00'); await expect(row('Closed trades')).toContainText('+$400.00'); await expect(row('Trading fees')).toContainText('−$25.00');
  await expect(row('Open trades')).toContainText('≈ +$50.00'); await expect(row('Other result on trading exchanges')).toContainText('≈ +$120.00'); await expect(row('You had on 1 Nov')).toContainText('What was on Nado is an estimate, between $9,400.00 and $10,600.00');
  await expect(page.getByRole('region', { name: 'Average APR' })).toContainText('Not counting +$55.00 of funding');
  await expect(page.getByRole('region', { name: 'Net value by network', exact: true }).getByRole('row', { name: /^Nado/ })).toContainText('$9,600.00');
  const trading = page.getByRole('region', { name: 'Trading accounts', exact: true }), nado = trading.getByRole('region', { name: 'Trading accounts table' }).getByRole('row', { name: /^Nado/ });
  for (const text of ['1 Nov to 10 Dec, 39 days', '+$600.00', '+6.70%', '+6.52%', '−3.10%', '6 Nov to 10 Nov']) await expect(nado).toContainText(text);
  await trading.getByText('Where each day’s result on Nado came from').click(); await expect(trading.getByRole('region', { name: 'Days on Nado' }).getByRole('row', { name: /^10 Dec, 00:00/ })).toContainText('Partly explained');
  await trading.getByText('Where each day’s result on GMX came from').click(); await expect(trading.getByText('GMX gives no complete list of trades and payments')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT) { await trading.screenshot({ path: `${process.env.SHOT}-trading-${width}.png` }); await statement.screenshot({ path: `${process.env.SHOT}-statement-${width}.png` }); await page.getByRole('region', { name: 'Months', exact: true }).screenshot({ path: `${process.env.SHOT}-months-${width}.png` }); await page.locator('.history-kpis').screenshot({ path: `${process.env.SHOT}-kpis-${width}.png` }); }
});
// GMX keeps no record of past days: the history there begins with the first value DeFiMon saved.
for (const width of [1440, 390]) test(`History begins with the first saved value of an exchange without records at ${width}`, async ({ page }) => {
  const own = await gmxInJanuary(address);
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address, updatedAt: own.to, status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/recent', route => route.fulfill({ json: { address, since: own.to, checkedAt: own.to, rows: [], failedNetworks: [] } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: own }));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: { address, lastCheckedAt: own.to, manualLiquidationPrices: [], historySchedule: { enabled: true, intervalHours: 24, enabledAt: own.from, updatedAt: own.from } }, persistence: { mode: 'github', synced: true } } } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const months = page.getByRole('region', { name: 'Months', exact: true }), statement = page.getByRole('region', { name: 'Statement', exact: true }), gmx = page.getByRole('region', { name: 'Net value by network', exact: true }).getByRole('row', { name: /^GMX/ });
  await expect(gmx).toContainText('Not known'); await expect(gmx).toContainText('$10,000.00'); await expect(gmx).toContainText('$13,000.00');
  await expect(statement.getByRole('row', { name: /^Counted for the first time, without a history/ })).toContainText('+$10,000.00'); await expect(statement.getByRole('row', { name: /^Other result on trading exchanges/ })).toContainText('+$1,000.00');
  await expect(months).toContainText('was counted for the first time, without a history (GMX)');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  if (process.env.SHOT) { await statement.screenshot({ path: `${process.env.SHOT}-own-statement-${width}.png` }); await months.screenshot({ path: `${process.env.SHOT}-own-months-${width}.png` }); await page.getByRole('region', { name: 'Net value by network', exact: true }).screenshot({ path: `${process.env.SHOT}-own-networks-${width}.png` }); }
});
