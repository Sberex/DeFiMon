import { readFileSync } from 'node:fs';
import { test, expect, type Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSignIn } from '../server/sign-in';
import { settingGroups, type SettingChange } from '../src/admin';
import { adminService, adminSettings, adminUsage, adminWallets } from './fixtures/admin';
// /admin (docs/website/admin.md). The wallet is a key made for one test, and the real server checks its signature. Figures are invented.
const guard = createSignIn('browser-tests-only'), list = JSON.parse(readFileSync(new URL('./fixtures/unsupported-protocols.json', import.meta.url), 'utf8'));
async function open(page: Page, allowed = true, missing = true) {
  const owner = privateKeyToAccount(generatePrivateKey()), file = adminSettings(), seen = { asked: [] as string[], saved: [] as { version: string; changes: SettingChange[] }[], conflict: false };
  await page.exposeFunction('testSign', (raw: `0x${string}`) => owner.signMessage({ message: { raw } }));
  await page.addInitScript(address => {
    const w = window as unknown as { testSign(raw: unknown): Promise<string> }, provider = { on() {}, removeListener() {}, request: async ({ method, params }: { method: string; params?: unknown[] }) => method === 'eth_requestAccounts' ? [address] : method === 'eth_chainId' ? '0x1' : w.testSign(params![0]) };
    window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { provider, info: { uuid: 'test', name: 'Test wallet', icon: 'data:image/svg+xml;base64,PHN2Zy8+' } } })));
  }, owner.address);
  const visitor = `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join('.')}`;
  await page.route('**/api/auth/*', r => r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': visitor } }));
  await page.route('**/api/admin/*', r => {
    const q = r.request(), u = new URL(q.url()), h = q.headers(), part = u.pathname.split('/').at(-1)!, who = guard.who({ method: q.method(), originalUrl: u.pathname, get: (n: string) => h[n.toLowerCase()] } as never)?.address; seen.asked.push(part);
    if (who !== owner.address) return r.fulfill({ status: 401, json: { error: 'Sign in to see this page.' } }); if (!allowed) return r.fulfill({ status: 403, json: { error: 'This page is not for this wallet.' } });
    if (q.method() === 'POST') {
      const body = q.postDataJSON() as typeof seen.saved[number]; if (seen.conflict) return r.fulfill({ status: 409, json: { error: 'The settings were changed somewhere else in the meantime. Load them again.' } }); seen.saved.push(body);
      for (const { path, value } of body.changes) { let at = file.settings as Record<string, unknown>; for (const name of path.slice(0, -1)) at = at[name] as Record<string, unknown>; file.waiting.push({ path, running: at[path.at(-1)!] as number, saved: value }); at[path.at(-1)!] = value; } file.version = 'two';
    }
    if (part === 'protocols' && !missing) return r.fulfill({ status: 503, json: { error: 'The list of protocols could not be read right now.' } });
    return r.fulfill({ json: { open: { open: true }, usage: adminUsage, wallets: adminWallets, service: adminService, settings: file, protocols: list }[part] });
  });
  await page.goto('/admin'); await expect(page.getByRole('heading', { name: 'Admin', level: 1 })).toBeVisible();
  return { owner, seen, signIn: async () => { await page.getByRole('button', { name: 'Sign in with wallet' }).click(); await page.getByRole('button', { name: 'Sign in with Test wallet' }).click(); } };
}
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`shows use, wallets, what to improve, settings and the server on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const { owner, seen, signIn } = await open(page, true, width > 1000), look = async (part: string) => { expect(await wide(page), part).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/admin-${part}-${width}.png`, fullPage: true }); }, tab = (n: string) => page.getByRole('tab', { name: n, exact: true });
  await expect(page.getByText('Sign in to see this page.')).toBeVisible(); await expect(page.getByRole('tab')).toHaveCount(0); expect(seen.asked).toEqual([]); await look('closed'); await signIn();
  await expect(page.getByText(`Signed in with ${owner.address.slice(0, 6)}…${owner.address.slice(-4)}`)).toBeVisible(); await expect(page.locator('.admin-tile')).toHaveCount(4); await expect(page.getByRole('region', { name: 'Where new wallets came from' })).toContainText('Website'); expect((await tab('Usage').boundingBox())!.height).toBeGreaterThanOrEqual(44); await look('usage');
  const tile = page.locator('.admin-tile').filter({ hasText: 'New wallets' }).locator('strong'), people = Number(await tile.textContent()); await page.getByLabel('Count wallets from our own tests too').check(); expect(Number(await tile.textContent())).toBeGreaterThan(people); await expect(page.getByRole('region', { name: 'Where new wallets came from' })).toContainText('Our tests (Claude)');
  const chart = page.getByRole('img', { name: /^New wallets each day/ }); await chart.focus(); await chart.press('ArrowLeft'); await expect(page.locator('.admin-columns figcaption')).toContainText('on 20 Mar 2027'); await page.getByLabel('Period').selectOption('90'); await expect(page.getByText('Visits, pages and returns are counted since 4 Jan 2027.')).toBeVisible();
  await tab('Usage').focus(); await page.keyboard.press('ArrowRight'); await expect(tab('Sources')).toBeFocused(); const brought = page.getByRole('region', { name: 'What brings people' }); await expect(brought.getByRole('row', { name: /^X · report-2027/ })).toBeVisible(); await expect(brought.getByRole('row', { name: /^Claude plugin/ })).toContainText('—'); await expect(brought).not.toContainText('Our tests'); await expect(page.getByRole('region', { name: 'How they gave the address' })).toContainText('Typed or pasted the address');
  await page.getByLabel('Name of the post').fill('2027 Report!'); await page.getByLabel('Where you post it').selectOption('reddit'); await expect(page.locator('.admin-link code')).toHaveText('https://app.sberex.com/marketoutlook?utm_source=reddit&utm_medium=social&utm_campaign=2027-report'); await look('sources'); await tab('Sources').focus();
  await page.keyboard.press('ArrowRight'); await expect(tab('Wallets')).toBeFocused(); await expect(page).toHaveURL(/#wallets$/); await expect(page.getByText('260 saved wallets.')).toBeVisible(); await expect(page.getByRole('row')).toHaveCount(51); await look('wallets');
  const known = adminWallets.wallets[0]!.address; await page.getByLabel('Show').selectOption('all'); await page.getByLabel('Address').fill(known.toUpperCase().replace('0X', '0x')); await expect(page.getByText('1 wallet. Times are in GMT.', { exact: true })).toBeVisible(); const at = (iso: string) => new RegExp(`^${Number(iso.slice(8, 10))} [A-Z][a-z]{2,3} ${iso.slice(0, 4)}, ${iso.slice(11, 16)}$`); await expect(page.locator('td.when')).toHaveText([at(adminWallets.wallets[0]!.firstSeen!.at), at(adminWallets.wallets[0]!.lastCheckedAt)]); await expect(page.getByRole('link', { name: `${known.slice(0, 6)}…${known.slice(-4)}` })).toHaveAttribute('href', `/?wallet=${known}`);
  await tab('What to improve').click(); await expect(page.getByRole('region', { name: 'What stands out' })).toContainText('Recommendations: an answer takes 36 seconds on average'); await expect(page.getByRole('region', { name: 'Protocols people use' })).toContainText('Aave v3 · Ethereum'); if (width > 1000) expect(await page.getByRole('region', { name: 'Protocols DeFiMon can’t read yet' }).getByRole('row').count()).toBeGreaterThan(1); else await expect(page.getByText('The list of protocols could not be read right now.')).toBeVisible(); await look('improve');
  if (width > 1000) { await page.getByRole('button', { name: 'The whole list' }).click(); await expect(tab('Protocols')).toHaveAttribute('aria-selected', 'true'); } else { await tab('Protocols').click(); await expect(page.getByText('The list of protocols could not be read right now.')).toBeVisible(); }
  await tab('Server').click(); await expect(page.getByRole('row', { name: /Rebuild History/ })).toContainText('Failed'); await expect(page.getByText('Backup Alchemy key')).toBeVisible(); await look('server');
});
for (const [width, height] of [[1280, 900], [390, 844]] as const) test(`changes a setting after a look at it, ${width} wide`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const { seen, signIn } = await open(page); await signIn(); await page.getByRole('tab', { name: 'Settings' }).click();
  const row = settingGroups(adminSettings().settings).find(g => g.group === 'admin')!.rows.find(r => r.path[1] === 'pagesPerMinute')!, value = (row.value as number) + 1; await expect(page.getByText('server', { exact: true }).first()).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/admin-settings-${width}.png` });
  await page.getByLabel('Find a setting').fill('pagesPerMinute'); const input = page.getByLabel('pagesPerMinute', { exact: true }); await expect(input).toHaveValue(String(row.value)); await input.fill('ten'); await expect(page.getByText('Write a number, with a dot for decimals.')).toBeVisible(); await expect(page.getByRole('button', { name: 'Review and save' })).toBeDisabled();
  await input.fill(String(row.value)); await expect(page.getByRole('region', { name: 'Changed settings' })).toHaveCount(0); await input.fill(String(value)); await expect(page.getByText('1 setting changed, not saved')).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0); await page.getByRole('button', { name: 'Review and save' }).click();
  const dialog = page.getByRole('dialog', { name: 'Save this change?' }); await expect(dialog.getByRole('row', { name: /admin\.pagesPerMinute/ })).toContainText(String(value)); await page.screenshot({ path: `test-results/admin-review-${width}.png` }); expect(seen.saved).toEqual([]);
  // Somebody else changed the file: nothing is saved, and the change is not lost.
  seen.conflict = true; await dialog.getByRole('button', { name: 'Save and publish' }).click(); await expect(dialog.getByRole('alert')).toContainText('changed somewhere else'); seen.conflict = false; await dialog.getByRole('button', { name: 'Save and publish' }).click(); await expect(dialog).toBeHidden();
  expect(seen.saved).toEqual([{ version: 'one', changes: [{ path: ['admin', 'pagesPerMinute'], value }] }]); await expect(page.getByText('Saved 1 setting. The tests are running now.')).toBeVisible(); await expect(page.getByRole('region', { name: 'Saved, but not on this server yet' })).toContainText('admin.pagesPerMinute'); await expect(input).toHaveValue(String(value)); expect(await wide(page)).toBeLessThanOrEqual(0);
});
for (const [width, height] of [[1280, 900], [390, 844]] as const) test(`lists protocols DeFiMon does not support once, and the resolved ones apart, ${width} wide`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const { signIn } = await open(page); await signIn(); await page.getByRole('tab', { name: 'Protocols' }).click(); const table = page.getByRole('table');
  await expect(table.getByRole('rowheader', { name: /InsuranceCapitalLayer/ })).toBeVisible(); await expect(table.getByRole('rowheader', { name: /VaultBundlesV1/ })).toHaveCount(0); expect(await wide(page)).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/admin-protocols-${width}.png` });
  await page.getByRole('button', { name: /Resolved \(1\)/ }).click(); await expect(table.getByRole('rowheader', { name: /VaultBundlesV1/ })).toBeVisible(); await expect(table.getByText('now Morpho, rebuilt in History')).toBeVisible();
  await table.locator('summary', { hasText: '2' }).first().click(); await expect(table.getByText(/0x5ca1…beef/i)).toBeVisible(); await page.getByRole('button', { name: 'All' }).click(); await page.getByRole('searchbox', { name: 'Search protocols' }).fill('insurance'); await expect(table.locator('tbody tr')).toHaveCount(1);
});
test('stays closed to another wallet, and after signing out', async ({ page }) => {
  const { seen, signIn } = await open(page, false); await signIn(); await expect(page.getByText(/This page is not for this wallet\.$/)).toBeVisible(); await expect(page.getByRole('button', { name: 'Use another wallet' })).toBeVisible(); await expect(page.getByRole('tab')).toHaveCount(0); expect(new Set(seen.asked)).toEqual(new Set(['open']));
  expect(await page.evaluate(() => localStorage.getItem('defimon-not-counted'))).toBeNull(); await expect(page.locator('meta[name=robots]')).toHaveAttribute('content', /noindex/);
});
test('a signed-in owner comes back without another signature, and can leave', async ({ page }) => {
  const { signIn } = await open(page); await signIn(); await expect(page.getByRole('tab', { name: 'Usage' })).toBeVisible(); expect(await page.evaluate(() => localStorage.getItem('defimon-not-counted'))).toBe('1');
  await page.goto('/admin#server'); await page.reload(); await expect(page.getByRole('region', { name: 'Automatic jobs' })).toBeVisible(); await page.getByRole('button', { name: 'Sign out' }).click(); await expect(page.getByText('Sign in to see this page.')).toBeVisible(); await expect(page.getByRole('tab')).toHaveCount(0);
});
