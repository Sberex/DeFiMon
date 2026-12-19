import { test, expect } from '@playwright/test';
import { example } from '../src/example';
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
  coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [] },
});
const wallet = (enabled: boolean): { address: string; lastCheckedAt: string; manualLiquidationPrices: never[]; historySchedule: Record<string, unknown> } => ({ address, lastCheckedAt: '2026-12-15T16:00:00.000Z', manualLiquidationPrices: [], historySchedule: { enabled, intervalHours: 24, enabledAt: '2026-12-14T00:00:00.000Z', updatedAt: '2026-12-14T00:00:00.000Z' } });
test.beforeEach(async ({ page }) => {
  await page.route('**/api/rewards/*', route => route.fulfill({ json: { address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/wallet-history/*/recent', route => route.fulfill({ json: { address, since: '2026-12-16T21:34:35.000Z', checkedAt: '2026-12-17T08:00:00.000Z', rows: [], failedNetworks: [] } }));
});
test('History sits under Wallet Overview, shows the rebuilt months, and the daily rebuild box saves only the preference', async ({ page }) => {
  let current = wallet(false); const writes: unknown[] = [];
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: current, persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  await page.route('**/api/wallet-history/*/history-schedule', async route => {
    const input = route.request().postDataJSON(); writes.push(input);
    current = { ...current, historySchedule: { ...current.historySchedule, enabled: input.enabled } };
    await route.fulfill({ json: { wallet: current, persistence: { mode: 'github', synced: true } } });
  });
  await page.goto('/'); await page.getByLabel('Wallet address', { exact: true }).fill(example.address); await page.getByRole('button', { name: 'Check wallet' }).click();
  const portfolio = page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('group', { name: 'Portfolio', exact: true }).getByRole('button');
  await expect(portfolio.nth(1)).toHaveAccessibleName('History');
  await portfolio.nth(1).click();
  await expect(page).toHaveURL(/section=history/);
  const months = page.getByRole('region', { name: 'History months' });
  await expect(months.getByRole('heading', { name: 'Months', exact: true })).toBeVisible();
  await expect(months.getByText('1–16 Dec 2026').first()).toBeVisible();
  const control = page.getByRole('region', { name: 'History rebuild', exact: true });
  const box = control.getByRole('checkbox', { name: /Rebuild this wallet.s history every day/ });
  await expect(box).toBeEnabled(); await expect(box).not.toBeChecked();
  const rebuild = control.getByRole('button', { name: 'Rebuild History now' });
  const gap = async () => {
    const button = (await rebuild.boundingBox())!;
    return (await box.boundingBox())!.y - button.y - button.height;
  };
  expect(await gap()).toBeGreaterThanOrEqual(32);
  await control.screenshot({ path: 'test-results/history-rebuild-desktop.png' });
  await box.check();
  await expect(control.getByRole('status')).toContainText('Daily rebuild is on.');
  expect(writes).toEqual([{ enabled: true, intervalHours: 24 }]);
  // Add one more month: on only with the daily rebuild on; the server saves the earlier start and starts a rebuild.
  let extended = 0;
  await page.route('**/api/wallet-history/*/extend-history', async route => { extended++; current = { ...current, historySchedule: { ...current.historySchedule, historyFrom: '2026-08-01T00:00:00.000Z' } } as typeof current; await route.fulfill({ json: { wallet: current, persistence: { mode: 'github', synced: true }, historyFrom: '2026-08-01T00:00:00.000Z', rebuild: 'started' } }); });
  const add = control.getByRole('button', { name: /^Add one more month: / });
  await expect(add).toBeEnabled();
  await add.click();
  await expect(control.getByRole('status')).toContainText('August 2026 added. A rebuild of this wallet has started');
  expect(extended).toBe(1);
  await expect(control).toContainText('History reaches back to 1 Aug 2026');
  await expect(page.getByRole('region', { name: 'History rebuild progress' }).getByRole('heading', { name: 'Rebuild starting' })).toBeVisible();
  await control.screenshot({ path: 'test-results/history-extend.png' });
  await box.uncheck();
  await expect(control.getByRole('status')).toContainText('Daily rebuild is off.');
  await expect(add).toBeDisabled();
  expect(writes.at(-1)).toEqual({ enabled: false, intervalHours: 24 });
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
  await expect(page.getByText(/has not been rebuilt from its transactions yet\. The first rebuild runs at the next daily run/)).toBeVisible();
  await expect(page.getByRole('region', { name: 'History rebuild' }).getByRole('checkbox')).toBeChecked();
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

test('a single period controls profit, waterfall, monthly results and network balances', async ({ page }) => {
  const data = report();
  for (const m of data.months) {
    m.pnl = { operatingIncome: 100, operatingExpenses: -50, netOperating: 50, gas: -10, execution: 0,
      realized: 0, released: 0, liquidation: 0, openPools: 0, closedPools: 0, unrealized: m.market,
      total: m.market + 50, deposits: 0, withdrawals: -100, internalVolume: 0, unresolved: 0 };
  }
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...structuredClone(example), walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: data }));
  await page.goto(`/?wallet=${example.address}&section=history`);
  const periods = page.getByRole('group', { name: 'Report period' });
  for (const [label, pnl, closing] of [['Nov 2026', '+$300.00', '$1,200.00'], ['1–16 Dec 2026', '$0.00', '$1,100.00'], ['Whole period', '+$300.00', '$1,100.00']]) {
    await periods.getByRole('button', { name: label }).click();
    await expect(page.locator('.pnl-head strong').last()).toHaveText(pnl);
    const income = label === 'Whole period' ? '+$100.00' : '+$50.00';
    await expect(page.getByLabel('Net income calculation').locator('.pnl-subtotal dd')).toHaveText(income);
    await expect(page.getByRole('region', { name: 'What moved Net value' })).toContainText('net income ' + income);
    await expect(page.locator('.months-bar').filter({ hasText: 'Total P&L' }).locator('strong')).toHaveText(pnl);
    await expect(page.getByLabel('Months table', {exact:true}).locator('tr').last().locator('strong')).toHaveText(pnl);
    for (const name of ['Net value by network table', 'Wallet rebuilt table']) {
      await expect(page.getByLabel(name, {exact:true}).locator('tfoot td').last()).toHaveText(closing);
    }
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
  await expect(control.getByRole('checkbox')).not.toBeChecked();
  await expect(button).toBeEnabled();
});

test('failed refresh leaves the last successful fresh valuation visible after the progress window', async ({ page }) => {
  await page.route('**/api/portfolio/*', route => route.fulfill({ json: { ...example, walletHistory: { wallet: wallet(true), persistence: { mode: 'github', synced: true } } } }));
  await page.route('**/api/wallet-history/*/months', route => route.fulfill({ json: report() }));
  const stamp = new Date(Date.now() - 3_600_000).toISOString();
  await page.route('**/api/wallet-history/*/progress', route => route.fulfill({ json: {
    version: 1, address, status: 'failed', from: report().from, networks: [], percent: 0,
    startedAt: stamp, updatedAt: stamp, finishedAt: stamp, error: 'No fresh Wallet Overview valuation after retries.',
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
