import { expect, test } from '@playwright/test';
// Manifest step 9: four questions on one page, and the detailed pages one click away.
const address = '0x5ca1ab1e0000000000000000000000000000beef', usd3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', wbtc = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
const asset = (symbol: string, token: string, supplied: number, borrowed: number, limit: number | null, apr: number) => ({ symbol, address: token, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, liquidationThreshold: limit, liquidationPriceUsd: null, ...(borrowed ? { borrowRate: { apr, note: '' } } : { supplyRate: { apr, note: '' } }) });
const position = (id: string, label: string, suppliedUsd: number, debtUsd: number, healthFactor: number, assets: object[]) => ({ id, label, suppliedUsd, debtUsd, risk: 'lower', healthFactor, notes: [], assets });
const portfolio = { address, chain: 'Ethereum', updatedAt: new Date().toISOString(), blockNumber: '1', wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', chain: 'Ethereum', status: 'ok', coverage: '', positions: [
  position('loop', 'USD3 / USDC', 100_000, 60_000, 1.5, [asset('USD3', usd3, 100_000, 0, 0.9, 0.12), asset('USDC', usdc, 0, 60_000, null, 0.06)]),
  position('btc', 'WBTC / USDC', 100_000, 40_000, 1.9, [asset('WBTC', wbtc, 100_000, 0, 0.8, 0), asset('USDC', usdc, 0, 40_000, null, 0.06)]) ] }] };
const reading = { network: 'ethereum', token: usd3, checkedAt: '', redemption: { state: 'closed', amount: 0 }, sale: { state: 'quoted', usd: 30_000 } };
for (const width of [1440, 390]) test(`Simple view answers four questions, ${width}px wide`, async ({ page }) => {
  await page.setViewportSize({ width, height: 900 });
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: portfolio })); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/months', r => r.fulfill({ status: 404, json: {} })); await page.route('**/api/exits', async r => { const { coins } = r.request().postDataJSON() as { coins: { token: string }[] }; await r.fulfill({ json: { exits: coins.map(c => c.token === usd3 ? reading : { ...reading, token: c.token, redemption: { state: 'unknown', amount: null }, sale: { state: 'quoted', usd: 99_900, fair: true } }) } }); });
  await page.goto(`/?wallet=${address}&section=simple`);
  const view = page.getByRole('region', { name: 'Simple view', exact: true }), part = (name: string) => view.getByRole('region', { name, exact: true });
  await expect(part('You have')).toContainText('$100,000'); await expect(part('You have')).toContainText('There is no history of this wallet yet.');
  await expect(part('Is it earning?')).toContainText('You keep a month$500'); await expect(part('Is it earning?')).toContainText('today’s rates');
  const dangers = part('What could go wrong?').getByRole('article'); await expect(dangers).toHaveCount(3); await expect(dangers.first()).toContainText('Too much with one company$40,000'); await expect(part('What could go wrong?')).toContainText('Hard to sell in a hurry');
  await dangers.first().getByText('What would help').click(); await expect(dangers.first()).toContainText('would bring 3Jane down to 25%');
  const what = part('What if prices fall?'); await expect(what).toContainText('You would have $90,000'); await what.getByRole('button', { name: '50%' }).click(); await expect(what).toContainText('You would have $48,000'); await expect(what).toContainText('One forced sale');
  await expect(view).toContainText('Simple view answers four questions'); await expect(view.getByRole('region', { name: 'Supported protocols', exact: true }).getByRole('listitem')).toHaveCount(32); await expect(view).not.toContainText(/health factor|net value|collateral/i); await view.getByRole('switch', { name: 'Expert words' }).click(); await expect(part('You have')).toContainText('Net value');
  await view.getByText('Where is the money?').click(); await expect(view.locator('.simple-places li').first()).toContainText('WBTC, borrowed against'); await expect(view.locator('.simple-places li').first()).toContainText('Lower risk, health factor 1.9000');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await view.getByRole('button', { name: 'See all risks' }).click(); await expect(page.getByRole('region', { name: 'What could you lose?', exact: true })).toBeVisible(); await expect(page).toHaveURL(/section=risk/);
});
test('DeFiMon opens on Simple view, and a wallet is checked from there', async ({ page }) => {
  await page.route('**/api/portfolio/*', async r => { await new Promise(done => setTimeout(done, 400)); await r.fulfill({ json: portfolio }); }); await page.route('**/api/rewards/*', r => r.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/months', r => r.fulfill({ status: 404, json: {} })); await page.route('**/api/exits', r => r.fulfill({ status: 503, json: {} }));
  await page.goto('/'); await expect(page.getByRole('heading', { level: 1 })).toHaveText('Simple view'); await expect(page.getByRole('heading', { name: 'Your DeFi money in plain words.' })).toBeVisible();
  const icons = page.getByRole('region', { name: 'Supported protocols', exact: true }); await expect(page.locator('.institutional-welcome')).toContainText('Simple view answers four questions about your DeFi money'); await expect(icons.getByRole('listitem')).toHaveCount(32);
  await icons.scrollIntoViewIfNeeded(); await expect.poll(() => icons.locator('img').evaluateAll(all => all.filter(i => (i as HTMLImageElement).naturalWidth > 0).length)).toBe(32);
  await page.getByRole('button', { name: /Explore an example/ }).click(); await expect(page.getByRole('region', { name: 'Simple view', exact: true })).toContainText('An example with made-up amounts.');
  await page.getByLabel('Wallet address', { exact: true }).fill(address); await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  await expect(page.locator('#simple-view-panel .loading')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Simple view', exact: true }).getByRole('region', { name: 'You have', exact: true })).toContainText('$100,000'); await expect(page).toHaveURL(new RegExp(`wallet=${address}$`));
});
