import { test, expect } from '@playwright/test';
import { combinedExample, example } from '../src/example';
import { portfolio as plainPortfolio, rewards as savedRewards } from '../tests/fixtures/merkl-apr';
import { checked as withRewards, checkedLenders, listed as listedReward } from '../tests/fixtures/merkl-wallet';
/** A wallet check with Merkl programmes at its places, and Merkl's own list for that wallet. */
const aprPortfolio = () => checkedLenders(plainPortfolio()), aprRewards = () => ({ ...savedRewards(), opportunities: savedRewards().opportunities!.map(({ rules: _rules, ...o }) => o) });
async function navigate(page: import('@playwright/test').Page, name: string) {
  const trigger = page.getByRole('button', {name:'Open navigation'});
  if (await trigger.isVisible()) await trigger.click();
  await page.getByRole('button', {name, exact:true}).click();
}
test.beforeEach(async ({ page }) => {
  // Every coin is out at its value; e2e/exits.spec.ts looks at the exit check itself.
  await page.route('**/api/exits', route => route.fulfill({ json: { exits: (route.request().postDataJSON() as { coins: { network: string; token: string }[] }).coins.map(({ network, token }) => ({ network, token, checkedAt: new Date().toISOString(), redemption: { state: 'unknown', amount: null }, sale: { state: 'dollars', usd: null } })) } }));
  // Legacy protocol-detail assertions also verify the supported Protocol view fallback.
  await page.addInitScript(() => localStorage.setItem('defimon.ui.institutional.v1', JSON.stringify({view:'protocol',columns:[]})));
  await page.route('**/api/pendle-safety-assets/*', route => { const chain = new URL(route.request().url()).pathname.split('/').at(-1)!; return route.fulfill({ json: { chainId: ({ethereum:1,plasma:9745,arbitrum:42161,base:8453,bsc:56,monad:143} as Record<string,number>)[chain], markets: [] } }); });
  await page.route('**/analysis/pharos-safety-grades.json*', route => route.fulfill({ status: 503, json: { error: 'Snapshot unavailable in this fixture' }, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.route('**/api/safety-grades', route => route.fulfill({ json: { schemaVersion: 1, asOfSec: Math.floor(Date.now() / 1000), publicationStatus: 'current', methodologyVersion: '10.57', grades: [{ id: 'usdc-circle', grade: 'A+', score: 91, ratingStatus: 'rated' }] } }));
  await page.route('**/api/monitor-status/positions/**', route => route.fulfill({ json: { version: 1, lastRunAt: null, watches: [] } }));
  await page.route('**/api/monitor-status/free-money/**', route => route.fulfill({ json: { version: 1, lastRunAt: null, watches: [] } }));
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address: new URL(route.request().url()).pathname.split('/').at(-1), updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
});
test('sorts valuable Pendle PT/YT and collapses expired, zero and absent holdings without changing wallet value', async ({ page }) => {
  const fixture = structuredClone(combinedExample); fixture.protocols = [];
  const info = { kind: 'PT' as const, name: '', marketAddress: '0x1111111111111111111111111111111111111111', syAddress: '0x2222222222222222222222222222222222222222', quoteAsset: { address: '0x3333333333333333333333333333333333333333', symbol: 'USDC' }, oraclePrice: 1, quoteValue: 10, impliedApy: .1, underlyingApy: 0, tvlUsd: 100000, expiry: Date.parse('2026-12-17T00:00:00Z') / 1000, matured: false, oracleAddress: '0x5542be50420E88dd7D5B4a3D488FA6ED82F6DAc2', blockNumber: '100', marketUpdatedAt: null, notes: [] };
  const token = (i: number, name: string, value: number | null, kind: 'PT' | 'YT' = 'PT', matured = false) => ({ address: `0x${String(i).repeat(40)}`, symbol: name, balance: 10, priceUsd: value === null ? null : value / 10, valueUsd: value, pendle: { ...info, name, kind, matured } });
  fixture.wallets = [
    { chain: 'Ethereum', status: 'partial', pricedValueUsd: 3700, unpricedCount: 1, coverage: '', tokens: [token(1, 'Smaller PT', 100), token(2, 'Larger YT', 400, 'YT'), token(3, 'Expired redeemable PT', 2000, 'PT', true), token(4, 'Zero-value YT', 0, 'YT'), token(5, 'Unpriced PT', null), token(7, 'Highest PT', 1200)], pendle: { status: 'partial', balanceDiscoveryComplete: true, marketCount: 100, blockNumber: '100', coverage: '' } },
    { chain: 'Plasma', status: 'ok', pricedValueUsd: 0, unpricedCount: 0, coverage: '', tokens: [], pendle: { status: 'ok', marketCount: 10, blockNumber: '100', coverage: '' } },
    { chain: 'Base', status: 'ok', pricedValueUsd: 800, unpricedCount: 0, coverage: '', tokens: [token(6, 'Base PT', 800)], pendle: { status: 'ok', marketCount: 10, blockNumber: '100', coverage: '' } },
  ];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Pendle positions' });
  await expect(section.locator('.pendle-active .protocol-heading h2')).toHaveText(['Pendle · Ethereum', 'Pendle · Base', 'Pendle · Ethereum']);
  await expect(section.locator('.pendle-active .pendle-position h3')).toHaveText(['Highest PT ↗', 'Base PT ↗', 'Larger YT ↗', 'Smaller PT ↗', 'Unpriced PT ↗']);
  const collapsed = section.locator('.pendle-inactive'); await expect(collapsed).not.toHaveAttribute('open');
  await expect(collapsed.getByText('Expired redeemable PT ↗', { exact: true })).toBeHidden(); await expect(collapsed.getByText('Zero-value YT ↗', { exact: true })).toBeHidden();
  await expect(section.getByText(/No directly held/)).toBeHidden(); await expect(page.locator('.summary.primary strong')).toHaveText('$4,500.00');
  await collapsed.locator('summary').first().click(); await expect(collapsed.getByText('Expired redeemable PT ↗', { exact: true })).toBeVisible(); await expect(collapsed.getByText('Zero-value YT ↗', { exact: true })).toBeVisible(); await expect(collapsed.getByText(/No directly held/)).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$4,500.00');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('orders overview markets by net value and collapses confirmed empty markets and zero personal vault deposits', async ({ page }) => {
  const fixture = structuredClone(example);
  const position = (id: string, supplied: number, debt = 0) => ({ id, label: id, suppliedUsd: supplied, debtUsd: debt, healthFactor: debt ? 2 : null, risk: debt ? 'lower' as const : 'no-debt' as const, notes: [], assets: [{ address: '0x1111111111111111111111111111111111111111', symbol: 'USDC', supplied, borrowed: debt, priceUsd: 1, collateral: true, liquidationThreshold: .9, liquidationPriceUsd: null, supplyRate: { apr: .12, note: '' }, borrowRate: { apr: .06, note: '' } }] });
  const protocol = (id: string, name: string, positions: ReturnType<typeof position>[], chain: 'Ethereum' | 'Arbitrum' | 'Base' = 'Ethereum') => ({ id, name, chain, status: 'ok' as const, coverage: '', positions });
  const managed = { ...position('Managed zero vault', 0), vault: { address: '0x2222222222222222222222222222222222222222', version: 1 as const, roles: [{ role: 'curator' as const, source: 'api' as const }], totalAssets: 1000000, totalAssetsUsd: 1000000 } };
  fixture.protocols = [protocol('morpho', 'Morpho', [managed, position('Small market', 100)]), protocol('aave-v3', 'Aave v3', []), protocol('compound', 'Compound', [position('Middle market', 6000, 1000)], 'Base'), protocol('fluid', 'Fluid', [position('Smaller Fluid market', 2000), position('Largest Fluid market', 10000, 1000)], 'Arbitrum')];
  fixture.wallets = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const overview = page.getByRole('region', { name: 'Wallet results', exact: true }), active = overview.locator('.active-markets');
  await expect(active.locator('.protocol-heading h2')).toHaveText(['Fluid · Arbitrum', 'Compound · Base', 'Morpho · Ethereum']);
  await expect(active.locator('article.fluid .position-title h3')).toHaveText(['Largest Fluid market', 'Smaller Fluid market']);
  const collapsed = overview.locator('.zero-supply-markets'); await expect(collapsed).not.toHaveAttribute('open'); await expect(collapsed.locator('.protocol-heading h2')).toHaveCount(2);
  await expect(collapsed.getByRole('heading', { name: 'Aave v3 · Ethereum' })).toBeHidden();
  await expect(overview.getByRole('heading', { name: 'Managed zero vault', exact: true })).toBeHidden();
  await expect(page.locator('.summary.primary strong')).toHaveText('$16,100.00'); const total = await page.locator('.total-npl > strong').textContent();
  await collapsed.locator('summary').first().click(); await expect(collapsed.getByRole('heading', { name: 'Aave v3 · Ethereum' })).toBeVisible(); await expect(collapsed.getByRole('heading', { name: 'Managed zero vault', exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$16,100.00'); await expect(page.locator('.total-npl > strong')).toHaveText(total!);
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('shows the rate with the loan in it and sets aside markets that the loan makes dearer', async ({ page }) => {
  const fixture = structuredClone(example), protocol = fixture.protocols[0]; fixture.protocols = [protocol]; protocol.positions = [protocol.positions[0]];
  const position = protocol.positions[0]; position.assets[0].address = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'; position.assets[1].address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'; position.assets[0].symbol = 'WETH'; position.assets[1].symbol = 'USDC'; position.assets[1].borrowed = 1000; position.debtUsd = 1000; position.assets[1].borrowRate = { apr: .06, note: '' };
  // 80% lent at 4%; the rate climbs from 90% to 40% at 100%.
  const pool = (supplied: number) => ({ model: 'moving', pool: `p${supplied}`, borrowed: supplied * .8, supplied, today: .04, curve: [{ to: .9, a: 0, m: .05 }, { a: -3.15, m: 3.55 }], moves: { target: .9, speed: 50, atTarget: .045, lowest: .001, highest: 2 } });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const t = route.request().postDataJSON().targets[0], specs = [['Large market', pool(20_000), 4000], ['Small market', pool(6000), 1200], ['Unread market', null, 3000]] as const;
    return route.fulfill({ json: { alternatives: specs.map(([label, loanRate, amount], i) => ({ targetId: t.id, protocol: 'Morpho', network: 'arbitrum', market: `0x${String(i + 1).repeat(64)}`, label, supplyApr: position.assets[0].supplyRate!.apr!, borrowApr: .04, loanRate, lltv: .86, block: '100', url: 'https://app.morpho.org/', note: '', liquidity: { amount, symbol: 'USDC', token: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', note: 'Available USDC.' } })), coverage: [], checkedAt: new Date().toISOString() } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await navigate(page, 'Recommendations');
  const pair = page.getByRole('region', { name: 'Alternatives for WETH - USDC', exact: true }), rows = pair.getByRole('table', { name: 'Better rates for WETH - USDC' }).locator('tbody tr');
  await expect(pair.locator('.best-alternative-rate')).toHaveText('Best verified Borrow APR with your loan: ≈ 4.25%1.75 percentage points lower');
  await expect(rows).toHaveCount(2); await expect(rows.nth(0)).toContainText('≈ 4.25%≈ 4.00% before your loan'); await expect(rows.nth(0)).toContainText('Pool in use: 80.0% now, 85.0% with your loan'); await expect(rows.nth(0)).toContainText('after 7 days if nothing else changes');
  await expect(rows.nth(1)).toContainText('Not known≈ 4.00% today, before your loan'); await expect(rows.nth(1).locator('.rate-improvement')).toHaveText('Not known');
  await rows.nth(0).getByText('Market details').click(); await expect(rows.nth(0)).toContainText('How the loan rate is set: Moving curve.');
  const dearer = pair.locator('.costs-more'); await expect(dearer).not.toHaveAttribute('open'); await dearer.locator('summary').first().click();
  await expect(dearer.locator('summary').first()).toHaveText('Cheaper only before your loan (1)'); await expect(dearer.locator('tbody tr')).toContainText('≈ 28.17%'); await expect(dearer.locator('.rate-improvement')).toHaveText('625.352 USDC'); await expect(dearer.locator('tbody .over-limit')).toHaveText('Over your limit: it would fill the pool to 97%. Above 90% the rate climbs steeply.');
  await dearer.screenshot({ path: 'test-results/over-limit.png' });
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('says what a shared pool has lost, and shows no yearly rate on almost no own money', async ({ page }) => {
  const fixture = structuredClone(example), aave = fixture.protocols.find(p => p.id === 'aave-v3')!, [base] = aave.positions[0].assets, coin = (symbol: string, digit: string, supplied: number, borrowed: number, more = {}) => ({ ...base, symbol, address: `0x${digit.repeat(40)}`, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, supplyRate: { apr: 0.02, note: '' }, borrowRate: { apr: 0.01, note: '' }, ...more });
  const position = { ...aave.positions[0], suppliedUsd: 10_000, debtUsd: 9_950, healthFactor: 1.004, assets: [coin('WETH', 'a', 10_000, 0, { poolLoss: 0.295, poolFree: 50_000 }), coin('USDC', 'b', 0, 9_950)] };
  fixture.wallets = []; fixture.protocols = [{ ...aave, status: 'ok', positions: [position] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/merkl/*', route => route.fulfill({ json: { address: example.address, status: 'ok', updatedAt: '2026-12-26T00:00:00Z', networks: [] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await page.getByRole('button', { name: 'Table view' }).click(); await expect(page.locator('.positions-workspace td').filter({ hasText: 'Almost no own money' })).toBeVisible();
  await page.getByRole('button', { name: 'Protocol view' }).click();
  await expect(page.locator('.position > .notice').first()).toHaveText('29.5% of all WETH lent in this pool is lost: those loans were never paid back, and nobody has made up for it yet. You can take your whole deposit out now, so it counts in full. Whoever comes last gets less.');
  await expect(page.locator('.position-net-apr')).toContainText('Not meaningfulAlmost no own money');
});
test('shows a lender’s own reward, and says when its contract can’t pay it out', async ({ page }) => {
  const fixture = structuredClone(example), compound = fixture.protocols.find(p => p.id === 'compound')!, comp = { symbol: 'COMP', address: `0x${'c'.repeat(40)}`, priceUsd: 10 };
  fixture.wallets = []; fixture.protocols = [{ ...compound, chain: 'Base', status: 'ok', positions: [], rewards: [{ ...comp, owed: 5, claimable: 5 }] }, { ...compound, chain: 'Ethereum', status: 'ok', positions: [], rewards: [{ ...comp, owed: 817, claimable: 0 }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/merkl/*', route => route.fulfill({ json: { address: example.address, status: 'ok', updatedAt: '2026-12-26T00:00:00Z', networks: [] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByText('Lenders’ own rewards you can claim: $50.00')).toBeVisible();
  await page.getByRole('button', { name: 'Protocol view' }).click();
  await expect(page.locator('.active-markets article.compound[data-chain="Base"] .lender-rewards')).toHaveText('You can claim 5 COMP ($50.00). It is in Net value.');
  await expect(page.locator('.active-markets article.compound[data-chain="Ethereum"] .lender-rewards')).toHaveText('Compound owes you 817 COMP ($8,170.00), but its reward contract would not pay it out now. It is not in Net value.');
});
test('shows the trading income of Fluid pool shares on a line of its own', async ({ page }) => {
  const fixture = structuredClone(example), fluid = fixture.protocols.find(p => p.id === 'fluid')!, a = `0x${'a'.repeat(40)}`, b = `0x${'b'.repeat(40)}`, coin = (symbol: string, address: string, supplied: number, borrowed: number) => ({ ...fluid.positions[0].assets[0], symbol, address, supplied, borrowed, priceUsd: 1, supplyRate: { apr: 0.05, note: '' }, borrowRate: { apr: 0.04, note: '' }, borrowRate30d: 0.04, intrinsicSupplyRate: undefined, merklSupplyRate: undefined, merklBorrowRate: undefined });
  const position = { ...fluid.positions[0], label: 'Vault with pool shares', suppliedUsd: 20_000, debtUsd: 10_000, assets: [coin('USDC', a, 12_000, 0), coin('USDT0', b, 8_000, 10_000)], poolShares: { collateral: { days: 30, vaultApr: 0, coins: [{ address: a, then: 1, now: 1.5, interest: 0.004 }, { address: b, then: 1, now: 0.512, interest: 0.002 }] } } };
  fixture.wallets = []; fixture.protocols = [{ ...fluid, status: 'ok', positions: [position, { ...position, id: 'fluid-nft-9', label: 'Vault without an old reading', poolShares: { collateral: null } }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await page.getByRole('button', { name: 'Protocol view' }).click();
  const known = page.locator('.position').filter({ hasText: 'Vault with pool shares' }), lines = known.locator('.pool-trading');
  await expect(known.locator('.position-monthly-npl')).toContainText('$50.00'); await expect(lines).toContainText('Trading income of the pool shares: ≈ $60.83 / month');
  await expect(lines).toContainText('Collateral: +3.65% a year, over the last 30 days.'); await expect(known.locator('.position-net-apr')).toContainText('Last 30 days: ≈ 10.60%');
  await expect(page.locator('.position').filter({ hasText: 'Vault without an old reading' }).locator('.pool-trading')).toContainText('Trading income of the pool shares: Not known');
  await lines.scrollIntoViewIfNeeded(); await page.screenshot({ path: 'test-results/pool-trading.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('says why a risk label is stricter than the health factor alone', async ({ page }) => {
  const fixture = structuredClone(example), protocol = fixture.protocols[0]; fixture.protocols = [protocol]; protocol.positions = [protocol.positions[0]];
  Object.assign(protocol.positions[0], { healthFactor: 1.35, risk: 'high', marketHealth: { healthFactor: 1.3 }, riskOutlook: { raisedFrom: 'lower', interestDays: 912.4, limits: { highBelow: 1.402, watchBelow: 1.7 }, past: { share: 0.163, weeks: 724, limits: { highBelow: 1.402, watchBelow: 1.7 } } } });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const reason = 'In 16% of the weeks of the last two years, prices moved so far that this loan would have been closed.';
  await expect(page.getByRole('region', { name: 'Wallet-wide risk watch' })).toContainText(reason);
  await page.getByRole('button', { name: 'Protocol view' }).click();
  await expect(page.locator('.position > .notice')).toHaveText([reason, 'The lender’s own price for the collateral is 3.8% higher than the market’s. At the market’s price the health factor is 1.3000.']);
  const facts = page.locator('.liquidation-quote').filter({ hasText: 'What could close this loan' });
  await expect(facts).toContainText('Interest alone closes this loan, at today’s rates: In over 2 years'); await expect(facts).toContainText('Past weeks with price moves that would have closed it: 16%');
  await expect(facts).toContainText('Health factor at the market’s price: 1.3000');
  await expect(facts).toContainText('High risk starts below health factor 1.402 and Watch closely below 1.700');
  if (process.env.SHOT) { await facts.scrollIntoViewIfNeeded(); await page.locator('.position').first().screenshot({ path: `${process.env.SHOT}-card.png` }); await page.getByRole('region', { name: 'Wallet-wide risk watch' }).screenshot({ path: `${process.env.SHOT}-watch.png` }); }
});
test('offers only the part of a loan that fits under a supply cap, and folds places without room', async ({ page }) => {
  const fixture = structuredClone(example), protocol = fixture.protocols[0]; fixture.protocols = [protocol]; protocol.positions = [protocol.positions[0]];
  // 10 WETH at $4,000, 85% counted, against 17,000 USDC at 6%: health factor 2.
  const position = protocol.positions[0]; position.healthFactor = 2; position.debtUsd = 17_000; position.suppliedUsd = 40_000; position.assets = [{ ...position.assets[0], address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', supplied: 10, borrowed: 0, priceUsd: 4000, collateral: true, liquidationThreshold: .85 }, { ...position.assets[1], address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', supplied: 0, borrowed: 17_000, priceUsd: 1, borrowRate: { apr: .06, note: '' } }];
  let whole = false;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations*', route => {
    const t = route.request().postDataJSON().targets[0], specs = [['Compound', 'Full market', .02, { free: .000005, cap: 900 }], ['Aave v3', 'Part market', .04, { free: 4, cap: 30_000 }], ...(whole ? [['Euler', 'Unread cap', .03, null], ['Morpho', 'No cap', .05, undefined]] as const : [])] as const;
    return route.fulfill({ json: { alternatives: specs.map(([protocol, label, borrowApr, supplyRoom], i) => ({ targetId: t.id, protocol, network: 'arbitrum', market: `0x${String(i + 1).repeat(40)}`, label, supplyApr: position.assets[0].supplyRate!.apr!, borrowApr, supplyRoom, loanRate: { model: 'none', pool: label, borrowed: 1e6, supplied: 2e6, today: borrowApr, curve: [{ a: borrowApr }] }, lltv: .85, block: '100', url: 'https://app.aave.com/', note: '', liquidity: { amount: 1e6, symbol: 'USDC', token: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', note: 'Available USDC.' } })), coverage: [], checkedAt: new Date().toISOString() } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await navigate(page, 'Recommendations');
  const pair = page.getByRole('region', { name: 'Alternatives for WETH - USDC', exact: true }), part = pair.locator('.partial-moves'), full = pair.locator('.full-places');
  await expect(pair.locator('.best-alternative-rate')).toHaveText('Best verified Borrow APR with a part of your loan: ≈ 4.00%2.00 percentage points lower, for 6,800 USDC');
  await expect(pair.getByText('No better place has room for your whole loan.', { exact: true })).toBeVisible();
  await expect(part.getByRole('heading')).toHaveText('Refinance a part of your loan (1)'); const row = part.locator('tbody tr'); await expect(row).toHaveCount(1);
  await expect(row.locator('td').nth(1)).toHaveText('6,800 USDCof your 17,000 USDCWith 4 WETH as collateralHealth factor 2.0000 there, 2.0000 for the rest'); await expect(row).toContainText('before this part'); await expect(row.locator('.rate-improvement')).toHaveText('2.00 percentage points≈ $136 a year');
  await expect(full).not.toHaveAttribute('open'); await full.locator('summary').click(); await expect(full.locator('summary')).toHaveText('No room left under the supply cap (1)'); await expect(full.locator('li')).toContainText('Compound · Arbitrum'); await expect(full.locator('li')).toContainText('of 900.');
  await page.setViewportSize({ width: 1440, height: 1600 });
  await pair.screenshot({ path: 'test-results/supply-cap.png' });
  await row.getByText('Market details').click(); await expect(row).toContainText('Supply cap: room for 4 more WETH of 30,000 in total.');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true); await pair.screenshot({ path: 'test-results/supply-cap-mobile.png' });
  // A place that takes the whole loan comes first, and one with an unread cap is never the best.
  whole = true; await page.getByRole('button', { name: 'Refresh alternative rates', exact: true }).click();
  await expect(pair.locator('.best-alternative-rate strong')).toHaveText('Best verified Borrow APR with your loan: ≈ 5.00%');
  await expect(pair.getByRole('table', { name: 'Better rates for WETH - USDC' }).locator('tbody tr').filter({ hasText: 'Unread cap' })).toContainText('Its supply cap could not be read. Check that your WETH still fits.');
});
test('collapses lower-liquidity alternatives while keeping enough, equal and unknown capacity visible', async ({ page }) => {
  const fixture = structuredClone(example), protocol = fixture.protocols[0]; fixture.protocols = [protocol]; protocol.positions = [protocol.positions[0]];
  const position = protocol.positions[0]; position.assets[0].address = '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'; position.assets[1].address = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'; position.assets[0].symbol = 'WETH'; position.assets[1].symbol = 'USDC'; position.assets[1].borrowed = 1000; position.debtUsd = 1000; position.assets[1].borrowRate = { apr: .06, note: '' };
  let reads = 0;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations*', route => {
    reads++; const t = route.request().postDataJSON().targets[0];
    const specs = reads === 1 ? [['Enough liquidity', 2000, .04], ['Exact liquidity', 1000, .035], ['Small liquidity', 999, .01], ['No liquidity', 0, 0], ['Unknown liquidity', null, .045]] as const : [['Small liquidity', 999, .01], ['No liquidity', 0, 0]] as const;
    const alternatives = specs.map(([label, amount, borrowApr], i) => ({ targetId: t.id, protocol: 'Morpho', network: 'arbitrum', market: `0x${String(i + 1).repeat(64)}`, label, supplyApr: position.assets[0].supplyRate!.apr!, borrowApr, loanRate: { model: 'none', pool: label, borrowed: 1e9, supplied: 2e9, today: borrowApr, curve: [{ a: borrowApr }] }, lltv: .86, block: '100', url: 'https://app.morpho.org/', note: '', liquidity: amount === null ? null : { amount, symbol: 'USDC', token: '0xaf88d065e77c8cC2239327C5EDb3A432268e5831', note: 'Available USDC.' } }));
    return route.fulfill({ json: { alternatives, coverage: [], checkedAt: new Date().toISOString() } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const total = await page.locator('.total-npl > strong').textContent();
  await navigate(page, 'Recommendations');
  const pair = page.getByRole('region', { name: 'Alternatives for WETH - USDC', exact: true });
  await expect(pair.getByRole('table', { name: 'Better rates for WETH - USDC' }).locator('tbody tr')).toHaveCount(3);
  await expect(pair.getByRole('link', { name: 'Enough liquidity' })).toBeVisible(); await expect(pair.getByRole('link', { name: 'Exact liquidity' })).toBeVisible(); await expect(pair.getByRole('link', { name: 'Unknown liquidity' })).toBeVisible();
  await expect(pair.locator('.refinance-amount')).toHaveText('Amount to refinance: 1,000 USDC');
  await expect(page.locator('.borrowed-refinance-amount')).toHaveText('1,000 USDC to refinance');
  await expect(pair.locator('.best-alternative-rate strong')).toHaveText('Best verified Borrow APR with your loan: ≈ 3.50%');
  const low = pair.locator('.insufficient-liquidity'); await expect(low).not.toHaveAttribute('open'); await expect(low.getByText('Small liquidity', { exact: true })).toBeHidden();
  await low.locator('summary').first().click();
  await expect(low.getByText('Small liquidity', { exact: true })).toBeVisible(); await expect(low.getByText('No liquidity', { exact: true })).toBeVisible(); await expect(low.locator('tbody tr').first()).toContainText('999 USDC');
  await expect(low.locator('p').first()).toHaveText('Available liquidity is below your borrowed balance of 1,000 USDC.');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Refresh alternative rates', exact: true }).click();
  await expect(pair.getByText('All better-rate alternatives have less liquidity than your borrowed balance.', { exact: true })).toBeVisible();
  await expect(pair.locator('.best-alternative-rate')).toHaveCount(0); await expect(pair.locator('.insufficient-liquidity')).not.toHaveAttribute('open');
  await navigate(page, 'Wallet overview'); await expect(page.locator('.total-npl > strong')).toHaveText(total!);
});
test('judges a loan together with its collateral, with Merkl rewards on both sides', async ({ page }) => {
  // An invented position with the rates of 25 December 2026: 1,000,000 USDe that earn 5.24% from Merkl, against 800,000 USDC at 4.39%.
  const fixture = structuredClone(example), protocol = fixture.protocols[0]; fixture.protocols = [protocol]; protocol.positions = [protocol.positions[0]];
  const position = protocol.positions[0], usde = '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3', usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'; Object.assign(position, { healthFactor: 1.14, debtUsd: 800_000, suppliedUsd: 1_000_000 });
  position.assets = [{ ...position.assets[0], address: usde, symbol: 'USDe', supplied: 1_000_000, borrowed: 0, priceUsd: 1, liquidationThreshold: .915, supplyRate: { apr: .0524, note: '' } }, { ...position.assets[1], address: usdc, symbol: 'USDC', supplied: 0, borrowed: 800_000, priceUsd: 1, borrowRate: { apr: .0439, note: '' } }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations*', route => {
    const t = route.request().postDataJSON().targets[0], soon = new Date(Date.now() + 3 * 86_400_000).toISOString(), reward = (side: string, apr: number, endAt = '2030-01-01T00:00:00.000Z') => ({ id: `${side}${apr}`, name: `Reward on ${side}`, side, apr, url: 'https://app.merkl.xyz/opportunities/1', note: 'Paid separately.', endAt });
    const specs = [['Cheaper loan', .0397, [reward('supply', .0475)]], ['Larger reward', .045, [reward('supply', .07, soon), reward('borrow', .01)]], ['No reward', .03, []]] as const;
    return route.fulfill({ json: { alternatives: specs.map(([label, borrowApr, merklPrograms], i) => ({ targetId: t.id, protocol: 'Morpho', network: 'base', market: `0x${String(i + 1).repeat(64)}`, label, supplyApr: 0, borrowApr, merklPrograms, otherRewards: i === 1 ? [{ name: 'Members', url: 'https://app.merkl.xyz/opportunities/2', side: 'supply', apr: .02, access: 'some', why: 'Only for a list of wallets' }] : undefined, loanRate: { model: 'none', pool: label, borrowed: 1e8, supplied: 2e8, today: borrowApr, curve: [{ a: borrowApr }] }, lltv: .915, block: '100', url: 'https://app.morpho.org/', note: '', liquidity: { amount: 1e7, symbol: 'USDC', token: usdc, note: 'Available USDC.' } })), coverage: [], checkedAt: new Date().toISOString() } });
  });
  await page.setViewportSize({ width: 1440, height: 1200 });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click(); await navigate(page, 'Recommendations');
  const pair = page.getByRole('region', { name: 'Alternatives for USDe - USDC', exact: true }), rows = pair.getByRole('table', { name: 'Better rates for USDe - USDC' }).locator('tbody tr');
  await expect(rows).toHaveCount(1); await expect(rows).toContainText('Larger reward'); await expect(rows).toContainText('Interest 0.00% + Merkl reward 7.00%'); await expect(rows).toContainText('Reward ends soon, on'); await expect(rows).toContainText('≈ 3.50% after the Merkl reward'); await expect(rows).toContainText('Extra reward for some wallets, not counted. Only for a list of wallets.');
  await expect(rows.locator('.rate-improvement')).toHaveText('+$24,720 a yearUSDC loan 0.89 percentage points cheaperUSDe earns 1.76 percentage points more');
  await expect(pair.locator('.best-alternative-rate span')).toHaveText('$24,720 a year more for the whole position');
  const worse = pair.locator('.worse-overall'); await expect(worse).not.toHaveAttribute('open'); await expect(worse.locator('summary').first()).toHaveText('Cheaper loan, but you would earn less in total (2)'); await worse.locator('summary').first().click();
  await expect(worse.locator('tbody tr').filter({ hasText: 'Cheaper loan' }).locator('.rate-improvement')).toHaveText('−$1,540 a yearUSDC loan 0.42 percentage points cheaperUSDe earns 0.49 percentage points less');
  await pair.screenshot({ path: 'test-results/rewards-whole-position.png' });
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('values a supplied-only Fluid vault and includes its full monthly earnings in position and portfolio NPL', async ({ page }) => {
  const fixture = structuredClone(example), fluid = fixture.protocols.find(p => p.id === 'fluid')!;
  fluid.chain = 'Plasma'; fluid.status = 'partial'; fluid.message = 'Collateral value estimated from Fluid’s oracle and the configured USDT0 reference price.';
  fluid.positions = [{ id: 'fluid-nft-3015', label: 'Vault 36 · sUSDai / no debt · NFT 3015', marketAddress: '0xA9FF23CfF9439c418DA08CE7954a92E46311761e', suppliedUsd: 3402.09487, debtUsd: 0, healthFactor: null, risk: 'no-debt', notes: [], assets: [{ address: '0x0B2b2B2076d95dda7817e785989fE353fe955ef9', symbol: 'sUSDai', supplied: 3022.74, borrowed: 0, collateral: true, priceUsd: 1.1255, priceSource: 'fluid-oracle', liquidationThreshold: .9, liquidationPriceUsd: null, supplyRate: { apr: 0, note: 'No protocol interest on collateral.' }, intrinsicSupplyRate: { apr: .0795, estimated: true, note: 'Verified intrinsic savings yield.', source: { chain: 'Ethereum', oracle: '0x0fBE44B96320EBD455FF9CCE0781fA9A83Ddee7a' } } }] }];
  fixture.protocols = [fluid]; fixture.wallets = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const p = page.locator('article.fluid .position');
  await expect(p.locator('.position-stats strong')).toHaveText(['$3,402.09', '$0.00', '$3,402.09', '≈ $22.54', '≈ 7.95%', '—']);
  await expect(p.getByText('No borrowing', { exact: true })).toBeVisible();
  await expect(p.locator('tbody tr')).toHaveCount(1); await expect(p.getByText('Fluid oracle estimate', { exact: true })).toBeVisible();
  await expect(p.locator('tbody td').nth(8)).toContainText('20.0257 sUSDai / month'); await expect(p.locator('tbody td').nth(8)).toContainText('$22.54 / month');
  const interest = p.getByRole('region', { name: 'Fluid vault monthly interest', exact: true }); await expect(interest.locator('.protocol-net-value')).toHaveText('Net value: $3,402.09'); await expect(interest.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $22.54 / month');
  await expect(page.locator('.summary.primary strong')).toHaveText('$3,402.09'); await expect(page.locator('.total-npl > strong')).toHaveText('≈ $22.54'); await expect(page.locator('.portfolio-apr > strong')).toHaveText('≈ 7.95%');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click(); await expect(page.locator('.total-npl > strong')).toHaveText('≈ $22.54');
});
test('keeps Plasma Aave eMode GHO collateral in overview, totals and recommendations instead of Bad debt', async ({ page }) => {
  const fixture = structuredClone(example), aave = fixture.protocols.find(p => p.id === 'aave-v3')!;
  const gho = '0xb77E872A68C62CfC0dFb02C067Ecc3DA23B4bbf3', usdt = '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb';
  aave.chain = 'Plasma'; aave.positions = [{ id: 'aave-main', label: 'Plasma main market', marketAddress: '0x925a2A7214Ed92428B5b1B090F80b25700095e12', suppliedUsd: 48580.73, collateralValueUsd: 48580.73, debtUsd: 46174.86, healthFactor: 1.01, risk: 'high', liquidationModel: 'unavailable', notes: ['Efficiency mode is enabled.'], assets: [
    { address: usdt, symbol: 'USDT0', supplied: 0, borrowed: 46174.86, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .0432, note: '' } },
    { address: gho, symbol: 'GHO', supplied: 48580.73, borrowed: 0, priceUsd: 1, collateral: true, lltv: .96, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .0409, note: 'Current eMode reserve APR.' } },
  ] }];
  fixture.protocols = [aave]; fixture.wallets = [];
  const requests: any[] = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => { requests.push(route.request().postDataJSON()); return route.fulfill({ json: { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } }); });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.getByRole('region', { name: 'Wallet results', exact: true }).locator('article.aave-v3');
  await expect(card.getByRole('heading', { name: 'Plasma main market', exact: true })).toBeVisible(); await expect(card.getByText('High risk', { exact: true })).toBeVisible();
  const row = card.locator('tbody tr').filter({ hasText: 'GHO' }); await expect(row.getByText('Collateral', { exact: true })).toBeVisible(); await expect(row.getByText('96.00%', { exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$2,405.87');
  await expect(page.getByRole('region', { name: 'Total supplied', exact: true }).locator('strong')).toHaveText('$48,580.73'); await expect(page.getByRole('region', { name: 'Total borrowed', exact: true }).locator('strong')).toHaveText('$46,174.86');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ -$0.65');
  await navigate(page, 'Recommendations'); await expect(page.locator('.recommendation-card')).toHaveCount(1);
  await expect.poll(() => requests.length).toBe(1); expect(requests[0].targets[0]).toMatchObject({ network: 'plasma', supplied: gho, borrowed: usdt });
  await navigate(page, 'Risk assessment'); await expect(page.getByRole('region', { name: 'Risk assessment', exact: true }).getByText(/No checked positions match/)).toBeVisible();
});
test('separates Bad debt from overview, totals and recommendation requests, and restores positions after a successful oracle refresh', async ({ page }) => {
  let reads = 0; const requests: any[] = [];
  const id = '0x23a7d0ff682b323363fb8ba58327ed87001f6306e09b7fd7413bbe4698e749c8';
  const loan = { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' };
  await page.route('**/api/portfolio/*', route => {
    const fixture = structuredClone(example); reads++;
    const good = { id: 'morpho-vault-safe', label: 'Healthy USDC deposit', suppliedUsd: 1000, debtUsd: 0, healthFactor: null, risk: 'no-debt' as const, notes: [], assets: [{ ...loan, supplied: 1000, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .12, note: '' } }] };
    const bad = { ...structuredClone(good), id: `morpho-market-${id}`, label: 'Morpho lending deposit · USDC · msY / USDC', suppliedUsd: 6000000, morphoMarket: { loanAsset: loan, collateralAsset: { address: '0x890A5122Aa1dA30fEC4286DE7904Ff808F0bd74A', symbol: 'msY' }, supplyOnly: true }, collateralOracleChecks: [{ asset: 'msY', oracle: '0xB0b6Fc449CcF81Ff4129A86ddc814412E3Cd9Aa4', status: reads === 1 ? 'unavailable' as const : 'ok' as const }], assets: [{ ...good.assets[0], supplied: 6000000, supplyRate: { apr: 8, note: '' } }] };
    const euler = { ...structuredClone(good), id: 'euler-bad', label: 'Euler failed collateral oracle', collateralOracleChecks: [{ asset: 'WETH', oracle: loan.address, status: 'zero' as const }] };
    const underwater = { ...structuredClone(good), id: 'aave-underwater', label: 'Aave underwater loan', suppliedUsd: 500, debtUsd: 600, assets: [{ ...good.assets[0], supplied: 500, borrowed: 600, collateral: true }] };
    const base = fixture.protocols[0];
    fixture.protocols = [{ ...base, id: 'morpho', name: 'Morpho', status: 'ok', positions: [bad, good] }, { ...base, id: 'euler', name: 'Euler', status: 'ok', positions: [euler] }, { ...base, positions: [underwater], status: 'ok' }];
    fixture.wallets = [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 100, unpricedCount: 0, coverage: '', tokens: [{ address: 'native', symbol: 'ETH', balance: .1, priceUsd: 1000, valueUsd: 100 }] }];
    return route.fulfill({ json: fixture });
  });
  await page.route('**/api/recommendations', route => { requests.push(route.request().postDataJSON()); return route.fulfill({ json: { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } }); });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const nav = page.getByRole('navigation', { name: 'Dashboard sections' });
  const topLevel = nav.getByRole('group', {name:'Portfolio',exact:true}).getByRole('button');
  await expect(topLevel).toHaveCount(5);
  for (const [i, name] of ['Simple view', 'Wallet overview', 'History', 'Net position', 'Risk assessment'].entries()) await expect(topLevel.nth(i)).toHaveAccessibleName(name);
  await expect(nav.getByRole('group', { name: 'Research' }).getByRole('button', { name: 'Cookbook' })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$1,100.00');
  await expect(page.getByRole('region', { name: 'Total supplied', exact: true }).locator('strong')).toHaveText('$1,000.00');
  await expect(page.getByRole('region', { name: 'Total borrowed', exact: true }).locator('strong')).toHaveText('$0.00');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $10.00'); await expect(page.locator('.portfolio-apr > strong')).toHaveText('≈ 10.91%');
  const overview = page.getByRole('region', { name: 'Wallet results', exact: true }); await expect(overview.getByRole('heading', { name: /msY/ })).toHaveCount(0);
  await navigate(page, 'Recommendations');
  await expect(page.locator('.recommendation-card')).toHaveCount(1); await expect.poll(() => requests.length).toBe(1); expect(requests[0].targets).toHaveLength(1); expect(requests[0].targets[0].id).not.toContain(id);
  await navigate(page, 'Risk assessment');
  const risk = page.getByRole('region', { name: 'Risk assessment', exact: true }); await expect(risk).toBeVisible();
  await expect(risk.locator('.position')).toHaveCount(3); await expect(risk.getByText('msY collateral oracle could not return a price.', { exact: true })).toBeVisible();
  await expect(risk.getByText('WETH collateral oracle returned zero.', { exact: true })).toBeVisible(); await expect(risk.getByText('Wallet borrowing value exceeds the value of its supplied collateral.', { exact: true })).toBeVisible();
  await expect(risk.locator('.position-market-links a').first()).toHaveAttribute('href', `https://app.morpho.org/ethereum/market/${id}`);
  await expect(risk.locator('.vault-interest-note')).toContainText('Excluded from overview totals and Total NPL');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-risk-assessment-mobile.png', fullPage: true });
  await navigate(page, 'Wallet overview'); await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(overview.getByRole('heading', { name: /msY/ })).toBeVisible(); await expect(page.locator('.summary.primary strong')).toHaveText('$6,001,100.00');
  await navigate(page, 'Risk assessment'); await expect(risk.locator('.position')).toHaveCount(2);
});
test('counts a deposit in a failed market with the part its borrowers can pay back, and says what is owed on paper', async ({ page }) => {
  const usdc = { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null };
  const deposit = { debtUsd: 0, healthFactor: null, risk: 'no-debt' as const, notes: [] };
  const fixture = structuredClone(example); fixture.wallets = [];
  fixture.protocols = [{ ...fixture.protocols[0], id: 'morpho', name: 'Morpho', status: 'ok', positions: [
    { ...deposit, id: 'morpho-vault-safe', label: 'Healthy USDC deposit', suppliedUsd: 1000, assets: [{ ...usdc, supplied: 1000, supplyRate: { apr: .12, note: '' } }] },
    { ...deposit, id: 'morpho-vault-failed', label: 'USDC vault with a failed market', suppliedUsd: 2000, covered: { part: .02, claim: 100000, symbol: 'USDC', paperApr: .05, vault: { failed: .98, unknown: 0 } }, assets: [{ ...usdc, supplied: 2000, uncovered: 98000, supplyRate: { apr: 0, note: '' } }] },
    // The lender's price source is silent as well. This alone made the whole deposit Bad debt before.
    { ...deposit, id: `morpho-market-0x${'2'.repeat(64)}`, label: 'Direct deposit in a failed market', suppliedUsd: null, covered: { part: null, claim: 700, symbol: 'USDC', paperApr: 8 }, collateralOracleChecks: [{ asset: 'msY', oracle: usdc.address, status: 'unavailable' }], assets: [{ ...usdc, supplied: 700, supplyRate: { apr: 0, note: '' } }] },
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$3,000.00'); await expect(page.locator('.total-npl > strong')).toHaveText('≈ $10.00');
  await expect(page.getByText('One deposit counts with only the part that its borrowers can pay back.', { exact: false })).toBeVisible();
  const words = '100,000 USDC is owed to you on paper. About 98% of the vault is lost, or lent in markets whose borrowers can’t pay it back.';
  const overview = page.getByRole('region', { name: 'Wallet results', exact: true }); await expect(overview.getByText(words, { exact: false })).toHaveCount(1);
  await navigate(page, 'Risk assessment'); const risk = page.getByRole('region', { name: 'Risk assessment', exact: true });
  await expect(risk.locator('.position')).toHaveCount(2); await expect(risk.getByText(words, { exact: false })).toBeVisible(); await expect(risk.getByText('Not paid back in full', { exact: true })).toHaveCount(2);
  await expect(risk.getByText('Excluded from overview totals and recommendations', { exact: true })).toHaveCount(1);
  await expect(risk.getByText('its value is Unknown and it is left out of the totals', { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-failed-deposit-mobile.png', fullPage: true });
});
test('shows clearly labeled example positions and partial protocol coverage', async ({ page }) => {
  await page.goto('/?section=overview');
  await expect(page.getByRole('heading', { name: /A clear view of your on-chain portfolio/ })).toBeVisible();
  await page.getByRole('button', { name: /Explore an example/ }).click();
  await expect(page.getByText(/Example only — all balances/)).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,109.50');
  await expect(page.getByText('Not connected', { exact: true })).toHaveCount(0);
  await expect(page.getByText('$2,117.65', { exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/defimon-desktop.png', fullPage: true });
});
test('shows known zero overview balances when every readable position is excluded by the Bad debt rules', async ({ page }) => {
  const fixture = structuredClone(example), morpho = fixture.protocols.find(p => p.id === 'morpho')!;
  morpho.status = 'partial'; morpho.positions = [morpho.positions[0]];
  morpho.positions[0].collateralOracleChecks = [{ asset: 'Collateral', oracle: 'oracle', status: 'unavailable' }];
  fixture.protocols = [morpho]; fixture.wallets = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$0.00');
  await expect(page.getByRole('region', { name: 'Total supplied', exact: true }).locator('strong')).toHaveText('$0.00');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $0.00');
  await expect(page.locator('.portfolio-apr > strong')).toHaveText('Unavailable');
  await navigate(page, 'Risk assessment');
  await expect(page.getByRole('region', { name: 'Risk assessment', exact: true }).locator('.position')).toHaveCount(1);
});
test('rejects invalid input and displays provider failures without example balances', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill('not-an-address');
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByRole('alert')).toContainText('valid wallet address');
  await page.route('**/api/portfolio/*', route => route.fulfill({ status: 503, json: { error: 'Ethereum data is unavailable.' } }));
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByRole('alert')).toContainText('Ethereum data is unavailable');
  await expect(page.getByText('$47,000.00', { exact: true })).toHaveCount(0);
});
test('searches and refreshes the displayed wallet rather than an edited address', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    expect(route.request().url()).toContain(example.address);
    reads++;
    return route.fulfill({ json: { ...example, blockNumber: String(100 + reads), updatedAt: new Date().toISOString() } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await page.getByRole('button', { name: 'Data details', exact:true }).click();
  await expect(page.getByText(/Block 101/)).toBeVisible();
  await expect(page.getByText(/Coverage: 6 of 6/)).toBeVisible();
  await page.getByLabel('Wallet address').fill('0x2222222222222222222222222222222222222222');
  await page.getByRole('button', { name: /Refresh/ }).click();
  await page.getByRole('button', { name: 'Data details', exact:true }).click();
  await expect(page.getByText(/Block 102/)).toBeVisible();
  expect(reads).toBe(2);
});
test('works on mobile without page-level horizontal scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  await expect(page.getByRole('heading', { name: 'Positions' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-mobile.png', fullPage: true });
});

test('shows Fluid liquidation ratios and excludes unpriced positions from dollar totals', async ({ page }) => {
  const fixture = structuredClone(example);
  const fluid = fixture.protocols.find(p => p.id === 'fluid')!;
  fluid.status = 'partial';
  fluid.message = 'Some positions have no verified USD price. Dollar totals are incomplete.';
  fluid.positions[0].suppliedUsd = null;
  fluid.positions[0].assets[0].priceUsd = null;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, blockNumber: '123', updatedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.fluid');
  await expect(card.getByText('Partially checked', { exact: true })).toBeVisible();
  await expect(card.getByText(/Current: 3,000 USDC per ETH/)).toBeVisible();
  await expect(card.getByText(/Threshold: 1,902.17 USDC per ETH/)).toBeVisible();
  await expect(page.getByText(/Dollar totals exclude 1 positions/)).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$29,000.00'); // Entire unpriced position excluded, including its debt.
  await expect(card.getByText('$0.00', { exact: true })).toHaveCount(0);
});

test('shows Fluid oracle ratios for smart collateral without inventing a dollar liquidation price', async ({ page }) => {
  const fixture = structuredClone(example);
  const p = fixture.protocols.find(p => p.id === 'fluid')!.positions[0];
  p.liquidationQuote = { current: .6, threshold: .3125, unit: 'debt pool share per collateral pool share' };
  p.assets.forEach(a => { a.liquidationPriceUsd = null; });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, blockNumber: '123', updatedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.fluid');
  await expect(card.getByText('Checked', { exact: true })).toBeVisible();
  await expect(card.getByText(/Threshold: 0.3125 debt pool share per collateral pool share/)).toBeVisible();
  await expect(card.getByText('$1,902.17', { exact: true })).toHaveCount(0);
});

test('shows Aave v4 markets separately and does not offset an unhealthy market with another market', async ({ page }) => {
  const fixture = structuredClone(example);
  const v4 = fixture.protocols.find(p => p.id === 'aave-v4')!;
  const main = v4.positions[0];
  main.debtUsd = 8000;
  main.assets[1].borrowed = 8000;
  main.healthFactor = .9;
  main.risk = 'liquidatable';
  main.assets[0].liquidationPriceUsd = 8000 / (3 * .8);
  const other = structuredClone(main);
  other.id = 'example-v4-bluechip'; other.label = 'Aave v4 · BLUECHIP';
  other.suppliedUsd = 100000; other.debtUsd = 100; other.healthFactor = 800; other.risk = 'lower';
  v4.positions.push(other);
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, blockNumber: '123', updatedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.aave-v4');
  await expect(card.getByRole('heading', { name: 'Aave v4 · MAIN', exact: true })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Aave v4 · BLUECHIP', exact: true })).toBeVisible();
  await expect(card.getByText('Liquidation threshold reached', { exact: true })).toBeVisible();
  await expect(card.locator('.position').filter({ has: page.getByRole('heading', { name: 'Aave v4 · MAIN', exact: true }) }).locator('.position-stats').getByText('0.9000', { exact: true })).toBeVisible();
  await expect(page.getByText('Lowest health factor', { exact: true })).toHaveCount(0);
});

test('distinguishes an unavailable Aave v4 market from an empty market', async ({ page }) => {
  const fixture = structuredClone(example);
  const v4 = fixture.protocols.find(p => p.id === 'aave-v4')!;
  v4.status = 'partial';
  v4.message = 'Some Aave v4 lending markets could not be checked.';
  v4.positions = [{ id: 'unknown-v4', label: 'BLUECHIP market · unavailable', suppliedUsd: null, debtUsd: null, healthFactor: null, risk: 'unknown', assets: [], notes: ['Balances and risk are unknown.'] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, blockNumber: '123', updatedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.aave-v4');
  await expect(card.getByText('Partially checked', { exact: true })).toBeVisible();
  await expect(card.getByText('Risk unavailable', { exact: true })).toBeVisible();
  await expect(card.getByText('No positions found', { exact: false })).toHaveCount(0);
  await expect(card.getByText('$0.00', { exact: true })).toHaveCount(0);
});

test('shows Morpho borrowing and vault deposits separately with an oracle liquidation boundary', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  const card = page.locator('article.morpho[data-chain="Ethereum"]');
  await expect(card.getByText('Checked', { exact: true })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Morpho · WETH / USDC', exact: true })).toBeVisible();
  await expect(card.getByRole('heading', { name: 'Morpho vault V1 · Example USDC vault', exact: true })).toBeVisible();
  await expect(card.getByText(/Threshold: 1,453.49 USDC per WETH/)).toBeVisible();
  await expect(card.getByText('No borrowing', { exact: true })).toBeVisible();
  await expect(card.getByText('$6,500.00', { exact: true })).toBeVisible();
  await expect(card.getByText('$2,500.00', { exact: true })).toBeVisible();
});

test('explains unavailable Morpho discovery and keeps other protocols visible without fake zero balances', async ({ page }) => {
  const fixture = structuredClone(example);
  const morpho = fixture.protocols.find(p => p.id === 'morpho')!;
  morpho.status = 'error'; morpho.positions = [];
  morpho.message = 'Morpho lookup is unavailable. Check access to api.morpho.org and your Ethereum provider. Its balances are unknown.';
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, blockNumber: '123', updatedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.morpho[data-chain="Ethereum"]');
  await expect(card.getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(card.getByText(/api.morpho.org/)).toBeVisible();
  await expect(card.getByText(/No positions found/)).toHaveCount(0);
  await expect(card.getByText('$0.00', { exact: true })).toHaveCount(0);
  await expect(page.locator('article.fluid').getByText('Checked', { exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$26,500.00');
});

test('shows all five networks sorted by net value, refreshes all, and fits on mobile', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    expect(new URL(route.request().url()).searchParams.get('chain')).toBe('all'); reads++;
    return route.fulfill({ json: { ...combinedExample, updatedAt: new Date().toISOString(), networks: [
      { chain: 'Ethereum', status: 'ok', blockNumber: String(900 + reads), updatedAt: new Date().toISOString() },
      { chain: 'Plasma', status: 'ok', blockNumber: String(1900 + reads), updatedAt: new Date().toISOString() },
      { chain: 'Arbitrum', status: 'ok', blockNumber: String(2900 + reads), updatedAt: new Date().toISOString() },
      { chain: 'Base', status: 'ok', blockNumber: String(3900 + reads), updatedAt: new Date().toISOString() },
      { chain: 'Binance Smart Chain', status: 'ok', blockNumber: String(4900 + reads), updatedAt: new Date().toISOString() },
    ] } });
  });
  await page.goto('/?section=overview');
  await expect(page.getByLabel('Blockchain')).toHaveCount(0);
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByText(/Coverage: 22 of 22 protocol readers completed on Ethereum \+ Plasma \+ Arbitrum/)).toBeVisible();
  await expect(page.locator('article.protocol')).toHaveCount(22);
  await expect(page.locator('article.protocol .protocol-name h2')).toHaveText(['Aave v3 · Ethereum', 'Compound · Ethereum', 'Aave v4 · Ethereum', 'Morpho · Ethereum', 'Aave v3 · Plasma', 'Fluid · Ethereum', 'Fluid · Plasma', 'Aave v3 · Arbitrum', 'Compound · Arbitrum', 'Fluid · Arbitrum', 'Morpho · Arbitrum', 'Aave v3 · Base', 'Aave v3 · Binance Smart Chain', 'Morpho · Base', 'Compound · Base', 'Fluid · Base', 'Fluid · Binance Smart Chain', 'Euler · Ethereum', 'Euler · Plasma', 'Euler · Arbitrum', 'Euler · Base', 'Euler · Binance Smart Chain']);
  await page.getByRole('button', { name: 'Data details', exact:true }).click();
  await expect(page.getByText(/Ethereum · Block 901/)).toBeVisible();
  await expect(page.getByText(/Plasma · Block 1901/)).toBeVisible();
  await expect(page.getByText(/Arbitrum · Block 2901/)).toBeVisible();
  await expect(page.getByText(/Base · Block 3901/)).toBeVisible();
  await expect(page.getByText(/Binance Smart Chain · Block 4901/)).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,000.00');
  await page.getByRole('button', { name: 'Refresh' }).click();
  await page.getByRole('button', { name: 'Data details', exact:true }).click();
  await expect(page.getByText(/Ethereum · Block 902/)).toBeVisible();
  await expect(page.getByText(/Plasma · Block 1902/)).toBeVisible();
  await expect(page.getByText(/Arbitrum · Block 2902/)).toBeVisible();
  await expect(page.getByText(/Base · Block 3902/)).toBeVisible();
  await expect(page.getByText(/Binance Smart Chain · Block 4902/)).toBeVisible();
  expect(reads).toBe(2);
  await page.screenshot({ path: '/tmp/defimon-combined-networks.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-combined-networks-mobile.png', fullPage: true });
});

test('an example cancels an older lookup so its late response cannot replace the example', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/portfolio/*', async route => {
    await gate;
    await route.fulfill({ json: { ...example, blockNumber: '111', updatedAt: new Date().toISOString() } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  const started = page.waitForRequest('**/api/portfolio/*');
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await started;
  await page.getByRole('button', { name: /Explore an example/ }).click();
  release();
  await expect(page.getByRole('button', { name: 'Check wallet' })).toBeEnabled();
  await expect(page.getByText(/Example only — all balances/)).toBeVisible();
  await expect(page.locator('article.protocol')).toHaveCount(22);
});

test('shows supplied and net USD estimates for Plasma sUSDai collateral with the source labeled', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.chain = 'Plasma';
  fixture.protocols = fixture.protocols.filter(p => p.id === 'aave-v3' || p.id === 'fluid');
  const fluid = fixture.protocols.find(p => p.id === 'fluid')!;
  fluid.status = 'partial';
  fluid.coverage = fluid.coverage.replace('Ethereum', 'Plasma');
  fluid.message = 'Some collateral dollar values are estimated from Fluid’s liquidation oracle and a debt-token USD price. Supplied and net values include these estimates.';
  const p = fluid.positions[0];
  p.label = 'Vault 36 · sUSDai / USDT0 · NFT 3015';
  p.assets = [
    { symbol: 'sUSDai', address: '0x0B2b2B2076d95dda7817e785989fE353fe955ef9', supplied: 108366, borrowed: 0, priceUsd: 1.1255 * 0.999, priceSource: 'fluid-oracle', collateral: true, liquidationThreshold: 0.9, liquidationPriceUsd: 107213 / 108366 / 0.9 * 0.999 },
    { symbol: 'USDT0', address: '0xB8CE59FC3717ada4C02eaDF9682A9e934F625ebb', supplied: 0, borrowed: 107213, priceUsd: 0.999, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null },
  ];
  p.suppliedUsd = 108366 * 1.1255 * 0.999;
  p.debtUsd = 107213 * 0.999;
  p.healthFactor = 108366 * 1.1255 * 0.9 / 107213;
  p.risk = 'high';
  p.liquidationQuote = { current: 1.1255, threshold: 107213 / 108366 / 0.9, unit: 'USDT0 per sUSDai' };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, blockNumber: '123', updatedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.fluid');
  await expect(card.getByText('$121,843.97', { exact: true })).toBeVisible();
  await expect(card.getByText('$14,738.18', { exact: true })).toBeVisible();
  await expect(card.getByText('Fluid oracle estimate', { exact: true })).toBeVisible();
  await expect(card.getByText('1.0238', { exact: true })).toBeVisible();
  await expect(card.getByText(/Supplied and net values include these estimates/)).toBeVisible();
  await page.screenshot({ path: '/tmp/defimon-plasma-fluid-price-fix.png', fullPage: true });
});

test('keeps Ethereum results when Plasma fails and never calls unavailable Plasma balances zero', async ({ page }) => {
  const fixture = structuredClone(combinedExample);
  fixture.protocols = fixture.protocols.map(p => p.chain === 'Plasma' ? { ...p, status: 'error', positions: [], message: 'Plasma connection unavailable. Its balances and risk are unknown.' } : p);
  fixture.wallets = fixture.wallets?.map(w => w.chain === 'Plasma' ? { ...w, status: 'error', tokens: [], pricedValueUsd: null, message: 'Wallet balances unknown.' } : w);
  fixture.networks = [
    { chain: 'Ethereum', status: 'ok', blockNumber: '101', updatedAt: new Date().toISOString() },
    { chain: 'Plasma', status: 'error', blockNumber: null, updatedAt: new Date().toISOString() },
  ];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$42,000.00');
  await page.getByRole('button', { name: 'Data details', exact:true }).click();
  await expect(page.getByText('Plasma · Connection unavailable', { exact: false })).toBeVisible();
  const plasma = page.locator('article.fluid[data-chain="Plasma"]');
  await expect(plasma.getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(plasma.getByText(/balances and risk are unknown/)).toBeVisible();
  await expect(plasma.getByText(/No positions found/)).toHaveCount(0);
  await expect(plasma.getByText('$0.00', { exact: true })).toHaveCount(0);
  await expect(page.locator('article.fluid[data-chain="Ethereum"]').getByText('Checked', { exact: true })).toBeVisible();
});

test('adds wallet tokens to net value and groups them Ethereum then Plasma', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  await expect(page.locator('.wallet-network .protocol-name h2')).toHaveText(['Wallet tokens · Ethereum', 'Wallet tokens · Plasma', 'Wallet tokens · Arbitrum', 'Wallet tokens · Base', 'Wallet tokens · Binance Smart Chain']);
  const ethereum = page.locator('.wallet-network[data-chain="Ethereum"]');
  const plasma = page.locator('.wallet-network[data-chain="Plasma"]');
  await expect(ethereum.getByText('ETH', { exact: true })).toBeVisible();
  await expect(ethereum.getByText('$6,000.00', { exact: true })).toBeVisible();
  await expect(plasma.getByText('XPL', { exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,109.50');
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(plasma.getByText('XPL', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-wallet-tokens-mobile.png', fullPage: true });
});

test('adds and removes a token contract on its selected network and refreshes the displayed wallet', async ({ page }) => {
  const queries: string[] = [];
  await page.route('**/api/portfolio/*', route => {
    const url = new URL(route.request().url());
    expect(url.pathname).toContain(example.address);
    queries.push(url.searchParams.get('tokens') ?? '');
    return route.fulfill({ json: combinedExample });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.wallet-network')).toHaveCount(5);
  await page.getByText('Advanced · Add another token', { exact: true }).click();
  await page.getByLabel('Token network').selectOption('plasma');
  await page.getByLabel('Token contract address').fill('0x2222222222222222222222222222222222222222');
  await page.getByRole('button', { name: 'Add token', exact: true }).click();
  await expect(page.locator('.wallet-network')).toHaveCount(5);
  expect(queries.at(-1)).toBe('plasma:0x2222222222222222222222222222222222222222');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.locator('.wallet-network')).toHaveCount(5);
  expect(queries.at(-1)).toBe('');
});

test('keeps unpriced and receipt-token amounts out of wallet net value while showing their balances', async ({ page }) => {
  const fixture = structuredClone(combinedExample);
  const wallet = fixture.wallets![0]; wallet.status = 'partial'; wallet.unpricedCount = 1;
  wallet.message = 'Some wallet prices are unavailable; unpriced values are excluded.';
  wallet.tokens.push({ address: '0x3333333333333333333333333333333333333333', symbol: 'EUL', balance: 5, priceUsd: null, valueUsd: null });
  wallet.tokens.push({ address: '0x4444444444444444444444444444444444444444', symbol: 'aUSDC', balance: 10000, priceUsd: null, valueUsd: null, excludedReason: 'Lending receipt token: its underlying value belongs in the protocol section.' });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,000.00');
  const section = page.locator('.wallet-network[data-chain="Ethereum"]');
  await expect(section.getByText('EUL', { exact: true })).toBeVisible();
  await expect(section.getByText(/Lending receipt token/)).toBeVisible();
  await expect(page.getByText(/Wallet totals exclude 1 unpriced/)).toBeVisible();
});

test('shows current supply and borrow APR by asset, including genuine zero collateral interest', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  const aave = page.locator('article.aave-v3[data-chain="Ethereum"]');
  await expect(aave.getByRole('columnheader', { name: 'Supply APR', exact: true })).toBeVisible();
  await expect(aave.getByRole('columnheader', { name: 'Borrow APR', exact: true })).toBeVisible();
  await expect(aave.getByText('3.50%', { exact: false })).toBeVisible();
  await expect(aave.getByText('5.50%', { exact: false })).toBeVisible();
  const compound = page.locator('article.compound[data-chain="Ethereum"]');
  await expect(compound.getByText('0.00%', { exact: false })).toBeVisible();
  await expect(page.getByText(/Example only — all balances/)).toBeVisible();
});

test('labels estimated and unavailable rates without hiding supplied values or risk', async ({ page }) => {
  const fixture = structuredClone(combinedExample);
  const fluid = fixture.protocols.find(p => p.id === 'fluid' && p.chain === 'Plasma')!;
  fluid.positions[0].assets[0].supplyRate = { apr: -0.01, estimated: true, note: 'Interest component only; excludes pool trading income.' };
  fluid.positions[0].assets[1].borrowRate = { apr: null, note: 'Rate lookup unavailable.' };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.fluid[data-chain="Plasma"]');
  await expect(card.getByText('≈ -1.00%', { exact: false })).toBeVisible();
  await expect(card.locator('tbody tr').nth(1).locator('td').nth(4)).toHaveText('Unavailable');
  await expect(card.getByText('$1,500.00', { exact: true })).toBeVisible();
  await expect(card.getByText('3.2000', { exact: true })).toBeVisible();
  await card.getByText('Estimate details', { exact: true }).click();
  await expect(card.getByText('Interest component only; excludes pool trading income.', { exact: true })).toBeVisible();
});

test('shows LLTV for collateral across every protocol and a dash for unpledged assets', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  for (const id of ['aave-v3', 'aave-v4', 'morpho', 'compound', 'fluid']) {
    const card = page.locator(`article.${id}[data-chain="Ethereum"]`);
    await expect(card.getByRole('columnheader', { name: 'LLTV', exact: true }).first()).toBeVisible();
    const collateral = card.locator('tbody tr').filter({ hasText: 'Collateral' }).first();
    await expect(collateral.locator('td').nth(6)).toHaveText(/\d+\.\d{2}%/);
    const debtOnly = card.locator('tbody tr').filter({ has: page.getByText('USDC', { exact: true }) }).first();
    await expect(debtOnly.locator('td').nth(6)).toHaveText('—');
  }
});

test('calculates only the largest collateral using manual prices and clears stale results on edit and refresh', async ({ page }) => {
  const fixture = structuredClone(example);
  const protocol = fixture.protocols.find(p => p.id === 'aave-v3')!;
  fixture.protocols = [protocol];
  const p = protocol.positions[0];
  p.debtUsd = 30000; p.suppliedUsd = 70000; p.healthFactor = 1.8;
  const eth = p.assets[0]; eth.address = 'eth'; eth.liquidationThreshold = .8;
  p.assets.push({ ...eth, address: 'btc', symbol: 'WBTC', supplied: .5, priceUsd: 50000, liquidationThreshold: .75 });
  p.assets.push({ ...eth, address: 'usdt', symbol: 'USDT', supplied: 15000, priceUsd: 1, liquidationThreshold: .9 });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.aave-v3');
  const result = card.locator('.calculated-price strong');
  await expect(card.getByLabel('WETH liquidation price (USD)')).toHaveCount(0);
  await expect(result).toHaveText('—');
  await card.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(card.getByRole('status')).toHaveText(/Enter a valid USD liquidation price/);
  await card.getByLabel('WBTC liquidation price (USD)').fill('30000');
  await card.getByLabel('USDT liquidation price (USD)').fill('0.8');
  await card.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(result).toHaveText('$993.75');
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  await expect(card).toBeHidden();
  await navigate(page, 'Wallet overview');
  await expect(card.getByLabel('WBTC liquidation price (USD)')).toHaveValue('30000');
  await expect(card.getByLabel('USDT liquidation price (USD)')).toHaveValue('0.8');
  await expect(result).toHaveText('$993.75');
  await expect(card.locator('.position-stats strong').nth(1)).toHaveText('$30,000.00');
  await expect(card.locator('.position-stats strong').last()).toHaveText('1.8000');
  await card.getByLabel('USDT liquidation price (USD)').fill('0');
  await expect(result).toHaveText('—');
  await card.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(result).toHaveText('$2,343.75');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-liquidation-calculator-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(result).toHaveText('—');
  await expect(card.getByLabel('WBTC liquidation price (USD)')).toHaveValue('');
});

test('shows smart-vault LLTV but keeps its oracle boundary instead of independent token prices', async ({ page }) => {
  const fixture = structuredClone(example);
  const fluid = fixture.protocols.find(p => p.id === 'fluid')!;
  fixture.protocols = [fluid];
  const p = fluid.positions[0]; p.liquidationModel = 'oracle-ratio';
  p.assets[0].address = 'eth';
  p.assets.push({ ...p.assets[0], address: 'btc', symbol: 'WBTC', supplied: .1, priceUsd: 50000 });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByRole('button', { name: 'Calculate', exact: true })).toHaveCount(0);
  await expect(page.getByText(/This vault uses pool shares/)).toBeVisible();
  await expect(page.getByText('Liquidation boundary · oracle ratio', { exact: true })).toBeVisible();
  await expect(page.locator('tbody tr').first().locator('td').nth(6)).toHaveText('92.00%');
});

test('shows sUSDai past-month intrinsic APR separately and adds it to protocol interest across all families', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    reads++;
    const fixture = structuredClone(example);
    for (const protocol of fixture.protocols) {
      if (!protocol.positions.length) continue;
      const asset = protocol.positions[0].assets[0];
      asset.symbol = 'sUSDai'; asset.address = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9';
      asset.supplyRate = { apr: ['compound', 'morpho'].includes(protocol.id) ? 0 : .02, note: 'Current protocol interest only.' };
      asset.intrinsicSupplyRate = { apr: reads === 1 ? .0756 : .08, estimated: true, note: 'Past-month intrinsic APR estimate. Simple annualization, not compounded APY.', source: { chain: 'Ethereum', oracle: '0x0fBE44B96320EBD455FF9CCE0781fA9A83Ddee7a', blockNumber: '26414491', startTimestamp: 1792040027, endTimestamp: 1794632711 } };
    }
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  for (const id of ['aave-v3', 'aave-v4', 'morpho', 'compound', 'fluid']) {
    const cell = page.locator(`article.${id}`).locator('tbody tr').first().locator('td').nth(2);
    await expect(cell.getByText('Intrinsic (30d): 7.56%', { exact: true })).toBeVisible();
    await expect(cell.getByText(['compound', 'morpho'].includes(id) ? '≈ 7.56%' : '≈ 9.56%', { exact: false })).toBeVisible();
    await expect(cell.getByText(['compound', 'morpho'].includes(id) ? 'Protocol: 0.00%' : 'Protocol: 2.00%', { exact: true })).toBeVisible();
  }
  const cell = page.locator('article.aave-v3').locator('tbody tr').first().locator('td').nth(2);
  await cell.getByText('Intrinsic yield details', { exact: true }).click();
  await expect(cell.getByText(/Oracle observations:/)).toBeVisible();
  await expect(cell.getByRole('link', { name: 'View oracle' })).toHaveAttribute('href', 'https://etherscan.io/address/0x0fBE44B96320EBD455FF9CCE0781fA9A83Ddee7a#readContract');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(cell.getByText('Intrinsic (30d): 8.00%', { exact: true })).toBeVisible();
  await expect(cell.getByText('≈ 10.00%', { exact: false })).toBeVisible();
});

test('keeps sUSDai lending rates and balances when intrinsic oracle data is unavailable', async ({ page }) => {
  const fixture = structuredClone(example);
  const asset = fixture.protocols[0].positions[0].assets[0];
  asset.symbol = 'sUSDai'; asset.address = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9';
  asset.intrinsicSupplyRate = { apr: null, estimated: true, note: 'The past-month sUSDai intrinsic APR could not be verified.', source: { chain: 'Ethereum', oracle: '0x0fBE44B96320EBD455FF9CCE0781fA9A83Ddee7a' } };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.aave-v3');
  const cell = card.locator('tbody tr').first().locator('td').nth(2);
  await expect(cell.getByText('Intrinsic (30d): Unavailable', { exact: true })).toBeVisible();
  await expect(cell.getByText('Protocol: 3.50%', { exact: true })).toBeVisible();
  await expect(card.locator('.position-stats strong').first()).toHaveText('$30,000.00');
  await expect(page.locator('.summary.primary strong')).toHaveText('$31,500.00');
});

test('shows monthly token interest and USD NPL after protocol net value across networks', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  await expect(page.getByRole('region', { name: 'Protocol monthly interest', exact: true })).toHaveCount(8);
  await page.locator('.zero-supply-markets > summary').click();
  await expect(page.getByRole('region', { name: 'Protocol monthly interest', exact: true })).toHaveCount(17);
  const card = page.locator('article.aave-v3[data-chain="Ethereum"]');
  const summary = card.getByRole('region', { name: 'Protocol monthly interest', exact: true });
  await expect(summary.locator('.protocol-interest-totals > p')).toHaveText(['Net value: $12,000.00', 'APR: ≈ 0.50%', 'Monthly NPL: ≈ $5.00 / month']);
  await expect(summary.getByText('Earned: ≈ $87.50 / month · Paid: ≈ $82.50 / month', { exact: true })).toBeVisible();
  await expect(card.getByRole('columnheader', { name: 'Monthly interest earned', exact: true })).toBeVisible();
  await expect(card.locator('tbody tr').first().locator('td').nth(8)).toHaveText('≈ 0.0291667 WETH / month≈ $87.50 / month');
  await expect(card.locator('tbody tr').nth(1).locator('td').nth(9)).toHaveText('≈ 82.5 USDC / month≈ $82.50 / month');
  await expect(page.locator('article.aave-v3[data-chain="Plasma"] .protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $7.08 / month');
  await expect(page.locator('article.aave-v3[data-chain="Arbitrum"] .protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $2.08 / month');
  await expect(page.locator('article.compound[data-chain="Ethereum"] .protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$22.92 / month');
  // Morpho has both a direct loan and a separate vault holding; both count once.
  await expect(page.locator('article.morpho[data-chain="Ethereum"] .protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$7.08 / month');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await card.getByRole('region', { name: 'Protocol monthly interest', exact: true }).screenshot({ path: '/tmp/defimon-monthly-interest-mobile.png' });
});

test('uses sUSDai combined supply APR for monthly NPL and preserves unknown intrinsic data after refresh', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    reads++;
    const fixture = structuredClone(example);
    const fluid = fixture.protocols.find(p => p.id === 'fluid')!; fixture.protocols = [fluid];
    const p = fluid.positions[0]; p.suppliedUsd = 1320; p.debtUsd = 1200;
    Object.assign(p.assets[0], { symbol: 'sUSDai', address: '0x0b2b2b2076d95dda7817e785989fe353fe955ef9', supplied: 1200, priceUsd: 1.1, supplyRate: { apr: .02, note: '' }, intrinsicSupplyRate: { apr: reads === 1 ? .0756 : null, estimated: true, note: '', source: { chain: 'Ethereum', oracle: '0x0fBE44B96320EBD455FF9CCE0781fA9A83Ddee7a' } } });
    Object.assign(p.assets[1], { borrowed: 1200, borrowRate: { apr: .06, note: '' } });
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const summary = page.getByRole('region', { name: 'Fluid vault monthly interest', exact: true });
  await expect(summary.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $4.52 / month');
  await expect(summary.getByText('Earned: ≈ $10.52 / month · Paid: ≈ $6.00 / month', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(summary.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: Unavailable');
  await expect(summary.getByText('Earned: Unavailable · Paid: ≈ $6.00 / month', { exact: true })).toBeVisible();
  await expect(summary.locator('.protocol-net-value')).toHaveText('Net value: $120.00');
});

test('shows monthly token interest with unavailable USD totals when a token price is missing', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.protocols = [fixture.protocols[0]];
  const p = fixture.protocols[0].positions[0]; p.assets[0].priceUsd = null; p.suppliedUsd = null;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: Unavailable');
  await expect(page.locator('tbody tr').first().locator('td').nth(8)).toHaveText('≈ 0.0291667 WETH / monthUnavailable');
  await expect(page.getByRole('region', { name: 'Protocol monthly interest', exact: true }).getByText('Earned: Unavailable · Paid: ≈ $82.50 / month', { exact: true })).toBeVisible();
});


test('puts monthly net income second in the institutional summary and sums all networks once', async ({ page }) => {
  await page.goto('/?section=overview');
  const total = page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true });
  await expect(total).toHaveCount(0);
  await page.getByRole('button', { name: /Explore an example/ }).click();
  await expect(page.locator('.summary-grid > *')).toHaveCount(6);
  await expect(page.locator('.summary-grid > *').nth(1)).toHaveAttribute('aria-label', 'Monthly net income (NPL)');
  await expect(page.locator('.summary-grid > *').nth(2)).toHaveAttribute('aria-label', 'Portfolio APR');
  await expect(page.getByRole('region', { name: 'Portfolio APR', exact: true }).locator('strong')).toHaveText('≈ -0.11%');
  await expect(page.getByText('Lowest health factor', { exact: true })).toHaveCount(0);
  await expect(total).toHaveCount(1);
  await expect(total.locator('strong')).toHaveText('≈ -$4.35');
  await expect(total.getByText('Earned: ≈ $160.42 / month · Paid: ≈ $164.77 / month', { exact: true })).toBeVisible();
  await expect(total.getByText(/Illustrative example/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await total.screenshot({ path: '/tmp/defimon-total-npl-mobile.png' });
});

test('shows Fluid NPL separately for each vault and lending deposit, and keeps unreadable costs out of totals', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    reads++;
    const fixture = structuredClone(example);
    const fluid = fixture.protocols.find(p => p.id === 'fluid')!; fixture.protocols = [fluid];
    const second = structuredClone(fluid.positions[0]);
    second.id = 'fluid-nft-second'; second.label = 'Vault 22'; second.suppliedUsd = 6000; second.debtUsd = 6000;
    Object.assign(second.assets[0], { supplied: 2, supplyRate: { apr: .02, note: '' } });
    Object.assign(second.assets[1], { borrowed: 6000, borrowRate: reads === 1 ? { apr: .06, note: '' } : undefined });
    const deposit = structuredClone(fluid.positions[0]);
    deposit.id = 'fluid-lending-example'; deposit.label = 'ETH lending deposit'; deposit.debtUsd = 0;
    deposit.assets = [deposit.assets[0]]; deposit.assets[0].supplyRate = { apr: .06, note: '' };
    fluid.positions.push(second, deposit);
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.fluid');
  await expect(card.getByRole('region', { name: 'Protocol monthly interest', exact: true })).toHaveCount(0);
  const vaults = card.getByRole('region', { name: 'Fluid vault monthly interest', exact: true });
  await expect(vaults).toHaveCount(2);
  await expect(vaults.nth(0).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $1.46 / month');
  await expect(vaults.nth(1).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$20.00 / month');
  await expect(card.getByRole('region', { name: 'Fluid deposit monthly interest', exact: true }).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $30.00 / month');
  const total = page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true });
  await expect(total.locator('strong')).toHaveText('≈ $11.46');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(vaults.nth(0).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $1.46 / month');
  await expect(vaults.nth(1).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: Unavailable');
  await expect(total.locator('strong')).toHaveText('≈ $41.46');
  await expect(total).toContainText(/partial/i);
  await expect(total.getByText(/Unknown components are excluded/)).toBeVisible();
});

test('adds Merkl unclaimed and pending balances to net value without changing monthly NPL', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  const section = page.getByRole('region', { name: 'Merkl rewards', exact: true });
  await expect(section.getByText(/Illustrative Merkl rewards only/)).toBeVisible();
  await expect(section.locator('.merkl-network h3')).toHaveText(['Merkl · Ethereum', 'Merkl · Plasma', 'Merkl · Arbitrum', 'Merkl · Base']);
  const eth = section.locator('[data-chain="Ethereum"]');
  await expect(eth.locator('tbody tr').first().locator('td').nth(1)).toHaveText('1.5');
  await expect(eth.locator('tbody tr').first().locator('td').nth(2)).toHaveText('0.2');
  await expect(eth.getByText('$75.00', { exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary')).toContainText('Unclaimed $95.00 · Pending $14.50');
  await expect(page.getByRole('region', { name: 'Networks breakdown' })).toContainText('$38,085.00');
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,109.50');
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong')).toHaveText('≈ -$4.35');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await section.screenshot({ path: '/tmp/defimon-merkl-mobile.png' });
});

test('refreshes Merkl independently and explains failures without losing lending balances', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: example }));
  await page.route('**/api/rewards/*', route => {
    reads++;
    return route.fulfill({ status: reads === 1 ? 200 : 503, json: reads === 1 ? { address: example.address, updatedAt: new Date().toISOString(), status: 'ok', networks: [{ chain: 'Ethereum', status: 'ok', rewards: [], unclaimedUsd: 0, pendingUsd: 0 }] } : { error: 'upstream failure' } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Merkl rewards', exact: true });
  await expect(section.getByText('No unclaimed or pending token rewards reported by Merkl.', { exact: true })).toBeHidden();
  await section.locator('.merkl-empty-networks > summary').click();
  await expect(section.getByText('No unclaimed or pending token rewards reported by Merkl.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(section.getByText(/Merkl rewards are unavailable/)).toBeVisible();
  await expect(section.getByText('No unclaimed or pending token rewards reported by Merkl.', { exact: true })).toHaveCount(0);
  await expect(page.locator('.summary.primary strong')).toHaveText('$31,500.00');
  expect(reads).toBe(2);
});

test('late Merkl responses cannot replace an illustrative example', async ({ page }) => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: example }));
  await page.route('**/api/rewards/*', async route => { await gate; await route.fulfill({ json: { address: example.address, updatedAt: new Date().toISOString(), status: 'error', networks: [], message: 'Old wallet Merkl failure' } }); });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  const started = page.waitForRequest('**/api/rewards/*');
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await started;
  await page.getByRole('button', { name: /Explore an example/ }).click();
  release();
  const section = page.getByRole('region', { name: 'Merkl rewards', exact: true });
  await expect(section.getByText(/Illustrative Merkl rewards only/)).toBeVisible();
  await expect(section.getByText('Old wallet Merkl failure', { exact: true })).toHaveCount(0);
  await expect(section.locator('.merkl-network')).toHaveCount(4);
});

test('Merkl balances remain visible when the lending provider fails', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ status: 503, json: { error: 'Ethereum data is unavailable.' } }));
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address: example.address, updatedAt: new Date().toISOString(), status: 'ok', networks: [{ chain: 'Plasma', status: 'partial', unclaimedUsd: null, pendingUsd: null, message: 'Some reward prices are unavailable.', rewards: [{ address: '0x2222222222222222222222222222222222222222', symbol: 'RWD', decimals: 18, unclaimed: 6, pending: 2, unclaimedRaw: '6000000000000000000', pendingRaw: '2000000000000000000', priceUsd: null, unclaimedUsd: null, pendingUsd: null }] }] } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByRole('alert')).toContainText('Ethereum data is unavailable');
  const section = page.getByRole('region', { name: 'Merkl rewards', exact: true });
  await expect(section.getByText('RWD', { exact: true })).toBeVisible();
  await expect(section.locator('tbody tr').first().locator('td').nth(1)).toHaveText('6');
  await expect(section.locator('tbody tr').first().locator('td').nth(4)).toHaveText('Unavailable');
});


test('applies live Merkl supply and borrow APR to matching Fluid vaults and net-borrowing Aave positions', async ({ page }) => {
  const fixture = await aprPortfolio();
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/rewards/*', route => route.fulfill({ json: aprRewards() }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const fluid = page.locator('article.fluid');
  const gho = fluid.locator('tbody tr').first();
  await expect(gho.locator('td').nth(2).locator('.asset-rate')).toContainText('≈ 5.32%');
  await expect(gho.locator('td').nth(2).getByText('Merkl: +1.32%', { exact: true })).toBeVisible();
  await expect(gho.locator('td').nth(4).locator('.asset-rate')).toContainText('≈ 4.55%');
  await expect(gho.locator('td').nth(4).getByText('Protocol: 6.00%', { exact: true })).toBeVisible();
  await expect(gho.locator('td').nth(4).getByText('Merkl rebate: −1.45%', { exact: true })).toBeVisible();
  await expect(fluid.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $13.16 / month');
  await expect(fluid.locator('.position-net-apr strong')).toHaveText('≈ 7.89%');
  await navigate(page, 'Risk assessment');
  const aaveBorrow = page.locator('#risk-assessment-panel article.aave-v4 tbody tr').first().locator('td').nth(4);
  await expect(aaveBorrow.locator('.asset-rate')).toContainText('≈ 4.95%');
  await expect(aaveBorrow.getByText('Merkl rebate: −1.05%', { exact: true })).toBeVisible();
  await aaveBorrow.getByText('Merkl reward details', { exact: true }).click();
  await expect(aaveBorrow.getByText(/pays only for the part above other balances of this wallet: 60.00%/)).toBeVisible();
  await navigate(page, 'Wallet overview');
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong')).toHaveText('≈ $13.16');
  await expect(page.locator('.summary.primary strong')).toHaveText('$2,000.00');
  const counted = page.getByRole('table', { name: 'Merkl rewards in your rates' });
  await expect(counted.getByText('1 position', { exact: true })).toHaveCount(3); await expect(counted.getByRole('link', { name: 'Borrow USDC on Aave V4' })).toHaveAttribute('href', 'https://app.merkl.xyz/opportunities/13158230964923482281');
  await expect(page.locator('.merkl-not-counted')).toHaveCount(0); await expect(page.locator('.merkl-apr-notice')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await fluid.screenshot({ path: '/tmp/defimon-merkl-apr-mobile.png' });
});

test('rates say when Merkl did not answer, and rewards that Merkl pays elsewhere are named', async ({ page }) => {
  let reads = 0; const fixture = await aprPortfolio(), silent = { ...plainPortfolio(), merkl: { networks: [{ chain: 'Ethereum', status: 'missing', readAt: null }, { chain: 'Plasma', status: 'missing', readAt: null }], programmes: [] } };
  const elsewhere = { ...aprRewards(), opportunities: [...aprRewards().opportunities, { id: '99', chainId: 1, protocol: 'other', type: 'OTHER', action: 'LEND', name: 'Deposit USDC in another vault', identifier: '', tokens: [], apr: .031, status: 'ready' }] };
  await page.route('**/api/portfolio/*', route => { reads++; return route.fulfill({ json: reads === 1 ? fixture : silent }); });
  await page.route('**/api/rewards/*', route => route.fulfill({ json: elsewhere }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const total = page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong'), notice = page.locator('.merkl-apr-notice');
  await expect(total).toHaveText('≈ $13.16'); await expect(notice).toHaveText('Merkl pays this wallet one reward at places that DeFiMon does not read. See Merkl rewards below.');
  await page.getByText('Rewards not in your rates (1)', { exact: true }).click();
  const others = page.getByRole('table', { name: 'Merkl rewards not in your rates' }); await expect(others.locator('tbody tr')).toContainText('Deposit USDC in another vault'); await expect(others.locator('tbody tr')).toContainText('3.10%'); await expect(others.locator('tbody tr')).toContainText('Ethereum');
  await page.getByRole('region', { name: 'Merkl rewards', exact: true }).screenshot({ path: 'test-results/merkl-rewards.png' });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(total).toHaveText('≈ -$7.50');
  await expect(notice).toContainText('Merkl did not answer, so rewards on Ethereum, Plasma are not known. The rates and monthly NPL leave them out.');
  await expect(page.locator('article.fluid tbody tr').first().locator('td').nth(4).locator('.asset-rate')).toContainText('6.00%');
  await expect(page.locator('.summary.primary strong')).toHaveText('$2,000.00');
});

test('a coin that Merkl pays for holding earns interest in the wallet', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = []; const usde = '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3';
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 12_000, unpricedCount: 0, coverage: 'Test', tokens: [{ address: usde, symbol: 'USDe', balance: 12_000, priceUsd: 1, valueUsd: 12_000, category: 'Stablecoin' }] }];
  const p = await withRewards(fixture, [listedReward({ id: '5', chainId: 1, type: 'ERC20LOGPROCESSOR', name: 'Hold USDe', campaigns: [{ type: 'ERC20LOGPROCESSOR', rewardToken: { type: 'TOKEN', isTest: false }, params: { targetToken: usde } }] }, .05)]);
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: p })); await page.route('**/api/rewards/*', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const row = page.getByRole('region', { name: 'Interest bearing tokens' }).locator('tbody tr'); await expect(row).toHaveCount(1);
  await expect(row).toContainText('≈ 5.00%'); await expect(row).toContainText('Merkl: +5.00%'); await expect(row).toContainText('$50.00');
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong')).toHaveText('≈ $50.00');
  await row.screenshot({ path: 'test-results/merkl-coin.png' });
});

test('Merkl vault rewards do not leak into a different Fluid vault', async ({ page }) => {
  const fixture = await aprPortfolio();
  const other = structuredClone(fixture.protocols[1].positions[0]); other.id = 'fluid-nft-other'; other.marketAddress = '0x1111111111111111111111111111111111111111'; other.label = 'Other Fluid vault';
  fixture.protocols[1].positions.push(other);
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/rewards/*', route => route.fulfill({ json: aprRewards() }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const positions = page.locator('article.fluid > .position');
  await expect(positions.nth(0).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $13.16 / month');
  await expect(positions.nth(1).locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$7.50 / month');
  await expect(positions.nth(1).getByText('Merkl reward details', { exact: true })).toHaveCount(0);
});


test('Merkl’s late own list preserves liquidation scenario inputs and calculated prices', async ({ page }) => {
  const fixture = await aprPortfolio(); const pos = fixture.protocols[0].positions[0];
  pos.suppliedUsd = 10000;
  pos.assets.push({ address: '0x2222222222222222222222222222222222222222', symbol: 'WETH', supplied: 2, borrowed: 0, priceUsd: 3000, collateral: true, liquidationThreshold: .85, liquidationPriceUsd: null, supplyRate: { apr: .03, note: '' } });
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/rewards/*', async route => { await gate; await route.fulfill({ json: aprRewards() }); });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const aave = page.locator('article.aave-v4');
  await aave.getByLabel('USDT liquidation price (USD)').fill('0.8');
  await aave.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(aave.locator('.calculated-price strong')).toHaveText('$4,188.24');
  await expect(aave.locator('tbody tr').first().locator('td').nth(4).getByText('Merkl rebate: −1.05%', { exact: true })).toBeVisible();
  release(); await expect(page.getByText('Checking Merkl rewards…', { exact: true })).toHaveCount(0);
  await expect(aave.locator('tbody tr').first().locator('td').nth(4).getByText('Merkl rebate: −1.05%', { exact: true })).toBeVisible();
  await expect(aave.getByLabel('USDT liquidation price (USD)')).toHaveValue('0.8');
  await expect(aave.locator('.calculated-price strong')).toHaveText('$4,188.24');
});


test('shows health factor with four decimals on position cards', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  for (const [id, hf] of [['aave-v3', '1.4167'], ['morpho', '2.0640'], ['compound', '2.1480']]) {
    const stats = page.locator(`article.${id}[data-chain="Ethereum"] .position-stats`).first();
    await expect(stats.locator(':scope > div').last().locator('strong')).toHaveText(hf);
  }
});


test('shows monthly NPL before annualized APR for each protocol and Fluid vault', async ({ page }) => {
  await page.goto('/?section=overview');
  await page.getByRole('button', { name: /Explore an example/ }).click();
  for (const [id, value, npl] of [['aave-v3', '≈ 0.50%', '≈ $5.00'], ['aave-v4', '≈ 1.90%', '≈ $7.92'], ['morpho', '≈ -3.00%', '≈ -$10.00'], ['compound', '≈ -3.93%', '≈ -$22.92'], ['fluid', '≈ 0.70%', '≈ $1.46']]) {
    const stats = page.locator(`article.${id}[data-chain="Ethereum"] .position-stats`).first();
    await expect(stats.locator(':scope > div > span')).toHaveText(['Supplied', 'Borrowed', 'Net value', 'Monthly NPL', 'APR ⓘ', 'Health factor ⓘ']);
    await expect(stats.locator('.position-monthly-npl strong')).toHaveText(npl);
    await expect(stats.locator('.position-net-apr strong')).toHaveText(value);
  }
  await expect(page.locator('article.morpho[data-chain="Ethereum"] .protocol-net-apr')).toHaveText('APR: ≈ -1.70%');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('article.fluid[data-chain="Ethereum"] .position-stats').screenshot({ path: '/tmp/defimon-net-apr-mobile.png' });
});

test('keeps NPL APR unavailable for zero net value or unknown monthly interest', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = fixture.protocols.filter(p => ['aave-v3', 'fluid'].includes(p.id));
  fixture.protocols[0].positions[0].suppliedUsd = fixture.protocols[0].positions[0].debtUsd;
  fixture.protocols[1].positions[0].assets[1].borrowRate = { apr: null, note: 'Unknown borrowing APR' };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('article.aave-v3 .position-net-apr strong')).toHaveText('Not meaningful');
  await expect(page.locator('article.fluid .position-net-apr strong')).toHaveText('Unavailable');
  await expect(page.locator('article.fluid .position-monthly-npl strong')).toHaveText('Unavailable');
  await expect(page.locator('article.aave-v3 .position-monthly-npl strong')).toHaveText('≈ $5.00');
  await expect(page.locator('article.fluid .position-stats strong').nth(2)).toHaveText('$2,500.00');
});


test('portfolio APR uses displayed net value including wallet tokens and matches the supplied example', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [fixture.protocols[0]];
  fixture.protocols[0].status = 'partial';
  const p = fixture.protocols[0].positions[0]; p.suppliedUsd = 1552965.90; p.debtUsd = 1273770.34;
  p.assets = [{ ...p.assets[0], symbol: 'USDC', supplied: p.suppliedUsd, borrowed: p.debtUsd, priceUsd: 1, supplyRate: { apr: 6677.18 * 12 / p.suppliedUsd, note: '' }, borrowRate: { apr: 5622.42 * 12 / p.debtUsd, note: '' } }];
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 900.58, unpricedCount: 0, tokens: [], coverage: 'Example wallet balance' }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$280,096.14');
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong')).toHaveText('≈ $1,054.76');
  const apr = page.getByRole('region', { name: 'Portfolio APR', exact: true });
  await expect(apr.locator('strong')).toHaveText('≈ 4.52%');
  await expect(apr.getByText('Checked assets only. Partial coverage.', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('.summary-grid').screenshot({ path: '/tmp/defimon-portfolio-apr-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.locator('.summary-grid').screenshot({ path: '/tmp/defimon-portfolio-apr-mobile.png' });
});

test('portfolio APR guards zero net value and uses known partial NPL when a borrowing rate is missing', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    reads++; const fixture = structuredClone(example); fixture.protocols = [fixture.protocols[0]];
    const p = fixture.protocols[0].positions[0];
    if (reads === 1) p.suppliedUsd = p.debtUsd;
    else p.assets[1].borrowRate = { apr: null, note: 'Unknown borrowing interest' };
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const apr = page.getByRole('region', { name: 'Portfolio APR', exact: true });
  await expect(apr.locator('strong')).toHaveText('Unavailable');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong')).toHaveText('≈ $87.50');
  await expect(apr.locator('strong')).toHaveText('≈ 8.75%');
  await expect(apr).toContainText(/partial/i);
});


test('shows Morpho creator/curator/owner vaults with zero deposits without adding managed assets to portfolio totals', async ({ page }) => {
  const fixture = structuredClone(example);
  const morpho = fixture.protocols.find(p => p.id === 'morpho')!; fixture.protocols = [morpho];
  const depositor = structuredClone(morpho.positions[1]);
  depositor.vault = { address: '0x2222222222222222222222222222222222222222', version: 1, roles: [], totalAssets: 500000, totalAssetsUsd: 500000 };
  const created = structuredClone(depositor); created.id = 'morpho-vault-created'; created.label = 'Morpho vault V1 · Created zero deposit vault'; created.suppliedUsd = 0; created.assets[0].supplied = 0;
  created.vault = { address: '0x3333333333333333333333333333333333333333', version: 1, roles: [{ role: 'creator', source: 'api' }, { role: 'curator', source: 'onchain' }], totalAssets: 1000000, totalAssetsUsd: 1000000 };
  const owned = structuredClone(created); owned.id = 'morpho-vault-owned'; owned.label = 'Morpho vault V2 · Empty owned vault';
  owned.vault = { address: '0x4444444444444444444444444444444444444444', version: 2, roles: [{ role: 'owner', source: 'onchain' }], totalAssets: 0, totalAssetsUsd: 0 };
  morpho.positions = [depositor, created, owned];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await page.locator('.zero-supply-markets > summary').click();
  const card = page.locator('article.morpho');
  await expect(card.getByRole('region', { name: 'Morpho vault information', exact: true })).toHaveCount(3);
  await expect(card.getByText('Your roles: Creator (API record) · Curator', { exact: true })).toBeVisible();
  await expect(card.getByText('Your roles: Owner', { exact: true })).toBeVisible();
  await expect(card.getByRole('link', { name: 'Deposit / Withdraw', exact: true })).toHaveCount(3);
  await expect(card.getByRole('link', { name: 'Deposit / Withdraw', exact: true }).first()).toHaveAttribute('href', /page=morpho-vault.*network=ethereum.*vault=0x222222/);
  await expect(card.getByRole('link', { name: 'Deposit / Withdraw', exact: true }).last()).toHaveAttribute('href', /vault=0x444444/);
  await expect(card.getByText('Vault assets · all depositors: 1,000,000 USDC · $1,000,000.00', { exact: true })).toBeVisible();
  const empty = card.locator('.position').filter({ has: page.getByRole('heading', { name: 'Morpho vault V2 · Empty owned vault', exact: true }) });
  await expect(empty.locator('.position-stats strong').first()).toHaveText('$0.00');
  await expect(empty.getByText('Vault assets · all depositors: 0 USDC · $0.00', { exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$1,000.00');
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true }).locator('strong')).toHaveText('≈ $2.92');
  await expect(page.locator('.morpho-network-note')).toContainText('Plasma and Binance Smart Chain discovery are unsupported');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await empty.screenshot({ path: '/tmp/defimon-morpho-zero-vault-mobile.png' });
});

test('shows partial total NPL and Portfolio APR with protocol, network, vault and missing rate', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    const fixture = structuredClone(example);
    const fluid = fixture.protocols.find(p => p.id === 'fluid')!;
    fluid.chain = 'Plasma'; fluid.positions = [fluid.positions[0]];
    if (reads++ === 0) fluid.positions[0].assets[1].borrowRate = undefined;
    fixture.protocols = [fluid];
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill('0x5cA1ab1e0000000000000000000000000000beef');
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const issues = page.getByRole('region', { name: 'Missing interest data', exact: true });
  await expect(issues.getByText(/Fluid · Plasma/)).toBeVisible();
  await expect(issues.getByText(/Borrow APR unavailable/)).toBeVisible();
  await expect(page.locator('.total-npl > strong')).not.toHaveText('Unavailable');
  await expect(page.locator('.total-npl')).toContainText(/partial/i);
  await expect(page.locator('.portfolio-apr > strong')).not.toHaveText('Unavailable');
  await expect(page.locator('.summary.primary > strong')).not.toHaveText('—');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(issues).toHaveCount(0);
  await expect(page.locator('.total-npl > strong')).not.toHaveText('Unavailable');
  await expect(page.locator('.portfolio-apr > strong')).not.toHaveText('Unavailable');
});

test('keeps total NPL and Portfolio APR available when only Arbitrum managed-vault discovery fails', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.address = '0x5cA1ab1e0000000000000000000000000000beef';
  fixture.protocols = [fixture.protocols[0], {
    id: 'morpho', name: 'Morpho', chain: 'Arbitrum', status: 'partial', coverage: 'Arbitrum Morpho vaults',
    balanceDiscoveryComplete: true, positions: [],
    message: 'Morpho V2 curator vault discovery is unavailable. Morpho V2 owner vault discovery is unavailable.',
  }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $5.00');
  await expect(page.locator('.portfolio-apr > strong')).not.toHaveText('Unavailable');
  await expect(page.getByRole('region', { name: 'Missing interest data', exact: true })).toHaveCount(0);
  await page.locator('.zero-supply-markets > summary').click();
  const morpho = page.locator('article.morpho[data-chain="Arbitrum"]');
  await expect(morpho.getByText('Partially checked', { exact: true })).toBeVisible();
  await expect(morpho.locator('.protocol-warning')).toContainText('curator vault discovery is unavailable');
  await expect(morpho.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $0.00 / month');
});

test('shows Morpho vault supply interest without loan fields and counts own V1/V2 deposits once across networks', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    const fixture = structuredClone(example);
    const morpho = fixture.protocols.find(p => p.id === 'morpho')!;
    const v1 = structuredClone(morpho.positions[1]);
    v1.id = 'morpho-vault-v1'; v1.label = 'Morpho vault V1 · Own Ethereum deposit'; v1.suppliedUsd = 2400;
    Object.assign(v1.assets[0], { address: '0x1111111111111111111111111111111111111111', supplied: 1200, priceUsd: 2, supplyRate: { apr: .12, note: '' } });
    v1.vault = { address: '0x2222222222222222222222222222222222222222', version: 1, roles: [], totalAssets: 1000000, totalAssetsUsd: 2000000 };
    const v2 = structuredClone(v1); v2.id = 'morpho-vault-v2'; v2.label = 'Morpho vault V2 · Own Arbitrum deposit'; v2.suppliedUsd = 600;
    Object.assign(v2.assets[0], { supplied: 600, priceUsd: 1, supplyRate: reads++ === 0 ? { apr: .06, note: '' } : undefined });
    v2.vault = { ...v1.vault, address: '0x3333333333333333333333333333333333333333', version: 2 };
    const managed = structuredClone(v1); managed.id = 'morpho-vault-managed'; managed.label = 'Morpho vault V1 · Managed only'; managed.suppliedUsd = 0;
    Object.assign(managed.assets[0], { supplied: 0, supplyRate: undefined, priceUsd: null });
    managed.vault = { ...v1.vault, roles: [{ role: 'curator', source: 'onchain' }] };
    fixture.protocols = [{ ...morpho, chain: 'Ethereum', positions: [v1, managed] }, { ...morpho, chain: 'Arbitrum', positions: [v2] }];
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await page.locator('.zero-supply-markets > summary').click();
  const vaults = page.locator('.morpho-vault-position');
  await expect(vaults).toHaveCount(3);
  await expect(vaults.nth(0).getByRole('link',{name:'Deposit / Withdraw',exact:true})).toHaveAttribute('href',/network=ethereum.*vault=0x222222/);
  await expect(vaults.nth(1).getByRole('link',{name:'Deposit / Withdraw',exact:true})).toHaveAttribute('href',/network=arbitrum.*vault=0x333333/);
  await expect(vaults.nth(2).getByRole('link',{name:'Deposit / Withdraw',exact:true})).toHaveAttribute('href',/network=ethereum.*vault=0x222222/);
  for (const vault of await vaults.all()) {
    await expect(vault.getByText('Borrowed', { exact: true })).toHaveCount(0);
    await expect(vault.getByText('Net value', { exact: true })).toHaveCount(0);
    await expect(vault.getByRole('columnheader', { name: 'Monthly interest earned', exact: true })).toBeVisible();
    await expect(vault.getByRole('columnheader', { name: 'Borrow APR', exact: true })).toHaveCount(0);
  }
  await expect(vaults.nth(0).locator('tbody td').last()).toHaveText('≈ 12 USDC / month≈ $24.00 / month');
  await expect(vaults.nth(2).locator('tbody td').last()).toHaveText('≈ 0 USDC / month≈ $0.00 / month');
  await expect(vaults.nth(1).locator('tbody td').last()).toHaveText('≈ 3 USDC / month≈ $3.00 / month');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $27.00');
  await expect(page.locator('.summary.primary > strong')).toHaveText('$3,000.00');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await vaults.first().screenshot({ path: '/tmp/defimon-morpho-vault-interest-mobile.png' });
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(vaults.nth(1).locator('tbody td').last()).toHaveText('Unavailable');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $24.00');
  await expect(page.locator('.total-npl')).toContainText(/partial/i);
});

test('shows supply-only Morpho msY and PT markets as USDC deposits without loan fields or invented collateral', async ({ page }) => {
  const fixture = structuredClone(example), morpho = fixture.protocols.find(p => p.id === 'morpho')!;
  const ids = ['0x23a7d0ff682b323363fb8ba58327ed87001f6306e09b7fd7413bbe4698e749c8', '0x2afd063a5af8e050069cfad4da95c81768b85b140bea2bd89e00407b15ce82c8'];
  const collaterals = ['msY', 'PT-jrUSDe-2APR2026'], loan = { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' };
  morpho.positions = ids.map((id, i) => ({ id: `morpho-market-${id}`, label: `Morpho lending deposit · USDC · ${collaterals[i]} / USDC · ${id.slice(0, 10)}…`, suppliedUsd: i === 0 ? 1000 : 1200, debtUsd: 0, healthFactor: null, risk: 'no-debt', notes: [], morphoMarket: { loanAsset: loan, collateralAsset: { address: `0x${String(i + 1).repeat(40)}`, symbol: collaterals[i] }, supplyOnly: true }, assets: [{ ...loan, supplied: i === 0 ? 1000 : 1200, borrowed: 0, collateral: false, priceUsd: 1, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: i === 0 ? 8 : .12, note: 'Current on-chain market APR.' } }] }));
  morpho.status = 'ok'; fixture.protocols = [morpho]; fixture.wallets = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/markets', route => route.fulfill({ json: { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const deposits = page.locator('.morpho-vault-position'); await expect(deposits).toHaveCount(2);
  for (let i = 0; i < 2; i++) {
    const deposit = deposits.filter({ has: page.getByRole('heading', { name: new RegExp(collaterals[i]) }) });
    await expect(deposit.getByRole('columnheader')).toHaveText(['Asset', 'Supplied', 'Supply APR', 'Current price', 'Monthly interest earned']);
    await expect(deposit.getByRole('region', { name: 'Morpho market deposit information' })).toContainText(`Market collateral: ${collaterals[i]}`);
    await expect(deposit.locator('tbody tr')).toHaveCount(1); await expect(deposit.locator('tbody td').first()).toHaveText('USDC (A+)');
    for (const field of ['Borrowed', 'Net value', 'Health factor ⓘ', 'Borrow APR', 'Est. liquidation price']) await expect(deposit.getByText(field, { exact: true })).toHaveCount(0);
    await expect(deposit.locator('.position-market-links a')).toHaveAttribute('href', `https://app.morpho.org/ethereum/market/${ids[i]}`);
  }
  await expect(page.locator('.summary.primary strong')).toHaveText('$2,200.00'); await expect(page.locator('.total-npl > strong')).toHaveText('≈ $678.67');
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations' }).click();
  const cards = page.locator('.recommendation-card'); await expect(cards).toHaveCount(2);
  for (const card of await cards.all()) { await expect(card.getByRole('columnheader')).toHaveText(['Supplied asset', 'Supply APR']); await expect(card.locator('.recommendation-kind')).toHaveText('Market deposit'); }
});

test('switches between a two-column overview and recommendations with matching lending rates and nonzero Morpho deposits', async ({ page }) => {
  await page.goto('/?section=overview');
  const nav = page.getByRole('navigation', { name: 'Dashboard sections', exact: true });
  const overview = nav.getByRole('button', { name: 'Wallet overview', exact: true });
  const recommendations = nav.getByRole('button', { name: 'Recommendations', exact: true });
  await expect(overview).toHaveAttribute('aria-pressed', 'true');
  await navigate(page, 'Recommendations');
  await expect(page.getByText(/Check a wallet address or explore the example/)).toBeVisible();
  await page.getByRole('button', { name: /Explore an example/ }).click();
  const section = page.getByRole('region', { name: 'Wallet recommendations', exact: true });
  await expect(section).toBeVisible();
  await expect(page.getByRole('region', { name: 'Wallet results', exact: true })).toBeHidden();
  await expect(section.locator('.recommendation-card')).not.toHaveCount(0);
  const first = section.locator('.recommendation-card').first();
  await expect(first.getByRole('columnheader')).toHaveText(['Supplied asset', 'Supply APR', 'Borrowed asset', 'Borrow APR']);
  await expect(first.locator('tbody tr').first().locator('td')).toHaveText(['WETH', /^3\.50%Rate details/, 'USDC18,000 USDC to refinance', /^5\.50%Rate details/]);
  const vault = section.locator('.vault-recommendation').first();
  await expect(vault.getByRole('columnheader')).toHaveText(['Supplied asset', 'Supply APR']);
  await expect(vault.locator('tbody tr').first().locator('td').first()).toHaveText('USDC');
  await expect(section.getByText(/Example only/)).toBeVisible();
  const navBox = await nav.boundingBox(); const sectionBox = await section.boundingBox();
  expect(navBox!.x + navBox!.width).toBeLessThan(sectionBox!.x);
  await page.screenshot({ path: '/tmp/defimon-recommendations-desktop.png', fullPage: true });
  await navigate(page, 'Wallet overview');
  await expect(page.getByRole('region', { name: 'Wallet results', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Monthly net income (NPL)', exact: true })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Merkl rewards', exact: true })).toBeVisible();
  await expect(section).toHaveCount(0);
  await page.screenshot({ path: '/tmp/defimon-overview-sidebar-desktop.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await navigate(page, 'Recommendations');
  await expect(section).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-recommendations-mobile.png', fullPage: true });
});

test('recommendations follow refreshed wallet data, retain unknown rates, and omit managed-only vaults', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => {
    const fixture = structuredClone(example);
    const morpho = fixture.protocols.find(p => p.id === 'morpho')!;
    const owned = structuredClone(morpho.positions[1]); owned.id = 'morpho-vault-owned-empty'; owned.label = 'Managed-only vault'; owned.suppliedUsd = 0;
    owned.assets[0].supplied = 0;
    owned.vault = { address: 'vault', version: 2, roles: [{ role: 'owner', source: 'api' }], totalAssets: 1000000, totalAssetsUsd: 1000000 };
    morpho.positions.push(owned);
    if (reads++ > 0) { morpho.positions[1].assets[0].symbol = 'USDT'; morpho.positions[1].assets[0].supplyRate = undefined; morpho.positions[0].assets[1].borrowed = 2000; morpho.positions[0].debtUsd = 2000; }
    fixture.protocols = [morpho];
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview');
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Wallet recommendations', exact: true });
  await expect(section.locator('.vault-recommendation')).toHaveCount(1);
  await expect(section.getByText('Managed-only vault', { exact: true })).toHaveCount(0);
  await expect(section.locator('.vault-recommendation tbody td').first()).toHaveText('USDC');
  await expect(section.locator('.borrowed-refinance-amount')).toHaveText(['2,500 USDC to refinance', '2,500 USDC to refinance']);
  await expect(section.locator('.refinance-amount')).toHaveText(['Amount to refinance: 2,500 USDC', 'Amount to refinance: 2,500 USDC', 'Amount to move: 1,000 USDC']);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(section.locator('.vault-recommendation tbody td').first()).toHaveText('USDT');
  await expect(section.locator('.borrowed-refinance-amount')).toHaveText(['2,000 USDC to refinance', '2,000 USDC to refinance']);
  await expect(section.locator('.refinance-amount')).toHaveText(['Amount to refinance: 2,000 USDC', 'Amount to refinance: 2,000 USDC', 'Amount to move: 1,000 USDT']);
  await expect(section.locator('.vault-recommendation tbody td').last()).toHaveText('Unavailable');
  await expect(page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true })).toHaveAttribute('aria-pressed', 'true');
});

test('finds lower borrow APRs and higher Morpho vault supply APRs without changing the wallet totals', async ({ page }) => {
  const fixture = structuredClone(example);
  const aave = fixture.protocols[0];
  Object.assign(aave.positions[0].assets[0], { symbol: 'wstETH', address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', supplyRate: { apr: 0, note: '' } });
  Object.assign(aave.positions[0].assets[1], { symbol: 'GHO', address: '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f', borrowRate: { apr: .045, note: '' } });
  const morpho = fixture.protocols.find(p => p.id === 'morpho')!;
  morpho.positions = [morpho.positions[1]];
  Object.assign(morpho.positions[0].assets[0], { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', supplyRate: { apr: .04, note: '' } });
  fixture.protocols = [aave, morpho];
  let marketReads = 0;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations*', async route => {
    const { targets } = route.request().postDataJSON(); marketReads++;
    // Only the button asks for new rates: opening the page takes those of the last minutes.
    expect(new URL(route.request().url()).search).toBe(marketReads === 1 ? '' : '?fresh=1');
    expect(targets).toHaveLength(2);
    expect(targets[0]).not.toHaveProperty('wallet');
    if (marketReads === 3) { await route.fulfill({ status: 503, json: { error: 'Market source unavailable' } }); return; }
    await route.fulfill({ json: {
      targetIds: targets.map((t: any) => t.id), checkedAt: '2026-11-15T12:00:00Z',
      coverage: [{ protocol: 'Aave v3', network: 'ethereum', status: 'ok' }, { protocol: 'Fluid', network: 'plasma', status: 'error', message: 'Provider unavailable' }],
      alternatives: targets.flatMap((t: any) => [{ targetId: t.id, protocol: t.borrowed ? 'Morpho' : 'Fluid', network: 'arbitrum', market: '0x2222222222222222222222222222222222222222', label: 'Better verified market', liquidity: t.borrowed ? (marketReads === 1 ? { amount: 123456.789, symbol: 'GHO', token: t.borrowed, note: 'Morpho total available liquidity from supplied assets minus borrowed assets.' } : marketReads === 2 ? { amount: 0, symbol: 'GHO', token: t.borrowed, note: 'Borrowing capacity exhausted.' } : null) : null, supplyApr: t.borrowed ? 0 : .07, ...(t.borrowed ? {} : { afterDeposit: { apr: .07 } }), monthApr: t.borrowed ? .0275 : .065, borrowApr: t.borrowed ? (marketReads === 1 ? .03 : .02) : null, lltv: .8, block: '100', url: 'https://app.morpho.org/', note: 'Instant protocol rate.' }, { targetId: t.id, protocol: 'Compound', network: 'ethereum', market: '0x3333333333333333333333333333333333333333', label: 'Worse rate', supplyApr: t.borrowed ? 0 : .02, borrowApr: t.borrowed ? .06 : null, lltv: .75, block: '100', url: 'https://app.compound.finance/', note: '' }, { targetId: t.id, protocol: 'Fluid', network: 'arbitrum', market: '0x4444444444444444444444444444444444444444', label: 'Liquidity unknown', supplyApr: t.borrowed ? 0 : .02, borrowApr: t.borrowed ? .035 : null, lltv: .8, block: '100', url: 'https://fluid.instadapp.io/', note: '', liquidity: null }, { targetId: t.id, protocol: 'Aave v4', network: 'ethereum', market: '0x5555555555555555555555555555555555555555', label: 'Higher liquidity market', supplyApr: t.borrowed ? 0 : .02, borrowApr: t.borrowed ? .04 : null, lltv: .8, block: '100', url: 'https://app.aave.com/', note: '', liquidity: { amount: 200000, symbol: 'GHO', token: t.borrowed, note: 'Borrowable pool cash.' } }].map(m => ({ ...m, loanRate: m.borrowApr === null ? null : { model: 'none', pool: m.market, borrowed: 1e9, supplied: 2e9, today: m.borrowApr, curve: [{ a: m.borrowApr }] } }))),
    } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const totalBefore = await page.locator('.total-npl > strong').textContent();
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  const loan = page.getByRole('region', { name: 'Alternatives for wstETH - GHO', exact: true });
  await expect(loan.getByText('Morpho · Arbitrum', { exact: true })).toBeVisible();
  await expect(loan.getByText('≈ 3.00%', { exact: true })).toBeVisible();
  await expect(loan.locator('tbody tr').filter({ hasText: 'Better verified market' }).locator('.rate-improvement')).toHaveText('1.50 percentage points≈ $270 a year');
  await expect(loan.getByRole('columnheader')).toHaveText(['Alternative market', 'Supply APR', 'Borrow APR with your loan', 'Available liquidity ↓', 'LLTV', 'Change for your position']);
  await expect(loan.getByText('123,457 GHO', { exact: true })).toBeVisible();
  await expect(loan.getByText('Total liquidity', { exact: true })).toBeVisible();
  await expect(loan.getByText('Unavailable', { exact: true })).toBeVisible();
  await expect(loan.locator('tbody tr').first()).toContainText('Higher liquidity market');
  await expect(loan.locator('tbody tr').nth(1)).toContainText('Better verified market');
  await expect(loan.locator('tbody tr').last()).toContainText('Liquidity unknown');
  await expect(loan.locator('.best-alternative-rate strong')).toHaveText('Best verified Borrow APR with your loan: ≈ 3.00%');
  await expect(loan.getByText('Worse rate', { exact: true })).toHaveCount(0);
  const vault = page.getByRole('region', { name: 'Alternatives for USDC', exact: true });
  await expect(vault.getByText('≈ 7.00%', { exact: true })).toBeVisible();
  await expect(vault.getByText('3.00 percentage points', { exact: true })).toBeVisible(); await expect(vault.getByText('≈ 6.50%', { exact: true })).toBeVisible();
  await expect(loan.getByText('≈ 2.75% on average over the last 30 days', { exact: true })).toBeVisible();
  await page.getByText(/Market search coverage/).click();
  await expect(page.getByText('Fluid · Plasma: Unavailable · Provider unavailable', { exact: true })).toBeVisible();
  await navigate(page, 'Wallet overview');
  await expect(page.locator('.total-npl > strong')).toHaveText(totalBefore!);
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  expect(marketReads).toBe(1);
  await expect(page.locator('.rates-read-at')).toHaveText(/^Alternative rates were read at Nov 15, 2026.+\. They are used again for 10 minutes\. The button reads new ones\.$/);
  await page.getByRole('button', { name: 'Refresh alternative rates', exact: true }).click();
  await expect(loan.locator('tbody tr').filter({ hasText: 'Better verified market' }).locator('td').nth(2)).toHaveText('≈ 2.00%≈ 2.75% on average over the last 30 days');
  await expect(loan.getByText('0 GHO', { exact: true })).toBeHidden();
  await loan.getByText('Lower liquidity markets (1)', { exact: true }).click();
  await expect(loan.getByText('0 GHO', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-market-alternatives-mobile.png', fullPage: true });
  await page.getByRole('button', { name: 'Refresh alternative rates', exact: true }).click();
  await expect(loan.getByText('Market search is unavailable. Refresh alternative rates to retry.', { exact: true })).toBeVisible();
  await expect(page.locator('.recommendation-card').first().locator('tbody tr').first().locator('td').last()).toContainText('4.50%');
});

test('shows automatic token-match provenance, manual priority and lookup failures without losing current rates', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [fixture.protocols[0]];
  const assets = fixture.protocols[0].positions[0].assets;
  const weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', gho = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f', unlisted = '0x0000000000000000000000000000000000000123';
  assets[0].address = weth; assets[1].address = gho; assets[1].symbol = 'GHO';
  assets.push({ ...assets[0], address: unlisted, symbol: 'UNLISTED', supplied: 10 });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => route.fulfill({ json: {
    checkedAt: '2026-11-15T12:00:00Z', alternatives: [], coverage: [], tokenDiscovery: [
      { network: 'ethereum', token: weth, label: 'wrapped-ether', status: 'found', matches: { ethereum: weth, arbitrum: '0x82af49447d8a07e3bd95bd0d56f35241523fbab1' }, sources: [{ provider: 'CoinGecko', assetId: 'weth', url: 'https://www.coingecko.com/en/coins/weth' }, { provider: 'CoinMarketCap', assetId: '2396', url: 'https://coinmarketcap.com/currencies/weth/' }], warnings: [] },
      { network: 'ethereum', token: gho, label: 'GHO', status: 'manual', matches: { ethereum: gho, plasma: '0xb77e872a68c62cfc0dfb02c067ecc3da23b4bbf3' }, sources: [], warnings: [] },
      { network: 'ethereum', token: unlisted, status: 'unavailable', matches: { ethereum: unlisted }, sources: [], warnings: ['CoinGecko lookup could not be completed.'] },
    ],
  } }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const total = await page.locator('.total-npl > strong').textContent();
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  await page.getByText('Token matching · 1 automatic · 1 manual', { exact: true }).click();
  const details = page.locator('.token-discovery');
  await expect(details.getByRole('link', { name: /View CoinGecko record/ })).toHaveAttribute('href', 'https://www.coingecko.com/en/coins/weth');
  await expect(details.getByRole('link', { name: /View CoinMarketCap record/ })).toHaveAttribute('href', 'https://coinmarketcap.com/currencies/weth/');
  await expect(details.getByText('Manual match', { exact: true })).toBeVisible();
  await expect(details.getByText('Automatic lookup unavailable', { exact: true })).toBeVisible();
  await expect(page.getByText(/Some automatic token matches could not be verified/)).toBeVisible();
  await expect(page.locator('.recommendation-card').first().getByRole('columnheader', { name: 'Borrow APR', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await navigate(page, 'Wallet overview');
  await expect(page.locator('.total-npl > strong')).toHaveText(total!);
});

test('suggests a place to lend with its collateral and free coins, and lists what was left out with the reasons', async ({ page }) => {
  const fixture = structuredClone(example), usds = '0xdc035d45d973e3ec169d2276ddab16f1e407384f', bad = `0x74812bbe${'0'.repeat(56)}`, good = `0x77e624dd${'0'.repeat(56)}`;
  fixture.protocols = [{ id: 'sky', name: 'Sky', status: 'ok', coverage: 'stUSDS', positions: [{ id: 'morpho-vault-0x99cd4ec3f88a45940936f469e4bb72a2a701eeb9', label: 'Sky Staking USDS · stUSDS', suppliedUsd: 1000, debtUsd: 0, healthFactor: null, risk: 'no-debt', depositOnly: true, notes: [],
    assets: [{ symbol: 'USDS', address: usds, supplied: 1000, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .05, note: '' } }] }] }] as typeof fixture.protocols;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const targetId = route.request().postDataJSON().targets[0].id, market = { targetId, protocol: 'Morpho', network: 'ethereum' };
    return route.fulfill({ json: { targetIds: [targetId], checkedAt: new Date().toISOString(), coverage: [],
      alternatives: [{ ...market, market: good, label: 'Blue lending market 0x77e624dd…', supplyApr: .0954, afterDeposit: { apr: .0941, use: { now: .9, after: .89 } }, monthApr: .081, borrowApr: null, lltv: null, block: '1', url: 'https://app.morpho.org/ethereum/market/x', note: '', backedBy: ['stUSDS'], cautions: ['No exchange pays enough for stUSDS. If the loans fail, lenders have to wait until its issuer buys it back.'], liquidity: { amount: 144866, symbol: 'USDS', token: usds, note: '' } }],
      leftOut: [{ ...market, market: bad, label: 'Blue lending market 0x74812bbe…', supplyApr: 8, reasons: ['It shows 800% a year.', 'Every coin is lent out, so nobody can withdraw.'] }, { ...market, market: `0x${'1'.repeat(64)}`, label: 'Lower than yours', supplyApr: .01, reasons: ['Only $1 is lent there.'] }] } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await navigate(page, 'Recommendations');
  const card = page.locator('.recommendation-card').first();
  await expect(card.getByText('Best verified Supply APR with your deposit: ≈ 9.41%')).toBeVisible();
  await expect(card.getByText('Lent against stUSDS')).toBeVisible();
  await expect(card.getByText(/lenders have to wait until its issuer buys it back/)).toBeVisible();
  await expect(card.getByRole('cell', { name: /144,866.* USDS/ })).toBeVisible();
  await expect(card.getByText(/800/)).toBeHidden();
  await card.getByText('Left out because you could lose your deposit (1)').click();
  await expect(card.getByText('It shows 800% a year. Every coin is lent out, so nobody can withdraw.')).toBeVisible();
  await expect(card.getByText('Lower than yours')).toHaveCount(0);
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  if (process.env.SHOT) await card.screenshot({ path: `${process.env.SHOT}/mobile.png` });
});
test('shows the rate with your own deposit in it and the 30-day average beside each place to lend', async ({ page }) => {
  const fixture = structuredClone(example), usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', requests: any[] = [];
  fixture.protocols = [{ id: 'morpho', name: 'Morpho', status: 'ok', coverage: 'Vaults', positions: [{ id: 'morpho-vault-0x99cd4ec3f88a45940936f469e4bb72a2a701eeb9', label: 'USDC vault', suppliedUsd: 50000, debtUsd: 0, healthFactor: null, risk: 'no-debt', depositOnly: true, notes: [],
    assets: [{ symbol: 'USDC', address: usdc, supplied: 50000, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .05, note: '' } }] }] }] as typeof fixture.protocols;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const body = route.request().postDataJSON(); requests.push(body);
    const places = [
      ['Deep pool', .07, { apr: .0686, use: { now: .9, after: .88 } }, .065], ['Vault of many markets', .09, { apr: .08, spread: true }, null], ['Savings rate', .06, { apr: .06, fixed: true }, .058],
      ['Unread place', .12, { apr: null }, .11], ['Small spike', .353, { apr: .021, use: { now: .99, after: .61 } }, .095],
    ] as const;
    return route.fulfill({ json: { targetIds: [body.targets[0].id], checkedAt: new Date().toISOString(), coverage: [], alternatives: places.map(([label, supplyApr, afterDeposit, monthApr], i) => ({ targetId: body.targets[0].id, protocol: 'Aave v3', network: 'ethereum', market: `0x${String(i + 1).repeat(40)}`, label, supplyApr, afterDeposit, monthApr, borrowApr: null, lltv: null, block: '1', url: 'https://app.aave.com/', note: '', liquidity: { amount: 2e6, symbol: 'USDC', token: usdc, note: '' } })) } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await navigate(page, 'Recommendations');
  const pair = page.getByRole('region', { name: 'Alternatives for USDC', exact: true }), rows = pair.getByRole('table', { name: 'Better rates for USDC' }).locator('tbody tr');
  await expect(pair.locator('.refinance-amount')).toHaveText('Amount to move: 50,000 USDC'); expect(requests[0].targets[0].deposit).toBe(50000);
  // An unknown rate is never the best one, whatever the place pays before the deposit.
  await expect(pair.locator('.best-alternative-rate')).toHaveText('Best verified Supply APR with your deposit: ≈ 8.00%3.00 percentage points higher');
  await expect(rows).toHaveCount(4); await expect(rows.locator('td:first-child > a')).toHaveText([/Vault of many markets/, /Deep pool/, /Savings rate/, /Unread place/]);
  await expect(rows.nth(0)).toContainText('≈ 8.00%Estimate · ≈ 9.00% before your deposit'); await expect(rows.nth(0).locator('td').nth(2)).toHaveText('Not known');
  await expect(rows.nth(1)).toContainText('≈ 6.86%≈ 7.00% before your depositPool in use: 90.0% now, 88.0% with your deposit'); await expect(rows.nth(1).locator('td').nth(2)).toHaveText('≈ 6.50%'); await expect(rows.nth(1).locator('.rate-improvement')).toHaveText('1.86 percentage points');
  await expect(rows.nth(2)).toContainText('The lender sets this rate'); await expect(rows.nth(3)).toContainText('Not known≈ 12.00% today, before your deposit'); await expect(rows.nth(3).locator('.rate-improvement')).toHaveText('Not known');
  const fold = pair.locator('.costs-more'); await expect(fold).not.toHaveAttribute('open'); await expect(fold.locator('summary').first()).toHaveText('Higher only before your deposit (1)'); await fold.locator('summary').first().click();
  await expect(fold.locator('tbody tr')).toContainText('≈ 2.10%≈ 35.30% before your deposit'); await expect(fold.locator('.rate-improvement')).toHaveText('−2.90 percentage points');
  if (process.env.SHOT) await pair.screenshot({ path: `${process.env.SHOT}/deposit-desktop.png` });
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  // Both numbers fit on a phone without scrolling sideways.
  const average = (await rows.nth(1).locator('td').nth(2).boundingBox())!; expect(average.x + average.width).toBeLessThanOrEqual(390);
  if (process.env.SHOT) await pair.screenshot({ path: `${process.env.SHOT}/deposit-mobile.png` });
});

test('keeps same-two-token Fluid vaults in overview but excludes them from recommendation cards and search targets', async ({ page }) => {
  let portfolioReads = 0, marketReads = 0;
  const fixture = structuredClone(example);
  const fluid = fixture.protocols.find(p => p.id === 'fluid')!; fixture.protocols = [fluid]; fluid.chain = 'Plasma';
  const loop = structuredClone(fluid.positions[0]); loop.id = 'fluid-nft-loop'; loop.label = 'Vault 33 · GHO/USDT0 / GHO/USDT0';
  loop.suppliedUsd = 3000; loop.debtUsd = 2000;
  Object.assign(loop.assets[0], { address: '0xb77e872a68c62cfc0dfb02c067ecc3da23b4bbf3', symbol: 'GHO', supplied: 1000, borrowed: 800, priceUsd: 1, supplyRate: { apr: .02, note: '' }, borrowRate: { apr: .04, note: '' } });
  Object.assign(loop.assets[1], { address: '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb', symbol: 'USDT0', supplied: 2000, borrowed: 1200, collateral: true, priceUsd: 1, supplyRate: { apr: .02, note: '' }, borrowRate: { apr: .04, note: '' } });
  const eligible = structuredClone(loop); eligible.id = 'fluid-nft-eligible'; eligible.label = 'Vault 36 · sUSDai / USDT0'; eligible.suppliedUsd = 1500; eligible.debtUsd = 1000;
  Object.assign(eligible.assets[0], { address: '0x0b2b2b2076d95dda7817e785989fe353fe955ef9', symbol: 'sUSDai', supplied: 1500, borrowed: 0 });
  Object.assign(eligible.assets[1], { supplied: 0, borrowed: 1000 });
  await page.route('**/api/portfolio/*', route => { fluid.positions = ++portfolioReads === 1 ? [loop, eligible] : [loop]; return route.fulfill({ json: fixture }); });
  await page.route('**/api/recommendations', route => {
    marketReads++;
    const targets = route.request().postDataJSON().targets;
    expect(targets).toHaveLength(1);
    expect(targets[0]).toMatchObject({ network: 'plasma', supplied: eligible.assets[0].address, borrowed: eligible.assets[1].address });
    expect(targets[0].id).not.toContain('fluid-nft-loop');
    return route.fulfill({ json: { checkedAt: '2026-11-15T12:00:00Z', coverage: [], alternatives: [] } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByRole('heading', { name: loop.label, exact: true })).toBeVisible();
  const total = await page.locator('.total-npl > strong').textContent();
  const nav = page.getByRole('navigation', { name: 'Dashboard sections' });
  await navigate(page, 'Recommendations');
  const recommendations = page.getByRole('region', { name: 'Wallet recommendations' });
  await expect(recommendations.locator('.recommendation-card')).toHaveCount(1);
  await expect(recommendations.getByRole('heading', { name: loop.label, exact: true })).toHaveCount(0);
  await expect(recommendations.getByRole('heading', { name: eligible.label, exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh alternative rates', exact: true })).toBeEnabled();
  expect(marketReads).toBe(1);
  await navigate(page, 'Wallet overview');
  await expect(page.locator('.total-npl > strong')).toHaveText(total!);
  await expect(page.getByRole('heading', { name: loop.label, exact: true })).toBeVisible();
  await navigate(page, 'Recommendations');
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(recommendations.getByText(/No eligible positions for recommendations/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Refresh alternative rates', exact: true })).toHaveCount(0);
  expect(marketReads).toBe(1);
});

test('shows Euler positions, rates, LLTV, NPL and market alternatives on all three networks', async ({ page }) => {
  const fixture = structuredClone(example);
  const seed = structuredClone(fixture.protocols[0].positions[0]);
  fixture.protocols = (['Ethereum', 'Plasma', 'Arbitrum'] as const).map((chain, index) => {
    const position = structuredClone(seed);
    position.id = `euler-loan-${index}`; position.label = `Euler loan · ${chain}`;
    position.marketAddress = '0x3333333333333333333333333333333333333333';
    position.suppliedUsd = 6000; position.debtUsd = 1000; position.healthFactor = 4.8; position.risk = 'lower';
    Object.assign(position.assets[0], { symbol: chain === 'Plasma' ? 'WXPL' : 'WETH', address: chain === 'Ethereum' ? '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' : chain === 'Arbitrum' ? '0x82af49447d8a07e3bd95bd0d56f35241523fbab1' : '0x6100e367285b01f48d07953803a2d8dca5d19873', supplied: chain === 'Plasma' ? 12000 : 2, priceUsd: chain === 'Plasma' ? .5 : 3000, liquidationThreshold: .8, supplyRate: { apr: .02, note: 'Euler current lending APR.' }, priceSource: 'euler-oracle' });
    Object.assign(position.assets[1], { symbol: chain === 'Plasma' ? 'USDT0' : 'USDC', address: chain === 'Ethereum' ? '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48' : chain === 'Arbitrum' ? '0xaf88d065e77c8cc2239327c5edb3a432268e5831' : '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb', borrowed: 1000, borrowRate: { apr: .06, note: 'Euler current borrow APR.' } });
    return { id: 'euler', name: 'Euler', chain, status: 'ok', coverage: 'Euler V2 EVK and EVC subaccounts', balanceDiscoveryComplete: true, positions: [position] };
  });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const targets = route.request().postDataJSON().targets;
    expect(targets).toHaveLength(3);
    return route.fulfill({ json: { checkedAt: '2026-11-15T12:00:00Z', coverage: [{ protocol: 'Euler', network: 'arbitrum', status: 'ok' }], alternatives: [{ targetId: targets[0].id, protocol: 'Euler', network: 'arbitrum', market: '0x9999999999999999999999999999999999999999', route: '0x8888888888888888888888888888888888888888', label: 'Euler alternative USDC vault', borrowApy: .03045453395, collateralVault: { address: '0x8888888888888888888888888888888888888888', label: 'Euler WETH collateral vault', url: 'https://app.euler.finance/vault/0x8888888888888888888888888888888888888888?network=arbitrum' }, supplyApr: .025, borrowApr: .03, lltv: .8, block: '321', url: 'https://app.euler.finance/', note: 'Euler EVK quote.', liquidity: { amount: 500000, symbol: 'USDC', token: fixture.protocols[0].positions[0].assets[1].address, note: 'Vault cash limited by borrowing cap.' } }] } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const cards = page.locator('article.euler');
  await expect(cards).toHaveCount(3);
  for (const card of await cards.all()) {
    await expect(card.getByRole('columnheader', { name: 'Supply APR', exact: true })).toBeVisible();
    await expect(card.locator('tbody tr').first().locator('td').nth(6)).toContainText('80.00%');
    await expect(card.locator('.position-stats strong').last()).toHaveText('4.8000');
    await expect(card.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $5.00 / month');
    await expect(card.locator('.position-monthly-npl strong')).toHaveText('≈ $5.00');
    await expect(card.getByText('Euler oracle estimate', { exact: true })).toBeVisible();
  }
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $15.00');
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  const alternatives = page.getByRole('region', { name: 'Alternatives for WETH - USDC', exact: true }).first();
  await expect(alternatives.getByRole('link', { name: /Euler alternative USDC vault/ })).toBeVisible();
  await expect(alternatives.getByRole('link', { name: /Borrowing vault:/ })).toHaveAttribute('href', 'https://app.euler.finance/');
  await expect(alternatives.getByRole('link', { name: /Collateral vault: Euler WETH/ })).toHaveAttribute('href', 'https://app.euler.finance/vault/0x8888888888888888888888888888888888888888?network=arbitrum');
  await expect(alternatives.getByTitle('0x8888888888888888888888888888888888888888', { exact: true })).toBeVisible();
  await expect(alternatives.getByText('500,000 USDC', { exact: true })).toBeVisible();
  await expect(alternatives.getByText('Borrow APY now: ≈ 3.05%', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('labels stablecoin and savings stablecoin wallet balances without changing values', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', coverage: 'Configured token registry', pricedValueUsd: 7.32, unpricedCount: 0, tokens: [
    { address: '0x0B2b2B2076d95dda7817e785989fE353fe955ef9', symbol: 'sUSDai', category: 'Savings stablecoin', balance: 2, priceUsd: 1.21, valueUsd: 2.42 },
    { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', category: 'Stablecoin', balance: 5, priceUsd: .98, valueUsd: 4.9 },
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const wallet = page.locator('.wallet-network[data-chain="Ethereum"]');
  await expect(wallet.getByText('Savings stablecoin', { exact: true })).toBeVisible();
  await expect(wallet.getByText('Stablecoin', { exact: true })).toBeVisible();
  await expect(wallet.getByRole('row').filter({ hasText: 'sUSDai' })).toContainText('$2.42');
  await expect(wallet.getByRole('row').filter({ hasText: 'USDC' })).toContainText('$4.90');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows Base balances, monthly NPL and Base alternatives without treating Base as Arbitrum', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.chain = 'Base';
  const position = structuredClone(fixture.protocols[0].positions[0]);
  Object.assign(position, { id: 'base-aave', label: 'Base main market', suppliedUsd: 6000, debtUsd: 1000, healthFactor: 4.8, risk: 'lower' });
  position.assets = [
    { address: '0x4200000000000000000000000000000000000006', symbol: 'WETH', supplied: 2, borrowed: 0, priceUsd: 3000, collateral: true, liquidationThreshold: .8, liquidationPriceUsd: 625, supplyRate: { apr: .02, note: 'Current Base supply APR' } },
    { address: '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913', symbol: 'USDC', supplied: 0, borrowed: 1000, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .06, note: 'Current Base borrow APR' } },
  ];
  fixture.protocols = [{ id: 'aave-v3', name: 'Aave v3', chain: 'Base', status: 'ok', coverage: 'Base main market', positions: [position] }];
  fixture.wallets = [{ chain: 'Base', status: 'ok', pricedValueUsd: 300, unpricedCount: 0, coverage: 'Base wallet tokens', tokens: [{ address: 'native', symbol: 'ETH', balance: .1, priceUsd: 3000, valueUsd: 300 }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const { targets } = route.request().postDataJSON();
    expect(targets[0].network).toBe('base');
    return route.fulfill({ json: { checkedAt: new Date().toISOString(), coverage: [{ protocol: 'Euler', network: 'base', status: 'ok' }], alternatives: [{ targetId: targets[0].id, protocol: 'Euler', network: 'base', market: '0x9999999999999999999999999999999999999999', label: 'Base USDC vault', supplyApr: .02, borrowApr: .03, borrowApy: .0304545, lltv: .8, block: '845300', url: 'https://app.euler.finance/', note: 'Base rate quote', liquidity: { amount: 500000, symbol: 'USDC', token: position.assets[1].address, note: 'Base vault liquidity' } }] } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('article.aave-v3[data-chain="Base"] .position-monthly-npl strong')).toHaveText('≈ $5.00');
  await expect(page.locator('article.aave-v3[data-chain="Base"] .position-net-apr strong')).toHaveText('≈ 1.20%');
  await expect(page.locator('.wallet-network[data-chain="Base"]')).toContainText('ETH');
  await expect(page.locator('.summary.primary strong')).toHaveText('$5,300.00');
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Alternatives for WETH - USDC', exact: true }).getByText('Euler · Base', { exact: true })).toBeVisible();
  await expect(page.getByText('500,000 USDC', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('includes reUSD oracle growth in Supply APR, monthly NPL and alternatives without calling it sUSDai', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.protocols = [{ id: 'morpho', name: 'Morpho', status: 'ok', chain: 'Ethereum', coverage: 'Savings collateral', positions: [{
    id: 'reusd-loan', label: 'Morpho · reUSD / USDC', suppliedUsd: 1100, debtUsd: 500, healthFactor: 1.98, risk: 'lower', notes: [], assets: [
      { address: '0x5086bf358635b81d8c47c66d1c8b9e567db70c72', symbol: 'reUSD', supplied: 1000, borrowed: 0, priceUsd: 1.1, collateral: true, liquidationThreshold: .9, liquidationPriceUsd: null, supplyRate: { apr: 0, note: 'Collateral earns no protocol lending interest' }, intrinsicSupplyRate: { apr: .12, estimated: true, note: 'Past-month reUSD oracle growth, annualized with 365 / 30.', source: { chain: 'Ethereum', oracle: '0x72B5760cFBE437DD01409f44055fDfB8f8121B46', kind: 'chainlink', label: 'reUSD/USD exchange-rate oracle', startRate: 1, endRate: 1 + .12 * 30 / 365, startTimestamp: 1792000000, endTimestamp: 1794592000, windowDays: 30 } } },
      { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', supplied: 0, borrowed: 500, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .06, note: 'Current borrow APR' } },
    ],
  }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const { targets } = route.request().postDataJSON();
    return route.fulfill({ json: { checkedAt: new Date().toISOString(), coverage: [], alternatives: [{ targetId: targets[0].id, protocol: 'Morpho', network: 'base', market: 'alternative', label: 'Base reUSD market', supplyApr: 0, borrowApr: .05, lltv: .9, block: '123', url: 'https://app.morpho.org/', note: '' }] } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.morpho');
  await expect(card.locator('.position-monthly-npl strong')).toHaveText('≈ $8.50');
  await expect(card.locator('.position-net-apr strong')).toHaveText('≈ 17.00%');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $8.50');
  await expect(card.getByText('Intrinsic (30d): 12.00%', { exact: true })).toBeVisible();
  await card.getByText('Intrinsic yield details', { exact: true }).click();
  await expect(card.getByText(/Source: Ethereum reUSD\/USD exchange-rate oracle/)).toBeVisible();
  await expect(card.getByText(/Source: Ethereum sUSDai/)).toHaveCount(0);
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  const alternatives = page.getByRole('region', { name: 'Alternatives for reUSD - USDC', exact: true });
  await expect(alternatives.locator('tbody tr td').nth(1)).toHaveText('≈ 12.00%');
});

test('links active market titles and full identifiers across protocols and wraps addresses on mobile', async ({ page }) => {
  const market = `0x${'ab'.repeat(32)}`;
  const addresses = Array.from({ length: 8 }, (_, i) => `0x${String(i + 1).repeat(40)}`);
  const template = example.protocols[0].positions[0];
  const position = (label: string, address: string) => ({ ...template, id: address, label, marketAddress: address });
  const fixture = { ...combinedExample, protocols: [
    { ...example.protocols[0], id: 'aave-v3', chain: 'Ethereum', positions: [position('Aave main market', addresses[0])] },
    { ...example.protocols[0], id: 'aave-v4', chain: 'Ethereum', positions: [position('Aave v4 MAIN', addresses[1])] },
    { ...example.protocols[0], id: 'compound', name: 'Compound', chain: 'Arbitrum', positions: [position('Compound USDC market', addresses[2])] },
    { ...example.protocols[0], id: 'fluid', name: 'Fluid', chain: 'Plasma', positions: [position('Fluid vault 162', addresses[3])] },
    { ...example.protocols[0], id: 'morpho', name: 'Morpho', chain: 'Ethereum', positions: [{ ...template, id: `morpho-market-${market}`, label: 'Morpho reUSD / USDC' }] },
    { ...example.protocols[0], id: 'morpho', name: 'Morpho', chain: 'Base', positions: [{ ...position('Morpho USDC vault', addresses[4]), vault: { address: addresses[4], version: 1, roles: [], totalAssets: 1000, totalAssetsUsd: 1000 } }] },
    { ...example.protocols[0], id: 'euler', name: 'Euler', chain: 'Arbitrum', positions: [{ ...position('Euler lending position', addresses[5]), receiptTokens: [addresses[5], addresses[6], addresses[6]] }] },
    { ...example.protocols[0], id: 'fluid', name: 'Fluid', chain: 'Base', positions: [{ ...position('Fluid lending deposit', addresses[7]), id: `fluid-lending-${addresses[7]}` }] },
  ] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address').fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const urls = [
    `https://etherscan.io/address/${addresses[0]}`, `https://etherscan.io/address/${addresses[1]}`,
    `https://arbiscan.io/address/${addresses[2]}`, `https://plasmascan.to/address/${addresses[3]}`,
    `https://app.morpho.org/ethereum/market/${market}`, `https://app.morpho.org/base/vault/${addresses[4]}`,
    `https://app.euler.finance/vault/${addresses[5]}?network=arbitrum`, `https://basescan.org/address/${addresses[7]}`,
  ];
  const titles = ['Aave main market', 'Aave v4 MAIN', 'Compound USDC market', 'Fluid vault 162', 'Morpho reUSD / USDC', 'Morpho USDC vault', 'Euler lending position', 'Fluid lending deposit'];
  for (let i = 0; i < titles.length; i++) {
    const card = page.locator('.position').filter({ has: page.getByRole('heading', { name: titles[i], exact: true }) });
    await expect(card.getByRole('heading').getByRole('link')).toHaveAttribute('href', urls[i]);
    await expect(card.locator('.position-market-links a').first()).toHaveAttribute('href', urls[i]);
    await expect(card.locator('.position-market-links code').first()).toHaveText(i === 4 ? market : addresses[i === 5 ? 4 : i === 6 ? 5 : i === 7 ? 7 : i]);
  }
  await expect(page.locator('.position-market-links a').filter({ hasText: addresses[6] })).toHaveCount(1);
  await expect(page.locator('.position-market-links a').filter({ hasText: addresses[6] })).toHaveAttribute('href', `https://app.euler.finance/vault/${addresses[6]}?network=arbitrum`);
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.locator('.position-market-links code').filter({ hasText: market })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows Pendle wallet holdings, accounting-asset prices, APYs, TVL and exact GMT expiry without double counting', async ({ page }) => {
  const fixture = structuredClone(combinedExample);
  const market = '0x13285bcbc27f92b47b4edb99d744c07b48c977c0', pt = '0xecfafdc7741323a945a163ed068b5a3c43483957', yt = '0xa8bd3b21291ace53927b35563fc80615919e63d7';
  const info = { kind: 'PT' as const, name: 'PT reUSD (USDC)', marketAddress: market, syAddress: '0x9487bd5a3b16ecb5f3184453e3ee75b800141648', quoteAsset: { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC' }, oraclePrice: .99, quoteValue: 99, impliedApy: .12, underlyingApy: .07, tvlUsd: 5000000, expiry: Date.parse('2026-12-10T00:00:00Z') / 1000, matured: false, oracleAddress: '0x5542be50420E88dd7D5B4a3D488FA6ED82F6DAc2', blockNumber: '123', marketUpdatedAt: '2026-11-17T10:00:00Z', notes: ['Current pool-implied oracle rate; no guaranteed sale price.'] };
  fixture.wallets![0].tokens.push({ address: pt, symbol: 'PT-reUSD-10DEC2026', balance: 100, priceUsd: .99 * .98, valueUsd: 99 * .98, pendle: info });
  fixture.wallets![0].tokens.push({ address: yt, symbol: 'YT-reUSD-expired', balance: 50, priceUsd: 0, valueUsd: 0, pendle: { ...info, kind: 'YT', name: 'Expired YT reUSD', oraclePrice: 0, quoteValue: 0, impliedApy: null, underlyingApy: null, matured: true, expiry: Date.parse('2026-09-24T00:00:00Z') / 1000 } });
  fixture.wallets![0].pricedValueUsd! += 99 * .98;
  fixture.wallets!.forEach(w => { w.pendle = { status: 'ok', coverage: 'PT/YT held directly. Values counted once in wallet totals. Claimable interest is separate.', marketCount: 12, blockNumber: '123' }; });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Pendle positions' });
  await expect(section.locator('.pendle-active .protocol-heading h2')).toHaveText(['Pendle · Ethereum']);
  await expect(section.locator('.pendle-inactive')).not.toHaveAttribute('open');
  await expect(section.getByText('Not applicable · expired', { exact: true }).first()).toBeHidden();
  await section.locator('.pendle-inactive > summary').click();
  await expect(section.locator('.pendle-collapsed-networks .protocol-heading h2')).toHaveText(['Pendle · Ethereum', 'Pendle · Plasma', 'Pendle · Arbitrum', 'Pendle · Base', 'Pendle · Binance Smart Chain']);
  const position = section.locator('.pendle-position').filter({ has: page.getByRole('heading', { name: 'PT reUSD (USDC) (NG) ↗' }) });
  await expect(position.getByText('99 USDC', { exact: true })).toBeVisible();
  await expect(position.getByText('0.99 USDC', { exact: true })).toBeVisible();
  await expect(position.getByText('12.00%', { exact: true })).toBeVisible(); await expect(position.getByText('7.00%', { exact: true })).toBeVisible();
  await expect(position.getByText('$5,000,000.00', { exact: true })).toBeVisible();
  await expect(position.locator('time')).toHaveText('2026-12-10 00:00:00 GMT');
  await expect(position.locator('.pendle-expiry small')).toHaveCount(0);
  await expect(position.getByRole('heading').getByRole('link')).toHaveAttribute('href', `https://app.pendle.finance/trade/markets/${market}/swap?view=pt&chain=ethereum`);
  await expect(section.getByText('Not applicable · expired', { exact: true })).toHaveCount(2);
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,097.02');
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-pendle-mobile.png', fullPage: true });
});

test('shows sUSDat PT and YT market metrics including zero underlying APY', async ({ page }) => {
  const fixture = structuredClone(combinedExample), market = '0xb6fe0f0811931a38aa97534bac3c147437223e38';
  const info = { name: '', kind: 'PT' as const, marketAddress: market, syAddress: '0x8917f8c7feb840b5837edc7e128123baa2f289f9', quoteAsset: { address: '0x23238f20b894f29041f48d88ee91131c395aaa71', symbol: 'USDat' }, oraclePrice: .9725, quoteValue: 97.25, impliedApy: .14162075, underlyingApy: 0, tvlUsd: 1409156.50, expiry: Date.parse('2027-01-14T00:00:00Z') / 1000, matured: false, oracleAddress: '0x5542be50420E88dd7D5B4a3D488FA6ED82F6DAc2', blockNumber: '123', marketUpdatedAt: '2026-11-17T14:36:00Z', notes: [] };
  for (const [kind, address] of [['PT', '0x0b985c624bb2949432cce77cfd246f01390a0517'], ['YT', '0xc38901aa77112efc519a1f8bd501eb2f68055689']] as const) fixture.wallets![0].tokens.push({ address, symbol: `${kind}-sUSDat`, balance: 100, priceUsd: .97, valueUsd: 97, pendle: { ...info, kind, name: `${kind} sUSDat (USDat)` } });
  fixture.wallets![0].pendle = { status: 'ok', marketCount: 512, blockNumber: '123', coverage: 'PT/YT held directly.' };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  for (const kind of ['PT', 'YT']) {
    const position = page.getByRole('region', { name: 'Pendle positions' }).locator('.pendle-position').filter({ has: page.getByRole('heading', { name: `${kind} sUSDat (USDat) (NG) ↗` }) });
    await expect(position.getByText('14.16%', { exact: true })).toBeVisible();
    await expect(position.getByText('0.00%', { exact: true })).toBeVisible();
    await expect(position.getByText('$1,409,156.50', { exact: true })).toBeVisible();
    await expect(position.getByRole('heading').getByRole('link')).toHaveAttribute('href', `https://app.pendle.finance/trade/markets/${market}/swap?view=${kind.toLowerCase()}&chain=ethereum`);
  }
});

test('collapses empty partial Pendle network notices and reveals their warnings on demand', async ({ page }) => {
  const fixture = structuredClone(combinedExample);
  fixture.wallets!.forEach(w => {
    w.tokens = w.tokens.filter(t => !t.pendle && !t.pendleLp);
    w.pendle = { status: 'partial', marketCount: 29, blockNumber: '123', coverage: 'PT/YT and LP wallet checks', balanceDiscoveryComplete: false, lpBalanceDiscoveryComplete: false, message: `Catalog refresh unavailable on ${w.chain}. New-market holdings may be missing.` };
  });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Pendle positions' });
  await expect(section.locator('.pendle-active .protocol')).toHaveCount(0);
  const dropdown = section.locator('.pendle-inactive');
  await expect(dropdown).not.toHaveAttribute('open');
  const warning = dropdown.getByText('Catalog refresh unavailable on Ethereum. New-market holdings may be missing.', { exact: true });
  await expect(warning).toBeHidden();
  await dropdown.getByText('Empty, zero-value or expired Pendle results', { exact: true }).click();
  await expect(warning).toBeVisible();
  await expect(dropdown.getByText('Partially checked', { exact: true })).toHaveCount(fixture.wallets!.length);
  await dropdown.locator('summary').first().click();
  await expect(warning).toBeHidden();
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,000.00');
});

test('keeps Pendle discovery errors distinct from a checked empty wallet', async ({ page }) => {
  const fixture = structuredClone(combinedExample);
  fixture.wallets![0].pendle = { status: 'error', marketCount: 0, blockNumber: '123', coverage: 'PT/YT wallet tokens', message: 'Pendle token discovery is unavailable. Holdings have not been checked.' };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Pendle positions' });
  await expect(section.getByText(/Holdings have not been checked/)).toBeVisible();
  await expect(section.getByText(/No directly held/)).toHaveCount(0);
  await expect(page.locator('.summary.primary strong')).toHaveText('$47,000.00');
});

test('uses PT Implied APY as Supply APR in monthly NPL, position APR and portfolio totals', async ({ page }) => {
  const pt = '0x1111111111111111111111111111111111111111';
  const position = { id: 'pt-loan', label: 'PT-USD3-17DEC2026 / USDC', suppliedUsd: 990, debtUsd: 500, healthFactor: 1.5, risk: 'lower' as const, notes: [], assets: [
    { symbol: 'PT-USD3-17DEC2026', address: pt, supplied: 1000, borrowed: 0, priceUsd: .99, collateral: true, liquidationThreshold: .9, liquidationPriceUsd: null, supplyRate: { apr: .1507, impliedApy: .1615, estimated: true, note: 'Pendle Implied APY as a simple yearly rate.', pendlePt: { network: 'ethereum' as const, marketAddress: '0x5555555555555555555555555555555555555555', expiry: 1797465600, updatedAt: '2026-11-17T10:00:00Z' } } },
    { symbol: 'USDC', address: '0x2222222222222222222222222222222222222222', supplied: 0, borrowed: 500, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .06, note: 'Borrow APR' } },
  ] };
  const fixture = { ...structuredClone(example), wallets: [], protocols: [{ id: 'morpho', name: 'Morpho', status: 'ok', coverage: 'PT loan', positions: [position] }, { id: 'fluid', name: 'Fluid', status: 'ok', coverage: 'PT vault', positions: [{ ...position, id: 'fluid-pt-vault' }] }] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const positions = page.locator('.position');
  await expect(positions).toHaveCount(2);
  for (const card of await positions.all()) {
    await expect(card.locator('tbody tr').first().locator('.asset-rate')).toContainText('15.07%');
    await expect(card.locator('.position-monthly-npl strong')).toHaveText('≈ $9.93');
    await expect(card.locator('tbody tr').first().locator('.asset-rate')).toContainText('Implied APY 16.15%');
    await expect(card.locator('.position-net-apr strong')).toHaveText('≈ 24.33%');
    // Pendle names today's rate only, so nothing stands for the last 30 days.
    await expect(card.locator('.position-net-apr .month-apr')).toHaveText('Last 30 days: Not known');
    await card.locator('tbody tr').first().getByText('Estimate details', { exact: true }).click();
    await expect(card.getByRole('link', { name: /View PT Implied APY/ })).toHaveAttribute('href', 'https://app.pendle.finance/trade/markets/0x5555555555555555555555555555555555555555/swap?view=pt&chain=ethereum');
  }
  await expect(page.locator('.total-npl strong')).toHaveText('≈ $19.87');
  await expect(page.locator('.portfolio-apr strong')).toHaveText('≈ 24.33%');
});

test('includes Lido wstETH collateral APR in monthly earnings, NPL, position APR and portfolio APR', async ({ page }) => {
  const wsteth = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0';
  const position = { id: 'wsteth-loan', label: 'wstETH / GHO', suppliedUsd: 10000, debtUsd: 5000, healthFactor: 1.6, risk: 'lower' as const, notes: [], assets: [
    { symbol: 'wstETH', address: wsteth, supplied: 5, borrowed: 0, priceUsd: 2000, collateral: true, liquidationThreshold: .8, liquidationPriceUsd: null, supplyRate: { apr: 0, note: 'Protocol APR' }, intrinsicSupplyRate: { apr: .0234, estimated: true, note: 'Lido seven-day average net staking APR.', source: { chain: 'Ethereum' as const, oracle: '', kind: 'lido' as const, label: 'Lido stETH/wstETH staking APR (7-day average)', url: 'https://lido.fi/', windowDays: 7, startTimestamp: 1794313319, endTimestamp: 1794831719 } } },
    { symbol: 'GHO', address: '0x1111111111111111111111111111111111111111', supplied: 0, borrowed: 5000, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .04, note: 'Borrow APR' } },
  ] };
  const fixture = { ...structuredClone(example), wallets: [], protocols: [{ id: 'aave-v4', name: 'Aave v4', status: 'ok', coverage: 'wstETH loan', positions: [position] }] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('.position');
  await expect(card.getByText('Lido staking APR: 2.34%', { exact: true })).toBeVisible();
  await expect(card.locator('tbody tr').first().locator('.asset-rate')).toContainText('2.34%');
  await expect(card.locator('tbody tr').first().getByText('≈ $19.50 / month', { exact: true })).toBeVisible();
  await expect(card.locator('.position-monthly-npl strong')).toHaveText('≈ $2.83');
  await expect(card.locator('.position-net-apr strong')).toHaveText('≈ 0.68%');
  await expect(page.locator('.total-npl strong')).toHaveText('≈ $2.83');
  await expect(page.locator('.portfolio-apr strong')).toHaveText('≈ 0.68%');
  await card.getByText('Intrinsic yield details', { exact: true }).click();
  await expect(card.getByRole('link', { name: 'View Lido staking APR ↗' })).toHaveAttribute('href', 'https://lido.fi/');
  await expect(card.getByText(/Rate observations:/)).toBeVisible();
  await expect(card.getByText(/Oracle observations:/)).toHaveCount(0);
});

test('groups wallet income tokens first, weights category APR and includes wallet earnings once in address NPL', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  const source = { chain: 'Ethereum' as const, oracle: '', label: 'Verified intrinsic rate' };
  fixture.wallets = [
    { chain: 'Ethereum', status: 'ok', pricedValueUsd: 6000, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: true, tokens: [
      { address: '0x1111111111111111111111111111111111111111', symbol: 'sUSDai', category: 'Savings stablecoin', balance: 1000, priceUsd: 1, valueUsd: 1000, intrinsicSupplyRate: { apr: .12, note: 'Same verified 30-day oracle rate as lending', estimated: true, source } },
      { address: '0x2222222222222222222222222222222222222222', symbol: 'reUSD', category: 'Savings stablecoin', balance: 3000, priceUsd: 1, valueUsd: 3000, intrinsicSupplyRate: { apr: .04, note: 'Verified intrinsic APR', estimated: true, source } },
      { address: '0x3333333333333333333333333333333333333333', symbol: 'wstETH', category: 'Other', interestBearing: true, balance: 1, priceUsd: 1000, valueUsd: 1000, intrinsicSupplyRate: { apr: .024, note: 'Lido APR', estimated: true, source: { ...source, kind: 'lido' } } },
      { address: 'native', symbol: 'ETH', balance: 1, priceUsd: 1000, valueUsd: 1000 },
    ] },
    { chain: 'Plasma', status: 'ok', pricedValueUsd: 1000, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: true, tokens: [
      { address: '0x4444444444444444444444444444444444444444', symbol: 'PT-USDC', interestBearing: true, balance: 1000, priceUsd: 1, valueUsd: 1000, intrinsicSupplyRate: { apr: .06, note: 'Pendle Implied APY used as APR', estimated: true, source: { ...source, kind: 'pendle', url: 'https://app.pendle.finance/' } } },
    ] },
  ];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Interest bearing tokens', exact: true });
  await expect(page.locator('.wallet-category>h3')).toHaveText(['Interest bearing tokens', 'Other tokens']);
  await expect(section.locator('.wallet-category-stats strong')).toHaveText(['$6,000.00', '≈ 5.40%', '≈ $27.00 / month']);
  await expect(section.locator('.wallet-network').first().locator('tbody td:first-child strong')).toHaveText(['reUSD (NG)', 'sUSDai (NG)', 'wstETH']);
  await expect(page.getByRole('region', { name: 'Other tokens', exact: true }).locator('tbody td:first-child strong')).toHaveText(['ETH']);
  await expect(page.locator('.summary.primary strong')).toHaveText('$7,000.00');
  await expect(page.locator('.total-npl strong')).toHaveText('≈ $27.00');
  await expect(page.locator('.portfolio-apr strong')).toHaveText('≈ 4.63%');
  await page.getByRole('button', { name: /Refresh/ }).click();
  await expect(page.locator('.total-npl strong')).toHaveText('≈ $27.00');
  await page.setViewportSize({ width: 375, height: 812 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-wallet-income-mobile.png', fullPage: true });
});

test('shows verified partial wallet income and receipt APR without counting receipt value or earnings twice', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  const source = { chain: 'Ethereum' as const, oracle: '0xbeef088055857739c12cd3765f20b7679def0f51', kind: 'erc4626' as const, label: 'Canonical rate' };
  fixture.wallets = [{ chain: 'Ethereum', status: 'partial', pricedValueUsd: 7000, unpricedCount: 1, coverage: 'Wallet', interestDiscoveryComplete: false, message: 'PT/YT discovery incomplete.', tokens: [
    { address: '0x1111111111111111111111111111111111111111', symbol: 'PST', category: 'Savings stablecoin', balance: 4000, priceUsd: 1, valueUsd: 4000, intrinsicSupplyRate: { apr: .12, note: 'Verified rate', source } },
    { address: '0x2222222222222222222222222222222222222222', symbol: 'PRIME', category: 'Savings stablecoin', balance: 2000, priceUsd: 1, valueUsd: 2000, intrinsicSupplyRate: { apr: .06, note: 'Verified rate', source } },
    { address: '0x3333333333333333333333333333333333333333', symbol: 'Unknown', category: 'Savings stablecoin', balance: 1000, priceUsd: 1, valueUsd: 1000 },
    { address: source.oracle, symbol: 'steakUSDC', category: 'Savings stablecoin', balance: 5000, priceUsd: null, valueUsd: null, excludedReason: 'Lending receipt token: counted in Morpho.', intrinsicSupplyRate: { apr: .0394, note: 'Verified historical share rate', source } },
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Interest bearing tokens', exact: true });
  await expect(section.locator('.wallet-category-stats strong')).toHaveText(['$7,000.00', '≈ 8.57%', '≈ $50.00 / month']);
  await expect(section.locator('.wallet-category-stats')).toContainText('Category APR · partial');
  await expect(section.locator('.wallet-network-income')).toContainText('Monthly interest earned · partial: ≈ $50.00 / month');
  await expect(section.locator('.status')).toHaveText('Partially checked');
  const receipt = section.locator('tbody tr').filter({ hasText: 'steakUSDC' });
  await expect(receipt).toContainText('3.94%'); await expect(receipt).toContainText('Excluded from wallet income');
  await expect(page.locator('.summary.primary strong')).toHaveText('$7,000.00');
  await expect(page.locator('.total-npl strong')).toHaveText('≈ $50.00');
});

test('identifies Pendle discovery separately and clears the warning after a successful refresh', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  fixture.wallets = [{ chain: 'Ethereum', status: 'partial', pricedValueUsd: 1000, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: true,
    pendle: { status: 'error', balanceDiscoveryComplete: false, marketCount: 0, blockNumber: '123', coverage: '', message: 'Pendle catalog refresh failed; PT/YT holdings are unknown.' },
    tokens: [{ address: '0x1111111111111111111111111111111111111111', symbol: 'sUSDai', category: 'Savings stablecoin', balance: 1000, priceUsd: 1, valueUsd: 1000, intrinsicSupplyRate: { apr: .12, note: 'Verified', source: { chain: 'Ethereum', oracle: '' } } }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const issues = page.getByRole('region', { name: 'Missing interest data' });
  await expect(issues).toContainText('Pendle catalog refresh failed');
  await expect(issues).not.toContainText('Interest-bearing token discovery or receipt checks');
  await expect(page.getByRole('region', { name: 'Interest bearing tokens', exact: true }).locator('.wallet-category-stats strong').last()).toHaveText('≈ $10.00 / month');
  fixture.wallets[0].status = 'ok'; fixture.wallets[0].pendle!.status = 'ok'; fixture.wallets[0].pendle!.balanceDiscoveryComplete = true; delete fixture.wallets[0].pendle!.message;
  await page.getByRole('button', { name: /Refresh/ }).click();
  await expect(issues).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Interest bearing tokens', exact: true }).locator('.wallet-category-stats')).not.toContainText(/partial/i);
});

test('shows unknown wallet yield instead of inventing a zero APR or a complete address NPL', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 1000, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: true, tokens: [{ address: '0x1111111111111111111111111111111111111111', symbol: 'sUSDai', category: 'Savings stablecoin', balance: 1000, priceUsd: 1, valueUsd: 1000 }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.total-npl strong')).toHaveText('Unavailable'); await expect(page.locator('.portfolio-apr strong')).toHaveText('Unavailable');
  await expect(page.getByRole('region', { name: 'Missing interest data' })).toContainText('intrinsic APR unavailable');
  await expect(page.getByRole('region', { name: 'Interest bearing tokens', exact: true }).locator('.wallet-category-stats strong').last()).toHaveText('Unavailable');
});

test('shows Spark savings as a deposit with NPL and supply recommendations', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.protocols = [{ id: 'spark', name: 'Spark', chain: 'Arbitrum', status: 'ok', coverage: 'Spark savings; no Spark borrowing market on Arbitrum.', balanceDiscoveryComplete: true, positions: [{ id: 'spark-vault-test', label: 'Spark savings · spUSDT', marketAddress: '0x45d91340B3B7B96985A72b5c678F7D9e8D664b62', receiptTokens: ['0x45d91340B3B7B96985A72b5c678F7D9e8D664b62'], depositOnly: true, suppliedUsd: 1200, debtUsd: 0, healthFactor: null, risk: 'no-debt', assets: [{ symbol: 'USDT', address: '0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9', supplied: 1200, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .06, note: 'Verified Spark APR' } }], notes: [] }] }];
  fixture.wallets = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => route.fulfill({ json: { targetIds: route.request().postDataJSON().targets.map((t: any) => t.id), checkedAt: new Date().toISOString(), alternatives: [], coverage: [] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const spark = page.locator('article.protocol.spark');
  await expect(spark.getByRole('heading', { name: 'Spark · Arbitrum' })).toBeVisible();
  await expect(spark.locator('.vault-stats')).toContainText('$1,200.00');
  await expect(spark.locator('.vault-stats')).toContainText('6.00%');
  await expect(spark.locator('.vault-stats')).toContainText('$6.00');
  await expect(spark.getByRole('columnheader', { name: 'Borrowed', exact: true })).toHaveCount(0);
  await expect(spark.getByRole('link', { name: 'Spark savings · spUSDT' })).toHaveAttribute('href', 'https://app.spark.finance/savings');
  await expect(page.locator('.total-npl > strong')).toContainText('$6.00');
  await navigate(page, 'Recommendations');
  await expect(page.locator('.recommendations')).toContainText('Spark');
  await expect(page.locator('.recommendations')).toContainText('USDT');
});

test('Cookbook renders JSON snapshots with wallet and time, refreshes without duplicates, and leaves wallet totals unchanged', async ({ page }) => {
  const { emptyCookbook, updateCookbook } = await import('../src/cookbook');
  const { snapshot } = await import('../tests/fixtures/cookbook');
  let saved = updateCookbook(emptyCookbook(), snapshot(.3)); let recommendationSearches = 0;
  await page.route('**/api/cookbook', route => route.fulfill({ json: { data: saved, persistence: { mode: 'local', synced: false, message: 'Automatic saving to GitHub is not configured. New snapshots are saved locally.' } } }));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: example }));
  await page.route('**/api/rewards/*', route => route.fulfill({ status: 503, json: {} }));
  await page.route('**/api/recommendations', route => { recommendationSearches++; return route.fulfill({ json: { alternatives: [], coverage: [] } }); });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const net = await page.locator('.summary.primary strong').textContent(), npl = await page.locator('.total-npl > strong').textContent();
  const nav = page.getByRole('navigation', { name: 'Dashboard sections' });
  await navigate(page, 'Cookbook');
  const cookbook = page.getByRole('region', { name: 'Cookbook', exact: true });
  // Position cards are drawn only once their group is expanded.
  await expect(cookbook.locator('.cookbook-position-group')).toHaveCount(1);
  await expect(cookbook.locator('.cookbook-entry')).toHaveCount(0);
  await cookbook.locator('.cookbook-position-group summary').click();
  await expect(cookbook.locator('.cookbook-entry')).toHaveCount(1);
  await expect(cookbook.locator('.cookbook-summary strong')).toHaveText(['1', '1', '1', '$500.00', '30.00%', '14%']);
  await expect(cookbook.locator('.cookbook-wallet')).toHaveText(/0x1111111111111111111111111111111111111111/);
  await expect(cookbook.locator('time')).toHaveAttribute('datetime', '2026-11-20T10:00:00.000Z');
  await expect(cookbook.locator('.cookbook-apr')).toHaveText('30.00% APR');
  await expect(cookbook.locator('.cookbook-persistence')).toContainText('saved locally');
  saved = updateCookbook(saved, snapshot(.4, '2026-11-20T11:00:00.000Z'));
  await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await expect(cookbook.locator('.cookbook-entry')).toHaveCount(1);
  await expect(cookbook.locator('.cookbook-apr')).toHaveText('40.00% APR');
  await expect(cookbook.locator('.cookbook-summary strong')).toHaveText(['1', '1', '1', '$500.00', '40.00%', '14%']);
  await expect(cookbook.locator('time')).toHaveAttribute('datetime', '2026-11-20T11:00:00.000Z');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/defimon-cookbook-mobile.png', fullPage: true });
  saved = updateCookbook(saved, snapshot(.1, '2026-11-20T12:00:00.000Z'));
  await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await expect(cookbook.locator('.cookbook-entry')).toHaveCount(0);
  await expect(cookbook.locator('.cookbook-summary strong')).toHaveText(['0', '0', '0', '$0.00', '—', '14%']);
  await expect(cookbook).toContainText('No saved positions currently meet');
  await navigate(page, 'Wallet overview');
  await expect(page.locator('.summary.primary strong')).toHaveText(net!); await expect(page.locator('.total-npl > strong')).toHaveText(npl!);
  expect(recommendationSearches).toBe(0);
});

test('Cookbook works without a wallet lookup and shows a retryable error when the API is down', async ({ page }) => {
  const { emptyCookbook, updateCookbook } = await import('../src/cookbook');
  const { snapshot } = await import('../tests/fixtures/cookbook');
  const saved = updateCookbook(emptyCookbook(), snapshot(.2));
  let down = true;
  await page.route('**/api/cookbook', route => down ? route.fulfill({ status: 503, json: {} }) : route.fulfill({ json: { data: saved, persistence: { mode: 'github', synced: true } } }));
  await page.goto('/?section=overview'); await navigate(page, 'Cookbook');
  const cookbook = page.getByRole('region', { name: 'Cookbook', exact: true });
  await expect(cookbook).toContainText('Cookbook snapshots could not be loaded');
  await expect(cookbook.getByRole('link', { name: 'View source JSON' })).toHaveCount(0);
  down = false; await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await cookbook.locator('.cookbook-position-group summary').click();
  await expect(cookbook.locator('.cookbook-entry')).toHaveCount(1);
});

test('collapses tokens below one cent in both wallet categories without changing value or income totals', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  const source = { chain: 'Ethereum' as const, oracle: '', kind: 'erc4626' as const, label: 'Test rate' };
  const token = (n: number, symbol: string, valueUsd: number, interest: boolean, apr = .12) => ({ address: `0x${n.toString(16).padStart(40, '0')}`, symbol, balance: valueUsd, priceUsd: 1, valueUsd, category: interest ? 'Savings stablecoin' as const : 'Other' as const, ...(interest ? { intrinsicSupplyRate: { apr, note: 'Test intrinsic APR', source } } : {}) });
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 101.0349, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: true, tokens: [
    token(1, 'YIELD_BIG', 100, true), token(2, 'YIELD_CENT', .01, true), token(3, 'YIELD_TINY', .0099, true, 12), token(4, 'YIELD_ZERO', 0, true),
    token(5, 'OTHER_BIG', 1, false), token(6, 'OTHER_CENT', .01, false), token(7, 'OTHER_TINY', .005, false), token(8, 'OTHER_ZERO', 0, false),
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/rewards/*', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const interest = page.getByRole('region', { name: 'Interest bearing tokens', exact: true }), other = page.getByRole('region', { name: 'Other tokens', exact: true });
  await expect(interest.locator('.wallet-network > .position tbody td:first-child strong')).toHaveText(['YIELD_BIG (NG)', 'YIELD_CENT (NG)']);
  await expect(other.locator('.wallet-network > .position tbody td:first-child strong')).toHaveText(['OTHER_BIG', 'OTHER_CENT']);
  await expect(interest.locator('.wallet-category-stats strong').first()).toHaveText('$100.02');
  await expect(page.locator('.summary.primary strong')).toHaveText('$101.03');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $1.01');
  const stats = await interest.locator('.wallet-category-stats').textContent(), apr = await page.locator('.portfolio-apr > strong').textContent();
  for (const [section, tiny, zero] of [[interest, 'YIELD_TINY', 'YIELD_ZERO'], [other, 'OTHER_TINY', 'OTHER_ZERO']] as const) {
    const collapsed = section.locator('.small-wallet-tokens');
    await expect(collapsed).not.toHaveAttribute('open');
    await expect(collapsed.locator(':scope > summary')).toHaveText('Tokens below $0.01 (2)');
    await expect(collapsed.getByText(tiny, { exact: true })).toBeHidden();
    await collapsed.locator(':scope > summary').click();
    await expect(collapsed.locator('tbody td:first-child strong')).toHaveText(section === interest ? [`${tiny} (NG)`, `${zero} (NG)`] : [tiny, zero]);
  }
  await expect(page.locator('.summary.primary strong')).toHaveText('$101.03');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $1.01');
  await expect(interest.locator('.wallet-category-stats')).toHaveText(stats!);
  await expect(page.locator('.portfolio-apr > strong')).toHaveText(apr!);
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('keeps unpriced wallet tokens visible rather than treating unknown USD values as dust', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  fixture.wallets = [{ chain: 'Arbitrum', status: 'partial', pricedValueUsd: .001, unpricedCount: 2, coverage: 'Wallet', tokens: [
    { address: '0x1111111111111111111111111111111111111111', symbol: 'UNKNOWN_YIELD', category: 'Savings stablecoin', balance: 1, priceUsd: null, valueUsd: null },
    { address: '0x2222222222222222222222222222222222222222', symbol: 'UNKNOWN_OTHER', balance: 1, priceUsd: null, valueUsd: null },
    { address: '0x3333333333333333333333333333333333333333', symbol: 'SMALL_OTHER', balance: .001, priceUsd: 1, valueUsd: .001 },
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/rewards/*', route => route.fulfill({ status: 503, json: {} }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.getByText('UNKNOWN_YIELD', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('UNKNOWN_OTHER', { exact: true }).first()).toBeVisible();
  await expect(page.getByText('SMALL_OTHER', { exact: true })).toBeHidden();
  await expect(page.getByRole('region', { name: 'Interest bearing tokens', exact: true }).locator('.small-wallet-tokens')).toHaveCount(0);
});


test('Cookbook summary totals positions across wallets and counts each source address once', async ({ page }) => {
  const { emptyCookbook, updateCookbook } = await import('../src/cookbook');
  const { snapshot } = await import('../tests/fixtures/cookbook');
  const first = snapshot(.3), secondPosition = snapshot(.2).protocols[0].positions[0];
  secondPosition.id = 'second-loan'; first.protocols[0].positions.push(secondPosition);
  const otherAddress = '0x4444444444444444444444444444444444444444';
  let saved = updateCookbook(updateCookbook(emptyCookbook(), first), snapshot(.5, first.updatedAt, otherAddress));
  await page.route('**/api/cookbook', route => route.fulfill({ json: { data: saved, persistence: { mode: 'github', synced: true } } }));
  await page.goto('/?section=overview'); await navigate(page, 'Cookbook');
  const cookbook = page.getByRole('region', { name: 'Cookbook', exact: true });
  const summary = cookbook.getByRole('region', { name: 'Cookbook summary', exact: true });
  await expect(summary.locator('.summary > span')).toHaveText(['Number of positions', 'Number of collateral assets', 'Number of addresses', 'Total net value', 'Highest APR', 'Threshold minimum APR']);
  await expect(summary.locator('strong')).toHaveText(['3', '1', '2', '$1,500.00', '50.00%', '14%']);
  await summary.screenshot({ path: '/tmp/defimon-cookbook-summary-desktop.png' });
  saved = updateCookbook(saved, snapshot(.25, '2026-11-20T11:00:00.000Z'));
  await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await expect(summary.locator('strong')).toHaveText(['2', '1', '2', '$1,000.00', '50.00%', '14%']);
  const closed = snapshot(.5, '2026-11-20T12:00:00.000Z', otherAddress); closed.protocols[0].positions = [];
  saved = updateCookbook(saved, closed);
  await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await expect(summary.locator('strong')).toHaveText(['1', '1', '1', '$500.00', '25.00%', '14%']);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await summary.screenshot({ path: '/tmp/defimon-cookbook-summary-mobile.png' });
});

test('shows Binance Smart Chain balances, monthly NPL, BscScan links and BSC alternatives', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.chain = 'Binance Smart Chain';
  const position = structuredClone(fixture.protocols[0].positions[0]);
  Object.assign(position, { id: 'bsc-aave', marketAddress: '0x6807dc923806fE8Fd134338EABCA509979a7e0cB', label: 'Binance Smart Chain main market', suppliedUsd: 6000, debtUsd: 1000, healthFactor: 4.8, risk: 'lower' });
  position.assets = [
    { address: '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c', symbol: 'WBNB', supplied: 2, borrowed: 0, priceUsd: 3000, collateral: true, liquidationThreshold: .8, liquidationPriceUsd: 625, supplyRate: { apr: .02, note: 'Current Binance Smart Chain supply APR' } },
    { address: '0x55d398326f99059fF775485246999027B3197955', symbol: 'USDT', supplied: 0, borrowed: 1000, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .06, note: 'Current Binance Smart Chain borrow APR' } },
  ];
  fixture.protocols = [{ id: 'aave-v3', name: 'Aave v3', chain: 'Binance Smart Chain', status: 'ok', coverage: 'Binance Smart Chain main market', positions: [position] }];
  fixture.wallets = [{ chain: 'Binance Smart Chain', status: 'ok', pricedValueUsd: 300, unpricedCount: 0, coverage: 'Binance Smart Chain wallet tokens', tokens: [{ address: 'native', symbol: 'BNB', balance: .1, priceUsd: 3000, valueUsd: 300 }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const { targets } = route.request().postDataJSON();
    expect(targets[0].network).toBe('bsc');
    return route.fulfill({ json: { checkedAt: new Date().toISOString(), coverage: [{ protocol: 'Euler', network: 'bsc', status: 'ok' }], alternatives: [{ targetId: targets[0].id, protocol: 'Euler', network: 'bsc', market: '0x9999999999999999999999999999999999999999', label: 'Binance Smart Chain USDT vault', supplyApr: .02, borrowApr: .03, borrowApy: .0304545, lltv: .8, block: '56000', url: 'https://app.euler.finance/', note: 'Binance Smart Chain rate quote', liquidity: { amount: 500000, symbol: 'USDT', token: position.assets[1].address, note: 'Binance Smart Chain vault liquidity' } }] } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('article.aave-v3[data-chain="Binance Smart Chain"] .position-monthly-npl strong')).toHaveText('≈ $5.00');
  await expect(page.locator('article.aave-v3[data-chain="Binance Smart Chain"] .position-net-apr strong')).toHaveText('≈ 1.20%');
  await expect(page.locator('.wallet-network[data-chain="Binance Smart Chain"]')).toContainText('BNB');
  await expect(page.locator('article.aave-v3 .position-market-links a')).toHaveAttribute('href', 'https://bscscan.com/address/0x6807dc923806fE8Fd134338EABCA509979a7e0cB');
  await expect(page.locator('.summary.primary strong')).toHaveText('$5,300.00');
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  await expect(page.getByRole('region', { name: 'Alternatives for WBNB - USDT', exact: true }).getByText('Euler · Binance Smart Chain', { exact: true })).toBeVisible();
  await expect(page.getByText('500,000 USDT', { exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows Lista DAO loans and Earn deposits across Ethereum and BSC with NPL, links and alternatives', async ({ page }) => {
  const fixture = structuredClone(example); fixture.wallets = [];
  const market = `0x${'1'.repeat(64)}`, vault = '0x6666666666666666666666666666666666666666';
  const loan = { ...fixture.protocols[0].positions[0], id: `lista-market-${market}`, label: 'Lista DAO Moolah · WETH / USDC', suppliedUsd: 600, debtUsd: 200, healthFactor: 2.4, risk: 'lower' as const, notes: ['Native Lista core valuation'], morphoMarket: { loanAsset: { address: '0x2222222222222222222222222222222222222222', symbol: 'USDC' }, collateralAsset: { address: '0x3333333333333333333333333333333333333333', symbol: 'WETH' }, supplyOnly: false }, assets: [
    { address: '0x3333333333333333333333333333333333333333', symbol: 'WETH', supplied: .2, borrowed: 0, priceUsd: 3000, collateral: true, liquidationThreshold: .8, liquidationPriceUsd: 1250, supplyRate: { apr: 0, note: 'Collateral earns no protocol lending yield.' } },
    { address: '0x2222222222222222222222222222222222222222', symbol: 'USDC', supplied: 0, borrowed: 200, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .06, note: 'Current Lista borrow APR' } },
  ] };
  const deposit = { ...loan, id: `lista-vault-${vault}`, label: 'Lista DAO Earn · USDC', depositOnly: true, suppliedUsd: 500, debtUsd: 0, risk: 'no-debt' as const, healthFactor: null, morphoMarket: undefined, vault: { address: vault, version: 1 as const, roles: [], totalAssets: 100000, totalAssetsUsd: 100000 }, assets: [{ ...loan.assets[1], supplied: 500, borrowed: 0, borrowRate: undefined, supplyRate: { apr: .06, note: 'Allocation-weighted net vault APR' } }] };
  fixture.protocols = [{ id: 'lista', name: 'Lista DAO', chain: 'Ethereum', coverage: 'Lista Moolah lending', status: 'ok', positions: [loan] }, { id: 'lista', name: 'Lista DAO', chain: 'Binance Smart Chain', coverage: 'Lista Earn vaults', status: 'ok', positions: [deposit] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const { targets } = route.request().postDataJSON();
    return route.fulfill({ json: { checkedAt: new Date().toISOString(), coverage: [{ protocol: 'Lista DAO', network: 'ethereum', status: 'ok' }], alternatives: targets.map((t: { id: string; borrowed?: string }) => ({ targetId: t.id, protocol: 'Lista DAO', network: 'ethereum', market: t.borrowed ? `0x${'9'.repeat(64)}` : '0x7777777777777777777777777777777777777777', label: t.borrowed ? 'Alternative Lista loan' : 'Alternative Lista Earn', supplyApr: t.borrowed ? 0 : .08, borrowApr: t.borrowed ? .03 : null, lltv: t.borrowed ? .8 : null, block: '123', url: 'https://lista.org/lending/earn', note: 'Verified current Lista rate', liquidity: t.borrowed ? { amount: 50000, symbol: 'USDC', token: t.borrowed, note: 'Market loan liquidity' } : null })) } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$900.00');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $1.50');
  await expect(page.locator('article.lista[data-chain="Ethereum"] .position-monthly-npl strong')).toHaveText('≈ -$1.00');
  await expect(page.locator('article.lista[data-chain="Binance Smart Chain"] .morpho-vault-position')).toHaveCount(1);
  await expect(page.locator('article.lista[data-chain="Binance Smart Chain"] .position-market-links a')).toHaveAttribute('href', `https://lista.org/lending/vault/bsc/${vault}`);
  await expect(page.locator('article.lista[data-chain="Ethereum"] .position-market-links a')).toHaveAttribute('href', `https://lista.org/lending/market/ethereum/${market}`);
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
  await expect(page.getByText('Alternative Lista loan', { exact: false })).toBeVisible();
  await expect(page.getByText('Alternative Lista Earn', { exact: false })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows the Lista broker loan for the reported wallet while keeping unrelated unverified PT yield explicit', async ({ page }) => {
  const fixture = structuredClone(example); fixture.address = '0xc6dd9976066f3364b4d6a72cd4f1fa0468327aa7'; fixture.wallets = [];
  const market = '0x95f93825819b67a64610e6adb9ac5f70d5108f5121b9df6551e23a4a7a801b5b';
  const loan = { id: `lista-market-${market}`, label: 'Lista DAO Moolah · slisBNB / USD1', suppliedUsd: 86049.46, debtUsd: 49888.07, healthFactor: 1.483, risk: 'lower' as const, notes: ['Full broker debt verified at the snapshot block'], assets: [
    { address: '0xB0b84D294e0C75A6abe60171b70edEb2EFd14A1B', symbol: 'slisBNB', supplied: 144.95, borrowed: 0, priceUsd: 593.65, collateral: true, liquidationThreshold: .86, liquidationPriceUsd: 400, supplyRate: { apr: 0, note: 'No protocol collateral lending interest' } },
    { address: '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d', symbol: 'USD1', supplied: 0, borrowed: 49943, priceUsd: .9989, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .0299836, estimated: true, note: '3.00% fixed contract APR. Full broker debt includes accrued interest; current interest charges fixed principal only.' } },
  ] };
  const dust = { ...loan, id: 'lista-market-unverified-pt', label: 'Residual PT-sUSDE collateral', suppliedUsd: 1e-18, debtUsd: 0, healthFactor: null, risk: 'no-debt' as const, assets: [{ ...loan.assets[0], address: '0x7EB92A12a15E8a019A26A8b344F1e59b14cb8Ad3', symbol: 'PT-sUSDE-9APR2026-(PLASMA)', supplied: 1e-18, priceUsd: 1, supplyRate: { apr: null, note: 'Pendle PT yield is unverified.' } }] };
  fixture.protocols = [{ id: 'lista', name: 'Lista DAO', chain: 'Binance Smart Chain', status: 'ok', balanceDiscoveryComplete: true, coverage: 'Lista Moolah and LendingBroker', positions: [loan, dust] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => route.fulfill({ json: { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.lista');
  await expect(card.getByRole('heading', { name: 'Lista DAO Moolah · slisBNB / USD1', exact: true })).toBeVisible();
  await expect(card.locator('.position').first().getByText('$49,888.07', { exact: true })).toBeVisible();
  await expect(card.locator('.position-monthly-npl').first()).not.toContainText('Unavailable');
  await expect(card.locator('.position-market-links a').first()).toHaveAttribute('href', `https://lista.org/lending/market/bsc/${market}`);
  await expect(page.getByText('Positions could not be fully checked.', { exact: false })).toHaveCount(0);
  await expect(page.locator('.total-npl > strong')).not.toHaveText('Unavailable');
  await expect(page.locator('.total-npl')).toContainText(/partial/i);
});

test('shows 0% for an expired bridged Lista PT absent from Pendle catalog and calculates total NPL', async ({ page }) => {
  const { applyPtCollateralRates } = await import('../server/pendle-collateral');
  const fixture = structuredClone(example); fixture.chain = 'Binance Smart Chain'; fixture.wallets = [];
  const pt = '0x7EB92A12a15E8a019A26A8b344F1e59b14cb8Ad3', usd1 = '0x8d0D000Ee44948FC98c9B98A4FA4921476f08B0d';
  const position = { ...fixture.protocols[0].positions[0], id: 'lista-market-0xc1264ae84203b5660478bba5cfe15d9f579aa98402fb073bff65c31040f12f1a', label: 'Lista DAO · expired PT-sUSDE / USD1', suppliedUsd: 1000, debtUsd: 500, healthFactor: 1.8, risk: 'lower' as const, assets: [
    { address: pt, symbol: 'PT-sUSDE-9APR2026-(PLASMA)', supplied: 1000, borrowed: 0, priceUsd: 1, collateral: true, liquidationThreshold: .9, liquidationPriceUsd: .56, supplyRate: { apr: null, note: 'Previously unavailable' } },
    { address: usd1, symbol: 'USD1', supplied: 0, borrowed: 500, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .06, note: 'Current borrowing APR' } },
  ] };
  const client = { getBlock: async () => ({ timestamp: BigInt(Date.parse('2026-11-20T00:00:00Z') / 1000) }), readContract: async () => 1775692800n } as unknown as import('../server/rpc').ChainClient;
  fixture.protocols = await applyPtCollateralRates([{ id: 'lista', name: 'Lista DAO', chain: 'Binance Smart Chain', status: 'ok', balanceDiscoveryComplete: true, coverage: 'Lista Moolah', positions: [position] }], client, 'bsc', 123n, async () => []);
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => route.fulfill({ json: { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.lista'), row = card.locator('tbody tr').filter({ hasText: 'PT-sUSDE-9APR2026-(PLASMA)' });
  await expect(row.locator('.asset-rate').first()).toHaveText(/^0\.00%/);
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ -$2.50');
  await expect(page.locator('.portfolio-apr > strong')).toHaveText('≈ -6.00%');
  await expect(card.locator('.position-monthly-npl strong')).toHaveText('≈ -$2.50');
  await expect(page.getByText('Supply APR unavailable', { exact: false })).toHaveCount(0);
});

test('includes slisBNB native staking APR in collateral income and position and wallet NPL', async ({ page }) => {
  const { applySlisBnbRates, createSlisBnbRateService, SLISBNB, SLISBNB_MARKET } = await import('../server/slisbnb-rates');
  const fixture = structuredClone(example); fixture.wallets = [];
  fixture.protocols = [{ id: 'lista', name: 'Lista DAO', chain: 'Binance Smart Chain', status: 'ok', balanceDiscoveryComplete: true, coverage: 'Lista Moolah', positions: [{
    id: `lista-market-${SLISBNB_MARKET}`, label: 'Lista DAO Moolah · slisBNB / USD1', suppliedUsd: 85469.03, debtUsd: 49887.23, healthFactor: 1.47, risk: 'lower', notes: [], assets: [
      { address: SLISBNB, symbol: 'slisBNB', supplied: 144.95, borrowed: 0, priceUsd: 85469.03 / 144.95, collateral: true, liquidationThreshold: .86, liquidationPriceUsd: 400.2, supplyRate: { apr: 0, note: 'No protocol lending interest' } },
      { address: '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d', symbol: 'USD1', supplied: 0, borrowed: 49887.23, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, borrowRate: { apr: .03, note: 'Borrow APR' } },
    ],
  }] }];
  fixture.protocols = await applySlisBnbRates(fixture.protocols, 'bsc', createSlisBnbRateService((async () => Response.json({ code: '000000000', timestamp: Date.now(), data: { marketId: SLISBNB_MARKET, chain: 'bsc', collateralToken: SLISBNB, collateralNativeApy: '0.01519' } })) as any));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => route.fulfill({ json: { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill('0xc6dd9976066f3364b4d6a72cd4f1fa0468327aa7'); await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = page.locator('article.lista'), collateral = card.locator('tr').filter({ hasText: 'slisBNB staking APR' });
  await expect(collateral).toContainText('1.52%');
  await expect(collateral).toContainText('$108.19');
  await expect(card.locator('.position-monthly-npl')).toContainText('-$16.53');
  await expect(page.locator('.total-npl > strong')).toContainText('-$16.53');
  await expect(card.locator('.position')).toContainText('-0.56%');
  await collateral.getByText('Intrinsic yield details', { exact: true }).click();
  await expect(collateral.getByRole('link', { name: 'View Lista slisBNB staking APR' })).toHaveAttribute('href', 'https://lista.org/liquid-staking/BNB');
});

test('restores address NPL and APR with verified mHYPER growth and non-yield iUSD stablecoin', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = []; fixture.address = '0xE16BE042f9433779909a972669bE3A2003956348';
  const mhApr = (1.14224794 - 1.13482542) * 365 / (30 * 1.13482542);
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', pricedValueUsd: 4.404902455456117, unpricedCount: 0, interestDiscoveryComplete: true, coverage: 'Wallet', tokens: [
    { address: '0x9b5528528656dbc094765e2abb79f293c21191b9', symbol: 'mHYPER', category: 'Savings stablecoin', interestBearing: true, balance: 3.8540620944124493, priceUsd: 1.14224794, valueUsd: 4.402294487974706, intrinsicSupplyRate: { apr: mhApr, estimated: true, note: 'Verified 30-day NAV oracle growth', source: { chain: 'Ethereum', kind: 'chainlink', oracle: '0x43881B05C3BE68B2d33eb70aDdF9F666C5005f68', label: 'Midas mHYPER/USD native NAV oracle', startTimestamp: 1792587371, endTimestamp: 1795179371, startRate: 1.13482542, endRate: 1.14224794, windowDays: 30 } } },
    { address: '0x48f9e38f3070ad8945dfeae3fa70987722e3d89c', symbol: 'iUSD', category: 'Stablecoin', balance: .002610186822595611, priceUsd: .9991497385681763, valueUsd: .0026079674814105036 },
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Interest bearing tokens', exact: true });
  await expect(section.locator('tbody tr').filter({ hasText: 'mHYPER' }).first()).toContainText('7.96%');
  await expect(page.locator('.total-npl strong')).toHaveText('≈ $0.03');
  await expect(page.locator('.portfolio-apr strong')).toHaveText('≈ 7.95%');
  await expect(page.getByRole('region', { name: 'Missing interest data' })).toHaveCount(0);
  const other = page.getByRole('region', { name: 'Other tokens', exact: true });
  await other.locator('details').filter({ has: page.locator('summary', { hasText: /\$0.01/ }) }).locator('summary').first().click();
  await expect(other.locator('tbody tr').filter({ hasText: 'iUSD' }).first()).toContainText('Stablecoin');
  await expect(section.getByText('iUSD', { exact: true })).toHaveCount(0);
});

for (const section of ['Wallet overview', 'Alerts'] as const) test(`${section} restores saved collateral assumptions and saves only on Calculate across checks, edits and wallet changes`, async ({ page }) => {
  const fixture = structuredClone(example);
  const address = fixture.address.toLowerCase(), btc = '0x1111111111111111111111111111111111111111', usdt = '0x2222222222222222222222222222222222222222';
  const secondWallet = '0x3333333333333333333333333333333333333333';
  const protocol = fixture.protocols.find(p => p.id === 'aave-v3')!; fixture.protocols = [protocol];
  const p = protocol.positions[0]; p.debtUsd = 30000; p.suppliedUsd = 70000; p.healthFactor = 1.8;
  const eth = p.assets[0]; eth.liquidationThreshold = .8;
  p.assets.push({ ...eth, address: btc, symbol: 'WBTC', supplied: .5, priceUsd: 50000, liquidationThreshold: .75 });
  p.assets.push({ ...eth, address: usdt, symbol: 'USDT', supplied: 15000, priceUsd: 1, liquidationThreshold: .9 });
  const entries: Record<string, any> = { [address]: { address, lastCheckedAt: '2026-11-21T10:00:00.000Z', manualLiquidationPrices: [
    { network: 'ethereum', protocol: 'aave-v3', positionId: p.id, updatedAt: '2026-11-21T09:00:00.000Z', pricesUsd: { [btc]: 30000, [usdt]: .8 } },
    { network: 'arbitrum', protocol: 'aave-v3', positionId: p.id, updatedAt: '2026-11-21T10:00:00.000Z', pricesUsd: { [btc]: 40000, [usdt]: .9 } },
  ] } };
  let writes = 0, fail = false, debtUsd = 30000;
  await page.route('**/api/portfolio/*', route => {
    const wallet = new URL(route.request().url()).pathname.split('/').at(-1)!.toLowerCase();
    const current = structuredClone(fixture); current.protocols[0].positions[0].debtUsd = debtUsd;
    return route.fulfill({ json: { ...current, address: wallet, walletHistory: { wallet: entries[wallet] ?? { address: wallet, lastCheckedAt: '2026-11-21T10:00:00.000Z', manualLiquidationPrices: [] }, persistence: { mode: 'github', synced: true } } } });
  });
  await page.route('**/api/wallet-history/*/liquidation-prices', route => {
    writes++;
    if (fail) return route.fulfill({ status: 503, json: { error: 'Unavailable' } });
    const wallet = new URL(route.request().url()).pathname.split('/').at(-2)!.toLowerCase();
    const input = route.request().postDataJSON();
    expect(input).toMatchObject({ network: 'ethereum', protocol: 'aave-v3', positionId: p.id });
    expect(input.pricesUsd).not.toHaveProperty(eth.address.toLowerCase());
    const entry = entries[wallet]; entry.manualLiquidationPrices[0] = { ...input, updatedAt: '2026-11-21T11:00:00.000Z' };
    return route.fulfill({ json: { wallet: entry, persistence: { mode: 'github', synced: true } } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  async function refresh() {
    if (section === 'Alerts') await navigate(page, 'Wallet overview');
    await page.getByRole('button', { name: 'Refresh', exact: true }).click();
    if (section === 'Alerts') await navigate(page, 'Alerts');
  }
  if (section === 'Alerts') await navigate(page, 'Alerts');
  const card = page.locator(section === 'Alerts' ? '#alerts-panel article.aave-v3' : '#wallet-overview-panel article.aave-v3');
  await expect(card.getByLabel('WBTC liquidation price (USD)')).toHaveValue('30000');
  await expect(card.getByLabel('USDT liquidation price (USD)')).toHaveValue('0.8');
  await expect(card.locator('.calculated-price strong')).toHaveText('$993.75'); expect(writes).toBe(0);
  await card.getByLabel('USDT liquidation price (USD)').fill('0'); expect(writes).toBe(0);
  await expect(card.locator('.calculated-price strong')).toHaveText('—');
  await card.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(card.locator('.liquidation-save-message')).toHaveText('Collateral price assumptions saved.');
  expect(writes).toBe(1); expect(entries[address].manualLiquidationPrices[0].pricesUsd[usdt]).toBe(0);
  await expect(card.locator('.calculated-price strong')).toHaveText('$2,343.75');
  debtUsd = 32000;
  await refresh();
  await expect(card.getByLabel('USDT liquidation price (USD)')).toHaveValue('0');
  await expect(card.locator('.calculated-price strong')).toHaveText('$2,593.75'); expect(writes).toBe(1);
  await card.getByLabel('USDT liquidation price (USD)').fill('invalid'); await card.getByRole('button', { name: 'Calculate', exact: true }).click(); expect(writes).toBe(1);
  await card.getByLabel('USDT liquidation price (USD)').fill('0.7'); fail = true;
  await card.getByRole('button', { name: 'Calculate', exact: true }).click();
  await expect(card.locator('.liquidation-save-message')).toContainText('could not be saved');
  await expect(card.locator('.calculated-price strong')).not.toHaveText('—');
  await page.getByLabel('Wallet address', { exact: true }).fill(secondWallet); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(card.getByLabel('USDT liquidation price (USD)')).toHaveValue('');
  await expect(card.getByLabel('WBTC liquidation price (USD)')).toHaveValue('');
  await expect(card.locator('.calculated-price strong')).toHaveText('—');
  entries[secondWallet] = { address: secondWallet, lastCheckedAt: '2026-11-21T12:00:00.000Z', manualLiquidationPrices: [{ network: 'ethereum', protocol: 'aave-v3', positionId: p.id, updatedAt: '2026-11-21T12:00:00.000Z', pricesUsd: { [btc]: 30000 } }] };
  await refresh();
  await expect(card.getByLabel('WBTC liquidation price (USD)')).toHaveValue('30000');
  await expect(card.getByLabel('USDT liquidation price (USD)')).toHaveValue('');
  await expect(card.locator('.calculated-price strong')).toHaveText('—');
});

test('shows known partial NPL and APR during wallet and protocol failures and restores complete totals on refresh', async ({ page }) => {
  let complete = false;
  await page.route('**/api/portfolio/*', route => {
    const fixture = structuredClone(example), a = fixture.protocols[0].positions[0].assets[0];
    fixture.protocols = [{ id: 'aave-v3', name: 'Aave v3', chain: 'Ethereum', status: 'ok', coverage: 'Main market', positions: [{ id: 'partial-test', label: 'USDC loan', suppliedUsd: 10000, debtUsd: 4000, healthFactor: 2, risk: 'lower', notes: [], assets: [{ ...a, symbol: 'USDC', supplied: 10000, borrowed: 4000, priceUsd: 1, collateral: true, liquidationThreshold: .8, supplyRate: { apr: .012, note: '' }, borrowRate: { apr: .06, note: '' } }] }] }, { id: 'morpho', name: 'Morpho', chain: 'Arbitrum', status: complete ? 'ok' : 'error', coverage: '', positions: [] }];
    fixture.wallets = [{ chain: 'Ethereum', status: complete ? 'ok' : 'partial', pricedValueUsd: 3000, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: complete, tokens: [
      { address: '0x1111111111111111111111111111111111111111', symbol: 'Known saving', category: 'Savings stablecoin', balance: 2000, valueUsd: 2000, priceUsd: 1, intrinsicSupplyRate: { apr: .12, note: '', source: { chain: 'Ethereum', oracle: '' } } },
      { address: '0x2222222222222222222222222222222222222222', symbol: 'Unknown saving', category: 'Savings stablecoin', balance: 1000, valueUsd: 1000, priceUsd: 1, intrinsicSupplyRate: { apr: complete ? .06 : null, note: '', source: { chain: 'Ethereum', oracle: '' } } },
    ] }];
    return route.fulfill({ json: fixture });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await expect(page.locator('.summary.primary > strong')).toHaveText('$9,000.00');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $10.00');
  await expect(page.locator('.portfolio-apr > strong')).toHaveText('≈ 1.33%');
  await expect(page.locator('.total-npl > span')).toHaveText('Monthly net income (NPL)Partial');
  await expect(page.locator('.portfolio-apr > span')).toHaveText('Portfolio APRPartial');
  const issues = page.getByRole('region', { name: 'Missing interest data' });
  await expect(issues).toContainText('Wallet tokens'); await expect(issues).toContainText('Unknown saving'); await expect(issues).toContainText('Morpho · Arbitrum');
  await expect(issues).toContainText('Unknown balances, rates, prices and unreadable holdings are excluded');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  complete = true; await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ $15.00');
  await expect(page.locator('.portfolio-apr > strong')).toHaveText('≈ 2.00%');
  await expect(page.locator('.total-npl > span')).toHaveText('Monthly net income (NPL)');
  await expect(issues).toHaveCount(0);
});

test('Cookbook lists supplied assets below its summary with intrinsic and PT rates, refreshing the list with snapshots', async ({ page }) => {
  const { emptyCookbook, updateCookbook } = await import('../src/cookbook');
  const { snapshot } = await import('../tests/fixtures/cookbook');
  const fixture = snapshot(.3), position = fixture.protocols[0].positions[0];
  position.assets[0].symbol = 'Savings';
  position.assets[0].intrinsicSupplyRate = { apr: .08, note: '', source: { chain: 'Ethereum', oracle: '' } };
  position.assets.push({ ...position.assets[0], address: '0x5555555555555555555555555555555555555555', symbol: 'PT-Test', intrinsicSupplyRate: undefined, supplyRate: { apr: .15, note: '', pendlePt: { network: 'ethereum', marketAddress: null, expiry: null, updatedAt: null } } });
  position.assets.push({ ...position.assets[0], address: '0x6666666666666666666666666666666666666666', symbol: 'Plain', intrinsicSupplyRate: undefined });
  let saved = updateCookbook(emptyCookbook(), fixture);
  await page.route('**/api/cookbook', route => route.fulfill({ json: { data: saved, persistence: { mode: 'github', synced: true } } }));
  await page.goto('/?section=overview'); await navigate(page, 'Cookbook');
  const cookbook = page.getByRole('region', { name: 'Cookbook', exact: true });
  const assets = cookbook.getByRole('region', { name: 'Cookbook supplied assets', exact: true });
  await expect(assets.locator('tbody tr')).toHaveCount(3);
  await expect(assets.locator('tbody tr').filter({ hasText: 'Savings' }).locator('td').last()).toHaveText('8.00%');
  await expect(assets.locator('tbody tr').filter({ hasText: 'PT-Test' }).locator('td').last()).toHaveText('14.06%');
  await expect(assets.locator('tbody tr').filter({ hasText: 'Plain' }).locator('td').last()).toHaveText('0%');
  await expect(assets.getByRole('link').first()).toHaveAttribute('href', /etherscan.io\/token\/0x/);
  const count = cookbook.getByRole('region', { name: 'Cookbook summary' }).locator('.summary').filter({ hasText: 'Number of collateral assets' });
  await expect(count.locator('strong')).toHaveText('3');
  expect((await assets.boundingBox())!.y).toBeGreaterThan((await cookbook.getByRole('region', { name: 'Cookbook summary' }).boundingBox())!.y);
  await assets.screenshot({ path: '/tmp/cookbook-assets-desktop.png' });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await assets.screenshot({ path: '/tmp/cookbook-assets-mobile.png' });
  fixture.updatedAt = '2026-11-20T12:00:00.000Z'; fixture.protocols[0].positions = [];
  saved = updateCookbook(saved, fixture);
  await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await expect(assets.locator('tbody tr')).toHaveCount(0);
  await expect(assets).toContainText('No supplied assets');
  await expect(count.locator('strong')).toHaveText('0');
});

test('Cookbook counts configured cross-chain collateral once, expands used networks, and sorts by intrinsic APR', async ({ page }) => {
  const { emptyCookbook, updateCookbook } = await import('../src/cookbook');
  const { snapshot } = await import('../tests/fixtures/cookbook');
  const first = snapshot(.3), arb = snapshot(.3, '2026-11-20T11:00:00.000Z', '0x4444444444444444444444444444444444444444'), plasma = snapshot(.3, '2026-11-20T09:00:00.000Z');
  arb.chain = 'Arbitrum'; plasma.chain = 'Plasma';
  for (const [portfolio, chain, rate] of [[first, 'Ethereum', .08], [arb, 'Arbitrum', .082], [plasma, 'Plasma', .079]] as const) {
    const asset = portfolio.protocols[0].positions[0].assets[0];
    Object.assign(asset, { address: '0x0B2b2B2076d95dda7817e785989fE353fe955ef9', symbol: 'sUSDai', intrinsicSupplyRate: { apr: rate, note: '', source: { chain, oracle: '' } } });
  }
  const collateral = first.protocols[0].positions[0].assets[0];
  first.protocols[0].positions[0].assets.push({ ...collateral, address: '0x5555555555555555555555555555555555555555', symbol: 'Higher yield', intrinsicSupplyRate: { apr: .15, note: '', source: { chain: 'Ethereum', oracle: '' } } });
  first.protocols[0].positions[0].assets.push({ ...collateral, address: '0x6666666666666666666666666666666666666666', symbol: 'Plain', intrinsicSupplyRate: undefined });
  let saved = updateCookbook(updateCookbook(updateCookbook(emptyCookbook(), first), arb), plasma);
  await page.route('**/api/cookbook', route => route.fulfill({ json: { data: saved, persistence: { mode: 'github', synced: true } } }));
  await page.goto('/?section=overview'); await navigate(page, 'Cookbook');
  const cookbook = page.getByRole('region', { name: 'Cookbook', exact: true });
  const assets = cookbook.getByRole('region', { name: 'Cookbook supplied assets', exact: true });
  await expect(assets.locator('tbody > tr > td:first-child > strong')).toHaveText(['Higher yield', 'sUSDai (NG)', 'Plain']);
  await expect(assets.locator('tbody > tr > td:last-child')).toHaveText(['15.00%', '8.20%', '0%']);
  await expect(assets.getByRole('columnheader', { name: 'Number of positions', exact: true })).toBeVisible();
  await expect(assets.locator('tbody > tr > td:nth-child(3)')).toHaveText(['1', '3', '1']);
  const count = cookbook.getByRole('region', { name: 'Cookbook summary' }).locator('.summary').filter({ hasText: 'Number of collateral assets' }).locator('strong');
  await expect(count).toHaveText('3');
  const row = assets.locator('tbody > tr').filter({ has: page.locator('td:first-child > strong', { hasText: 'sUSDai' }) });
  await expect(row.locator('td').nth(1)).toHaveText('Arbitrum');
  const extra = row.locator('details');
  await expect(extra.locator('li').first()).toBeHidden();
  await extra.getByText('Additional networks (2)', { exact: true }).click();
  await expect(extra.locator('li')).toHaveCount(2);
  await expect(extra.locator('li').nth(0)).toContainText('Ethereum');
  await expect(extra.locator('li').nth(0)).toContainText('8.00%');
  await expect(extra.locator('li').nth(1)).toContainText('Plasma');
  await expect(extra.locator('li').nth(1)).toContainText('7.90%');
  await expect(extra.locator('a').nth(1)).toHaveAttribute('href', /plasmascan.to\/token\//);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await assets.screenshot({ path: '/tmp/cookbook-grouped-assets-mobile.png' });
  arb.updatedAt = '2026-11-20T12:00:00.000Z'; arb.protocols[0].positions = [];
  saved = updateCookbook(saved, arb);
  await cookbook.getByRole('button', { name: 'Reload snapshots' }).click();
  await expect(count).toHaveText('3');
  await expect(row.locator('td').nth(1)).toHaveText('Ethereum');
  await expect(extra.locator('summary')).toHaveText('Additional networks (1)');
  await expect(row.locator('td').nth(2)).toHaveText('2');
});

test('shows Ethereum Horizon alongside the Aave main market with its own balances, health, link and recommendations', async ({ page }) => {
  const fixture = structuredClone(example); fixture.address = '0xE16BE042f9433779909a972669bE3A2003956348'; fixture.wallets = [];
  const aave = fixture.protocols.find(p => p.id === 'aave-v3')!;
  fixture.protocols = [aave];
  const horizon = structuredClone(aave.positions[0]);
  Object.assign(horizon, { id: 'aave-horizon-main', label: 'Ethereum Horizon market', marketAddress: '0xAe05Cd22df81871bc7cC2a04BeCfb516bFe332C8', suppliedUsd: 138514.76, debtUsd: 97273.63, collateralValueUsd: 138349.45, healthFactor: 1.14, liquidationModel: 'unavailable', risk: 'watch' });
  horizon.assets = [
    { address: '0x7433806912Eae67919e66aea853d46Fa0aef98A8', symbol: 'mGLOBAL', supplied: 134602.56, borrowed: 0, priceUsd: 1.0278, collateral: true, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: 0, note: 'Horizon collateral has no protocol lending interest' } },
    { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', supplied: 165.3392, borrowed: 1.2695, priceUsd: .99986, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .04, note: 'Horizon liquidity APR' }, borrowRate: { apr: .059, note: 'Horizon variable debt APR' } },
    { address: '0x8292Bb45bf1Ee4d140127049757C2E0fF06317eD', symbol: 'RLUSD', supplied: .0018, borrowed: 97272.31, priceUsd: .99962, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: .03, note: 'Horizon liquidity APR' }, borrowRate: { apr: .041, note: 'Horizon variable debt APR' } },
  ];
  aave.positions.push(horizon);
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => route.fulfill({ json: { checkedAt: fixture.updatedAt, alternatives: [], coverage: [], targetIds: [] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const position = page.locator('.position').filter({ has: page.getByRole('heading', { name: 'Ethereum Horizon market' }) });
  await expect(position).toBeVisible();
  await expect(position.getByRole('link', { name: 'Ethereum Horizon market' })).toHaveAttribute('href', 'https://app.aave.com/?marketName=proto_horizon_v3');
  await expect(position.locator('.position-stats')).toContainText('$138,514.76');
  await expect(position.locator('.position-stats')).toContainText('$97,273.63');
  await expect(position.locator('.position-stats')).toContainText('1.14');
  await expect(position.locator('tbody')).toContainText('mGLOBAL');
  await expect(position.locator('tbody')).toContainText('RLUSD');
  await expect(page.locator('.summary.primary > strong')).toHaveText(new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(aave.positions.reduce((sum, p) => sum + p.suppliedUsd! - p.debtUsd!, 0)));
  await page.screenshot({ path: '/tmp/horizon-dashboard.png', fullPage: true });
  await navigate(page, 'Recommendations');
  await expect(page.locator('#recommendations-panel')).toContainText('Ethereum Horizon market');
});

test('Alerts has one switch for the limits of the whole wallet, once the daily History rebuild is on', async ({ page }) => {
  const schedule = { enabled: true, intervalHours: 24, enabledAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z' }, sent: unknown[] = [];
  let wallet: Record<string, unknown> = { address: example.address.toLowerCase(), lastCheckedAt: '2026-12-22T10:00:00.000Z', manualLiquidationPrices: [] }, broken = true;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/limit-alerts', async route => {
    sent.push(route.request().postDataJSON()); if (broken) { broken = false; return route.fulfill({ status: 503, json: { error: 'busy' } }); }
    wallet = { ...wallet, limitAlerts: { ...route.request().postDataJSON(), updatedAt: '2026-12-22T11:00:00.000Z' } }; await route.fulfill({ json: { wallet, persistence: { mode: 'github', synced: true } } });
  });
  await page.goto(`/?wallet=${example.address}&section=alerts`);
  const card = page.getByRole('article', { name: 'The whole wallet' }), box = card.getByRole('checkbox', { name: 'Tell me when a limit is crossed or a position weakens' });
  await expect(box).toBeDisabled(); await expect(card).toContainText('press “Add one more month” on History');
  wallet = { ...wallet, historySchedule: schedule }; await page.reload();
  await expect(box).toBeEnabled(); await expect(box).not.toBeChecked(); await box.click();
  await expect(card.getByRole('alert')).toHaveText('The setting could not be saved. Try again.'); await expect(box).not.toBeChecked();
  await box.click(); await expect(box).toBeChecked(); await expect(card.getByRole('alert')).toHaveCount(0); expect(sent).toEqual([{ enabled: true }, { enabled: true }]);
  await card.screenshot({ path: 'test-results/limit-switch.png' });
});

test('Alerts has one switch that watches all loans and coins, without the daily History rebuild', async ({ page }) => {
  let wallet: Record<string, unknown> = { address: example.address.toLowerCase(), lastCheckedAt: '2026-12-31T10:00:00.000Z', manualLiquidationPrices: [] }, full = true;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/loan-alerts', async route => {
    if (full) { full = false; return route.fulfill({ status: 409, json: { error: 'Only 5 wallets can be watched as a whole. Switch one off first.' } }); }
    wallet = { ...wallet, loanAlerts: { ...route.request().postDataJSON(), updatedAt: '2026-12-31T11:00:00.000Z' } }; await route.fulfill({ json: { wallet, persistence: { mode: 'github', synced: true } } });
  });
  await page.goto(`/?wallet=${example.address}&section=alerts`);
  const card = page.getByRole('article', { name: 'The whole wallet' }), box = card.getByRole('checkbox', { name: 'Watch all my loans and coins' });
  await expect(box).toBeEnabled(); await expect(box).not.toBeChecked(); await expect(page.getByText('It is on for the whole wallet.')).toHaveCount(0);
  await box.click(); await expect(card.getByRole('alert')).toHaveText('Only 5 wallets can be watched as a whole. Switch one off first.'); await expect(box).not.toBeChecked();
  await box.click(); await expect(box).toBeChecked(); await expect(page.getByText('It is on for the whole wallet.').first()).toBeVisible();
  await card.screenshot({ path: 'test-results/loan-switch.png' });
});

test('Alerts waits for room in a full market that the wallet has no position in', async ({ page }) => {
  const comet = '0xc3d688b66703497daa19211eedff47f25384cdc3', market = { network: 'ethereum', protocol: 'compound', market: comet, name: 'Compound · USDC market', url: 'https://app.compound.xyz/markets/usdc-mainnet' };
  const coin = (n: number, symbol: string, cap: number | null, free: number | null, open = true) => ({ reserve: `0x${String(n).repeat(40)}`, token: `0x${String(n).repeat(40)}`, symbol, cap, free, open, priceUsd: 50_000, suggested: 0.2 });
  let wallet: Record<string, unknown> = { address: example.address.toLowerCase(), lastCheckedAt: '2027-01-01T08:00:00.000Z', manualLiquidationPrices: [] }, broken = true; const sent: any[] = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/room-markets', route => route.fulfill({ json: { markets: [market, { ...market, network: 'base', market: `0x${'9'.repeat(40)}`, name: 'Aave v3' }] } }));
  await page.route(`**/api/room-markets/ethereum/compound/${comet}`, route => { if (broken) { broken = false; return route.fulfill({ status: 503, json: { error: 'x' } }); } return route.fulfill({ json: { market, complete: true, checkedAt: '2027-01-01T09:00:00.000Z', coins: [coin(1, 'WBTC', 10_000, 6_322.85), coin(2, 'tBTC', 0, 0, false), coin(3, 'cbBTC', 900, 0.00002347), coin(4, 'FREE', null, null)] } }); });
  await page.route('**/api/wallet-history/*/room-alerts', async route => { const body = route.request().postDataJSON(); sent.push(body); wallet = { ...wallet, roomAlerts: [{ ...body, symbol: 'cbBTC', updatedAt: new Date().toISOString() }] }; await route.fulfill({ json: { wallet, persistence: { mode: 'github', synced: true } } }); });
  await page.goto(`/?wallet=${example.address}&section=alerts`);
  const card = page.getByRole('article', { name: 'Room in full markets' }); await card.getByRole('button', { name: 'Choose a market' }).click();
  await card.getByLabel('Market', { exact: true }).selectOption({ label: 'Compound · USDC market' });
  // A market that could not be read can be asked for again.
  await expect(card.getByRole('alert')).toContainText('could not be read'); await card.getByRole('button', { name: 'Try again' }).click();
  // The full ones first, closed ones last, and no coin without a cap.
  await expect(card.getByLabel('Coin').locator('option')).toHaveText(['Choose a coin', 'cbBTC: full', 'WBTC: 6,322 fit', 'tBTC: takes no deposits']); await expect(card.getByRole('alert')).toHaveCount(0);
  await card.getByLabel('Coin').selectOption({ label: 'cbBTC: full' });
  await expect(card).toContainText('The market is full: only 0.00002347 cbBTC fits now. 0.2 cbBTC is worth about $10,000.'); await expect(card.getByRole('link', { name: 'Open the lender’s page' })).toHaveAttribute('href', market.url);
  const amount = card.getByLabel('At least this much cbBTC'); await amount.fill('0'); await card.getByRole('button', { name: 'Tell me' }).click(); await expect(card.getByRole('alert')).toContainText('above zero'); expect(sent).toEqual([]);
  await amount.fill('0,5'); await card.screenshot({ path: 'test-results/room-form.png' }); await card.getByRole('button', { name: 'Tell me' }).click();
  await expect(card.getByRole('status')).toHaveText('Saved. You get a message when at least 0.5 cbBTC fits.'); expect(sent).toEqual([{ network: 'ethereum', protocol: 'compound', market: comet, reserve: `0x${'3'.repeat(40)}`, least: 0.5, enabled: true }]);
  await expect(card.getByRole('listitem')).toContainText('cbBTC in Compound · USDC market on Ethereum'); await expect(card).toContainText('The first check comes in about 5 minutes.');
  await page.setViewportSize({ width: 375, height: 812 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); await card.screenshot({ path: 'test-results/room-saved-mobile.png' });
  await card.getByRole('button', { name: 'Turn off cbBTC in Compound · USDC market on Ethereum' }).click(); await expect(card.getByRole('listitem')).toHaveCount(0); expect(sent.at(-1)).toMatchObject({ enabled: false, least: 0.5 }); await expect(card.getByRole('status')).toHaveText('The alert for cbBTC is off.');
});

test('Alerts saves and restores active loan and deposit preferences independently of other wallet data', async ({ page }) => {
  const { mergeWalletHistory } = await import('../src/wallet-history');
  const fixture = structuredClone(example); fixture.wallets = [];
  const loan = fixture.protocols[0].positions[0];
  const debt = loan.assets.find(a => a.borrowed > 0)!; debt.loanRate = { model: 'lines', pool: 'test', borrowed: 800, supplied: 1000, today: .032, curve: [{ to: .9, a: 0, m: .04 }, { a: -.504, m: .6 }] };
  const deposit = { ...structuredClone(loan), id: 'aave-horizon-main', label: 'Pure USDC deposit', depositOnly: true, debtUsd: 0, collateralValueUsd: 0, healthFactor: null, risk: 'no-debt' as const, assets: [{ ...loan.assets[0], symbol: 'USDC', supplied: 100, borrowed: 0, priceUsd: 1, collateral: false }] };
  const bad = { ...structuredClone(loan), id: 'bad-loan', label: 'Excluded Bad debt', debtUsd: 50000, suppliedUsd: 10, collateralValueUsd: 10 };
  fixture.protocols = [{ ...fixture.protocols[0], positions: [loan, deposit, bad, { ...deposit, id: 'empty', label: 'Empty market', suppliedUsd: 0, assets: [] }] }];
  let wallet = { address: fixture.address.toLowerCase(), lastCheckedAt: '2026-11-22T10:00:00.000Z', manualLiquidationPrices: [{ network: 'ethereum' as const, protocol: 'aave-v3', positionId: 'saved-manual', updatedAt: '2026-11-22T09:00:00.000Z', pricesUsd: { '0x1111111111111111111111111111111111111111': 990 } }] } as import('../src/wallet-history').SavedWallet;
  const writes: any[] = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/alerts', async route => {
    const input = route.request().postDataJSON(); writes.push(input);
    wallet = mergeWalletHistory({ version: 1, wallets: [wallet] }, { version: 1, wallets: [{ address: wallet.address, lastCheckedAt: wallet.lastCheckedAt, manualLiquidationPrices: [], alerts: [{ ...input, updatedAt: new Date(Date.parse('2026-11-22T11:00:00.000Z') + writes.length * 1000).toISOString() }] }] }).wallets[0];
    await route.fulfill({ json: { wallet, persistence: { mode: 'github', synced: true } } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const nav = page.getByRole('navigation', { name: 'Dashboard sections' });
  await page.getByRole('button', { name: 'Alerts', exact: true }).click();
  const alerts = page.getByRole('region', { name: 'Alerts', exact: true });
  await expect(alerts.locator('.alert-position')).toHaveCount(2);
  await expect(alerts).not.toContainText('Empty market'); await expect(alerts).not.toContainText('Excluded Bad debt');
  const form = alerts.getByRole('form', { name: `Alert rules for ${loan.label}`, exact: true });
  const costs = form.getByRole('checkbox', { name: 'This loan earns less than' }), percent = form.getByLabel('Lowest APR (%)'), freeMoney = form.getByRole('checkbox', { name: 'Free money in its market changes a lot' }), borrowMore = form.getByRole('checkbox', { name: 'I can borrow more' });
  await expect(form.getByRole('checkbox')).toHaveCount(4); await expect(borrowMore).not.toBeChecked(); await expect(form).toContainText(`${debt.symbol}: 80% is lent out now, the target is 90%. About 100 ${debt.symbol} can be borrowed before it is back there.`); await expect(percent).toHaveValue('0'); await expect(form).toContainText('when the loan costs more than it earns'); await expect(form).toContainText('Free money is what can still be borrowed.');
  await freeMoney.check(); await borrowMore.check(); await form.getByRole('checkbox', { name: 'A forced sale is near' }).check(); await costs.check(); await percent.fill('-1.5');
  await form.getByRole('button', { name: 'Save alerts', exact: true }).click();
  await expect(form.getByRole('status')).toHaveText('Alerts saved.');
  await expect(alerts.getByRole('region', { name: 'Position monitoring status' })).toContainText('no scheduled run has been recorded');
  await expect(alerts.getByRole('region', { name: 'Free money monitoring status' })).toContainText('no scheduled run has been recorded');
  await expect(alerts.getByRole('link', { name: /JSON|Monitoring runs/ })).toHaveCount(0);
  expect(writes[0]).toMatchObject({ network: 'ethereum', protocol: fixture.protocols[0].id, positionId: loan.id, rules: { borrowAprAboveSupplyApr: false, newLiquidityAdded: true, liquidityWithdrawn: true, borrowMore: true, utilizationAbove: { enabled: false }, healthFactorBelow: { enabled: true, threshold: 1.01 }, positionAprBelow: { enabled: true, thresholdPercent: -1.5 } } });
  await navigate(page, 'Wallet overview'); await navigate(page, 'Alerts');
  await expect(costs).toBeChecked(); await expect(percent).toHaveValue('-1.5'); await expect(freeMoney).toBeChecked(); await expect(borrowMore).toBeChecked();
  await percent.fill('3');
  const depositForm = alerts.getByRole('form', { name: 'Alert rules for Pure USDC deposit', exact: true });
  // A deposit has nothing to borrow.
  await expect(depositForm.getByRole('checkbox')).toHaveCount(3);
  await depositForm.getByRole('checkbox', { name: 'It earns less than' }).check(); await expect(depositForm).toContainText('You are told when it is less than your deposit.');
  await depositForm.getByLabel('Lowest APR (%)').fill('2');
  await depositForm.getByRole('button', { name: 'Save alerts', exact: true }).click();
  await expect(depositForm.getByRole('status')).toContainText('Alerts saved.');
  await expect(percent).toHaveValue('3');
  await form.getByRole('button', { name: 'Save alerts', exact: true }).click();
  await expect(form.getByRole('status')).toContainText('Alerts saved.');
  expect(wallet.alerts).toHaveLength(2); expect(wallet.manualLiquidationPrices[0].pricesUsd).toEqual({ '0x1111111111111111111111111111111111111111': 990 });
  expect(wallet.alerts?.find(a => a.positionId === loan.id)?.rules.positionAprBelow.thresholdPercent).toBe(3);
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  await expect(percent).toHaveValue('3'); await expect(depositForm.getByLabel('Lowest APR (%)')).toHaveValue('2'); await expect(freeMoney).toBeChecked();
  await expect(form.locator('time')).toHaveAttribute('datetime', '2026-11-22T11:00:03.000Z');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await alerts.screenshot({ path: '/tmp/defimon-alerts-mobile.png' });
  const other = '0x4444444444444444444444444444444444444444';
  await page.getByLabel('Wallet address', { exact: true }).fill(other);
  await page.unroute('**/api/portfolio/*');
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, address: other, walletHistory: { wallet: { address: other, lastCheckedAt: wallet.lastCheckedAt, manualLiquidationPrices: [] }, persistence: { mode: 'github', synced: true } } } }));
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  await expect(costs).not.toBeChecked(); await expect(percent).toHaveValue('0'); await expect(freeMoney).not.toBeChecked();
});
test('Alerts shows the rules saved before they were replaced as the alerts that do their work now', async ({ page }) => {
  const { defaultAlertRules } = await import('../src/alert-rules');
  const loan = example.protocols[0].positions[0], older = { borrowAprAboveSupplyApr: true, utilizationAbove: { enabled: true, thresholdPercent: 90 } };
  const wallet = { address: example.address.toLowerCase(), lastCheckedAt: '2026-11-22T10:00:00.000Z', manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: example.protocols[0].id, positionId: loan.id, updatedAt: '2026-11-22T10:00:00.000Z', rules: { ...defaultAlertRules(), ...older } }] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...example, walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.goto(`/?wallet=${example.address}&section=alerts`);
  const form = page.getByRole('form', { name: `Alert rules for ${loan.label}`, exact: true });
  await expect(form.getByRole('checkbox', { name: 'This loan earns less than' })).toBeChecked(); await expect(form.getByLabel('Lowest APR (%)')).toHaveValue('0');
  await expect(form.getByRole('checkbox', { name: 'Free money in its market changes a lot' })).toBeChecked(); await expect(form.getByRole('checkbox', { name: 'A forced sale is near' })).not.toBeChecked();
});

test('Alerts retains selections after failed saves, validates thresholds, and never saves example preferences', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: example }));
  let writes = 0;
  await page.route('**/api/wallet-history/*/alerts', route => { writes++; return route.fulfill({ status: 503, json: {} }); });
  await page.goto('/?section=overview'); await navigate(page, 'Alerts');
  const alerts = page.getByRole('region', { name: 'Alerts', exact: true }); await expect(alerts).toContainText('Check a wallet address');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const form = alerts.getByRole('form').first();
  const percent = form.getByLabel('Lowest APR (%)'); await form.getByRole('checkbox', { name: 'This loan earns less than' }).check(); await percent.fill('');
  await form.getByRole('button', { name: 'Save alerts', exact: true }).click(); expect(writes).toBe(0);
  await percent.fill('2'); await form.getByRole('button', { name: 'Save alerts', exact: true }).click();
  await expect(form.getByRole('alert')).toContainText('could not be saved'); await expect(percent).toHaveValue('2');
  await page.unroute('**/api/wallet-history/*/alerts');
  await page.route('**/api/wallet-history/*/alerts', route => {
    writes++;
    return route.fulfill({ json: { wallet: { address: example.address.toLowerCase(), lastCheckedAt: '2026-11-22T10:00:00.000Z', manualLiquidationPrices: [], alerts: [{ ...route.request().postDataJSON(), updatedAt: '2026-11-22T11:00:00.000Z' }] }, persistence: { mode: 'github', synced: false, message: 'GitHub sync is pending.' } } });
  });
  await form.getByRole('button', { name: 'Save alerts', exact: true }).click();
  await expect(alerts.locator('.notice')).toContainText('GitHub sync is pending.');
  await navigate(page, 'Wallet overview'); await navigate(page, 'Alerts');
  await expect(alerts.locator('.notice')).toContainText('GitHub sync is pending.');
  await expect(percent).toHaveValue('2');
  await page.getByRole('button', { name: 'Explore an example' }).click();
  await expect(alerts.getByRole('button', { name: 'Save alerts', exact: true }).first()).toBeDisabled(); expect(writes).toBe(2);
});

test('Alerts shows fresh external-triggered monitoring separately from GitHub cron', async ({ page }) => {
  const { defaultAlertRules } = await import('../src/alert-rules');
  const fixture = structuredClone(example), position = fixture.protocols[0].positions[0], now = new Date().toISOString();
  fixture.wallets = [];
  const rule = { network: 'ethereum', protocol: fixture.protocols[0].id, positionId: position.id, updatedAt: now, rules: { ...defaultAlertRules(), newLiquidityAdded: true, healthFactorBelow: { enabled: true, threshold: 1.01 } } };
  const wallet = { address: fixture.address.toLowerCase(), lastCheckedAt: now, manualLiquidationPrices: [], alerts: [rule] };
  const state = { version: 1, lastRunAt: now, lastRunEvent: 'external_scheduler', lastScheduledRunAt: null, lastExternalRunAt: now, watches: [{ watch: { address: wallet.address, network: rule.network, protocol: rule.protocol, positionId: rule.positionId, ruleUpdatedAt: now }, checkedAt: now, status: 'ok' }] };
  await page.route('**/api/monitor-status/**', route => route.fulfill({ json: state }));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  await navigate(page, 'Alerts');
  for (const kind of ['Position', 'Free money']) {
    const status = page.getByRole('region', { name: `${kind} monitoring status`, exact: true });
    await expect(status).toContainText(`Recent externally triggered ${kind.toLowerCase()} checks`);
    await expect(status).toContainText('Last external trigger check:'); await expect(status).not.toContainText('Last scheduled check:');
  }
});

test('shows Curve loans and vault deposits with native rates, links and cheaper alternatives', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = []; fixture.wallets = [];
  const controller = '0x1111111111111111111111111111111111111111', vault = '0x2222222222222222222222222222222222222222';
  const collateral = { address: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', symbol: 'WETH', supplied: 10, borrowed: 0, priceUsd: 2000, collateral: true, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: 0, note: '' } };
  const loan = { address: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', symbol: 'USDC', supplied: 0, borrowed: 10000, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, supplyRate: { apr: 0, note: '' }, borrowRate: { apr: .06, note: 'Native borrowing APR' } };
  fixture.protocols = [{ id: 'curve-llamalend', name: 'Curve LlamaLend', status: 'ok', coverage: 'Ethereum v1/v2', positions: [
    { id: `curve-loan-${controller}`, label: 'Curve LlamaLend · WETH / USDC', marketAddress: controller, suppliedUsd: 20000, debtUsd: 10000, collateralValueUsd: 20000, healthFactor: null, risk: 'lower', assets: [collateral, loan], notes: ['Curve health: 30.00%. LLAMMA uses soft liquidation.'] },
    { id: `curve-vault-${controller}`, label: 'Curve lending vault · WETH / USDC', marketAddress: vault, suppliedUsd: 1000, debtUsd: 0, healthFactor: null, risk: 'no-debt', depositOnly: true, notes: [], assets: [{ ...loan, supplied: 1000, borrowed: 0, supplyRate: { apr: .12, note: 'Native vault APR' } }] },
  ] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.route('**/api/recommendations', route => {
    const targets = route.request().postDataJSON().targets;
    return route.fulfill({ json: { checkedAt: new Date().toISOString(), coverage: [{ protocol: 'Curve LlamaLend', network: 'base', status: 'unsupported', message: 'No verified deployment.' }], alternatives: targets.filter((t: any) => t.borrowed).map((t: any) => ({ targetId: t.id, protocol: 'Curve LlamaLend', network: 'arbitrum', market: '0x3333333333333333333333333333333333333333', label: 'Curve cheaper WETH / USDC', supplyApr: 0, borrowApr: .03, lltv: null, block: '100', url: 'https://www.curve.finance/lend/arbitrum/markets/0x3333333333333333333333333333333333333333', liquidity: { amount: 50000, symbol: 'USDC', token: loan.address, note: 'Native controller liquidity' }, note: 'LLAMMA bands, no fixed LLTV.' })) } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const protocol = page.locator('.protocol.curve-llamalend'); await expect(protocol.getByRole('heading', { name: 'Curve LlamaLend · Ethereum' })).toBeVisible();
  await expect(protocol.getByRole('link', { name: vault, exact: true })).toHaveAttribute('href', `https://www.curve.finance/lend/ethereum/markets/${controller}/vault`);
  await expect(protocol.locator('.vault-stats strong').nth(1)).toHaveText('≈ 12.00%');
  await expect(page.locator('.total-npl > strong')).toHaveText('≈ -$40.00');
  await navigate(page, 'Recommendations');
  await expect(page.getByRole('link', { name: 'Curve cheaper WETH / USDC' })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('Market discovery searches configured prefixes without a wallet and groups markets by USD liquidity',async({page})=>{
 const supply='0x0b2b2b2076d95dda7817e785989fe353fe955ef9',loan='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
 const requests:any[]=[];
 await page.route('**/api/market-discovery',route=>{
  const query=route.request().postDataJSON();requests.push(query);
  const market=(network:string,id:string,amount:number,usd:number|null)=>({protocol:'Morpho',network,market:`0x${id.repeat(64)}`,label:'Verified market',targetId:'discovery-loans',supplyApr:0,borrowApr:.04,lltv:.86,block:'123',url:`https://app.morpho.org/${network}/market/0x${id.repeat(64)}`,note:'Native snapshot',supplyAsset:{address:supply,name:'sUSDai',category:'Savings stablecoin',intrinsicApr:.08},borrowAsset:{address:loan,name:'USDC',category:'Stablecoin'},totalSupplyApr:.08,liquidity:{amount,symbol:'USDC',token:loan,note:'Cash available to borrow'},liquidityUsd:usd});
  return route.fulfill({json:{query,checkedAt:'2026-11-26T17:00:00Z',messages:[],coverage:[{protocol:'Morpho',network:'ethereum',status:'ok'},{protocol:'Euler',network:'plasma',status:'error',message:'Provider unavailable'}],markets:[market('base','4',400,400),market('ethereum','1',100,100),market('arbitrum','3',200,200),market('ethereum','2',300,300),market('ethereum','5',500,null)]}});
 });
 await page.goto('/?section=overview');const nav=page.getByRole('navigation',{name:'Dashboard sections'});
 await expect(nav.getByRole('group',{name:'Research'}).getByRole('button').nth(1)).toHaveAccessibleName('Market discovery');
 await navigate(page, 'Market discovery');
 const section=page.getByRole('region',{name:'Market discovery',exact:true});
 await section.getByRole('combobox',{name:'Supply asset',exact:true}).fill('sUsDa');
 await expect(section.getByRole('option').filter({hasText:/^sUSDai/})).toBeVisible();await section.getByRole('option').filter({hasText:/^sUSDai/}).click();
 await section.getByRole('combobox',{name:'Borrow asset',exact:true}).fill('USDC');await section.getByRole('option',{name:'USDC Stablecoin',exact:true}).click();
 await section.getByRole('button',{name:'Search',exact:true}).click();
 await expect(section.getByRole('heading',{name:'5 markets found'})).toBeVisible();expect(requests[0]).toEqual({supply:['sUSDai'],borrow:['USDC']});
 await expect(section.locator('.discovery-chain>h3')).toHaveText(['Ethereum (3)','Arbitrum (1)','Base (1)']);
 const eth=section.getByRole('region',{name:'Discovered markets on Ethereum',exact:true});
 await expect(eth.locator('tbody tr td:nth-child(6) strong')).toHaveText(['300 USDC','100 USDC','500 USDC']);
 await expect(eth.locator('tbody tr').first().getByRole('link',{name:/Morpho · sUSDai/})).toHaveAttribute('href',`https://app.morpho.org/ethereum/market/0x${'2'.repeat(64)}`);
 await expect(eth.locator('tbody tr').first()).toContainText(supply);await expect(eth.locator('tbody tr').first()).toContainText('Savings stablecoin');await expect(eth.locator('tbody tr').first()).toContainText('8.00%');
 await expect(section.getByText('Some sources could not be fully checked.',{exact:false})).toBeVisible();
 await section.getByRole('combobox',{name:'Borrow asset',exact:true}).focus();await section.getByRole('option',{name:'Any asset All assets',exact:true}).click();
 await expect(section.getByRole('list',{name:'Borrow asset chosen assets',exact:true})).toHaveCount(0);
 await section.getByRole('button',{name:'Search',exact:true}).click();await expect.poll(()=>requests.length).toBe(2);expect(requests[1]).toEqual({supply:['sUSDai'],borrow:[]});
 // Text that names no configured token is discarded instead of being searched.
 await section.getByRole('combobox',{name:'Supply asset',exact:true}).fill('not-a-token');await section.getByRole('combobox',{name:'Supply asset',exact:true}).blur();
 await expect(section.getByRole('combobox',{name:'Supply asset',exact:true})).toHaveValue('');await expect(section.getByRole('list',{name:'Supply asset chosen assets',exact:true}).getByRole('listitem')).toHaveText(['sUSDai×']);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('Market discovery shows the rates with a loan of the size that is typed, without another search',async({page})=>{
 const supply='0x0b2b2b2076d95dda7817e785989fe353fe955ef9',loan='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';let searches=0;
 // 80% lent at 4%; the rate climbs from 90% to 40% at 100%.
 const pool=(supplied:number)=>({model:'lines',pool:`p${supplied}`,borrowed:supplied*.8,supplied,today:.04,curve:[{to:.9,a:0,m:.05},{a:-3.15,m:3.55}]});
 const market=(id:string,supplied:number,loanRate:object|null)=>({protocol:'Aave v3',network:'ethereum',market:`0x${id.repeat(40)}`,label:'Main market',targetId:'discovery-loans',supplyApr:0,borrowApr:.04,lltv:.86,block:'123',url:'https://app.aave.com/',note:'Snapshot',supplyAsset:{address:supply,name:'sUSDai',category:'Savings stablecoin',intrinsicApr:.08},borrowAsset:{address:loan,name:'USDC',category:'Stablecoin'},totalSupplyApr:.08,liquidity:{amount:supplied*.2,symbol:'USDC',token:loan,note:'Cash'},liquidityUsd:supplied*.2,loanRate});
 const json={query:{supply:null,borrow:null},checkedAt:'2026-12-23T17:00:00Z',messages:[],coverage:[],markets:[market('1',2_000_000,pool(2_000_000)),market('2',1_000_000,null),market('3',100_000,pool(100_000))]};
 for(const path of ['market-discovery','leveraged-strategies'])await page.route(`**/api/${path}`,route=>{searches++;return route.fulfill({json});});
 await page.goto('/?section=overview');await navigate(page,'Market discovery');
 const section=page.getByRole('region',{name:'Market discovery',exact:true}),table=section.locator('.discovery-chain').first(),size=section.getByLabel('Loan size in USD');
 await section.getByRole('button',{name:'Search',exact:true}).click();await expect(table.locator('tbody tr')).toHaveCount(3);await expect(section.getByText('Borrow rates are from before a loan.',{exact:false})).toBeVisible();
 await expect(table.getByRole('columnheader',{name:'Borrow APR',exact:true})).toBeVisible();
 await size.fill('100,000');
 await expect(table.getByRole('columnheader',{name:'Borrow APR with your loan',exact:true})).toBeVisible();await expect(table.locator('tbody tr')).toHaveCount(2);
 await expect(table.locator('tbody tr').nth(0)).toContainText('≈ 4.25%≈ 4.00% before your loan');await expect(table.locator('tbody tr').nth(0)).toContainText('Pool in use: 80.0% now, 85.0% with your loan');
 await expect(table.locator('tbody tr').nth(1)).toContainText('Not known≈ 4.00% today, before your loan');
 await section.getByText('Not enough to borrow for your loan (1)').click();await expect(section.getByText('Less than $100,000.00 can be borrowed in each of these markets.',{exact:false})).toBeVisible();
 await size.fill('ten');await expect(size).toHaveAttribute('aria-invalid','true');await expect(section.getByText('Enter an amount above zero, such as 250,000.')).toBeVisible();await expect(table.locator('tbody tr')).toHaveCount(3);expect(searches).toBe(1);
 // The modelled return of a leveraged strategy pays the rate with the loan in it.
 const strategies=page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true}),apr=strategies.locator('.discovery-chain').first().locator('tbody tr').first().locator('td').last().locator('strong').first();
 await strategies.getByRole('button',{name:'Search',exact:true}).click();const before=parseFloat((await apr.textContent())!);
 await strategies.getByLabel('Loan size in USD').fill('$100000');await expect.poll(async()=>parseFloat((await apr.textContent())!)).toBeLessThan(before);
 await expect(strategies.locator('.discovery-chain').first().locator('tbody tr').last()).toContainText('Before your loan');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Market discovery supports both Any filters, keyboard selection, large result lists and recoverable API errors',async({page})=>{
 let fail=false;const requests:any[]=[];
 await page.route('**/api/market-discovery',route=>{
  const query=route.request().postDataJSON();requests.push(query);
  if(fail)return route.fulfill({status:503,json:{error:'Market discovery is unavailable. Please retry.'}});
  const markets=Array.from({length:54},(_,i)=>({protocol:'Morpho',network:'ethereum',market:`0x${String(i).padStart(64,'0')}`,label:'Native market',targetId:'discovery-loans',supplyApr:0,borrowApr:.05,lltv:.8,block:'123',url:'https://app.morpho.org/',note:'Verified',supplyAsset:{address:'0x1111111111111111111111111111111111111111',name:'Supply',category:'Other',intrinsicApr:0},borrowAsset:{address:'0x2222222222222222222222222222222222222222',name:'Debt',category:'Other'},totalSupplyApr:0,liquidity:{amount:i,symbol:'Debt',token:'0x2222222222222222222222222222222222222222',note:'Native liquidity'},liquidityUsd:i}));
  return route.fulfill({json:{query,checkedAt:'2026-11-26T17:00:00Z',markets,coverage:[],messages:[]}});
 });
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');const section=page.getByRole('region',{name:'Market discovery',exact:true});
 await section.getByRole('button',{name:'Search',exact:true}).click();await expect(section.getByRole('heading',{name:'54 markets found'})).toBeVisible();expect(requests[0]).toEqual({supply:[],borrow:[]});
 await expect(section.locator('tbody tr')).toHaveCount(50);await section.getByRole('button',{name:/Show more markets/}).click();await expect(section.locator('tbody tr')).toHaveCount(54);await expect(section.getByRole('button',{name:/Show more markets/})).toHaveCount(0);
 await section.getByRole('combobox',{name:'Supply asset',exact:true}).fill('sUsDa');await section.getByRole('combobox',{name:'Supply asset',exact:true}).press('Enter');await expect(section.getByRole('combobox',{name:'Supply asset',exact:true})).toHaveValue('');await expect(section.getByRole('list',{name:'Supply asset chosen assets',exact:true}).getByRole('listitem')).toHaveText(['sUSDai×']);
 fail=true;await section.getByRole('button',{name:'Search',exact:true}).click();await expect(section.getByRole('alert')).toHaveText('Market discovery is unavailable. Please retry.');expect(requests[1]).toEqual({supply:['sUSDai'],borrow:[]});
 fail=false;await section.getByRole('button',{name:'Search',exact:true}).click();await expect(section.getByRole('heading',{name:'54 markets found'})).toBeVisible();await expect(section.getByRole('alert')).toHaveCount(0);
});

test('Alerts retains closed positions at zero, restores their rules and removes them after disabling', async ({ page }) => {
  const { defaultAlertRules } = await import('../src/alert-rules');
  const fixture = structuredClone(example); fixture.wallets = [];
  const market = '0xc4f56ec8f0e89af93a7146eadb9f4330c522aa19c5d2053b0685db1f68e87550';
  fixture.protocols = [{ id: 'morpho', name: 'Morpho', chain: 'Ethereum', status: 'ok', coverage: '', positions: [] }];
  let wallet: import('../src/wallet-history').SavedWallet = { address: fixture.address.toLowerCase(), lastCheckedAt: '2026-11-27T10:00:00.000Z', manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'morpho', positionId: `morpho-market-${market}`, updatedAt: '2026-11-27T10:00:00.000Z', rules: { ...defaultAlertRules(), newLiquidityAdded: true, utilizationAbove: { enabled: true, thresholdPercent: 90 } } }] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...fixture, walletHistory: { wallet, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/alerts', async route => {
    const input = route.request().postDataJSON();
    expect(input.positionId).toBe(`morpho-market-${market}`);
    wallet = { ...wallet, alerts: [{ ...input, updatedAt: '2026-11-27T11:00:00.000Z' }] };
    await route.fulfill({ json: { wallet, persistence: { mode: 'github', synced: true } } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  await navigate(page, 'Alerts');
  const alerts = page.getByRole('region', { name: 'Alerts', exact: true }), card = alerts.locator('.alert-position');
  await expect(card).toHaveCount(1); await expect(card).toContainText('Closed position');
  await expect(card.locator('.position-stats strong')).toHaveText(Array(6).fill('$0.00'));
  await expect(card.getByRole('link', { name: `${market} ↗` })).toHaveAttribute('href', `https://app.morpho.org/ethereum/market/${market}`);
  const freeMoney = card.getByRole('checkbox', { name: 'Free money in its market changes a lot' }); await expect(freeMoney).toBeChecked(); await expect(card).not.toContainText('Free money is what');
  // "New liquidity added" also asked for this alert.
  await card.getByRole('checkbox', { name: 'I can borrow more' }).uncheck(); await freeMoney.uncheck();
  await card.getByRole('button', { name: 'Save alerts', exact: true }).click();
  await expect(card).toHaveCount(0);
  // A failed protocol check preserves controls, but cannot confirm a zero balance.
  wallet.alerts![0].rules.newLiquidityAdded = true; fixture.protocols[0].status = 'error';
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  await expect(card).toContainText('Position not verified');
  await expect(card.locator('.position-stats strong')).toHaveText(Array(6).fill('Unavailable'));
});

test('Leveraged borrowing strategy search restricts token choices, models HF 1.02 and ranks APR independently of ordinary discovery', async ({page}) => {
  const { strategyMarket } = await import('../tests/fixtures/strategies');
  const requests: any[] = [];
  await page.route('**/api/leveraged-strategies', route => {
    const query = route.request().postDataJSON(); requests.push(query);
    return route.fulfill({json:{query, checkedAt:'2026-11-27T10:00:00Z', coverage:[], messages:[], markets:[strategyMarket({market:'low',liquidityUsd:1000000}), strategyMarket({market:'high',borrowApr:.02,liquidityUsd:1}), strategyMarket({market:'excluded',borrowApr:.1}), strategyMarket({market:'unknown',lltv:null})]}});
  });
  await page.goto('/?section=overview'); await navigate(page, 'Market discovery');
  const ordinary = page.getByRole('region',{name:'Market discovery',exact:true});
  const strategy = page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true});
  await expect(ordinary).toBeVisible(); await expect(strategy).toBeVisible();
  expect(await ordinary.evaluate(el => (el.compareDocumentPosition(document.querySelector('[aria-label="Leveraged borrowing strategy search"]')!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
  const supply = strategy.getByRole('combobox',{name:'Supply asset',exact:true});
  const borrow = strategy.getByRole('combobox',{name:'Borrow asset',exact:true});
  await supply.fill('USDC'); await expect(strategy.getByRole('option',{name:'USDC Stablecoin',exact:true})).toHaveCount(1);
  await expect(strategy.getByRole('button',{name:'Search',exact:true})).toBeEnabled();
  await supply.fill('sUsDa'); await strategy.getByRole('option',{name:'sUSDai Savings stablecoin',exact:true}).click();
  await borrow.fill('sUSDai'); await expect(strategy.getByRole('option',{name:'sUSDai Savings stablecoin',exact:true})).toHaveCount(0);
  await borrow.fill('USDC'); await strategy.getByRole('option',{name:'USDC Stablecoin',exact:true}).click();
  await strategy.getByRole('button',{name:'Search',exact:true}).click();
  await expect(strategy.getByRole('heading',{name:'2 markets found',exact:true})).toBeVisible();
  expect(requests[0]).toEqual({supply:['sUSDai'],borrow:['USDC']});
  const rows = strategy.locator('tbody tr');
  await expect(rows).toHaveCount(2); await expect(rows.nth(0)).toContainText('high');
  await expect(rows.nth(0).locator('td').last()).toContainText('40.25%');
  await expect(rows.nth(1).locator('td').last()).toContainText('29.50%');
  await expect(strategy.getByRole('columnheader',{name:'APR ↓',exact:true})).toHaveAttribute('aria-sort','descending');
  await expect(ordinary.locator('tbody tr')).toHaveCount(0);
  // Several assets per field; Any asset clears a field.
  await supply.fill('USDC'); await strategy.getByRole('option',{name:'USDC Stablecoin',exact:true}).click();
  await expect(strategy.getByRole('list',{name:'Supply asset chosen assets',exact:true}).getByRole('listitem')).toHaveText(['sUSDai×','USDC×']);
  await strategy.getByRole('button',{name:'Search',exact:true}).click();
  await expect.poll(() => requests.length).toBe(2); expect(requests[1]).toEqual({supply:['sUSDai','USDC'],borrow:['USDC']});
  await supply.focus(); await strategy.getByRole('option',{name:'Any asset All assets',exact:true}).click();
  await strategy.getByRole('button',{name:'Remove USDC',exact:true}).click();
  await strategy.getByRole('button',{name:'Search',exact:true}).click();
  await expect.poll(() => requests.length).toBe(3); expect(requests[2]).toEqual({supply:[],borrow:[]});
  await page.setViewportSize({width:390,height:844}); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('BTC pegged assets markets search sits below the strategy search, offers only BTC-pegged assets and accepts several per field', async ({page}) => {
  const { strategyMarket } = await import('../tests/fixtures/strategies');
  const requests: any[] = [];
  const wbtc = {address:'0x2260fac5e5542a773aa44fbcfedf7c193bc2c599',name:'WBTC',category:'Other' as const}, cbbtc = {address:'0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf',name:'cbBTC',category:'Other' as const};
  await page.route('**/api/btc-markets', route => {
    const query = route.request().postDataJSON(); requests.push(query);
    return route.fulfill({json:{query, checkedAt:'2026-12-13T12:00:00Z', coverage:[], messages:[], markets:[strategyMarket({market:'small',label:'WBTC / cbBTC',supplyAsset:wbtc,borrowAsset:cbbtc,liquidityUsd:5000}), strategyMarket({market:`0x${'2'.repeat(64)}`,label:'cbBTC / WBTC',supplyAsset:cbbtc,borrowAsset:wbtc,liquidityUsd:900000})]}});
  });
  await page.goto('/?section=overview'); await navigate(page, 'Market discovery');
  const btc = page.getByRole('region',{name:'BTC pegged assets markets search',exact:true});
  await expect(btc.getByRole('heading',{name:'BTC pegged assets markets search',exact:true})).toBeVisible();
  expect(await page.evaluate(() => (document.querySelector('[aria-label="Leveraged borrowing strategy search"]')!.compareDocumentPosition(document.querySelector('[aria-label="BTC pegged assets markets search"]')!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
  const supply = btc.getByRole('combobox',{name:'Supply asset',exact:true}), borrow = btc.getByRole('combobox',{name:'Borrow asset',exact:true});
  await expect(supply).toHaveAttribute('placeholder','Any asset');
  // Only assets tagged BTC or Savings BTC are offered.
  await supply.fill('USDC'); await expect(btc.getByRole('option',{name:'USDC Stablecoin',exact:true})).toHaveCount(0);
  await supply.fill('wsBTC'); await expect(btc.getByRole('option')).toHaveCount(1);
  await supply.fill('yoBTC'); await expect(btc.getByRole('option',{name:'yoBTC Savings BTC',exact:true})).toHaveCount(1);
  await supply.fill('WBT'); await btc.getByRole('option',{name:'WBTC BTC',exact:true}).click();
  await supply.fill('cbBT'); await btc.getByRole('option',{name:'cbBTC BTC',exact:true}).click();
  const chosen = btc.getByRole('list',{name:'Supply asset chosen assets',exact:true});
  await expect(chosen.getByRole('listitem')).toHaveText(['WBTC×','cbBTC×']);
  await supply.fill('WBT'); await expect(btc.getByRole('option',{name:'WBTC BTC',exact:true})).toHaveCount(0);
  await supply.fill('');
  await borrow.fill('cbBTC'); await borrow.blur();
  await expect(btc.getByRole('list',{name:'Borrow asset chosen assets',exact:true}).getByRole('listitem')).toHaveText(['cbBTC×']);
  await btc.getByRole('button',{name:'Search',exact:true}).click();
  await expect(btc.getByRole('heading',{name:'2 markets found',exact:true})).toBeVisible();
  expect(requests[0]).toEqual({supply:['WBTC','cbBTC'],borrow:['cbBTC']});
  await expect(btc.getByText('Supply: WBTC, cbBTC · Borrow: cbBTC',{exact:true})).toBeVisible();
  const rows = btc.locator('tbody tr'); await expect(rows).toHaveCount(2); await expect(rows.nth(0)).toContainText('cbBTC / WBTC');
  // Removing chips and choosing Any asset widens the search to every BTC / Savings BTC asset.
  await btc.getByRole('button',{name:'Remove cbBTC',exact:true}).first().click();
  await expect(chosen.getByRole('listitem')).toHaveText(['WBTC×']);
  await supply.focus(); await btc.getByRole('option',{name:'Any asset All assets',exact:true}).click();
  await expect(chosen).toHaveCount(0);
  await borrow.focus(); await page.keyboard.press('Backspace'); await borrow.blur();
  await btc.getByRole('button',{name:'Search',exact:true}).click();
  await expect.poll(() => requests.length).toBe(2); expect(requests[1]).toEqual({supply:[],borrow:[]});
  await expect(btc.getByText('Supply: Any BTC or Savings BTC asset · Borrow: Any BTC or Savings BTC asset',{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844}); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('ETH pegged assets markets search sits below the BTC search and offers only ETH-pegged assets', async ({page}) => {
  const { strategyMarket } = await import('../tests/fixtures/strategies');
  const requests: any[] = [];
  const weth = {address:'0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2',name:'WETH',category:'Other' as const}, wsteth = {address:'0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0',name:'wstETH',category:'Other' as const};
  await page.route('**/api/eth-markets', route => {
    const query = route.request().postDataJSON(); requests.push(query);
    return route.fulfill({json:{query, checkedAt:'2026-12-15T12:00:00Z', coverage:[], messages:[], markets:[strategyMarket({market:`0x${'3'.repeat(64)}`,label:'wstETH / WETH',supplyAsset:wsteth,borrowAsset:weth,liquidityUsd:2000000})]}});
  });
  await page.goto('/?section=overview'); await navigate(page, 'Market discovery');
  const eth = page.getByRole('region',{name:'ETH pegged assets markets search',exact:true});
  await expect(eth.getByRole('heading',{name:'ETH pegged assets markets search',exact:true})).toBeVisible();
  expect(await page.evaluate(() => (document.querySelector('[aria-label="BTC pegged assets markets search"]')!.compareDocumentPosition(document.querySelector('[aria-label="ETH pegged assets markets search"]')!) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0)).toBe(true);
  await expect(eth.getByText('Any asset includes every ETH and Savings ETH asset. Add one or more assets to narrow the search.')).toHaveCount(2);
  const supply = eth.getByRole('combobox',{name:'Supply asset',exact:true}), borrow = eth.getByRole('combobox',{name:'Borrow asset',exact:true});
  await supply.fill('WBTC'); await expect(eth.getByRole('option',{name:'WBTC BTC',exact:true})).toHaveCount(0);
  await supply.fill('USDC'); await expect(eth.getByRole('option',{name:'USDC Stablecoin',exact:true})).toHaveCount(0);
  await supply.fill('wstET'); await eth.getByRole('option',{name:'wstETH Savings ETH',exact:true}).click();
  await borrow.fill('WET'); await eth.getByRole('option',{name:'WETH ETH',exact:true}).click();
  await eth.getByRole('button',{name:'Search',exact:true}).click();
  await expect(eth.getByRole('heading',{name:'1 markets found',exact:true})).toBeVisible();
  expect(requests[0]).toEqual({supply:['wstETH'],borrow:['WETH']});
  await expect(eth.locator('tbody tr').first()).toContainText('wstETH / WETH');
  await eth.getByRole('button',{name:'Remove wstETH',exact:true}).click(); await eth.getByRole('button',{name:'Remove WETH',exact:true}).click();
  await eth.getByRole('button',{name:'Search',exact:true}).click();
  await expect.poll(() => requests.length).toBe(2); expect(requests[1]).toEqual({supply:[],borrow:[]});
  await expect(eth.getByText('Supply: Any ETH or Savings ETH asset · Borrow: Any ETH or Savings ETH asset',{exact:true})).toBeVisible();
  await page.setViewportSize({width:390,height:844}); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Leveraged strategies collapse sub-cent USD liquidity below main results and preserve APR sorting', async ({page}) => {
  const { strategyMarket } = await import('../tests/fixtures/strategies');
  const markets = [
    strategyMarket({market:'zero',borrowApr:.01,liquidityUsd:0}),
    strategyMarket({market:'boundary',liquidityUsd:.01}),
    strategyMarket({market:'small',borrowApr:.02,liquidityUsd:.0099}),
    strategyMarket({market:'unknown',borrowApr:.03,liquidityUsd:null}),
  ];
  await page.route('**/api/leveraged-strategies', route => route.fulfill({json:{query:{supply:null,borrow:null},checkedAt:'2026-11-27T10:00:00Z',markets,coverage:[],messages:[]}}));
  await page.goto('/?section=overview'); await navigate(page, 'Market discovery');
  const section = page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true});
  await section.getByRole('button',{name:'Search',exact:true}).click();
  await expect(section.getByRole('heading',{name:'4 markets found',exact:true})).toBeVisible();
  const dropdown = section.locator('details.strategy-small-liquidity');
  await expect(dropdown.locator('summary').first()).toHaveText('Markets with available liquidity below $0.01 (2)');
  await expect(dropdown).not.toHaveAttribute('open','');
  const visible = section.locator('tbody tr:visible');
  await expect(visible).toHaveCount(2);
  await expect(visible.nth(0)).toContainText('unknown'); await expect(visible.nth(1)).toContainText('boundary');
  await dropdown.locator('summary').first().click();
  const hiddenRows = dropdown.locator('tbody tr');
  await expect(hiddenRows.nth(0)).toBeVisible(); await expect(hiddenRows.nth(0)).toContainText('zero'); await expect(hiddenRows.nth(1)).toContainText('small');
  expect(await dropdown.evaluate(el => (el.compareDocumentPosition(el.parentElement!.querySelector('.discovery-chain')!) & Node.DOCUMENT_POSITION_PRECEDING) !== 0)).toBe(true);
  await dropdown.locator('summary').first().click(); await expect(hiddenRows.nth(0)).not.toBeVisible();
});

test('Market discovery and leveraged results show net Merkl rates, protocol breakdown and APR/APY distinction', async ({page}) => {
  const {strategyMarket} = await import('../tests/fixtures/strategies');
  const {merklMarketTokens:t,merklMarketPool:pool} = await import('../tests/fixtures/merkl-market');
  const market = strategyMarket({protocol:'Aave v3',network:'plasma',market:pool,borrowApr:.03579433700734498,borrowApy:.03672684278355218,protocolBorrowApr:.04356198626422072,protocolBorrowApy:Math.expm1(.04356198626422072),merklBorrowApr:.007767649256875737,totalSupplyApr:.0497,supplyAsset:{address:t.susde,name:'sUSDe',category:'Savings stablecoin',intrinsicApr:.0497},borrowAsset:{address:t.usdt,name:'USDT0',category:'Stablecoin'},merklPrograms:[{id:'699654958170586655',name:'Borrow USDT0 on Aave',side:'borrow',apr:.007767649256875737,url:'https://app.merkl.xyz/opportunities/plasma/AAVE_NET_BORROWING/f740d3e02581e9c4',note:'USDT0 or GHO supplies reduce net borrowing eligibility.',endAt:'2026-12-03T14:00:00Z'}]});
  for(const path of ['market-discovery','leveraged-strategies'])await page.route(`**/api/${path}`,route=>route.fulfill({json:{query:{supply:null,borrow:null},checkedAt:'2026-11-27T10:00:00Z',markets:[market],coverage:[],messages:[]}}));
  await page.goto('/?section=overview');await navigate(page, 'Market discovery');
  for(const name of ['Market discovery','Leveraged borrowing strategy search']){
    const section=page.getByRole('region',{name,exact:true});await section.getByRole('button',{name:'Search',exact:true}).click();
    const row=section.locator('tbody tr');await expect(row).toHaveCount(1);
    const borrow=row.locator('td').nth(4);
    await expect(borrow).toContainText('3.58%');await expect(borrow).toContainText('Protocol APR: 4.36%');await expect(borrow).toContainText('Merkl incentive: −0.78%');await expect(borrow).toContainText('Borrow APY: 3.67%');
    await borrow.getByText('Merkl reward details',{exact:true}).click();await expect(borrow).toContainText('GHO supplies reduce');await expect(borrow.getByRole('link')).toHaveAttribute('href',market.merklPrograms![0].url);
    if(name==='Leveraged borrowing strategy search')await expect(row.locator('td').last()).toContainText(`${((.0497-market.borrowApr!*.86/1.02)/(1-.86/1.02)*100).toFixed(2)}%`);
  }
});

test('Plasma sUSDe strategies choose verified eMode and show higher, distinct APR after Merkl incentives', async ({page}) => {
 const {strategyMarket}=await import('../tests/fixtures/strategies');
 const {merklMarketTokens:t,merklMarketPool:pool}=await import('../tests/fixtures/merkl-market');
 const make=(name:string,address:string,native:number,reward:number)=>strategyMarket({protocol:'Aave v3',network:'plasma',market:pool,lltv:.001,collateralLtv:0,totalSupplyApr:.0497,supplyAsset:{address:t.susde,name:'sUSDe',category:'Savings stablecoin',intrinsicApr:.0497},borrowAsset:{address,name,category:'Stablecoin'},protocolBorrowApr:native,merklBorrowApr:reward,borrowApr:native-reward,borrowingModes:[{id:2,label:'sUSDe Stablecoins',ltv:.9,lltv:.92},{id:23,label:'sUSDe correlated stablecoins',ltv:.901,lltv:.921}]});
 const rows=[make('GHO',t.gho,.04685177335954725,.006355804952053925),make('USDT0',t.usdt,.04355710376105666,.007766862253807777)];
 await page.route('**/api/leveraged-strategies',route=>route.fulfill({json:{query:{supply:null,borrow:null},checkedAt:'2026-11-27T10:00:00Z',markets:rows,coverage:[],messages:[]}}));
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');
 const section=page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true});await section.getByRole('button',{name:'Search',exact:true}).click();
 const results=section.locator('tbody tr');await expect(results).toHaveCount(2);
 await expect(results.nth(0).locator('td').nth(3)).toContainText('USDT0');await expect(results.nth(1).locator('td').nth(3)).toContainText('GHO');
 await expect(results.nth(0).locator('td').last()).toContainText('17.63%');await expect(results.nth(1).locator('td').last()).toContainText('13.35%');
 for(const row of [results.nth(0),results.nth(1)]){await expect(row.locator('td').nth(6)).toContainText('92.10%');await expect(row).toContainText('eMode 23');await expect(row).toContainText('Max LTV: 90.10%');await expect(row).toContainText('Health factor: 1.0222');await expect(row).toContainText('Limited by maximum entry LTV');await expect(row).toContainText('Debt / collateral: 90.10%');}
});

test('Market discovery lists verified Aave eModes separately with mode-specific limits and shared liquidity',async({page})=>{
 const {strategyMarket}=await import('../tests/fixtures/strategies');
 let onlyEmode=false;
 await page.route('**/api/market-discovery',route=>{
  const borrowingModes=[{id:2,label:'Correlated stablecoins',ltv:.9,lltv:.92},{id:23,label:'Stablecoins enhanced',ltv:.901,lltv:.921}];
  if(!onlyEmode)borrowingModes.unshift({id:0,label:'Standard collateral',ltv:.7,lltv:.75});
  return route.fulfill({json:{query:{supply:null,borrow:null},checkedAt:'2026-11-27T10:00:00Z',markets:[strategyMarket({protocol:'Aave v3',collateralLtv:onlyEmode?0:.7,lltv:onlyEmode?0:.75,borrowingModes})],coverage:[],messages:[]}});
 });
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');
 const section=page.getByRole('region',{name:'Market discovery',exact:true});await section.getByRole('button',{name:'Search',exact:true}).click();
 const rows=section.locator('tbody tr');await expect(rows).toHaveCount(3);
 await expect(rows.nth(0).locator('td').nth(6)).toContainText('Standard collateral');
 await expect(rows.nth(0).locator('td').nth(6)).toContainText('75.00%');
 await expect(rows.nth(1).locator('td').nth(6)).toContainText('eMode 2 · Correlated stablecoins');await expect(rows.nth(1).locator('td').nth(6)).toContainText('92.00%');await expect(rows.nth(1).locator('td').nth(6)).toContainText('Max LTV: 90.00%');
 await expect(rows.nth(2).locator('td').nth(6)).toContainText('eMode 23 · Stablecoins enhanced');await expect(rows.nth(2).locator('td').nth(6)).toContainText('92.10%');
 await expect(rows.nth(1).getByRole('link').first()).toContainText('eMode 2');await expect(rows.nth(2).getByRole('link').first()).toContainText('eMode 23');
 expect(await rows.nth(0).getByRole('link').first().getAttribute('href')).toBe(await rows.nth(2).getByRole('link').first().getAttribute('href'));
 await expect(section).toContainText('variants share the same pool liquidity');
 onlyEmode=true;await section.getByRole('button',{name:'Search',exact:true}).click();await expect(rows).toHaveCount(2);await expect(rows.nth(0)).toContainText('eMode 2');
});

test('Arc wallet overview values native USDC once and links its Aave v4 position to Arc Explorer',async({page})=>{
 const usdc='0x3600000000000000000000000000000000000000',spoke='0xB843bdC3a87A05E77E07Df9FE48928b3A34b134d';
 const fixture: import('../src/types').Portfolio={address:example.address,chain:'Arc',blockNumber:'33417113',updatedAt:'2026-11-27T12:00:00Z',protocols:[{id:'aave-v4',name:'Aave v4',chain:'Arc',status:'ok',coverage:'Arc verified deployment',positions:[{id:`aave-v4-${spoke}`,label:'Arc MAIN deposit',marketAddress:spoke,suppliedUsd:200,debtUsd:0,healthFactor:null,risk:'no-debt',notes:[],assets:[{address:usdc,symbol:'USDC',supplied:200,borrowed:0,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:{apr:.02,note:'Native rate'}}]}]}],wallets:[{chain:'Arc',status:'ok',pricedValueUsd:100,unpricedCount:0,coverage:'Native USDC counted once',tokens:[{address:'native',symbol:'USDC',category:'Stablecoin',balance:100,priceUsd:1,valueUsd:100}]}]};
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(example.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary > strong')).toHaveText('$300.00');await expect(page.locator('.total-npl > strong')).toHaveText('≈ $0.33');
 await expect(page.getByRole('link',{name:spoke,exact:true})).toHaveAttribute('href',`https://explorer.arc.io/address/${spoke}`);
 await expect(page.getByRole('region',{name:'Other tokens',exact:true})).toContainText('Arc');
 await page.getByText('Advanced · Add another token',{exact:true}).click();await page.getByLabel('Token network').selectOption('arc');await expect(page.getByLabel('Token network')).toHaveValue('arc');
});
test('Arc markets and syrupUSDC strategies appear on Market discovery with Arc contract links',async({page})=>{
 const {strategyMarket}=await import('../tests/fixtures/strategies');
 const id='0x28b684e2283b59170abacad24b15484c2606339183fe37d8fd7cf96478c9b684';
 const market=strategyMarket({network:'arc',market:id,url:`https://app.morpho.org/arc/market/${id}`,supplyAsset:{name:'syrupUSDC',category:'Savings stablecoin',address:'0x0dc6b79f3c3854e4d74514fd4d29be6c96beee39',intrinsicApr:.0506},totalSupplyApr:.0506,borrowAsset:{name:'USDC',category:'Stablecoin',address:'0x3600000000000000000000000000000000000000'}});
 for(const endpoint of ['market-discovery','leveraged-strategies'])await page.route(`**/api/${endpoint}`,route=>route.fulfill({json:{query:{supply:null,borrow:null},checkedAt:'2026-11-27T12:00:00Z',markets:[market],coverage:[],messages:[]}}));
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');
 for(const name of ['Market discovery','Leveraged borrowing strategy search']){
  const section=page.getByRole('region',{name,exact:true});await section.getByRole('button',{name:'Search',exact:true}).click();
  const chain=section.getByRole('region',{name:'Discovered markets on Arc',exact:true});await expect(chain.locator('tbody tr')).toHaveCount(1);await expect(chain).toContainText('syrupUSDC');
  await expect(chain.locator('tbody tr').getByRole('link').first()).toHaveAttribute('href',market.url);
  await expect(chain.locator('tbody tr td').nth(3).getByRole('link')).toHaveAttribute('href','https://explorer.arc.io/token/0x3600000000000000000000000000000000000000');
 }
});

test('Risk assessment ranks gross asset values by Pharos grade above Bad debt and keeps unmatched assets Not Rated', async ({ page }) => {
 const usdc='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',susdai='0x0b2b2b2076d95dda7817e785989fe353fe955ef9',usde='0x4c9edd5852cd905f086c759e8383e09bff1e68b3';
 const asset=(address:string,symbol:string,amount:number)=>({address,symbol,supplied:amount,borrowed:0,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:{apr:0,note:''}});
 const fixture:import('../src/types').Portfolio={address:example.address,chain:'Ethereum',updatedAt:new Date().toISOString(),blockNumber:'1',protocols:[{id:'morpho',name:'Morpho',chain:'Ethereum',status:'ok',coverage:'',positions:[{id:'bad-deposit',label:'USDC deposit with failed market oracle',suppliedUsd:200,debtUsd:0,risk:'no-debt',healthFactor:null,notes:[],assets:[asset(usdc,'USDC',200)],collateralOracleChecks:[{asset:'msY',oracle:usdc,status:'unavailable'}]}]}],wallets:[{chain:'Ethereum',status:'ok',coverage:'',pricedValueUsd:740,unpricedCount:0,tokens:[{address:usdc,symbol:'USDC',balance:100,priceUsd:1,valueUsd:100},{address:susdai,symbol:'sUSDai',balance:40,priceUsd:1,valueUsd:40},{address:usde,symbol:'USDe',balance:100,priceUsd:1,valueUsd:100},{address:'native',symbol:'ETH',balance:1,priceUsd:500,valueUsd:500},{address:'0x1111111111111111111111111111111111111111',symbol:'aUSDC',balance:200,priceUsd:1,valueUsd:200,excludedReason:'Counted through lending'}]}]};
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));
 await page.route('**/api/safety-grades',route=>route.fulfill({json:{schemaVersion:1,asOfSec:Math.floor(Date.now()/1000),publicationStatus:'current',methodologyVersion:'10.57',grades:[{id:'usdc-circle',grade:'A+',score:91,ratingStatus:'rated'},{id:'susdai-usd-ai',grade:'C-',score:54,ratingStatus:'rated'},{id:'usde-ethena',grade:'F',score:30,ratingStatus:'rated'}]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(example.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await navigate(page, 'Risk assessment');
 const section=page.getByRole('region',{name:'Assets by safety score',exact:true});await expect(section).toContainText('methodology 10.57');
 const rows=section.locator('.safety-grade-table > tbody > tr');await expect(rows).toHaveCount(4);expect(await rows.evaluateAll(rows=>rows.map(r=>r.getAttribute('data-grade')))).toEqual(['A+','C-','F','Not Rated']);
 await expect(rows.nth(0)).toContainText('$300.00');await expect(rows.nth(3)).toContainText('$500.00');await expect(section.locator('.asset-safety-summary')).toContainText('$940.00');
 await rows.nth(0).locator('summary').click();await expect(rows.nth(0).getByRole('link',{name:'USDC',exact:false})).toHaveAttribute('href','https://pharos.watch/stablecoin/usdc-circle/');await expect(rows.nth(0)).toContainText('200 USDC');
 const risk=page.getByRole('region',{name:'Risk assessment',exact:true});await expect(risk.getByRole('heading',{name:'Bad debt',exact:true})).toBeVisible();
 const order=await risk.evaluate(el=>{const safety=el.querySelector('.asset-safety'),bad=Array.from(el.querySelectorAll('h3')).find(h=>h.textContent==='Bad debt');return !!safety&&!!bad&&!!(safety.compareDocumentPosition(bad)&Node.DOCUMENT_POSITION_FOLLOWING);});expect(order).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Risk assessment retains known amounts as Not Rated during a grade outage and restores grades on retry',async({page})=>{
 let fail=true;
 const fixture=structuredClone(example);fixture.protocols=[];fixture.wallets=[{chain:'Ethereum',status:'partial',coverage:'',pricedValueUsd:100,unpricedCount:1,tokens:[{address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',symbol:'USDC',balance:100,priceUsd:1,valueUsd:100},{address:'0x1111111111111111111111111111111111111111',symbol:'UNKNOWN',balance:2,priceUsd:null,valueUsd:null}]}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));await page.route('**/api/safety-grades',route=>route.fulfill(fail?{status:503,json:{error:'Unavailable'}}:{json:{schemaVersion:1,asOfSec:Math.floor(Date.now()/1000),publicationStatus:'current',methodologyVersion:'10.57',grades:[{id:'usdc-circle',grade:'A+',score:91,ratingStatus:'rated'}]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(example.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();await navigate(page, 'Risk assessment');
 const section=page.getByRole('region',{name:'Assets by safety score',exact:true});await expect(section).toContainText('temporarily grouped as Not graded');await expect(section.locator('[data-grade="Not Rated"]')).toContainText('$100.00');await expect(section).toContainText('1 holding has no individual USD valuation');
 fail=false;await section.getByRole('button',{name:'Refresh grades',exact:true}).click();await expect(section.locator('[data-grade="A+"]')).toContainText('$100.00');await expect(section.locator('[data-grade="Not Rated"]')).toContainText('1 unpriced holding');await expect(section).not.toContainText('temporarily grouped as Not graded');
});

test('sUSDai stays in D across wallet networks and Morpho when Render is missing the route and other tokens have Pharos pipeline gaps', async ({page}) => {
 const fixture=structuredClone(combinedExample),address='0x0b2b2b2076d95dda7817e785989fe353fe955ef9';fixture.updatedAt=new Date().toISOString();
 const wallet=(chain:'Ethereum'|'Plasma',balance:number,valueUsd:number)=>({chain,status:'ok' as const,pricedValueUsd:valueUsd,unpricedCount:0,coverage:'',tokens:[{address,symbol:'sUSDai',balance,priceUsd:1.1245,valueUsd}]});
 fixture.wallets=[wallet('Ethereum',19651.87,22097.97),wallet('Plasma',0.000004465497,0)];
 fixture.protocols=[{id:'morpho',name:'Morpho',chain:'Ethereum',status:'ok',coverage:'',positions:[{id:'susdai-usdc',label:'sUSDai / USDC',suppliedUsd:291730.88,debtUsd:200000,healthFactor:1.1,risk:'watch',notes:[],assets:[{address,symbol:'sUSDai',supplied:259549.8,borrowed:0,priceUsd:291730.88/259549.8,collateral:true,liquidationThreshold:.86,liquidationPriceUsd:null}]}]}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));await page.route('**/api/safety-grades',route=>route.fulfill({status:404,json:{error:'Endpoint not found'}}));
 await page.route('**/analysis/pharos-safety-grades.json*',route=>route.fulfill({headers:{'Access-Control-Allow-Origin':'*'},json:{schemaVersion:1,publicationStatus:'current',methodologyVersion:'10.57',asOfSec:Math.floor(Date.now()/1000),grades:[{id:'susdai-usd-ai',score:47,grade:'D',ratingStatus:'rated'},{id:'tbrl-tenbin',score:null,grade:null,ratingStatus:'pipeline-gap'},{id:'tmxn-tenbin',score:null,grade:null,ratingStatus:'pipeline-gap'}]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();await navigate(page, 'Risk assessment');
 const section=page.getByRole('region',{name:'Assets by safety score',exact:true});await expect(section).toContainText('GitHub feed snapshot');const row=section.locator('[data-grade="D"]');await expect(row).toContainText('$313,828.85');await row.locator('summary').click();await expect(row).toContainText('Pharos score: 47/100');await expect(row).toContainText('Ethereum · Wallet');await expect(row).toContainText('Plasma · Wallet');await expect(row).toContainText('Morpho');await expect(section.locator('[data-grade="Not Rated"]')).toHaveCount(0);
});

test('stablecoin and savings asset names share Pharos grades across wallet, positions and Risk assessment',async({page})=>{
 const susdai='0x0b2b2b2076d95dda7817e785989fe353fe955ef9',usdc='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',gho='0x40D16FC0246aD3160Ccc09B8D0D3A2cD28aE6C2f';
 let calls=0,grade='D';
 const fixture=structuredClone(example);fixture.updatedAt=new Date().toISOString();fixture.protocols=[{id:'aave-v3',name:'Aave v3',status:'ok',chain:'Ethereum',coverage:'',positions:[{id:'inline-grade-test',label:'Test lending pair',suppliedUsd:100,debtUsd:20,healthFactor:2,risk:'lower',notes:[],assets:[{address:susdai,symbol:'sUSDai',supplied:100,borrowed:0,priceUsd:1,collateral:true,liquidationThreshold:.8,liquidationPriceUsd:null},{address:usdc,symbol:'USDC',supplied:0,borrowed:20,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null}]}]}];fixture.wallets=[{chain:'Ethereum',status:'ok',coverage:'',pricedValueUsd:40,unpricedCount:0,tokens:[{address:susdai,symbol:'sUSDai',category:'Savings stablecoin',balance:10,priceUsd:1,valueUsd:10},{address:usdc,symbol:'USDC',category:'Stablecoin',balance:10,priceUsd:1,valueUsd:10},{address:gho,symbol:'GHO',category:'Stablecoin',balance:10,priceUsd:1,valueUsd:10},{address:'0x1111111111111111111111111111111111111111',symbol:'sUSDai',category:'Other',balance:10,priceUsd:1,valueUsd:10}]}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));await page.route('**/api/safety-grades',route=>{calls++;return route.fulfill({json:{schemaVersion:1,asOfSec:Math.floor(Date.now()/1000),publicationStatus:'current',methodologyVersion:'10.57',grades:[{id:'susdai-usd-ai',grade,score:47,ratingStatus:'rated'},{id:'usdc-circle',grade:'A+',score:87,ratingStatus:'rated'}]}})});
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 const interest=page.getByRole('region',{name:'Interest bearing tokens',exact:true}),other=page.getByRole('region',{name:'Other tokens',exact:true});await expect(interest.locator('tbody tr').first().locator('td').first()).toContainText('sUSDai (D)');await expect(other).toContainText('USDC (A+)');await expect(other).toContainText('GHO (NG)');
 const unknown=other.locator('tbody tr').filter({hasText:'sUSDai'});await expect(unknown.locator('strong').first()).toHaveText('sUSDai');
 const position=page.locator('.position').filter({has:page.getByRole('heading',{name:'Test lending pair'})});await expect(position.locator('tbody')).toContainText('sUSDai (D)');await expect(position.locator('tbody')).toContainText('USDC (A+)');expect(calls).toBe(1);
 await navigate(page, 'Risk assessment');const risk=page.getByRole('region',{name:'Assets by safety score',exact:true});await risk.locator('[data-grade="D"] summary').click();await expect(risk.locator('[data-grade="D"]')).toContainText('sUSDai (D)');expect(calls).toBe(1);
 grade='C';await risk.getByRole('button',{name:'Refresh grades',exact:true}).click();await expect(risk.locator('[data-grade="C"]')).toBeVisible();await navigate(page, 'Wallet overview');await expect(interest).toContainText('sUSDai (C)');expect(calls).toBe(2);
});

test('Pendle PT and YT labels and collateral inherit USD3 safety rather than the USDC quote grade',async({page})=>{
 const pt='0x7f47c3e6b2c00fc4eb4d5ae50d0ab0ab6888eb4d',yt='0x5cffcc9ddef0fdcf395e2ea24ca5ed5a12032706',usd3='0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc',usdc='0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',market='0x4a5067c3ff1abb7449244025b0e37feaf77d8e3e';let catalogCalls=0;
 const fixture=structuredClone(example);fixture.updatedAt=new Date().toISOString();
 const info={marketAddress:market,syAddress:'0xea3bc608f32847b97965c5e1648bdfcd4c2c40d0',quoteAsset:{address:usdc,symbol:'USDC'},oraclePrice:1,quoteValue:100,impliedApy:.15,underlyingApy:.1,tvlUsd:1000000,expiry:Date.parse('2026-12-17T00:00:00Z')/1000,matured:false,oracleAddress:'0x5542be50420E88dd7D5B4a3D488FA6ED82F6DAc2',blockNumber:'1',marketUpdatedAt:new Date().toISOString(),notes:[]};
 fixture.wallets=[{chain:'Ethereum',status:'ok',coverage:'',pricedValueUsd:130,unpricedCount:0,tokens:[{address:pt,symbol:'PT-USD3-17DEC2026',balance:100,priceUsd:1,valueUsd:100,pendle:{...info,kind:'PT',name:'PT USD3 (USDC)'}},{address:yt,symbol:'YT-USD3-17DEC2026',balance:100,priceUsd:.1,valueUsd:10,pendle:{...info,kind:'YT',name:'YT USD3 (USDC)'}},{address:usd3,symbol:'USD3',category:'Savings stablecoin',balance:20,priceUsd:1,valueUsd:20}],pendle:{status:'ok',coverage:'',marketCount:1,blockNumber:'1'}}];
 {const w=fixture.wallets[0]!,warn='Some held PT/YT market metrics could not be refreshed. Their APYs or TVL are unknown.';Object.assign(w,{status:'partial',message:warn,tokensStatus:'ok',tokensMessage:undefined});w.pendle={...w.pendle!,status:'partial',message:warn,pyMessage:warn};}
 fixture.protocols=[{id:'morpho',name:'Morpho',chain:'Ethereum',status:'ok',coverage:'',positions:[{id:'pt-collateral',label:'PT USD3 collateral',suppliedUsd:1000,debtUsd:500,healthFactor:1.7,risk:'lower',notes:[],assets:[{address:pt,symbol:'PT-USD3-17DEC2026',supplied:1000,borrowed:0,priceUsd:1,collateral:true,liquidationThreshold:.86,liquidationPriceUsd:null}]}]}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));await page.route('**/api/safety-grades',route=>route.fulfill({json:{schemaVersion:1,publicationStatus:'current',asOfSec:Math.floor(Date.now()/1000),methodologyVersion:'10.58',grades:[{id:'usd3-3jane',grade:'F',score:20,ratingStatus:'rated'},{id:'usdc-circle',grade:'A+',score:90,ratingStatus:'rated'}]}}));
 await page.route('**/api/pendle-safety-assets/ethereum',route=>{catalogCalls++;return route.fulfill({json:{chainId:1,markets:[{address:market,chainId:1,pt,yt,base:{address:usd3,chainId:1,symbol:'USD3'}}]}})});
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 const pendle=page.getByRole('region',{name:'Pendle positions',exact:true});await expect(pendle.getByRole('heading',{name:'PT USD3 (USDC) (F) ↗',exact:true})).toBeVisible();await expect(pendle.getByRole('heading',{name:'YT USD3 (USDC) (F) ↗',exact:true})).toBeVisible();
 await expect(page.getByRole('region',{name:'Interest bearing tokens',exact:true})).toContainText('USD3 (F)');await expect(page.locator('.position').filter({has:page.getByRole('heading',{name:'PT USD3 collateral',exact:true})}).locator('tbody')).toContainText('PT-USD3-17DEC2026 (F)');
 await expect(pendle.locator('.asset-safety-inline').first()).toHaveAttribute('title',/inherited from USD3/);expect(catalogCalls).toBe(1);
 const walletSection=page.getByRole('region',{name:'Wallet tokens',exact:true});await expect(walletSection).not.toContainText('PT-USD3-17DEC2026');await expect(walletSection).not.toContainText('YT-USD3-17DEC2026');await expect(walletSection).not.toContainText('PT/YT market metrics');await expect(pendle).toContainText('PT/YT market metrics could not be refreshed');await expect(walletSection.getByRole('region',{name:'Interest bearing tokens',exact:true}).locator('.wallet-category-stats')).toContainText('$20.00');
 await expect(pendle.locator('.pendle-holdings-summary')).toContainText('$110.00');await expect(page.locator('.summary.primary strong')).toHaveText('$630.00');
 await navigate(page, 'Risk assessment');const risk=page.getByRole('region',{name:'Assets by safety score',exact:true});await expect(risk.locator('[data-grade="F"]')).toContainText('$1,130.00');await risk.locator('[data-grade="F"] summary').click();await expect(risk.locator('[data-grade="F"] a').first()).toHaveAttribute('href','https://pharos.watch/stablecoin/usd3-3jane/');expect(catalogCalls).toBe(1);
});

test('Savings stablecoins lists every configured asset without a wallet and links live safety grades and intrinsic sources',async({page})=>{
 const {savingsCatalogAssets}=await import('../src/savings-catalog');const {rateNetworkNames}=await import('../src/networks');let wallets=0;const checked=new Set<string>();
 await page.route('**/api/portfolio/*',route=>{wallets++;return route.abort()});
 await page.route('**/api/safety-grades',route=>route.fulfill({json:{schemaVersion:1,asOfSec:Math.floor(Date.now()/1000),publicationStatus:'current',methodologyVersion:'10.58',grades:[{id:'susdai-usd-ai',grade:'D',score:47,ratingStatus:'rated'},{id:'usd3-3jane',grade:'C-',score:54,ratingStatus:'rated'}]}}));
 await page.route('**/api/savings-stablecoins/*',route=>{
  const group=decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);checked.add(group);const asset=savingsCatalogAssets.find(a=>a.id===group)!,source=asset.sources[0];
  return route.fulfill({json:{group,checkedAt:new Date().toISOString(),quote:{apr:group==='sUSDai'?.08:group==='sUSDat'?-.02:.04,estimated:true,note:'Verified 30-day intrinsic rate',source:{chain:rateNetworkNames[source.network],oracle:'0x1111111111111111111111111111111111111111',kind:'chainlink',label:'Verified rate oracle',windowDays:30}}}});
 });
 await page.goto('/?section=overview');const nav=page.getByRole('group',{name:'Research',exact:true});for(const [index,name] of ['Recommendations','Market discovery','Cookbook','Savings stablecoins','Pegged assets'].entries())await expect(nav.getByRole('button').nth(index)).toHaveAccessibleName(name);await navigate(page, 'Savings stablecoins');
 const section=page.getByRole('region',{name:'Savings stablecoins',exact:true});await expect(section.locator('tbody > tr')).toHaveCount(savingsCatalogAssets.length);const susdai=section.locator('[data-asset-id="sUSDai"]');await expect(susdai).toContainText('≈ 8.00%');await expect(susdai.locator('td').nth(1).getByRole('link')).toHaveAttribute('href','https://pharos.watch/stablecoin/susdai-usd-ai/');await expect(susdai.locator('td').nth(1)).toContainText('D');await expect(susdai.locator('td').nth(3).getByRole('link')).toHaveAttribute('href','https://etherscan.io/address/0x1111111111111111111111111111111111111111#readContract');
 for(const id of ['savUSD','avUSDx']){const row=section.locator(`[data-asset-id="${id}"]`);await expect(row).toContainText('≈ 4.00%');await expect(row.locator('td').nth(3).getByRole('link')).toHaveAttribute('href','https://snowtrace.io/address/0x1111111111111111111111111111111111111111#readContract');}
 await expect(section.locator('[data-asset-id="sUSDat"]')).toContainText('≈ -2.00%');const missing=savingsCatalogAssets.find(a=>a.sources.length===0)!;await expect(section.locator(`[data-asset-id="${missing.id}"]`)).toContainText('Unavailable');expect(checked.has(missing.id)).toBe(false);expect(wallets).toBe(0);
 await expect(section.getByRole('button',{name:'Refresh APRs',exact:true})).toBeEnabled();
 const ids=()=>section.locator('tbody > tr').evaluateAll(rows=>rows.map(row=>row.getAttribute('data-asset-id'))), first=()=>section.locator('tbody > tr').first();
 await section.getByRole('button',{name:'Name',exact:true}).click();await expect(section.getByRole('columnheader',{name:'Name',exact:true})).toHaveAttribute('aria-sort','descending');expect(await ids()).toEqual(savingsCatalogAssets.map(a=>a.id).reverse());
 await section.getByRole('button',{name:'Name',exact:true}).click();expect(await ids()).toEqual(savingsCatalogAssets.map(a=>a.id));
 await section.getByRole('button',{name:'Safety score',exact:true}).click();await expect(first().locator('td').nth(1)).toContainText('C-');await expect(section.getByRole('columnheader',{name:'Safety score',exact:true})).toHaveAttribute('aria-sort','descending');await expect(section.locator('tbody > tr').last().locator('td').nth(1)).toContainText('NG');
 await section.getByRole('button',{name:'Safety score',exact:true}).click();await expect(first().locator('td').nth(1)).toContainText('D');await expect(section.getByRole('columnheader',{name:'Safety score',exact:true})).toHaveAttribute('aria-sort','ascending');await expect(section.locator('tbody > tr').last().locator('td').nth(1)).toContainText('NG');
 await section.getByRole('button',{name:'Intrinsic APR',exact:true}).click();await expect(first()).toHaveAttribute('data-asset-id','sUSDai');await expect(section.getByRole('columnheader',{name:'Intrinsic APR',exact:true})).toHaveAttribute('aria-sort','descending');await expect(section.locator('tbody > tr').last()).toContainText('Unavailable');
 await section.getByRole('button',{name:'Intrinsic APR',exact:true}).click();await expect(first()).toHaveAttribute('data-asset-id','sUSDat');await expect(section.getByRole('columnheader',{name:'Intrinsic APR',exact:true})).toHaveAttribute('aria-sort','ascending');await expect(section.locator('tbody > tr').last()).toContainText('Unavailable');
 await section.getByLabel('Filter assets').fill('sUSDai');await expect(section.locator('tbody > tr')).toHaveCount(1);await section.getByLabel('Filter assets').fill('');await expect(section.locator('tbody > tr')).toHaveCount(savingsCatalogAssets.length);await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Savings stablecoin rate failures stay unavailable, preserve source links and recover on refresh',async({page})=>{
 const {savingsCatalogAssets}=await import('../src/savings-catalog');const {rateNetworkNames}=await import('../src/networks');let fail=true;
 await page.route('**/api/savings-stablecoins/*',route=>{
  const group=decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);if(group==='sUSDai'&&fail)return route.fulfill({status:503,json:{error:'Unavailable'}});const source=savingsCatalogAssets.find(a=>a.id===group)!.sources[0];return route.fulfill({json:{group,checkedAt:new Date().toISOString(),quote:{apr:.08,note:'Verified intrinsic APR',source:{chain:rateNetworkNames[source.network],oracle:source.address,kind:'chainlink'}}}});
 });
 await page.goto('/?section=overview');await navigate(page, 'Savings stablecoins');const section=page.getByRole('region',{name:'Savings stablecoins',exact:true}),row=section.locator('[data-asset-id="sUSDai"]');await expect(row).toContainText('Unavailable');await expect(row.locator('td').nth(3).getByRole('link')).toHaveAttribute('href',/etherscan.io\/address\/0x/);await expect(section.getByRole('button',{name:'Refresh APRs',exact:true})).toBeEnabled();fail=false;await section.getByRole('button',{name:'Refresh APRs',exact:true}).click();await expect(row).toContainText('≈ 8.00%');
});

test('Pegged assets lists Savings ETH then Savings BTC with networks, 30-day intrinsic APR and sources, without Safety Score',async({page})=>{
 const {peggedCatalogAssets}=await import('../src/pegged-catalog');const {rateNetworkNames}=await import('../src/networks');let wallets=0;const checked=new Set<string>();let fail=true;
 await page.route('**/api/portfolio/*',route=>{wallets++;return route.abort()});
 await page.route('**/api/pegged-assets/*',route=>{
  const group=decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1)!);checked.add(group);const asset=peggedCatalogAssets.find(a=>a.id===group)!;
  if(group==='rETH'&&fail)return route.fulfill({status:503,json:{error:'Unavailable'}});
  if(asset.lido)return route.fulfill({json:{group,checkedAt:new Date().toISOString(),quote:{apr:.027,estimated:true,note:'Lido seven-day APR',source:{chain:'Ethereum',oracle:'',kind:'lido',url:'https://lido.fi/',label:'Lido stETH/wstETH staking APR (7-day average)',windowDays:7}}}});
  const source=asset.sources[0];return route.fulfill({json:{group,checkedAt:new Date().toISOString(),quote:{apr:group==='weETH'?.031:group==='yoBTC'?.05:.02,estimated:true,note:'Verified 30-day intrinsic rate',source:{chain:rateNetworkNames[source.network],oracle:'0x1111111111111111111111111111111111111111',kind:'chainlink',label:'Verified rate oracle',windowDays:30}}}});
 });
 await page.goto('/?section=pegged');const section=page.getByRole('region',{name:'Pegged assets',exact:true});await expect(section.getByRole('heading',{name:'Pegged assets',exact:true})).toBeVisible();
 const groups=section.locator('.pegged-group');await expect(groups).toHaveCount(2);await expect(groups.nth(0).locator('h3')).toContainText('Savings ETH');await expect(groups.nth(1).locator('h3')).toContainText('Savings BTC');
 const eth=section.getByRole('region',{name:'Savings ETH',exact:true}),btc=section.getByRole('region',{name:'Savings BTC',exact:true});
 await expect(eth.locator('tbody > tr')).toHaveCount(peggedCatalogAssets.filter(a=>a.peg==='Savings ETH').length);await expect(btc.locator('tbody > tr')).toHaveCount(peggedCatalogAssets.filter(a=>a.peg==='Savings BTC').length);
 for(const t of [eth,btc])expect(await t.locator('thead th').allInnerTexts()).toEqual(['Name ↕'.replace(' ↕',' ↑'),'Networks','Intrinsic APR ↕','Price oracle / source']);
 await expect(section).not.toContainText(/safety score/i);
 const weeth=eth.locator('[data-asset-id="weETH"]');await expect(weeth).toContainText('≈ 3.10%');await expect(weeth.locator('td').nth(1)).toContainText('Ethereum, Arbitrum, Base');await expect(weeth.locator('td').nth(3).getByRole('link')).toHaveAttribute('href','https://basescan.org/address/0x1111111111111111111111111111111111111111#readContract');
 await expect(btc.locator('[data-asset-id="yoBTC"]')).toContainText('≈ 5.00%');
 const wst=eth.locator('[data-asset-id="wstETH"]');await expect(wst).toContainText('≈ 2.70%');await expect(wst).toContainText('7-day average');await expect(wst.locator('td').nth(3).getByRole('link')).toHaveAttribute('href','https://lido.fi/');
 for(const id of ['tETH','wBETH','mETH','MRE7ETH','bsdETH']){await expect(eth.locator(`[data-asset-id="${id}"]`)).toContainText('Unavailable');expect(checked.has(id)).toBe(false);}
 await expect(eth.locator('[data-asset-id="rETH"]')).toContainText('Unavailable');await expect(eth.locator('[data-asset-id="rETH"] td').nth(3).getByRole('link')).toHaveAttribute('href',/basescan.org\/address\/0x/);
 await expect(section.getByRole('button',{name:'Refresh APRs',exact:true})).toBeEnabled();fail=false;await section.getByRole('button',{name:'Refresh APRs',exact:true}).click();await expect(eth.locator('[data-asset-id="rETH"]')).toContainText('≈ 2.00%');expect(wallets).toBe(0);
 await eth.getByRole('button',{name:'Intrinsic APR',exact:true}).click();await expect(eth.locator('tbody > tr').first()).toHaveAttribute('data-asset-id','weETH');await expect(eth.locator('tbody > tr').last()).toContainText('Unavailable');await expect(btc.locator('tbody > tr').first()).toHaveAttribute('data-asset-id','yoBTC');
 await section.getByLabel('Filter assets').fill('btc');await expect(eth.locator('tbody > tr')).toHaveCount(0);await expect(eth).toContainText('No matching Savings ETH assets.');await expect(btc.locator('tbody > tr').first()).toBeVisible();await section.getByLabel('Filter assets').fill('');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('Net position appears in the Portfolio group and applies the six-term USD formula using configured contracts',async({page})=>{
 const fixture=structuredClone(example);fixture.updatedAt=new Date().toISOString();
 const asset=(address:string,symbol:string,supplied:number,borrowed:number)=>({address,symbol,supplied,borrowed,priceUsd:1,collateral:true,liquidationThreshold:.8,liquidationPriceUsd:null});
 fixture.protocols=[{id:'aave-v3',name:'Aave v3',chain:'Ethereum',status:'ok',coverage:'',positions:[{id:'net-test',label:'Test market',suppliedUsd:350,debtUsd:110,healthFactor:2,risk:'lower',notes:[],assets:[asset('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','USDC',100,80),asset('0x0b2b2b2076d95dda7817e785989fe353fe955ef9','sUSDai',200,20),asset('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2','WETH',50,10)]}]}];
 fixture.wallets=[{chain:'Ethereum',status:'ok',coverage:'',pricedValueUsd:500,unpricedCount:0,tokens:[{address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',symbol:'USDC',balance:500,priceUsd:1,valueUsd:500}]}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));await page.goto('/?section=overview');
 const nav=page.getByRole('group',{name:'Portfolio',exact:true});await expect(nav.getByRole('button').nth(0)).toHaveAccessibleName('Simple view');await expect(nav.getByRole('button').nth(1)).toHaveAccessibleName('Wallet overview');await expect(nav.getByRole('button').nth(2)).toHaveAccessibleName('History');await expect(nav.getByRole('button').nth(3)).toHaveAccessibleName('Net position');
 await navigate(page, 'Net position');const section=page.getByRole('region',{name:'Net position',exact:true});await expect(section).toContainText('Check a wallet address');
 await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(section.getByLabel('Net stablecoin position',{exact:true}).locator('strong')).toHaveText('$660.00');await expect(section.getByLabel('Stablecoin leverage',{exact:true}).locator('strong')).toHaveText('$700.00');await expect(section.locator('.net-position-total small').filter({hasText:/^Stablecoin leverage =/})).toHaveCount(0);await expect(section.locator('p').nth(1)).toContainText('Stablecoin leverage =');const table=section.getByRole('table',{name:'All assets and classifications',exact:true});await expect(table.locator('tbody tr')).toHaveCount(3);await expect(table).toContainText('Savings stablecoin');await expect(table).toContainText('$500.00');await expect(table).toContainText('-$40.00');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Net position inherits Pendle base classifications and displays separate USD stablecoin leverage for the reference wallet',async({page})=>{
 const pt='0x7f47c3e6b2c00fc4eb4d5ae50d0ab0ab6888eb4d',rept='0xecfafdc7741323a945a163ed068b5a3c43483957';
 const fixture=structuredClone(example);fixture.address='0xb47c72be8a2968dec42d3b9d8c6f464224605bfd';fixture.updatedAt=new Date().toISOString();fixture.wallets=[];
 const asset=(address:string,symbol:string,supplied:number,borrowed:number)=>({address,symbol,supplied,borrowed,priceUsd:1,collateral:true,liquidationThreshold:.86,liquidationPriceUsd:null});
 fixture.protocols=[{id:'morpho',name:'Morpho',status:'ok',chain:'Ethereum',coverage:'',positions:[{id:'pt-position',label:'PT loan',suppliedUsd:350,debtUsd:80,healthFactor:2,risk:'lower',notes:[],assets:[asset(pt,'PT-USD3-17DEC2026',100,0),asset(rept,'PT-reUSD-10DEC2026',200,0),asset('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2','WETH',50,0),asset('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48','USDC',0,80)]}]}];
 fixture.protocols[0].positions[0].assets[2].collateral=false;
 fixture.protocols[0].positions[0].assets.forEach(a=>{a.supplyRate={apr:.12,note:'Fixture supply rate'};a.borrowRate={apr:.06,note:'Fixture borrow rate'};});
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));
 await page.route('**/api/pendle-safety-assets/ethereum',route=>route.fulfill({json:{chainId:1,markets:[{address:'0x4a5067c3ff1abb7449244025b0e37feaf77d8e3e',chainId:1,pt,yt:'0x5cffcc9ddef0fdcf395e2ea24ca5ed5a12032706',base:{chainId:1,address:'0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc',symbol:'USD3'}},{address:'0x13285bcbc27f92b47b4edb99d744c07b48c977c0',chainId:1,pt:rept,yt:'0xa8bd3b21291ace53927b35563fc80615919e63d7',base:{chainId:1,address:'0x5086bf358635b81d8c47c66d1c8b9e567db70c72',symbol:'reUSD'}}]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();await navigate(page, 'Net position');
 const section=page.getByRole('region',{name:'Net position',exact:true});await expect(section.getByLabel('Net stablecoin position',{exact:true}).locator('strong')).toHaveText('$170.00');await expect(section.getByLabel('Stablecoin leverage',{exact:true}).locator('strong')).toHaveText('$220.00');await expect(section.getByLabel('Net LBS position',{exact:true}).locator('strong')).toHaveText('$220.00');await expect(section.getByLabel('Monthly LBS NPL',{exact:true}).locator('strong')).toHaveText('≈ $3.10');await expect(section.getByLabel('LBS APR',{exact:true}).locator('strong')).toHaveText('≈ 16.91%');expect(await section.locator('.net-position-summary .net-position-total').evaluateAll(cards=>cards.map(c=>c.getAttribute('aria-label')))).toEqual(['Net stablecoin position','Stablecoin leverage','Net LBS position','Monthly LBS NPL','LBS APR']);
 for(const name of ['PT-reUSD-10DEC2026','PT-USD3-17DEC2026']){const row=section.getByRole('table',{name:'All assets and classifications',exact:true}).locator('tbody tr').filter({hasText:name});await expect(row).toContainText('Savings stablecoin');await expect(row).toContainText('Base token:');}
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('strategy markets load five ranked borrower cards per click, append the next batch and report Cookbook persistence',async({page})=>{
 const {strategyMarket}=await import('../tests/fixtures/strategies');const {snapshot}=await import('../tests/fixtures/cookbook');
 const id='a'.repeat(64),jobId='11111111-1111-4111-8111-111111111111',requests:any[]=[];let pending=true,failNext=true;
 await page.route('**/api/leveraged-strategies',route=>route.fulfill({json:{query:{supply:null,borrow:null},checkedAt:new Date().toISOString(),coverage:[],messages:[],markets:[strategyMarket({borrowerMarketId:id}),strategyMarket({market:'0x'+'2'.repeat(64),borrowerMarketId:'b'.repeat(64)})]}}));
 await page.route('**/api/strategy-borrowers',route=>{
  const body=route.request().postDataJSON();requests.push(body);expect(body.marketId).toBe(id);
  if(pending){pending=false;return route.fulfill({status:202,json:{status:'loading',marketId:id,jobId,progress:'Ranking on-chain debt…'}})}
  if(body.offset===5&&failNext){failNext=false;return route.fulfill({status:503,json:{error:'Temporary page connection failure'}})}
  const count=body.offset===0?5:2,entries=Array.from({length:count},(_,i)=>{const rank=body.offset+i+1,address='0x'+rank.toString(16).padStart(40,'0'),p=snapshot(.3,new Date().toISOString(),address);p.protocols[0].positions[0].id=`rank-${rank}`;p.protocols[0].positions[0].label=`Borrower loan ${rank}`;return{rank,address,account:address,borrowedAmount:String(10000-rank*100),position:p.protocols[0].positions[0],snapshot:p}});
  return route.fulfill({json:{status:'ready',marketId:id,jobId,entries,nextOffset:body.offset+count,hasMore:body.offset===0,total:7,blockNumber:'123',checkedAt:new Date().toISOString(),cookbook:{qualifying:count,synced:true}}});
 });
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');const s=page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true});await s.getByRole('button',{name:'Search',exact:true}).click();await expect(s.getByRole('button',{name:'Load 5 positions',exact:true})).toHaveCount(2);
 expect(await s.locator('.borrower-load').first().evaluate(el=>!!(el.compareDocumentPosition(el.parentElement!.querySelector('details')!)&Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
 await s.getByRole('button',{name:'Load 5 positions',exact:true}).first().click();await expect(s.getByText('Ranking on-chain debt…',{exact:true})).toBeVisible();await expect(s.locator('.strategy-borrower')).toHaveCount(5);await expect(s.getByRole('heading',{name:'Borrower loan 1',exact:true})).toBeVisible();await expect(s).toContainText('Cookbook JSON synced to GitHub.');
 await s.getByRole('button',{name:'Load 5 positions',exact:true}).first().click();await expect(s.getByRole('alert')).toHaveText('Temporary page connection failure');await expect(s.locator('.strategy-borrower')).toHaveCount(5);
 await s.getByRole('button',{name:'Load 5 positions',exact:true}).first().click();await expect(s.locator('.strategy-borrower')).toHaveCount(7);await expect(s.getByRole('button',{name:'All positions loaded',exact:true})).toBeDisabled();await expect(s.getByRole('heading',{name:'Borrower loan 7',exact:true})).toBeVisible();expect(requests.filter(r=>r.offset===5).every(r=>r.jobId===jobId)).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await page.setViewportSize({width:1440,height:1000});
 const results=s.locator('.strategy-borrower-results');await results.locator(':scope > summary').click();await expect(s.getByRole('heading',{name:'Borrower loan 7',exact:true})).toBeHidden();
 await s.getByRole('button',{name:'Search',exact:true}).click();await expect(s.locator('.strategy-borrower')).toHaveCount(0);await expect(s.getByRole('button',{name:'Load 5 positions',exact:true})).toHaveCount(2);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Monad appears in wallet lookup, native/token balances, protocol links and network selection',async({page})=>{
 const fixture=structuredClone(example);fixture.chain='Monad';fixture.protocols=[fixture.protocols.find(p=>p.id==='aave-v3')!];fixture.protocols[0].chain='Monad';fixture.protocols[0].positions[0].marketAddress='0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef';
 fixture.wallets=[{chain:'Monad',status:'ok',tokens:[{address:'native',symbol:'MON',category:'Other',balance:10,priceUsd:.04,valueUsd:.4}],pricedValueUsd:.4,unpricedCount:0,coverage:'Monad balances'}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));await page.goto('/?section=overview');await expect(page.locator('.institutional-welcome')).toContainText('Monad');await page.getByText('Advanced · Add another token',{exact:true}).click();await expect(page.getByLabel('Token network').locator('option[value="monad"]')).toHaveText('Monad');
 await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();await expect(page.getByRole('heading',{name:'Aave v3 · Monad',exact:true})).toBeVisible();await expect(page.getByRole('region',{name:'Other tokens',exact:true})).toContainText('MON');await expect(page.locator('a[href="https://monadscan.com/address/0x69a5F9AD4f96ebf0a0C792dD42a01cC5C0102fef"]').first()).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('includes verified Aave v4 USDe net-lending rewards in supply APR and NPL only while the health-factor condition holds', async ({ page }) => {
  const { v4LendingFixture } = await import('../tests/fixtures/merkl-v4-lending');
  const { campaign, p: plain } = v4LendingFixture(), p = await withRewards(plain, [listedReward(campaign, .0525)]);
  const r = { ...aprRewards(), opportunities: [] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: p }));
  await page.route('**/api/rewards/*', route => route.fulfill({ json: r }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(p.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  const protocol = page.locator('article.aave-v4');
  const supply = protocol.locator('tbody tr').first().locator('td').nth(2);
  await expect(supply.locator('.asset-rate')).toContainText('≈ 5.25%');
  await expect(supply.getByText('Merkl: +5.25%', { exact: true })).toBeVisible();
  await expect(protocol.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$1.24 / month');
  await supply.getByText('Merkl reward details', { exact: true }).click();
  await expect(supply).toContainText('It is paid separately, and it can change or end.');
  p.protocols[0].positions[0].healthFactor = 2.01;
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(supply.locator('.asset-rate')).toContainText('0.00%'); await page.getByText('Rewards not in your rates (1)', { exact: true }).click(); await expect(page.getByRole('table', { name: 'Merkl rewards not in your rates' })).toContainText('It needs a health factor of 2 or less.');
  await expect(supply.getByText('Merkl: +5.25%', { exact: true })).toHaveCount(0);
  await expect(protocol.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$44.99 / month');
});

test('Leveraged search accepts USDe Stablecoin collateral and ranks Merkl-funded USDT and frxUSD strategies', async ({page})=>{
 const {strategyMarket}=await import('../tests/fixtures/strategies');
 const usde={address:'0x4c9edd5852cd905f086c759e8383e09bff1e68b3',name:'USDe',category:'Stablecoin' as const,intrinsicApr:0};
 const markets=[strategyMarket({protocol:'Aave v4',market:'0xba1b3d55d249692b669a164024a838309b7508af',supplyAsset:usde,borrowAsset:{address:'0xdac17f958d2ee523a2206206994597c13d831ec7',name:'USDT',category:'Stablecoin'},supplyApr:.0000153,totalSupplyApr:.0525153,borrowApr:.0356,lltv:.93,merklSupplyApr:.0525,merklPrograms:[{id:'5823100896258797331',name:'Lend USDe on Aave V4',side:'supply',apr:.0525,url:'https://app.merkl.xyz/opportunities/5823100896258797331',note:'Requires health factor at or below 2.',endAt:'2026-12-10T00:00:00Z',maximumHealthFactor:2}]})];
 markets.push({...markets[0],borrowAsset:{address:'0xcacd6fd266af91b8aed52accc382b4e165586e29',name:'frxUSD',category:'Stablecoin'},borrowApr:.0423});
 await page.route('**/api/leveraged-strategies',route=>{expect(route.request().postDataJSON()).toEqual({supply:['USDe'],borrow:[]});return route.fulfill({json:{query:{supply:['USDe'],borrow:[]},checkedAt:new Date().toISOString(),coverage:[],messages:[],markets}})});
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');
 const section=page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true});
 await section.getByRole('combobox',{name:'Supply asset',exact:true}).fill('USD');
 await section.getByRole('option',{name:'USDe Stablecoin',exact:true}).click();
 await section.getByRole('button',{name:'Search',exact:true}).click();
 await expect(section.getByRole('heading',{name:'2 markets found',exact:true})).toBeVisible();
 const rows=section.locator('tbody tr');await expect(rows).toHaveCount(2);
 await expect(rows.first().locator('td').last()).toContainText('22.73%');
 await expect(rows.last().locator('td').last()).toContainText('15.81%');
 await expect(rows.first().locator('td').nth(2)).toContainText('5.25%');
 await expect(rows.first().locator('td').nth(4)).toContainText('3.56%');
});

test('Plasma USDe positions include both eligible supply incentives and net USDT0 borrowing rebates',async({page})=>{
 const {plasmaMerklFixture}=await import('../tests/fixtures/merkl-v3-plasma');
 const fixture=plasmaMerklFixture(),f={p:await withRewards(fixture.p,[listedReward(fixture.supplyDetail,.0475),listedReward(fixture.borrowDetail,.00830172048376129)],fixture.client)};
 const rewards={address:f.p.address,status:'ok',networks:[],updatedAt:new Date().toISOString(),aprStatus:'ok',opportunities:[]};
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:f.p}));await page.route('**/api/rewards/*',route=>route.fulfill({json:rewards}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(f.p.address);await page.getByRole('button',{name:'Check wallet'}).click();
 const protocol=page.locator('article.aave-v3'),rows=protocol.locator('tbody tr');
 await expect(rows.first().locator('td').nth(2).locator('.asset-rate')).toContainText('≈ 5.25%');
 await expect(rows.first().getByText('Merkl: +4.75%',{exact:true})).toBeVisible();
 await expect(rows.last().locator('td').nth(4).locator('.asset-rate')).toContainText('≈ 3.81%');
 await expect(rows.last().getByText('Merkl rebate: −0.83%',{exact:true})).toBeVisible();
 await expect(protocol.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $15.18 / month');
 f.p.protocols[0].positions[0].healthFactor=2.01;await page.getByRole('button',{name:'Refresh',exact:true}).click();
 await expect(rows.first().getByText('Merkl: +4.75%',{exact:true})).toHaveCount(0);
 await expect(rows.last().getByText('Merkl rebate: −0.83%',{exact:true})).toBeVisible();
 await expect(protocol.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ -$24.41 / month');
});

test('Morpho USDe collateral incentives increase supply income and NPL without rebating PYUSD debt',async({page})=>{
 const {morphoCollateralFixture}=await import('../tests/fixtures/merkl-morpho-collateral');const fixture=morphoCollateralFixture(),f={p:await withRewards(fixture.p,[listedReward(fixture.campaign,.0475)])};
 const rewards={address:f.p.address,status:'ok',updatedAt:new Date().toISOString(),networks:[],aprStatus:'ok',opportunities:[]};
 await page.route('**/api/portfolio/*',r=>r.fulfill({json:f.p}));await page.route('**/api/rewards/*',r=>r.fulfill({json:rewards}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(f.p.address);await page.getByRole('button',{name:'Check wallet'}).click();
 const protocol=page.locator('article.morpho'),rows=protocol.locator('tbody tr');
 await expect(rows.first().locator('td').nth(2).locator('.asset-rate')).toContainText('≈ 4.75%');
 await expect(rows.first().getByText('Merkl: +4.75%',{exact:true})).toBeVisible();
 await expect(rows.last().locator('td').nth(4).locator('.asset-rate')).toContainText('3.49%');
 await expect(rows.last().getByText(/Merkl rebate/)).toHaveCount(0);
 await expect(protocol.locator('.protocol-monthly-npl')).toHaveText('Monthly NPL: ≈ $13.41 / month');
 await expect(protocol.locator('.position-net-apr strong')).toHaveText('≈ 16.09%');
 const opportunity=page.getByRole('table',{name:'Merkl rewards in your rates'}).locator('tbody tr');
 await expect(opportunity.locator('td').nth(2)).toHaveText('Collateral');await expect(opportunity).toContainText('1 position');
});

test('Uniswap liquidity and unclaimed fees appear before Pendle and count once in wallet Net value', async ({ page }) => {
  const fixture = structuredClone(example);
  fixture.protocols = [];
  fixture.wallets = [{ chain: 'Ethereum', status: 'ok', tokens: [], pricedValueUsd: 1000, unpricedCount: 0, coverage: 'Test wallet', pendle: { status: 'ok', coverage: 'No PT held', marketCount: 0, blockNumber: '123' } }];
  const token0 = { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6, balance: 100, fees: 20, priceUsd: 1, valueUsd: 100, feesUsd: 20 };
  const token1 = { address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', symbol: 'WETH', decimals: 18, balance: 0, fees: 0, priceUsd: 2000, valueUsd: 0, feesUsd: 0 };
  fixture.uniswap = [{ network: 'ethereum', chain: 'Ethereum', version: 3, status: 'ok', blockNumber: '123', receiptTokens: [], coverage: 'Direct positions only', positions: [{ id: '5271414', tokenId: '5271414', version: 3, pool: token0.address, manager: token1.address, liquidity: '100000', tokens: [token0, token1], liquidityUsd: 100, feesUsd: 20, netValueUsd: 120, feeTier: 3000, inRange: false, url: 'https://app.uniswap.org/positions/v3/ethereum/5271414', notes: [] }] }];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const section = page.getByRole('region', { name: 'Liquidity pools', exact: true });
  await expect(section).toBeVisible();
  await expect(section.getByRole('link', { name: '#5271414' })).toHaveAttribute('href', 'https://app.uniswap.org/positions/v3/ethereum/5271414');
  await expect(section.getByRole('columnheader', { name: 'Unclaimed fees and rewards' })).toBeVisible();
  await expect(section).toContainText('Unclaimed fees: $20.00');
  await expect(page.locator('.summary.primary strong')).toHaveText('$1,120.00');
  await expect(page.getByRole('region', { name: 'Total supplied', exact: true }).locator('strong')).toHaveText('Unavailable');
  expect(await page.evaluate(() => !!(document.querySelector('.pools-section')!.compareDocumentPosition(document.querySelector('.pendle-section')!) & Node.DOCUMENT_POSITION_FOLLOWING))).toBe(true);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('a pool shows its result against holding with fees, impermanent loss and rewards under it, and Locked where the hook refuses', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = []; fixture.wallets = [];
  const token = { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', symbol: 'USDC', decimals: 6, balance: 100, fees: 20, priceUsd: 1, valueUsd: 100, feesUsd: 20 };
  const base = { pool: token.address, liquidity: '100', tokens: [token], liquidityUsd: 100, feesUsd: 20, netValueUsd: 120, feeTier: 3000, inRange: true, url: 'https://app.uniswap.org/', notes: [] }, days = { days: 30.001, startBlock: '1', endBlock: '2' };
  fixture.uniswap = [
    { network: 'ethereum', chain: 'Ethereum', version: 3, status: 'ok', blockNumber: '123', receiptTokens: [], coverage: 'Direct holdings', positions: [{ ...base, id: '3', tokenId: '3', version: 3, manager: token.address, profit: { ...days, averageUsd: 1000, resultUsd: 8, feesUsd: 12, impermanentLossUsd: -4 } }] },
    { network: 'ethereum', chain: 'Ethereum', version: 4, status: 'ok', blockNumber: '123', receiptTokens: [], coverage: 'Direct holdings', positions: [{ ...base, id: '4', tokenId: '4', version: 4, manager: token.address, hooks: '0x0000000000000000000000000000000000000200', locked: true, exit: { outcome: 'refused', by: 'hook' }, profitNote: 'The pool or its price range is too new for a reading.', notes: ['Locked: a simulated withdrawal was refused by this pool’s hook.'] }] },
  ];
  fixture.liquidity = [{ network: 'base', chain: 'Base', exchange: 'curve', name: 'Curve', status: 'ok', blockNumber: '5', receiptTokens: [], coverage: 'Curve pools', positions: [{ ...base, id: 'c', name: 'crvUSD/USDC', stakedIn: 'the Curve gauge', feesInside: true, feeTier: null, inRange: null, feesUsd: 0, netValueUsd: 103, rewards: [{ address: token.address, symbol: 'CRV', amount: 6, priceUsd: 0.5, valueUsd: 3 }], rewardsUsd: 3, tokens: [{ ...token, fees: 0, feesUsd: 0 }], profit: { ...days, days: 7, averageUsd: 100, resultUsd: -1, feesUsd: 0.5, impermanentLossUsd: -1.5, coinYieldUsd: 0.25, rewardsUsd: 2 } }] }];
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: fixture }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const region = page.getByRole('region', { name: 'Liquidity pools', exact: true }), card = (name: string) => region.locator(`article[data-exchange="${name}"]`), cell = (name: string) => card(name).locator('.pool-holding');
  await expect(card('Uniswap v3').locator('thead th').nth(4)).toHaveText('Net value (USD)'); await expect(card('Uniswap v3').locator('thead th').nth(5)).toHaveText('Against holding');
  await expect(cell('Uniswap v3').locator('strong')).toHaveText('+9.73% a year'); await expect(cell('Uniswap v3')).toContainText('+$8.00 in 30 days'); await expect(cell('Uniswap v3')).toContainText('Trading fees: +$12.00'); await expect(cell('Uniswap v3')).toContainText('Impermanent loss: −$4.00');
  await expect(cell('Uniswap v4')).toContainText('Not known'); await expect(cell('Uniswap v4')).toContainText('too new'); await expect(card('Uniswap v4').getByText('Locked', { exact: true })).toBeVisible();
  await card('Uniswap v4').getByText('Position details', { exact: true }).click(); await expect(card('Uniswap v4')).toContainText('The hook runs when you leave and can refuse it.');
  await expect(cell('Curve')).toContainText('+$1.00 in 7 days'); await expect(cell('Curve')).toContainText('Rewards: +$2.00'); await expect(cell('Curve')).toContainText('own growth: +$0.25, which a holder gets too'); await expect(card('Curve')).toContainText('Staked in the Curve gauge'); await expect(card('Curve')).toContainText('Fees stay in the pool balance');
  await expect(page.locator('.summary.primary strong')).toHaveText('$343.00');
  await page.setViewportSize({ width: 390, height: 844 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('Uniswap v4 failures stay visible instead of hiding under other checks', async ({ page }) => {
  const fixture=structuredClone(example);
  fixture.uniswap=[{network:'ethereum',chain:'Ethereum',version:4,status:'error',positions:[],receiptTokens:[],blockNumber:'123',coverage:'Direct holdings',message:'The NFT ownership index did not reconcile with the on-chain wallet balance. Additional v4 positions may be missing.'},{network:'base',chain:'Base',version:4,status:'ok',positions:[],receiptTokens:[],blockNumber:'456',coverage:'Direct holdings'}];
  await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));
  await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet'}).click();
  const section=page.getByRole('region',{name:'Liquidity pools',exact:true});
  await expect(section.getByText('Uniswap v4 · Ethereum: positions could not be checked',{exact:true})).toBeVisible();
  await expect(section.locator('.pool-failed-check')).toContainText('NFT ownership index did not reconcile');
  await expect(section.locator('.pool-failed-check')).toContainText('excluded from Net value');
  await expect(section.getByText('Other pool checks (1)',{exact:true})).toBeVisible();
  await expect(section.locator('.pool-inactive')).not.toContainText('Ethereum');
});

test('Sky savings appear as deposits with income and receipt value counted once', async ({page}) => {
  const fixture = structuredClone(example);
  const usds = '0xdc035d45d973e3ec169d2276ddab16f1e407384f', susds = '0xa3931d71877c0e7a3148cb7eb4463524fec27fbd';
  fixture.protocols = [{id:'sky',name:'Sky',chain:'Ethereum',status:'ok',coverage:'Sky Savings and USDS rewards · Ethereum',balanceDiscoveryComplete:true,positions:[{id:`sky-${susds}`,label:'Sky Savings · sUSDS',marketAddress:susds,receiptTokens:[susds],depositOnly:true,suppliedUsd:200,debtUsd:0,healthFactor:null,risk:'no-debt',assets:[{address:usds,symbol:'USDS',supplied:200,borrowed:0,priceUsd:1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:{apr:.0375,note:'Current Sky SSR, annualized without compounding.'}}],notes:['Sky receipt shares are excluded from wallet totals.']}]}];
  fixture.wallets=[{chain:'Ethereum',status:'ok',pricedValueUsd:50,unpricedCount:0,coverage:'Wallet tokens',tokens:[{address:usds,symbol:'USDS',balance:50,priceUsd:1,valueUsd:50},{address:susds,symbol:'sUSDS',balance:175,priceUsd:null,valueUsd:null,excludedReason:'Receipt shares represented in Sky.'}]}];
  await page.route('**/api/portfolio/*',r=>r.fulfill({json:fixture}));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet'}).click();
  const card=page.locator('article.sky');await expect(card.getByRole('heading',{name:'Sky · Ethereum'})).toBeVisible();
  await expect(card.getByText('Checked',{exact:true})).toBeVisible();await expect(card.getByRole('cell',{name:/3.75%/})).toBeVisible();
  await expect(card.locator('a[href="https://app.sky.money/earn"]').first()).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$250.00');
  await expect(page.getByRole('region',{name:'Monthly net income (NPL)'})).toContainText('≈ $0.63');
  await expect(page.getByRole('region',{name:'Networks breakdown'})).toContainText('$250.00');
  await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('displays Pendle LP reserves and claimable rewards only in Pendle liquidity pools, sorted by value and counted once in Wallet Net value',async({page})=>{
 const fixture=structuredClone(example);fixture.address='0xB47c72BE8a2968Dec42D3b9d8c6f464224605bFD';fixture.chain='Monad';fixture.protocols=[];fixture.uniswap=[];
 const lp=(n:number,symbol:string,value:number)=>({address:`0x${String(n).repeat(40)}`,symbol:`LP ${symbol}`,balance:1,priceUsd:value,valueUsd:value,category:'Other' as const,pendleLp:{marketAddress:`0x${String(n).repeat(40)}`,syAddress:'0x4444444444444444444444444444444444444444',blockNumber:'128775528',expiry:1799884800,matured:false,syBalance:50,assets:[{address:'0x5555555555555555555555555555555555555555',symbol,balance:50,valueUsd:60},{address:'0x6666666666666666666666666666666666666666',symbol:`PT-${symbol}-14JAN2027`,balance:25,valueUsd:value-61}],rewards:[{address:'0x5e49e1f85813f2b65858860a3fa231b4186f2e0e',symbol:'PENDLE',balance:2,valueUsd:1}],capitalValueUsd:value-1,rewardsValueUsd:1,valueComplete:true,notes:['Verified native market LP shares and simulated claimable rewards.']}});
 fixture.wallets=[{chain:'Monad',status:'ok',coverage:'',pricedValueUsd:650,unpricedCount:0,interestDiscoveryComplete:true,tokens:[lp(1,'USDat',100),lp(2,'reUSD',300),lp(3,'sUSDat',250)],pendle:{status:'ok',coverage:'Native LP and PT/YT holdings included once.',marketCount:16,blockNumber:'128775528',balanceDiscoveryComplete:true,lpBalanceDiscoveryComplete:true}}];
 await page.route('**/api/portfolio/*',r=>r.fulfill({json:fixture}));await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 const card=page.locator('.pendle-lp');await expect(card.getByRole('heading',{name:'Pendle liquidity pools · Monad',exact:true})).toBeVisible();await expect(card.locator('tbody tr')).toHaveCount(3);
 await expect(card.locator('tbody tr').first()).toContainText('reUSD');await expect(card.locator('tbody tr').nth(1)).toContainText('sUSDat');await expect(card.locator('tbody tr').last()).toContainText('USDat');
 await expect(card.locator('tbody tr').first()).toContainText('2 PENDLE');await expect(card.locator('.protocol-net-value')).toContainText('$650.00');await expect(page.locator('.summary.primary strong')).toHaveText('$650.00');
 const walletSection=page.getByRole('region',{name:'Wallet tokens',exact:true});await expect(walletSection.locator('tbody tr').filter({hasText:/^LP /})).toHaveCount(0);await expect(walletSection.locator('tbody',{hasText:'LP '})).toHaveCount(0);await expect(walletSection.getByRole('region',{name:'Other tokens',exact:true})).toContainText('$0.00');
 await expect(card.getByRole('link',{name:'Manage liquidity / claim',exact:false}).first()).toHaveAttribute('href',/\/pool\?chain=monad$/);await card.locator('details summary').first().click();await expect(card).toContainText('Verified native market LP shares');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await card.screenshot({path:'/tmp/pendle-lp-mobile.png'});
});

test('Market discovery links every Morpho vault to its own transaction page without linking direct Blue deposits or other protocols',async({page})=>{
 const vaults=[{network:'ethereum',market:'0x1111111111111111111111111111111111111111',protocol:'Morpho',label:'Vault V1 · Public depositor vault'},{network:'base',market:'0x2222222222222222222222222222222222222222',protocol:'Morpho',label:'Vault V2 · Public depositor vault'},{network:'ethereum',market:`0x${'3'.repeat(64)}`,protocol:'Morpho',label:'Blue lending market'},{network:'base',market:'0x4444444444444444444444444444444444444444',protocol:'Euler',label:'Euler vault'}];
 await page.route('**/api/market-discovery',r=>r.fulfill({json:{query:{supply:null,borrow:null},checkedAt:new Date().toISOString(),messages:[],coverage:[],markets:vaults.map(v=>({...v,targetId:'deposits',supplyApr:.05,borrowApr:null,lltv:null,block:'123',url:'https://app.morpho.org/',note:'Verified deposit',supplyAsset:{address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',name:'USDC',category:'Stablecoin'},borrowAsset:null,totalSupplyApr:.05,liquidityUsd:1000}))}}));
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');const section=page.getByRole('region',{name:'Market discovery',exact:true});await section.getByRole('button',{name:'Search',exact:true}).click();await expect(section.getByRole('heading',{name:'4 markets found',exact:true})).toBeVisible();
 const links=section.getByRole('link',{name:'Deposit / Withdraw',exact:true});await expect(links).toHaveCount(2);
 await expect(links.nth(0)).toHaveAttribute('href',/page=morpho-vault&network=ethereum&vault=0x1111111111111111111111111111111111111111$/);
 await expect(links.nth(1)).toHaveAttribute('href',/page=morpho-vault&network=base&vault=0x2222222222222222222222222222222222222222$/);
 await expect(links.nth(0)).toHaveAttribute('target','_blank');
 // The button stays inside its own column on every screen width.
 for(const width of [1440,1024,390]){await page.setViewportSize({width,height:900});expect(await links.first().evaluate(link=>link.getBoundingClientRect().right<=link.closest('td')!.getBoundingClientRect().right)).toBe(true);}
});

test('shows what the last 30 days paid beside today’s APR, for a loan and for the wallet', async ({ page }) => {
  const asset = { address: '0x2222222222222222222222222222222222222222', symbol: 'WETH', supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null };
  const position = { id: 'aave-v3-main', label: 'Main market', suppliedUsd: 1000, debtUsd: 900, healthFactor: 1.05, risk: 'lower' as const, notes: [], assets: [
    { ...asset, address: '0x1111111111111111111111111111111111111111', symbol: 'weETH', supplied: 1000, collateral: true, supplyRate: { apr: 0, note: '' }, supplyRate30d: 0, intrinsicSupplyRate: { apr: .03, note: '', source: { chain: 'Ethereum' as const, oracle: '' } } }, { ...asset, borrowed: 900, borrowRate: { apr: .02, note: '' }, borrowRate30d: .025 }] };
  const unknown = { ...position, id: 'aave-v3-other', label: 'Other market', assets: [position.assets[0]!, { ...position.assets[1]!, borrowRate30d: null }] };
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', status: 'ok', coverage: '', positions: [position, unknown] }] } }));
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const card = (label: string) => page.locator('.position').filter({ hasText: label }).locator('.position-net-apr');
  await expect(card('Main market').locator('strong')).toHaveText('≈ 12.00%'); await expect(card('Main market').locator('.month-apr')).toHaveText('Last 30 days: ≈ 7.50%'); await expect(card('Other market').locator('.month-apr')).toHaveText('Last 30 days: Not known');
  await expect(page.locator('.portfolio-apr strong')).toHaveText('≈ 12.00%'); await expect(page.locator('.portfolio-apr .month-apr')).toHaveText('Last 30 days: ≈ 7.50%, for 50% of net value');
});
test('Pendle PT strategy selector uses registry identities, excludes expired tokens and displays Implied APY as intrinsic APR',async({page})=>{
 const {pendlePtStrategyAssets}=await import('../src/pendle-strategy-assets');const {strategyMarket}=await import('../tests/fixtures/strategies');
 const address='0x1111111111111111111111111111111111111111',assets=pendlePtStrategyAssets({markets:[{chainId:1,pt:{address,symbol:'PT-TEST'},expiry:'2031-01-01T00:00:00.000Z'},{chainId:8453,pt:{address,symbol:'PT-TEST'},expiry:'2031-01-01T00:00:00.000Z'},{chainId:1,pt:{address:'0x2222222222222222222222222222222222222222',symbol:'PT-EXPIRED'},expiry:'2020-01-01T00:00:00.000Z'}],pairs:[]});
 const choice=assets.find(a=>a.network==='ethereum'&&a.symbol==='PT-TEST')!,requests:any[]=[];
 await page.route('**/api/leveraged-strategies/assets',r=>r.fulfill({json:{assets,checkedAt:new Date().toISOString()}}));
 await page.route('**/api/leveraged-strategies',r=>{const query=r.request().postDataJSON();requests.push(query);return r.fulfill({json:{query,checkedAt:new Date().toISOString(),coverage:[],messages:[],markets:[strategyMarket({supplyAsset:{address,name:'PT-TEST',category:'Other',intrinsicApr:.1,pendlePt:{id:choice.id,chainId:1,expiry:choice.expiry}},supplyApr:.01,totalSupplyApr:.11})]}});});
 await page.goto('/?section=overview');await navigate(page, 'Market discovery');const section=page.getByRole('region',{name:'Leveraged borrowing strategy search',exact:true}),input=section.getByRole('combobox',{name:'Supply asset',exact:true});
 await input.fill('PT-');await expect(section.getByRole('option').filter({hasText:'PT-TEST'})).toHaveCount(2);await expect(section.getByRole('option').filter({hasText:'PT-EXPIRED'})).toHaveCount(0);
 await section.getByRole('option').filter({hasText:choice.label}).click();await expect(input).toHaveValue('');await expect(section.getByRole('list',{name:'Supply asset chosen assets',exact:true}).getByRole('listitem')).toHaveText([`${choice.label}×`]);
 const borrow=section.getByRole('combobox',{name:'Borrow asset',exact:true});await borrow.fill('USDC');await section.getByRole('option',{name:'USDC Stablecoin',exact:true}).click();await section.getByRole('button',{name:'Search',exact:true}).click();
 await expect(section.locator('tbody tr')).toHaveCount(1);expect(requests[0]).toEqual({supply:[choice.id],borrow:['USDC']});await expect(section.locator('tbody tr')).toContainText('Pendle PT growth: 10.00%');
});

test('collapses only checked empty Merkl networks and keeps small rewards and incomplete checks visible',async({page})=>{
 const result={address:example.address,updatedAt:new Date().toISOString(),status:'partial',networks:[
  {chain:'Ethereum',status:'ok',rewards:[],unclaimedUsd:0,pendingUsd:0},
  {chain:'Base',status:'ok',rewards:[{address:'0x2222222222222222222222222222222222222222',symbol:'ZERO',decimals:18,unclaimed:0,pending:0,unclaimedRaw:'0',pendingRaw:'0',priceUsd:1,unclaimedUsd:0,pendingUsd:0}],unclaimedUsd:0,pendingUsd:0},
  {chain:'Plasma',status:'ok',rewards:[{address:'0x3333333333333333333333333333333333333333',symbol:'TINY',decimals:18,unclaimed:1e-18,pending:0,unclaimedRaw:'1',pendingRaw:'0',priceUsd:1,unclaimedUsd:1e-18,pendingUsd:0}],unclaimedUsd:1e-18,pendingUsd:0},
  {chain:'Arbitrum',status:'partial',rewards:[],unclaimedUsd:null,pendingUsd:null,message:'Balances are incomplete.'},
  {chain:'Monad',status:'error',rewards:[],unclaimedUsd:null,pendingUsd:null,message:'Reward lookup unavailable.'},
 ]};
 await page.route('**/api/portfolio/*',r=>r.fulfill({json:example}));await page.route('**/api/rewards/*',r=>r.fulfill({json:result}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(example.address);await page.getByRole('button',{name:'Check wallet'}).click();
 const section=page.getByRole('region',{name:'Merkl rewards',exact:true});
 await expect(section.locator('[data-chain="Ethereum"]')).toBeHidden();await expect(section.locator('[data-chain="Base"]')).toBeHidden();
 for(const chain of ['Plasma','Arbitrum','Monad'])await expect(section.locator(`[data-chain="${chain}"]`)).toBeVisible();
 const summary=section.locator('.merkl-empty-networks > summary');await expect(summary).toHaveText('Checked networks with no rewards (2)');await summary.click();
 await expect(section.locator('[data-chain="Ethereum"]')).toBeVisible();await expect(section.locator('[data-chain="Base"]')).toBeVisible();await summary.click();await expect(section.locator('[data-chain="Base"]')).toBeHidden();
});

test('Ethena locked sENA is displayed as ENA farming and counted once in wallet and network Net value',async({page})=>{
 const fixture=structuredClone(example),ena='0x57e114b691db790c35207b2e685d4a43181e6061',sena='0x8be3460a480c80728a8c4d7a5d5303c85ba7b3b9',locker='0x8707f238936c12c309bfc2b9959c35828acfc512';
 fixture.address='0x523b27014b865c4d8f3dac9c6e3b1bad13d22b87';
 fixture.protocols=[{id:'ethena',name:'Ethena',chain:'Ethereum',status:'ok',balanceDiscoveryComplete:true,coverage:'Ethereum ENA/USDe staking and canonical locks',positions:[{id:'ethena-locked-sena',label:'ENA farming · locked sENA',marketAddress:locker,depositOnly:true,suppliedUsd:574399.89497,debtUsd:0,healthFactor:null,risk:'no-debt',assets:[{address:ena,symbol:'ENA',supplied:5743998.9497,borrowed:0,priceUsd:.1,collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,supplyRate:{apr:0,note:'No active sENA reward vesting at this block.'}}],notes:['Locked sENA shares are converted to underlying ENA once.']}]}];
 fixture.wallets=[{chain:'Ethereum',status:'ok',pricedValueUsd:1,unpricedCount:0,interestDiscoveryComplete:true,coverage:'Wallet-held tokens only; receipt values belong to Ethena.',tokens:[{address:ena,symbol:'ENA',balance:10,priceUsd:.1,valueUsd:1},{address:sena,symbol:'sENA',balance:1,priceUsd:null,valueUsd:null,excludedReason:'Ethena receipt shares represented in the protocol.'}]}];
 await page.route('**/api/portfolio/*',r=>r.fulfill({json:fixture}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet'}).click();
 const card=page.locator('article.ethena');await expect(card.getByRole('heading',{name:'Ethena · Ethereum'})).toBeVisible();
 await expect(card.getByRole('heading',{name:'ENA farming · locked sENA'})).toBeVisible();
 await expect(card.getByText('Checked',{exact:true})).toBeVisible();await expect(card.locator('tbody tr').first()).toContainText('5,744,000');
 await expect(card.locator('a[href="https://app.ethena.fi/overview"]').first()).toBeVisible();
 await expect(page.locator('.summary.primary strong')).toHaveText('$574,400.89');
 await expect(page.getByRole('region',{name:'Networks breakdown'})).toContainText('$574,400.89');
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});

test('Base Aave v4 SPCXc collateral and USDC debt appear with native health and net value',async({page})=>{
 const {baseV4Protocol}=await import('../tests/fixtures/aave-v4-base');
 const fixture=structuredClone(example);fixture.address='0x523b27014b865c4d8f3dac9c6e3b1bad13d22b87';fixture.protocols=[baseV4Protocol];fixture.wallets=[];
 fixture.networks=[{chain:'Base',status:'ok',blockNumber:'68976895',updatedAt:new Date().toISOString()}];
 await page.route('**/api/portfolio/*',r=>r.fulfill({json:fixture}));await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 const card=page.locator('article.aave-v4[data-chain="Base"]');await expect(card.getByRole('heading',{name:'Aave v4 · Base',exact:true})).toBeVisible();
 await expect(card).toContainText('Aave v4 · MAG7');await expect(card.locator('tbody')).toContainText('SPCXc');await expect(card.locator('tbody')).toContainText('2,000');await expect(card.locator('tbody')).toContainText('100,893');
 await expect(card).toContainText('1.5063');await expect(card.locator('a[href="https://basescan.org/address/0x17905Db0e4A3514467539956c084180616AE7B8D"]').first()).toBeVisible();
 await expect(page.locator('.summary.primary strong')).toHaveText('$175,392.44');await expect(page.getByRole('region',{name:'Networks breakdown'})).toContainText('Base');await expect(page.getByRole('region',{name:'Networks breakdown'})).toContainText('$175,392.44');
 await card.screenshot({path:'/tmp/aave-v4-base-desktop.png'});await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);await card.screenshot({path:'/tmp/aave-v4-base-mobile.png'});
});

test('Cookbook collapses supply and borrow pairs with descending APR and expands on mobile', async ({ page }) => {
  const { emptyCookbook, updateCookbook } = await import('../src/cookbook');
  const { snapshot } = await import('../tests/fixtures/cookbook');
  const pt = '0x7f47c3e6b2c00fc4eb4d5ae50d0ab0ab6888eb4d', usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  await page.route('**/api/safety-grades', route => route.fulfill({ json: { schemaVersion: 1, publicationStatus: 'current', asOfSec: Math.floor(Date.now()/1000), methodologyVersion: '10.58', grades: [{ id: 'usd3-3jane', grade: 'F', score: 20, ratingStatus: 'rated' }, { id: 'usdc-circle', grade: 'A+', score: 90, ratingStatus: 'rated' }] } }));
  await page.route('**/api/pendle-safety-assets/ethereum', route => route.fulfill({ json: { chainId: 1, markets: [{ address: '0x4a5067c3ff1abb7449244025b0e37feaf77d8e3e', chainId: 1, pt, yt: '0x5cffcc9ddef0fdcf395e2ea24ca5ed5a12032706', base: { address: '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', chainId: 1, symbol: 'USD3' } }] } }));
  let saved = emptyCookbook();
  for (const [index, apr] of [.2, .4, .3].entries()) {
    const fixture = snapshot(apr, '2026-11-20T10:00:00.000Z', `0x${String(index + 1).repeat(40)}`);
    fixture.protocols[0].positions[0].assets[0].symbol = index === 2 ? 'sUSD' : 'PT-USD3-17DEC2026';
    fixture.protocols[0].positions[0].assets[0].address = index === 2 ? '0x7777777777777777777777777777777777777777' : pt;
    fixture.protocols[0].positions[0].assets[1].address = usdc;
    saved = updateCookbook(saved, fixture);
  }
  await page.route('**/api/cookbook', route => route.fulfill({ json: { data: saved, persistence: { mode: 'local', synced: false } } }));
  await page.goto('/?section=overview'); await navigate(page, 'Cookbook');
  const groups = page.locator('.cookbook-position-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.locator('.cookbook-group-name')).toHaveText(['PT-USD3-17DEC2026 (F) / USDC (A+)', 'sUSD / USDC (A+)']);
  await expect(groups.first().locator(':scope > summary')).toContainText('2 positions · Highest APR 40.00%');
  const headerGrades = groups.first().locator(':scope > summary .asset-safety-inline');
  await expect(headerGrades).toHaveText(['(F)', '(A+)']);
  await expect(headerGrades.first()).toHaveAttribute('title', /inherited from USD3/);
  await expect(headerGrades.last()).toHaveAttribute('title', /90\/100/);
  await expect(groups.first().locator('.cookbook-entry').first()).toBeHidden();
  await groups.first().locator(':scope > summary').focus(); await page.keyboard.press('Enter');
  await expect(groups.first().locator('.cookbook-entry').first()).toBeVisible();
  await expect(groups.first().locator('.cookbook-apr')).toHaveText(['40.00% APR', '20.00% APR']);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(groups.first().locator('.cookbook-entry').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: '/tmp/cookbook-pair-groups-mobile.png', fullPage: true });
  await groups.first().locator(':scope > summary').click();
  await expect(groups.first().locator('.cookbook-entry').first()).toBeHidden();
});

test('HyperEVM holdings enter wallet and network totals and HyperEVM can be selected for added tokens',async({page})=>{
 const fixture=structuredClone(example);
 fixture.chain='Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM';
 const p=fixture.protocols[0].positions[0];p.label='HyperEVM collateral loan';p.suppliedUsd=1000;p.debtUsd=400;p.healthFactor=1.5;p.risk='lower';
 p.assets=[{...p.assets[0],address:'0x5555555555555555555555555555555555555555',symbol:'WHYPE',supplied:25,borrowed:0,priceUsd:40},{...p.assets[1],address:'0xb88339CB7199b77E23DB6E890353E22632Ba630f',symbol:'USDC',supplied:0,borrowed:400,priceUsd:1}];
 fixture.protocols=[{...fixture.protocols[0],id:'morpho',name:'Morpho',chain:'HyperEVM',positions:[p]}];
 fixture.networks=[{chain:'HyperEVM',blockNumber:'53817821',updatedAt:fixture.updatedAt,status:'ok'}];
 fixture.wallets=[{chain:'HyperEVM',status:'ok',tokens:[{address:'native',symbol:'HYPE',balance:1,priceUsd:40,valueUsd:40,category:'Other'},{address:'0xb88339cb7199b77e23db6e890353e22632ba630f',symbol:'USDC',balance:5,priceUsd:1,valueUsd:5,category:'Stablecoin'}],pricedValueUsd:45,unpricedCount:0,coverage:'Native HyperEVM fixture'}];
 const requests:string[]=[];await page.route('**/api/portfolio/*',route=>{requests.push(route.request().url());return route.fulfill({json:fixture});});
 await page.route('**/api/recommendations',route=>route.fulfill({json:{alternatives:[],coverage:[]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary strong')).toHaveText('$645.00');
 const breakdown=page.getByRole('region',{name:'Networks breakdown'});await expect(breakdown).toContainText('HyperEVM');await expect(breakdown).toContainText('$645.00');
 await expect(page.getByRole('heading',{name:'HyperEVM collateral loan',exact:true})).toBeVisible();
 await page.locator('.custom-tokens > summary').click();await page.getByLabel(/Token network/).selectOption('hyperevm');
 await page.getByLabel('Token contract address',{exact:true}).fill('0xb88339CB7199b77E23DB6E890353E22632Ba630f');await page.getByRole('button',{name:'Add token',exact:true}).click();
 await expect.poll(()=>requests.some(url=>new URL(url).searchParams.get('tokens')?.toLowerCase().includes('hyperevm:0xb88339cb7199b77e23db6e890353e22632ba630f'))).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Robinhood Chain stock tokens enter wallet and network totals and name their price source',async({page})=>{
 const fixture=structuredClone(example),sndk='0xb90a19ff0af67f7779aff50a882a9cff42446400',cost='0x4ea005168d7f09a7a0ba9d1def21a479950e44c2';
 const source=(kind:'chainlink'|'robinhood',address:string)=>({kind,network:'robinhood' as const,address,description:'SNDK',blockNumber:'144665242',updatedAt:fixture.updatedAt,status:'ok' as const});
 const p=fixture.protocols[0].positions[0];p.label='Stock collateral loan';p.suppliedUsd=6800;p.debtUsd=2000;p.healthFactor=2.6;p.risk='lower';
 p.assets=[{...p.assets[0],address:sndk,symbol:'SNDK',supplied:10,borrowed:0,priceUsd:680,usdPriceSource:source('chainlink',sndk)},{...p.assets[1],address:'0x5fc5360d0400a0fd4f2af552add042d716f1d168',symbol:'USDG',supplied:0,borrowed:2000,priceUsd:1}];
 fixture.chain='Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain';
 fixture.protocols=[{...fixture.protocols[0],id:'morpho',name:'Morpho',chain:'Robinhood Chain',positions:[p]}];
 fixture.networks=[{chain:'Robinhood Chain',blockNumber:'144665242',updatedAt:fixture.updatedAt,status:'ok'}];
 fixture.wallets=[{chain:'Robinhood Chain',status:'ok',tokens:[{address:cost,symbol:'COST',balance:2,priceUsd:1072,valueUsd:2144,category:'Other',usdPriceSource:source('robinhood',cost)}],pricedValueUsd:2144,unpricedCount:0,coverage:'Robinhood Chain fixture'}];
 const requests:string[]=[];await page.route('**/api/portfolio/*',route=>{requests.push(route.request().url());return route.fulfill({json:fixture});});
 await page.route('**/api/recommendations',route=>route.fulfill({json:{alternatives:[],coverage:[]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary strong')).toHaveText('$6,944.00');
 const breakdown=page.getByRole('region',{name:'Networks breakdown'});await expect(breakdown).toContainText('Robinhood Chain');await expect(breakdown).toContainText('$6,944.00');
 await expect(page.getByRole('heading',{name:'Stock collateral loan',exact:true})).toBeVisible();
 await expect(page.locator('.usd-price-source a',{hasText:'Robinhood stock price'}).first()).toHaveAttribute('href',`https://robinhoodchain.blockscout.com/address/${cost}`);
 await page.locator('.custom-tokens > summary').click();await page.getByLabel(/Token network/).selectOption('robinhood');
 await page.getByLabel('Token contract address',{exact:true}).fill(sndk);await page.getByRole('button',{name:'Add token',exact:true}).click();
 await expect.poll(()=>requests.some(url=>new URL(url).searchParams.get('tokens')?.toLowerCase().includes(`robinhood:${sndk}`))).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Polygon holdings enter wallet and network totals and Polygon can be selected for added tokens',async({page})=>{
 const fixture=structuredClone(example);
 fixture.chain='Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain + Polygon';
 const p=fixture.protocols[0].positions[0];p.label='Polygon collateral loan';p.suppliedUsd=1000;p.debtUsd=400;p.healthFactor=1.5;p.risk='lower';
 p.assets=[{...p.assets[0],address:'0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270',symbol:'WPOL',supplied:50,borrowed:0,priceUsd:20},{...p.assets[1],address:'0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359',symbol:'USDC',supplied:0,borrowed:400,priceUsd:1}];
 fixture.protocols=[{...fixture.protocols[0],chain:'Polygon',positions:[p]}];
 fixture.networks=[{chain:'Polygon',blockNumber:'99534772',updatedAt:fixture.updatedAt,status:'ok'}];
 fixture.wallets=[{chain:'Polygon',status:'ok',tokens:[{address:'native',symbol:'POL',balance:2,priceUsd:20,valueUsd:40,category:'Other'},{address:'0x3c499c542cef5e3811e1192ce70d8cc03d5c3359',symbol:'USDC',balance:5,priceUsd:1,valueUsd:5,category:'Stablecoin'}],pricedValueUsd:45,unpricedCount:0,coverage:'Native Polygon fixture'}];
 const requests:string[]=[];await page.route('**/api/portfolio/*',route=>{requests.push(route.request().url());return route.fulfill({json:fixture});});
 await page.route('**/api/recommendations',route=>route.fulfill({json:{alternatives:[],coverage:[]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary strong')).toHaveText('$645.00');
 const breakdown=page.getByRole('region',{name:'Networks breakdown'});await expect(breakdown).toContainText('Polygon');await expect(breakdown).toContainText('$645.00');
 await expect(page.getByRole('heading',{name:'Polygon collateral loan',exact:true})).toBeVisible();
 await page.locator('.custom-tokens > summary').click();await page.getByLabel(/Token network/).selectOption('polygon');
 await page.getByLabel('Token contract address',{exact:true}).fill('0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359');await page.getByRole('button',{name:'Add token',exact:true}).click();
 await expect.poll(()=>requests.some(url=>new URL(url).searchParams.get('tokens')?.toLowerCase().includes('polygon:0x3c499c542cef5e3811e1192ce70d8cc03d5c3359'))).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Optimism holdings enter wallet and network totals and Optimism can be selected for added tokens',async({page})=>{
 const fixture=structuredClone(example);
 fixture.chain='Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain + Polygon + Optimism';
 const p=fixture.protocols[0].positions[0];p.label='Optimism collateral loan';p.suppliedUsd=1000;p.debtUsd=400;p.healthFactor=1.5;p.risk='lower';
 p.assets=[{...p.assets[0],address:'0x4200000000000000000000000000000000000006',symbol:'WETH',supplied:50,borrowed:0,priceUsd:20},{...p.assets[1],address:'0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85',symbol:'USDC',supplied:0,borrowed:400,priceUsd:1}];
 fixture.protocols=[{...fixture.protocols[0],chain:'Optimism',positions:[p]}];
 fixture.networks=[{chain:'Optimism',blockNumber:'161218862',updatedAt:fixture.updatedAt,status:'ok'}];
 fixture.wallets=[{chain:'Optimism',status:'ok',tokens:[{address:'native',symbol:'ETH',balance:2,priceUsd:20,valueUsd:40,category:'Other'},{address:'0x0b2c639c533813f4aa9d7837caf62653d097ff85',symbol:'USDC',balance:5,priceUsd:1,valueUsd:5,category:'Stablecoin'}],pricedValueUsd:45,unpricedCount:0,coverage:'Native Optimism fixture'}];
 const requests:string[]=[];await page.route('**/api/portfolio/*',route=>{requests.push(route.request().url());return route.fulfill({json:fixture});});
 await page.route('**/api/recommendations',route=>route.fulfill({json:{alternatives:[],coverage:[]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary strong')).toHaveText('$645.00');
 const breakdown=page.getByRole('region',{name:'Networks breakdown'});await expect(breakdown).toContainText('Optimism');await expect(breakdown).toContainText('$645.00');
 await expect(page.getByRole('heading',{name:'Optimism collateral loan',exact:true})).toBeVisible();
 await page.locator('.custom-tokens > summary').click();await page.getByLabel(/Token network/).selectOption('optimism');
 await page.getByLabel('Token contract address',{exact:true}).fill('0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85');await page.getByRole('button',{name:'Add token',exact:true}).click();
 await expect.poll(()=>requests.some(url=>new URL(url).searchParams.get('tokens')?.toLowerCase().includes('optimism:0x0b2c639c533813f4aa9d7837caf62653d097ff85'))).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('Avalanche holdings enter wallet and network totals and Avalanche can be selected for added tokens',async({page})=>{
 const fixture=structuredClone(example);
 fixture.chain='Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche';
 const p=fixture.protocols[0].positions[0];p.label='Avalanche collateral loan';p.suppliedUsd=1000;p.debtUsd=400;p.healthFactor=1.5;p.risk='lower';
 p.assets=[{...p.assets[0],address:'0xB31f66AA3C1e785363F0875A1B74E27b85FD66c7',symbol:'WAVAX',supplied:50,borrowed:0,priceUsd:20},{...p.assets[1],address:'0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E',symbol:'USDC',supplied:0,borrowed:400,priceUsd:1}];
 fixture.protocols=[{...fixture.protocols[0],chain:'Avalanche',positions:[p]}];
 fixture.networks=[{chain:'Avalanche',blockNumber:'102907242',updatedAt:fixture.updatedAt,status:'ok'}];
 fixture.wallets=[{chain:'Avalanche',status:'ok',tokens:[{address:'native',symbol:'AVAX',balance:2,priceUsd:20,valueUsd:40,category:'Other'},{address:'0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e',symbol:'USDC',balance:5,priceUsd:1,valueUsd:5,category:'Stablecoin'}],pricedValueUsd:45,unpricedCount:0,coverage:'Native Avalanche fixture'}];
 const requests:string[]=[];await page.route('**/api/portfolio/*',route=>{requests.push(route.request().url());return route.fulfill({json:fixture});});
 await page.route('**/api/recommendations',route=>route.fulfill({json:{alternatives:[],coverage:[]}}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 await expect(page.locator('.summary.primary strong')).toHaveText('$645.00');
 const breakdown=page.getByRole('region',{name:'Networks breakdown'});await expect(breakdown).toContainText('Avalanche');await expect(breakdown).toContainText('$645.00');
 await expect(page.getByRole('heading',{name:'Avalanche collateral loan',exact:true})).toBeVisible();
 await page.locator('.custom-tokens > summary').click();await page.getByLabel(/Token network/).selectOption('avalanche');
 await page.getByLabel('Token contract address',{exact:true}).fill('0xB97EF9Ef8734C71904D8002F8b6Bc66Dd9c48a6E');await page.getByRole('button',{name:'Add token',exact:true}).click();
 await expect.poll(()=>requests.some(url=>new URL(url).searchParams.get('tokens')?.toLowerCase().includes('avalanche:0xb97ef9ef8734c71904d8002f8b6bc66dd9c48a6e'))).toBe(true);
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await page.screenshot({path:'/tmp/defimon-avalanche/dashboard-mobile.png',fullPage:true});
});

test('includes known Merkl rewards once on refresh and excludes another wallet’s reward response', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: example }));
  await page.route('**/api/rewards/*', route => {
    reads++;
    return route.fulfill({ json: {
      address: reads < 3 ? example.address : '0x2222222222222222222222222222222222222222',
      updatedAt: new Date().toISOString(), status: 'partial', networks: [{
        chain: 'Ethereum', status: 'partial', unclaimedUsd: null, pendingUsd: null,
        rewards: [{ address: '0x3333333333333333333333333333333333333333', symbol: 'TEST', decimals: 18,
          unclaimed: 100, pending: 2, unclaimedRaw: '100000000000000000000', pendingRaw: '2000000000000000000',
          priceUsd: null, unclaimedUsd: 100, pendingUsd: null }]
      }]
    } });
  });
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(example.address);
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$31,600.00');
  await expect(page.locator('.summary.primary')).toContainText('Additional reward value is unknown.');
  const npl = await page.locator('.total-npl > strong').textContent();
  await expect(page.getByRole('region', { name: 'Networks breakdown' })).toContainText('$31,600.00');
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$31,600.00');
  await expect(page.locator('.total-npl > strong')).toHaveText(npl!);
  await page.getByRole('button', { name: 'Refresh', exact: true }).click();
  await expect(page.locator('.summary.primary strong')).toHaveText('$31,500.00');
  expect(reads).toBe(3);
});

test('collapses empty and zero-value wallet network sections while retaining unknown holdings and totals', async ({ page }) => {
  const fixture = structuredClone(example); fixture.protocols = [];
  const token = (symbol: string, balance: number, valueUsd: number | null, category: 'Other' | 'Savings stablecoin' = 'Other') => ({ address: `0x${(symbol === 'ZERO_YIELD' ? '2' : '1').repeat(40)}`, symbol, balance, priceUsd: valueUsd === null ? null : 1, valueUsd, category });
  fixture.wallets = [
    { chain: 'Ethereum', status: 'ok', pricedValueUsd: 10, unpricedCount: 0, coverage: 'Wallet', tokens: [token('USDC', 10, 10)] },
    { chain: 'Plasma', status: 'ok', pricedValueUsd: 0, unpricedCount: 0, coverage: 'Wallet', interestDiscoveryComplete: true, tokens: [token('XPL', 0, 0), token('ZERO_YIELD', 0, 0, 'Savings stablecoin')] },
    { chain: 'Arbitrum', status: 'ok', pricedValueUsd: 0, unpricedCount: 0, coverage: 'Wallet', tokens: [] },
    { chain: 'Base', status: 'ok', pricedValueUsd: .004, unpricedCount: 0, coverage: 'Wallet', tokens: [token('ETH', .004, .004)] },
    { chain: 'Binance Smart Chain', status: 'partial', pricedValueUsd: null, unpricedCount: 1, coverage: 'Wallet', tokens: [token('UNKNOWN', 1, null)] },
    { chain: 'Arc', status: 'error', pricedValueUsd: null, unpricedCount: 0, coverage: 'Wallet', message: 'Wallet connection unavailable.', tokens: [] },
  ];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: fixture }));
  await page.goto('/?section=overview');
  await page.getByLabel('Wallet address', { exact: true }).fill(fixture.address);
  await page.getByRole('button', { name: 'Check wallet', exact: true }).click();
  const other = page.getByRole('region', { name: 'Other tokens', exact: true });
  const dropdown = other.locator('.wallet-empty-networks');
  await expect(dropdown.locator(':scope > summary')).toHaveText('Empty or zero-value wallet tokens sections (3)');
  for (const chain of ['Plasma', 'Arbitrum', 'Base']) await expect(other.locator(`.wallet-network[data-chain="${chain}"]`)).toBeHidden();
  await expect(other.getByText('UNKNOWN', { exact: true })).toBeVisible();
  await expect(other.getByText('Wallet connection unavailable.', { exact: true })).toBeVisible();
  await expect(page.locator('.summary.primary strong')).toHaveText('$10.00');
  const interest = page.getByRole('region', { name: 'Interest bearing tokens', exact: true });
  await expect(interest.locator('.wallet-network')).toBeHidden();
  await interest.locator('.wallet-empty-networks > summary').click();
  await expect(interest.locator('.wallet-network')).toBeVisible();
  await dropdown.locator(':scope > summary').click();
  for (const chain of ['Plasma', 'Arbitrum', 'Base']) await expect(other.locator(`.wallet-network[data-chain="${chain}"]`)).toBeVisible();
  await other.locator('[data-chain="Base"] .small-wallet-tokens > summary').click();
  await expect(other.getByText('ETH', { exact: true })).toBeVisible();
  await dropdown.locator(':scope > summary').click();
  await expect(other.getByText('ETH', { exact: true })).toBeHidden();
  await expect(page.locator('.summary.primary strong')).toHaveText('$10.00');
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test('shows Ethereum Chainlink reporting prices with reconciled USD totals and separate protocol risk',async({page})=>{
 const fixture=structuredClone(example);fixture.wallets=[];
 const source={kind:'chainlink' as const,network:'ethereum' as const,address:'0xa569d910839Ae8865Da8F8e70FfFb0cBA869F961',description:'USDe / USD',blockNumber:'26612878',updatedAt:'2026-12-12T03:37:47Z',status:'ok' as const};
 fixture.protocols=[{...fixture.protocols[0],id:'aave-v4',name:'Aave v4',chain:'Base',status:'ok',positions:[{
  id:'chainlink-reporting',label:'USDe / USDC',suppliedUsd:88378.1*.99975723,debtUsd:78414.9*.9998717,protocolDebtUsd:78405.57,healthFactor:1.05,risk:'high',notes:[],assets:[
   {address:'0x4c9edd5852cd905f086c759e8383e09bff1e68b3',symbol:'USDe',supplied:88378.1,borrowed:0,priceUsd:.99975723,protocolPriceUsd:.99922,usdPriceSource:source,collateral:true,liquidationThreshold:.93,liquidationPriceUsd:.95,supplyRate:{apr:.0525,note:'Test income',estimated:true}},
   {address:'0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48',symbol:'USDC',supplied:0,borrowed:78414.9,priceUsd:.9998717,protocolPriceUsd:.99988065,usdPriceSource:{...source,address:'0x8fFfFfd4AfB6115b954Bd326cbe7B4BA576818f6',description:'USDC / USD'},collateral:false,liquidationThreshold:null,liquidationPriceUsd:null,borrowRate:{apr:.0454,note:'Test cost',estimated:true}}
  ]}]}];
 await page.route('**/api/portfolio/*',route=>route.fulfill({json:fixture}));
 await page.goto('/?section=overview');await page.getByLabel('Wallet address',{exact:true}).fill(fixture.address);await page.getByRole('button',{name:'Check wallet',exact:true}).click();
 const position=page.locator('.position').filter({has:page.getByText('USDe / USDC',{exact:true})});
 await expect(position.getByText('$0.99975723',{exact:true})).toBeVisible();await expect(position.getByText('$0.9998717',{exact:true})).toBeVisible();
 await expect(position.getByRole('link',{name:'Chainlink · Ethereum ↗'})).toHaveCount(2);
 await expect(position.getByText(/Health factor and liquidation boundaries use the protocol/)).toBeVisible();
 await expect(page.locator('.summary.primary strong')).toHaveText('$9,951.81');
 await expect(page.locator('.total-npl > strong')).toHaveText('≈ $89.93');
 await expect(position.getByText('1.0500',{exact:true})).toBeVisible();
 await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});

test('Filter and search fields line up with their action buttons at the same height',async({page})=>{
 await page.setViewportSize({width:1440,height:1000});
 await page.route('**/api/savings-stablecoins/**',()=>new Promise(()=>{}));
 const level=async(input:import('@playwright/test').Locator,button:import('@playwright/test').Locator)=>{const a=(await input.boundingBox())!,b=(await button.boundingBox())!;expect(Math.abs(a.y-b.y)).toBeLessThanOrEqual(1);expect(Math.abs(a.height-b.height)).toBeLessThanOrEqual(1);};
 await page.goto('/?section=overview');await navigate(page,'Savings stablecoins');
 const savings=page.getByRole('region',{name:'Savings stablecoins'});
 await level(savings.getByLabel('Filter assets'),savings.getByRole('button',{name:'Calculating APRs…',exact:true}));
 await navigate(page,'Market discovery');
 const forms=page.locator('form.market-discovery-search');await expect(forms).toHaveCount(4);
 for(let i=0;i<4;i++){const form=forms.nth(i);await level(form.locator('input').first(),form.getByRole('button',{name:'Search',exact:true}));}
});
test('Alerts no longer has the wallet history box (it moved to History)', async ({ page }) => {
  await page.goto('/?section=overview'); await navigate(page, 'Alerts');
  await expect(page.getByRole('region', { name: 'Wallet history saving' })).toHaveCount(0);
  await expect(page.getByRole('checkbox', { name: /Save wallet history every/ })).toHaveCount(0);
});
