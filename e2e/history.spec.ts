import { test, expect } from '@playwright/test';
import { example } from '../src/example';
import { ledger, losses, positionStatements, statement, unseen } from '../tests/fixtures/history-report';
import { WALLET_MONTHS_VERSION, type WalletMonthsReport } from '../src/wallet-months';

const address = example.address.toLowerCase();
const month = (m: string, start: number, end: number, partial = false) => ({ month: m, days: partial ? 16 : 30, partial, netValueStart: start, netValueEnd: end, moneyInOut: -100, market: end - start + 100 - 50,
  income: { interestEarned: 80, interestPaid: -40, savingsYield: 20, rewards: 0, swapsAndGas: -10, bridgeCosts: 0, total: 50 }, unexplained: 0, aprPct: 6.1, expected: 45, earnedFromRates: 60, counts: { Position: 2 }, liquidations: 0 });
const report = (): WalletMonthsReport => ({
  version: WALLET_MONTHS_VERSION, address, generatedAt: '2026-12-16T22:00:00.000Z', from: '2026-11-01T00:00:00.000Z', to: '2026-12-16T21:34:35.000Z',
  anchor: { savedAt: '2026-12-16T21:34:35.000Z', file: 'fresh wallet check' }, networks: ['ethereum'],
  columns: ['2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-16T21:34:35.000Z'],
  netValueByChain: [{ network: 'ethereum', values: [1000, 1200, 1100], other: [0, 25, 0] }],
  months: [month('2026-11', 1000, 1200), month('2026-12', 1200, 1100, true)],
  holdings: [], positionRates: [],
  transactions: { total: 3, byCategory: { Position: 3 }, spamRemoved: 0, byNetwork: { ethereum: 3 } },
  bridges: { pairs: 0, byMethod: {}, costUsd: 0, unmatched: [] },
  coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [], measured: { read: 12, failed: 0 } },
  rules: 'DM-1 0.4', statement: statement(), positionStatements: positionStatements(), unseen: unseen(), losses: losses(),
});
const wallet = (enabled: boolean): { address: string; lastCheckedAt: string; manualLiquidationPrices: never[]; historySchedule: Record<string, unknown> } => ({ address, lastCheckedAt: '2026-12-15T16:00:00.000Z', manualLiquidationPrices: [], historySchedule: { enabled, intervalHours: 24, enabledAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z' } });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/recent', route => route.fulfill({ json: { address, since: '2026-12-16T21:34:35.000Z', checkedAt: '2026-12-17T08:00:00.000Z', rows: [], failedNetworks: [] } }));
});
test('History sits under Wallet overview; with no checkbox, “Add one more month” turns the history on and reaches back', async ({ page }) => {
  let current = wallet(false); const extended: string[] = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: current, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  const d = new Date(), monthsBack = (n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
  const label = (t: Date) => t.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  await page.route('**/api/wallet-history/*/extend-history', async route => {
    const from = monthsBack(current.historySchedule.enabled ? 2 : 1).toISOString(); extended.push(from);
    current = { ...current, historySchedule: { ...current.historySchedule, enabled: true, historyFrom: from } };
    await route.fulfill({ json: { wallet: current, persistence: { mode: 'github', synced: true }, historyFrom: from, rebuild: 'started', requestedAt: Date.now() } });
  });
  await page.goto('/?section=overview'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const portfolio = page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('group', { name: 'Portfolio', exact: true }).getByRole('button');
  await expect(portfolio.nth(2)).toHaveAccessibleName('History');
  await portfolio.nth(2).click();
  await expect(page).toHaveURL(/section=history/);
  const months = page.getByRole('region', { name: 'History months' });
  await expect(months.getByRole('heading', { name: 'Months', exact: true })).toBeVisible();
  await expect(months.getByText('1–16 Dec 2026').first()).toBeVisible();
  const control = page.getByRole('region', { name: 'History rebuild', exact: true });
  await expect(control.getByRole('checkbox')).toHaveCount(0);
  await expect(control.getByRole('button', { name: 'Stop rebuild' })).toHaveCount(0);
  const rebuild = control.getByRole('button', { name: 'Rebuild History now' });
  const add = control.getByRole('button', { name: /^Add one more month: / });
  // A new wallet: the first press starts the history at the 1st of the previous month and turns the daily rebuild on.
  await expect(add).toHaveText(`Add one more month: ${label(monthsBack(1))}`);
  await expect(add).toBeEnabled();
  const gap = async () => {
    const button = (await rebuild.boundingBox())!;
    return (await add.boundingBox())!.y - button.y - button.height;
  };
  expect(await gap()).toBeGreaterThanOrEqual(32);
  await control.screenshot({ path: 'test-results/history-rebuild-desktop.png' });
  await add.click();
  await expect(control.getByRole('status')).toContainText(`${label(monthsBack(1))} added. Daily rebuild is on. The history download has started`);
  await expect(control).toContainText(`History reaches back to ${monthsBack(1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}`);
  await expect(page.getByRole('region', { name: 'History rebuild progress' }).getByRole('heading', { name: 'Rebuild starting' })).toBeVisible();
  // With the history on, each press reaches one month further back.
  await expect(add).toHaveText(`Add one more month: ${label(monthsBack(2))}`);
  await add.click();
  await expect(control.getByRole('status')).toContainText(`${label(monthsBack(2))} added. The history download has started`);
  expect(extended).toEqual([monthsBack(1).toISOString(), monthsBack(2).toISOString()]);
  await expect(control.getByRole('checkbox')).toHaveCount(0);
  await control.screenshot({ path: 'test-results/history-extend.png' });
  // Stop rebuild: turns the daily rebuild off; the button disappears and Add one more month turns it on again.
  const writes: unknown[] = [];
  await page.route('**/api/wallet-history/*/history-schedule', async route => {
    const input = route.request().postDataJSON(); writes.push(input);
    current = { ...current, historySchedule: { ...current.historySchedule, enabled: input.enabled } };
    await route.fulfill({ json: { wallet: current, persistence: { mode: 'github', synced: true } } });
  });
  const stop = control.getByRole('button', { name: 'Stop rebuild' });
  await stop.click();
  await expect(control.getByRole('status')).toContainText('Daily rebuild stopped.');
  expect(writes).toEqual([{ enabled: false, intervalHours: 24 }]);
  await expect(stop).toHaveCount(0);
  await expect(add).toHaveText(`Add one more month: ${label(monthsBack(2))}`);
  await control.screenshot({ path: 'test-results/history-stopped.png' });
  await page.setViewportSize({ width: 390, height: 1600 });
  expect(await gap()).toBeGreaterThanOrEqual(32);
  await control.screenshot({ path: 'test-results/history-rebuild-mobile.png' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});
test('History shows the live progress of a running rebuild', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  const now = new Date().toISOString();
  await page.route('**/api/wallet-history/*/progress', route => route.fulfill({ json: { version: 1, address, status: 'running', startedAt: now, updatedAt: now, from: '2026-08-01T00:00:00.000Z', step: 'Ethereum: downloading transactions (120 of 400)', percent: 31,
    networks: [{ network: 'ethereum', step: 'receipts', done: 120, total: 400 }, { network: 'plasma', step: 'waiting', done: null, total: null }] } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const tracker = page.getByRole('region', { name: 'History rebuild progress' });
  await expect(tracker.getByRole('heading', { name: 'Rebuild in progress' })).toBeVisible();
  await expect(tracker).toContainText('Ethereum: downloading transactions (120 of 400) · history from 1 Aug 2026');
  await expect(tracker.getByRole('progressbar')).toHaveAttribute('aria-valuenow', '31');
  await expect(tracker).toContainText('Plasma waiting');
  await tracker.screenshot({ path: 'test-results/history-rebuild-progress.png' });
});
test('History explains that the first rebuild is still to come', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ status: 404, json: { error: 'not rebuilt' } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  await expect(page.getByText(/has not been rebuilt from its transactions yet\. The months appear here when the first rebuild finishes/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'History rebuild' }).getByRole('checkbox')).toHaveCount(0);
});
test('Transactions can be narrowed to one month', async ({ page }) => {
  const row = (time: string, hash: string) => ({ time, network: 'ethereum', hash, category: 'Position', valueUsd: 100, changes: '', notes: '', description: `Deposit ${hash}` });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  await page.route('**/api/wallet-history/*/ledger', route => route.fulfill({ json: { rows: [row('2026-12-10T10:00:00.000Z', '0xdec1'), row('2026-12-02T10:00:00.000Z', '0xdec2'), row('2026-11-20T10:00:00.000Z', '0xnov1')] } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const log = page.getByRole('region', { name: 'Transactions', exact: true });
  await log.getByRole('button', { name: 'Show transactions' }).click();
  await expect(log.getByText('3 shown, newest first')).toBeVisible();
  const month = log.getByLabel('Month');
  await expect(month.locator('option')).toHaveText(['All', 'December 2026', 'November 2026']);
  await month.selectOption({ label: 'November 2026' });
  await expect(log.getByText('1 shown, newest first')).toBeVisible();
  await expect(log.getByText('Deposit 0xnov1')).toBeVisible();
  await expect(log.getByText('Deposit 0xdec1')).toHaveCount(0);
  await month.selectOption({ label: 'December 2026' });
  await expect(log.getByText('2 shown, newest first')).toBeVisible();
  await log.screenshot({ path: 'test-results/history-month-filter.png' });
});

test('a single period controls the statement, positions, waterfall, months and balances', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const periods = page.getByRole('group', { name: 'Report period' }), lines = page.getByRole('region', { name: 'Statement table' }), positions = page.getByRole('region', { name: 'Positions table' });
  for (const [label, keep, income, pnl, closing, best] of [['Nov 2026', '+$65.00', '+$75.00', '+$300.00', '$1,200.00', '+$270.00'], ['1–16 Dec 2026', '+$18.00', '+$18.00', '−$77.00', '$1,100.00', '$0.00'], ['Whole period', '+$83.00', '+$93.00', '+$223.00', '$1,100.00', '+$193.00']]) {
    await periods.getByRole('button', { name: label }).click();
    await expect(lines.getByRole('row', { name: /^You keep/ }).locator('td').last()).toHaveText(keep);
    await expect(lines.getByRole('row', { name: /^Net income/ }).locator('td').last()).toHaveText(income);
    await expect(lines.getByRole('row', { name: /^Total profit or loss/ }).locator('td').last()).toHaveText(pnl);
    await expect(lines.locator('tr').last().locator('td').last()).toHaveText(closing);
    await expect(page.getByRole('region', { name: 'Net income', exact: true }).locator('strong')).toHaveText(income);
    await expect(positions.locator('tbody tr').first().locator('td').first()).toHaveText(best);
    await expect(page.locator('.months-bar').filter({ hasText: 'You keep' }).locator('strong')).toHaveText(keep);
    await expect(page.getByLabel('Months table', {exact:true}).locator('tr').last().locator('strong')).toHaveText(pnl);
    for (const name of ['Net value by network table', 'Wallet rebuilt table']) {
      await expect(page.getByLabel(name, {exact:true}).locator('tfoot td').last()).toHaveText(closing);
    }
  }
});

test('a position opens to its lines and its own transactions, and the checks say what is missing', async ({ page }) => {
  let reads = 0;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  await page.route('**/api/wallet-history/*/ledger', route => { reads++; return route.fulfill({ json: { rows: ledger() } }); });
  await page.goto(`/?wallet=${example.address}&section=history`);
  const checks = page.getByRole('region', { name: 'Coverage' }).getByRole('listitem');
  await expect(checks).toHaveCount(3);
  await expect(checks.nth(1)).toContainText('What you earnedChecked');
  await expect(checks.nth(2)).toContainText('What you could loseNot available');
  const positions = page.getByRole('region', { name: 'Positions, most earned first' }), aave = positions.getByRole('button', { name: 'Aave v3 Core' });
  await expect(positions).toContainText('held wstETH · owed USDC, USDT');
  await aave.click();
  await expect(aave).toHaveAttribute('aria-expanded', 'true');
  await expect(positions).toContainText('2 transactions in this period, newest first');
  await expect(positions.getByText('Deposited 1 wstETH')).toBeVisible();
  await expect(positions.getByText('Sent 30 USDT')).toHaveCount(0);
  await page.getByRole('group', { name: 'Report period' }).getByRole('button', { name: 'Nov 2026' }).click();
  await expect(positions).toContainText('1 transaction in this period, newest first');
  // The list below uses the same transactions, read once.
  await expect(page.getByRole('region', { name: 'Transactions', exact: true }).getByText('1 shown, newest first')).toBeVisible();
  expect(reads).toBe(1);
  await expect(page.getByRole('region', { name: 'Where DeFiMon can’t look', exact: true })).toContainText('Solana');
  // The loss log follows the period, and its causes add up to the statement above.
  const costs = page.getByRole('region', { name: 'What single transactions cost you' }), causes = page.getByRole('region', { name: 'Costs by cause table' }), largest = page.getByRole('region', { name: 'Largest losses table' });
  await expect(causes.locator('tbody tr')).toHaveCount(2);
  await expect(causes.getByRole('row', { name: /^Swap cost/ })).toContainText('−$7.00+$2.00−$5.00');
  await expect(largest.locator('tbody tr')).toHaveCount(1);
  await expect(largest).toContainText('It would have accepted 6.5% less');
  await expect(largest.getByRole('link', { name: 'See it on Ethereum' })).toHaveAttribute('href', 'https://etherscan.io/tx/0xnov2');
  await expect(costs).toContainText('1 of 2 would have accepted more than 0.001% less than they got. Together that could have cost $6.50.');
  await expect(costs).toContainText('3 of 4 swaps could be checked');
  await page.getByRole('group', { name: 'Report period' }).getByRole('button', { name: 'Whole period' }).click();
  await expect(causes.locator('tbody tr').first().locator('td')).toHaveText(['2', '−$7.00', '+$2.00', '−$5.00']);
  await expect(costs).toContainText('Largest amount on a bridge at once: $240.00 in December 2026, 20% of your net value then. Your limit is 10%: send large amounts in parts.');
  await costs.screenshot({ path: 'test-results/history-losses.png' });
  for (const width of [1440, 1024, 768, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
});

test('manual rebuild works with daily scheduling off and refreshes months only for the new run', async ({ page }) => {
  let requests = 0, reads = 0, done = false;
  const old = Date.now() - 60_000;
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...example, walletHistory: { wallet: wallet(false), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => { reads++; return route.fulfill({ json: report() }); });
  await page.route('**/api/wallet-history/*/progress', route => {
    const now = new Date(done ? Date.now() : old).toISOString();
    return route.fulfill({ json: { version: 1, address, status: 'done', startedAt: now, updatedAt: now, finishedAt: now, from: report().from, networks: [], percent: 100 } });
  });
  await page.route('**/api/wallet-history/*/rebuild', route => {
    expect(route.request().method()).toBe('POST');
    expect(route.request().url().toLowerCase()).toContain(address);
    return ++requests === 1 ? route.fulfill({ status: 503, json: { error: 'Dispatch unavailable' } })
      : route.fulfill({ status: 202, json: { rebuild: 'started', requestedAt: Date.now() } });
  });
  await page.clock.install();
  await page.goto(`/?wallet=${example.address}&section=history`);
  const control = page.getByRole('region', { name: 'History rebuild' });
  const button = control.getByRole('button', { name: 'Rebuild History now' });
  await expect(page.getByRole('heading', { name: 'Rebuild finished' })).toBeVisible();
  await button.click();
  await expect(control.getByRole('alert')).toHaveText('Dispatch unavailable');
  const before = reads;
  await button.click();
  await expect(page.getByRole('heading', { name: 'Rebuild starting' })).toBeVisible();
  await expect(button).toBeDisabled();
  expect(reads).toBe(before);
  done = true;
  await page.clock.fastForward(16_000);
  await expect(page.getByRole('heading', { name: 'Rebuild finished' })).toBeVisible();
  await expect.poll(() => reads).toBe(before + 1);
  await expect(control.getByRole('checkbox')).toHaveCount(0);
  await expect(button).toBeEnabled();
});

test('failed refresh leaves the last successful fresh valuation visible after the progress window', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...example, walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  const stamp = new Date(Date.now() - 3_600_000).toISOString();
  await page.route('**/api/wallet-history/*/progress', route => route.fulfill({ json: {
    version: 1, address, status: 'failed', from: report().from, networks: [], percent: 0,
    startedAt: stamp, updatedAt: stamp, finishedAt: stamp, error: 'No fresh Wallet overview valuation after retries.',
  } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  await expect(page.getByRole('heading', { name: 'Rebuild failed' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Coverage' })).toContainText('Last successful fresh valuation · 2026-12-16 21:34:35 UTC');
  await expect(page.getByRole('button', { name: 'Rebuild History now' })).toBeEnabled();
});

test('History keeps polling through a quiet pricing stage and loads the added month once', async ({ page }) => {
  let finishedAt: string | undefined, reads = 0;
  const startedAt = new Date().toISOString();
  const from = '2026-10-01T00:00:00.000Z';
  await page.clock.install();
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...example, walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => {
    reads++;
    const result = report();
    if (finishedAt) {
      result.from = from;
      result.columns.unshift(from);
      result.months.unshift(month('2026-10', 900, 1000));
      result.statement!.unshift({ ...result.statement![0], month: '2026-10', opening: 900, closing: 1000 });
      result.netValueByChain[0].values.unshift(900);
      result.netValueByChain[0].other.unshift(0);
    }
    return route.fulfill({ json: result });
  });
  await page.route('**/api/wallet-history/*/progress', route => route.fulfill({ json: {
    version: 1, address, startedAt, from, networks: [],
    ...(finishedAt ? { status: 'done', updatedAt: finishedAt, finishedAt, percent: 100 }
      : { status: 'running', updatedAt: startedAt, step: 'Loading hourly prices', percent: 85 }),
  } }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const button = page.getByRole('button', { name: 'Rebuild History now' });
  const october = page.getByRole('button', { name: 'Oct 2026', exact: true });
  await expect(page.getByText(/Loading hourly prices/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nov 2026', exact: true })).toBeVisible();
  const before = reads;
  await page.clock.fastForward(45 * 60_000);
  await expect(page.getByText(/still checking for completion/)).toBeVisible();
  await expect(button).toBeDisabled();
  await expect(october).toHaveCount(0);
  // The simulated workflow finishes on the same clock as the browser.
  finishedAt = await page.evaluate(() => new Date().toISOString());
  await page.clock.fastForward(16_000);
  await expect(page.getByRole('heading', { name: 'Rebuild finished' })).toBeVisible();
  await expect(october).toBeVisible();
  await expect(button).toBeEnabled();
  await page.clock.fastForward(60_000);
  expect(reads).toBe(before + 1);
});
/** The same wallet with a history from September 2023: it was worth $1,000 until November 2026 and earned $1 in every earlier month. */
const longReport = (): WalletMonthsReport => {
  const r = report(), early = Array.from({ length: 38 }, (_, i) => new Date(Date.UTC(2023, 8 + i, 1)).toISOString()), names = early.map(c => c.slice(0, 7));
  const quiet = statement()[0]!, zero = { ...quiet.totals }; for (const k of Object.keys(zero) as (keyof typeof zero)[]) if (typeof zero[k] === 'number') (zero as Record<string, number>)[k] = 0;
  return { ...r, from: early[0]!, columns: [...early, ...r.columns],
    netValueByChain: [{ network: 'ethereum', values: [...early.map(() => 1000), 1000, 1200, 1100], other: [...early.map(() => 0), 0, 25, 0] }],
    months: [...names.map(m => ({ ...month(m, 1000, 1000), moneyInOut: 0, market: 0, unexplained: 0 })), ...r.months],
    statement: [...names.map(m => ({ ...quiet, month: m, opening: 1000, closing: 1000, lines: { 'savings-yield': 1, 'money-out': -1 }, totals: { ...zero, operatingIncome: 1, netOperatingIncome: 1, netIncome: 1, totalPnl: 1 }, unclassifiedIn: 0, unclassifiedOut: 0, flowDays: 0 }) as typeof quiet), ...r.statement!] };
};
test('a history of years opens by year: years to choose, then the months of that year', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: { ...wallet(true), historySchedule: { ...wallet(true).historySchedule, historyFrom: '2023-09-01T00:00:00.000Z' } }, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: longReport() }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const periods = page.getByRole('group', { name: 'Report period' }), closing = page.getByRole('region', { name: 'Statement table' }).locator('tr').last().locator('td').last();
  await expect(periods.getByRole('button')).toHaveText(['Whole period', '2023', '2024', '2025', '2026'], { useInnerText: true });
  await expect(page.getByRole('region', { name: 'Years', exact: true })).toBeVisible(); await expect(page.getByRole('group', { name: /^Months of/ })).toHaveCount(0);
  await expect(page.getByText('Choose a year above to see its rates.')).toBeVisible(); await expect(closing).toHaveText('$1,100.00');
  await periods.getByRole('button', { name: '2024' }).click();
  await expect(page.getByRole('group', { name: 'Months of 2024' }).getByRole('button')).toHaveCount(12); await expect(closing).toHaveText('$1,000.00');
  await periods.getByRole('button', { name: '2026' }).click(); await page.getByRole('group', { name: 'Months of 2026' }).getByRole('button', { name: 'Nov 2026' }).click();
  await expect(closing).toHaveText('$1,200.00'); await expect(page.getByText('History reaches back to September 2023')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
test('History says why loan interest changed: by month, and by loan for one month', async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
  const base = report(), rates = (month: string, usd: number, apr: number, ownRate?: number) => ({ month, network: 'ethereum' as const, location: 'morpho:core:id', label: 'Morpho sUSDe', kind: 'lending', suppliedUsd: usd * 2, borrowedUsd: usd, supplyApr: 9, borrowApr: apr, rewardsApr: null, margin: 1, netApr: 1, netUsd: 1, assets: [{ symbol: 'USDC', side: 'borrow' as const, usd, apr, ...(ownRate === undefined ? {} : { ownRate }) }] });
  const withLoan = (r: WalletMonthsReport): WalletMonthsReport => ({ ...r, months: [month('2026-10', 1000, 1000), ...r.months], columns: ['2026-10-01T00:00:00.000Z', ...r.columns], netValueByChain: r.netValueByChain.map(c => ({ ...c, values: [1000, ...c.values], other: [0, ...c.other] })),
    positionRates: [rates('2026-10', 36_500, 5), rates('2026-11', 73_000, 8, 2), rates('2026-12', 73_000, 8)],
    statement: [{ ...r.statement![0]!, month: '2026-10', lines: { 'loan-interest': -155 } }, ...r.statement!.map((s, i) => ({ ...s, lines: { ...s.lines, 'loan-interest': i ? -254.4 : -480 } }))] });
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: withLoan(base) }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const section = page.getByRole('region', { name: 'Why loan interest changed', exact: true }), rows = section.locator('tbody tr');
  await expect(section).toContainText('In November 2026 your loans cost $325.00 more than in October 2026, mostly because you owed more.');
  await expect(rows).toHaveCount(2); await expect(rows.first()).toContainText('Dec 2026 so far'); await expect(rows.first()).toContainText('Not known');
  await expect(rows.nth(1).locator('td')).toHaveText(['$480.00', '+$325.00', '+$150.00', '+$120.00', '+$60.00', '−$5.00']);
  await page.getByRole('group', { name: 'Report period' }).getByRole('button', { name: 'Nov 2026' }).click();
  await expect(rows).toHaveCount(1); await expect(rows).toContainText('Morpho sUSDe · USDC'); await expect(section.locator('tfoot')).toContainText('+$325.00');
  await page.setViewportSize({ width: 390, height: 900 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([]);
});
