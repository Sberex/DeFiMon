import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
// Measured again every month: the expected figures follow the file.
const rates = JSON.parse(readFileSync('config/risk-rates.json', 'utf8')), btcFall = rates.badMonth.fallPercent.BTC, broken = rates.coinBreak.other;
const lowerFrom: number = JSON.parse(readFileSync('config/config.json', 'utf8')).riskLevels.standard.watchBelow;
const address = '0x5ca1ab1e0000000000000000000000000000beef', usd3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', wbtc = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
const asset = (symbol: string, token: string, supplied: number, borrowed: number, limit: number | null, apr: number) => ({ symbol, address: token, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, liquidationThreshold: limit, liquidationPriceUsd: null, ...(borrowed ? { borrowRate: { apr, note: '' } } : { supplyRate: { apr, note: '' } }) });
/** 80% lent out. Past 90% the rate climbs to 40%. */
const pool = (id: string, borrowed: number, apr: number) => ({ borrowRate30d: 0.061, loanRate: { model: 'lines', pool: id, borrowed, supplied: borrowed / 0.8, today: apr, curve: [{ to: 0.9, a: 0, m: apr / 0.8 }, { a: 0.4 - 10 * (0.4 - apr * 1.125), m: 10 * (0.4 - apr * 1.125) }] } });
const position = (id: string, label: string, suppliedUsd: number, debtUsd: number, healthFactor: number, assets: object[]) => ({ id, label, suppliedUsd, debtUsd, risk: 'lower', healthFactor, notes: [], assets });
const portfolio = { address, chain: 'Ethereum', updatedAt: new Date().toISOString(), blockNumber: '1', wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', chain: 'Ethereum', status: 'ok', coverage: '', positions: [
  position('loop', 'USD3 / USDC', 100_000, 88_000, 1.0398, [asset('USD3', usd3, 100_000, 0, 0.915, 0.07), { ...asset('USDC', usdc, 0, 88_000, null, 0.075), ...pool('small', 200_000, 0.075) }]),
  position('btc', 'WBTC / USDC', 40_000, 20_000, 1.6, [{ ...asset('WBTC', wbtc, 40_000, 0, 0.8, 0), poolFree: 10_000 }, { ...asset('USDC', usdc, 0, 20_000, null, 0.05), ...pool('large', 1_000_000, 0.05) }]) ] }] };
for (const width of [1440, 390]) test(`Risk assessment shows possible losses in dollars, ${width}px wide`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio })); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } })); await page.route('**/api/safety-grades', r => r.fulfill({ status: 503, json: {} })); await page.route('**/api/exits', r => r.fulfill({ status: 503, json: {} }));
  await page.goto(`/?wallet=${address}&section=risk`);
  const section = page.getByRole('region', { name: 'What could you lose?', exact: true }), table = (name: string) => section.getByRole('region', { name, exact: true });
  const summary = section.locator('.loss-summary'); await expect(summary).toContainText(`In a bad month for crypto$${(400 * btcFall).toLocaleString('en-US')}${Math.round(400 * btcFall / 320)}% of your net value`); await expect(summary).toContainText('If 3Jane breaks$12,000'); await expect(summary).toContainText('Over 25% in one place3BitGo 63%, 3Jane 38%, Aave v3 100%');
  await expect(table('Scenarios').locator('tbody tr')).toHaveCount(5); await expect(table('Scenarios')).toContainText('3Jane breaks'); await expect(table('Scenarios')).toContainText('Every pool you borrow from is full for 7 days');
  const behind = table('Your money by issuer and protocol').locator('tbody tr'); await expect(behind.filter({ hasText: '3Jane' })).toContainText('Loans to companies'); await expect(behind.filter({ hasText: 'BitGo' })).toContainText('Not measured');
  await section.getByText('How each of them works, and how you get out').click(); const works = table('How each protocol works').locator('tbody tr'); await expect(works.filter({ hasText: '3Jane' })).toContainText('No loans here');
  await expect(works.filter({ hasText: 'Aave v3' })).toContainText('Chainlink’s market price'); await expect(works.getByRole('link', { name: 'Source for Aave v3' })).toHaveAttribute('href', /aave\.com/);
  const falls = table('Losses if crypto prices fall').locator('tbody tr'); await expect(falls.first()).toContainText('−$4,000'); await expect(falls.first()).toContainText('Falls 38%');
  await expect(section).toContainText('Of every $100 behind these loans, $88 is borrowed. A $2 fall comes out of your $12.');
  await expect(table('Losses if the coins behind dollar loans fall').locator('tbody tr').nth(1)).toContainText('−$1,000');
  await section.getByText('If loan rates rise').click(); const room = table('Room for loan rates to rise').locator('tbody tr').filter({ hasText: 'USD3 / USDC' }); for (const text of ['0.5 points', '6.10% over 30 days', '80% lent out', '40.0%', 'After 43 days', '44%']) await expect(room).toContainText(text); await room.scrollIntoViewIfNeeded();
  await section.getByText('If you want your lent money back today').click(); await expect(table('Deposits that are lent out').locator('tbody tr')).toContainText('$10,000');
  await section.getByText('Every position: three numbers').click(); await expect(table('Possible losses by position').locator('tbody tr').first()).toContainText('USD3 breaks');
  await section.getByText('Where these chances come from').click(); await expect(table('Measured chances')).toContainText(`${broken.percentAYear}%, likely ${broken.low}% to ${broken.high}%`); await expect(section).toContainText(`measured on ${new Date(rates.measured).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })}`);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
for (const width of [1440, 390]) test(`A planned step is tested with and without it, ${width}px wide`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio })); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } })); await page.route('**/api/safety-grades', r => r.fulfill({ json: {} }));
  await page.goto(`/?wallet=${address}&section=risk`);
  const section = page.getByRole('region', { name: 'Try a step before you take it', exact: true }), rows = section.getByRole('region', { name: 'If you don’t and if you do' }).locator('tbody tr'), answer = section.getByRole('status'), field = (name: string) => section.getByLabel(name, { exact: true });
  await field('Loan').selectOption({ index: 1 }); await field('Borrow').fill('10,000');
  // 40,000 of WBTC at 80% against 20,000, then 30,000: a 20% fall is close to the limit, a 30% fall is over it.
  await expect(rows.nth(0)).toContainText('1.600'); await expect(rows.nth(0)).toContainText('1.067'); await expect(rows.nth(1)).toContainText('37.5%'); await expect(rows.nth(1)).toContainText('6.3%');
  await expect(answer).toContainText('After this step, a 20% fall would lead to a forced sale. With a 20% fall you would lose $1,500 more in this loan.');
  // What to repay after the 20% fall until the loan is Lower risk again: that limit follows config.json.
  await expect(rows.nth(3)).toContainText(`$${Math.round(30_000 - 40_000 * 0.8 * 0.8 / lowerFrom).toLocaleString('en-US')}`);
  await field('Borrow').fill('15000'); await expect(answer).toContainText('The lender would refuse this'); await expect(rows).toHaveCount(0);
  await field('Borrow').fill(''); await expect(answer).toContainText('Enter an amount');
  await field('What you plan').selectOption('Repay part of the loan'); await field('Repay').fill('20000'); await expect(answer).toContainText('there is no loan left');
  await field('What you plan').selectOption('Move money to another network'); await expect(answer).toContainText('All $20,000 is at risk on the way: 62.5% of your net value. Your limit is 10%, so send it in 7 parts of up to $3,200');
  await field('What you plan').selectOption('Swap one coin for another'); await field('Slippage limit').fill('0.1'); await expect(answer).toContainText('This swap could cost you up to $20.00.'); await expect(answer).toContainText('at most $0.20');
  await field('What you plan').selectOption('Borrow more'); await field('Borrow').fill('10000');
  await section.screenshot({ path: `test-results/planned-step-${width}.png` });
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
test('A loan in efficiency mode has a forced sale at its own fall, and an unread one is not called safe', async ({ page }) => {
  // weETH against WETH with a limit of 95%, as saved before the limit was passed on: it closes after a fall of 3%, and half of it costs 1%.
  const weeth = '0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee', weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', crvusd = '0xf939e0a03fb07f59a73314e73794be0e57ac1b4e';
  const loan = { ...position('emode', 'weETH / WETH', 233_150, 214_800, 1.03116, [{ ...asset('weETH', weeth, 233_150, 0, null, 0.02), lltv: 0.95 }, asset('WETH', weth, 0, 214_800, null, 0.02)]), forcedSale: { penalty: 0.01, closes: 'half', allUnderUsd: 2000 } };
  const show = async (positions: object[]) => { await page.unrouteAll(); await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...portfolio, protocols: [{ ...portfolio.protocols[0], positions }] } })); for (const path of ['rewards/*', 'safety-grades', 'exits']) await page.route(`**/api/${path}`, r => r.fulfill({ status: 503, json: {} })); await page.goto(`/?wallet=${address}&section=risk`); };
  const section = page.getByRole('region', { name: 'What could you lose?', exact: true });
  await show([loan]); await expect(section).toContainText('as that lender’s own rules say'); await expect(section).not.toContainText('could not be read, so none is counted');
  // Curve without its two prices: nothing says how far the sale is.
  await show([loan, { ...position('curve', 'WETH / crvUSD', 20_000, 10_000, 1, [asset('WETH', weth, 20_000, 0, null, 0), asset('crvUSD', crvusd, 0, 10_000, null, 0.05)]), healthFactor: null }]);
  await expect(section).toContainText('For one loan the distance to a forced sale could not be read, so none is counted.'); await expect(section.getByRole('region', { name: 'Losses if crypto prices fall', exact: true }).locator('tbody tr').first()).toContainText('Not known');
});
