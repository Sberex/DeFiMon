import { expect, test } from '@playwright/test';
const address = '0x5ca1ab1e0000000000000000000000000000beef', lender = '0x4000000000000000000000000000000000000004';
const asset = (symbol: string, token: string, supplied: number, borrowed = 0) => ({ symbol, address: token, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: 0, note: '' } });
const portfolio = { address, chain: 'Ethereum', updatedAt: new Date().toISOString(), blockNumber: '1', wallets: [], protocols: [{ id: 'morpho', name: 'Morpho', chain: 'Ethereum', status: 'ok', coverage: '', positions: [
  { id: 'loan', label: 'sUSDx loan', suppliedUsd: 90_000, debtUsd: 60_000, risk: 'lower', healthFactor: 1.4, notes: [], marketAddress: lender, assets: [asset('sUSDx', '0x3000000000000000000000000000000000000003', 90_000), asset('USDC', '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 0, 60_000)] },
  { id: 'deposit', label: 'stUSDy', suppliedUsd: 10_000, debtUsd: 0, risk: 'no-debt', healthFactor: null, notes: [], marketAddress: lender, assets: [asset('stUSDy', '0x5000000000000000000000000000000000000005', 10_000)] }] }] };
const reading = (token: string, redemption: object, sale: object) => ({ network: 'ethereum', token, checkedAt: '2026-12-22T18:00:00.000Z', redemption, sale });
const answers = [reading('0x3000000000000000000000000000000000000003', { state: 'part', amount: 8, paidIn: 'USDC' }, { state: 'quoted', usd: 30_000 }), reading('0x5000000000000000000000000000000000000005', { state: 'wait', amount: 10_000, days: 7, paidIn: 'USDY' }, { state: 'none', usd: null })];
for (const width of [1440, 390]) test(`Risk assessment shows what can be out today and why the rest cannot, ${width}px wide`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 }); const sent: unknown[] = []; let fail = true;
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio })); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } })); await page.route('**/api/safety-grades', r => r.fulfill({ json: { schemaVersion: 1, grades: [] } }));
  await page.route('**/api/exits', r => { sent.push(r.request().postDataJSON()); return fail ? r.fulfill({ status: 503, json: { error: 'The exit check is unavailable. Your balances are unchanged.' } }) : r.fulfill({ json: { exits: answers } }); });
  await page.goto(`/?wallet=${address}&section=risk`);
  const section = page.getByRole('region', { name: 'Can you get out today?', exact: true }); await expect(section.getByRole('alert')).toContainText('unavailable');
  fail = false; await section.getByRole('button', { name: 'Check again' }).click();
  const summary = section.locator('.exit-summary'); await expect(summary).toContainText('Out today$30,00030% of the value'); await expect(summary).toContainText('Out within 7 days$40,000'); await expect(summary).toContainText('You owe on loans$60,000');
  const rows = section.getByRole('region', { name: 'Ways out by coin' }).locator('tbody tr'); await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText('Mostly stuck'); await expect(rows.nth(0)).toContainText('Sold all at once it brings $30,000, 67% under its value. Its vault can pay almost nothing of it now, in USDC.');
  await expect(rows.nth(1)).toContainText('After a wait'); await expect(rows.nth(1)).toContainText('No buyer was found on Ethereum. Its vault pays after 7 days, in USDY.');
  // A loan is judged by what buyers pay for all of its collateral, not by the lender's price.
  await expect(section).toContainText('1 of your 1 loans would not be paid back by it.'); await expect(section.getByRole('region', { name: 'Loans that a sale would not pay back' }).locator('tbody tr')).toContainText('sUSDx loanMorpho · Ethereum$60,000$30,000$30,000');
  // The same test tells which positions have something wrong today; it is asked for once.
  const health = page.getByRole('region', { name: 'Is something wrong today?', exact: true }); await expect(health.locator('.loss-summary')).toContainText('Impaired1$30,000 of your money.');
  await expect(health.locator('tbody tr').first()).toContainText('Withdrawals of sUSDx are closed: its vault pays almost nothing today.');
  // Only coins and amounts are sent, and the page never scrolls sideways.
  expect(sent.at(-1)).toEqual({ coins: [{ network: 'ethereum', token: '0x3000000000000000000000000000000000000003', amount: 90_000, inVault: false, holders: [lender] }, { network: 'ethereum', token: '0x5000000000000000000000000000000000000005', amount: 10_000, inVault: false, holders: [lender] }] });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
