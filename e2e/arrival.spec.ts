import { test, expect, type Page } from '@playwright/test';
import { consentStorageKey } from '../src/analytics';
import { combinedExample } from '../src/example';
// How a visitor came, told to the server just before a wallet check (docs/website/where-people-come-from.md).
const wallet = combinedExample.address, NOT_COUNTED = 'defimon-not-counted';
async function open(page: Page, path: string, referer?: string) {
  const asked: { what: string; came: Record<string, string> }[] = [];
  await page.route('**/api/came', r => { asked.push({ what: 'came', came: Object.fromEntries(new URLSearchParams(r.request().postData() ?? '')) }); return r.fulfill({ status: 204 }); });
  await page.route('**/api/portfolio/*', r => { asked.push({ what: 'check', came: {} }); return r.fulfill({ json: combinedExample }); });
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: wallet, status: 'ok', aprStatus: 'ok', updatedAt: combinedExample.updatedAt, networks: [] } }));
  // The public website is on GitHub Pages, which does not tell browsers to hide the page before, as this test's server does.
  await page.route(u => /^\/(marketoutlook)?$/.test(u.pathname), async r => { const response = await r.fetch(); await r.fulfill({ response, headers: { ...response.headers(), 'referrer-policy': 'strict-origin-when-cross-origin' } }); });
  await page.goto(path, { referer }); return asked;
}
const check = async (page: Page, text = wallet as string) => { await page.getByLabel('Wallet address', { exact: true }).fill(text); await page.getByRole('button', { name: 'Check wallet', exact: true }).click(); await expect(page.locator('.loaded-wallet-context')).toContainText(wallet); };
/** What was told, whatever arrived first: the browser sends both questions together, and nothing promises their order. */
const told = (asked: { what: string; came: Record<string, string> }[]) => asked.filter(a => a.what === 'came').map(a => a.came);

test('tells the website, the words of the link, the pages and how the address was given', async ({ page }) => {
  const asked = await open(page, '/?utm_source=x&utm_campaign=launch&section=savings', 'https://t.co/abc'); await page.getByRole('button', { name: 'Simple view', exact: true }).first().click(); await check(page);
  await expect.poll(() => asked.map(a => a.what).sort()).toEqual(['came', 'check']); expect(told(asked)).toEqual([{ address: wallet, site: 't.co', source: 'x', campaign: 'launch', landing: 'savings', page: 'simple', how: 'typed' }]);
  // The same wallet again, now from the address of the page.
  await page.reload(); await expect.poll(() => asked.length).toBe(4); expect(told(asked)[1]).toMatchObject({ source: 'x', landing: 'simple', how: 'link' });
});
test('remembers the way from one page of DeFiMon to another, without a trace in the address or the browser', async ({ page }) => {
  const asked = await open(page, '/marketoutlook', 'https://www.reddit.com/'), home = page.getByRole('link', { name: 'DeFiMon home' }), href = await home.getAttribute('href'); await home.click(); await expect(page.getByLabel('Wallet address', { exact: true })).toBeVisible();
  expect(new URL(page.url()).search).toBe(''); expect(href).toBe('/'); await check(page); await expect.poll(() => told(asked)).toEqual([{ address: wallet, site: 'www.reddit.com', landing: 'marketoutlook', page: 'simple', how: 'typed' }]);
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie]))).not.toContain('reddit');
});
test('says nothing about somebody who declined the cookies, and only “own” for whoever runs DeFiMon', async ({ page }) => {
  await page.addInitScript(key => { if (!localStorage.getItem('own-browser')) localStorage.setItem(key, 'denied'); }, consentStorageKey); const asked = await open(page, '/?utm_source=x', 'https://t.co/'); await check(page); expect(asked.map(a => a.what)).toEqual(['check']);
  await page.evaluate(key => { localStorage.setItem(key, '1'); localStorage.setItem('own-browser', '1'); }, NOT_COUNTED); await check(page); await expect.poll(() => told(asked)).toEqual([{ address: wallet, own: '1' }]);
});
