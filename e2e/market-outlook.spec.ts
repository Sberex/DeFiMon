import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test, expect, type Page } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { createSignIn } from '../server/sign-in';
import { example } from '../src/example';
import { MARKET_REPORT } from '../src/market-report';
// /marketoutlook (docs/website/market-outlook.md). The wallet is a key made for one test, and the real server checks its signature.
// A server of its own sends the file, as slowly as the real one may: the download must outlive the change to Simple view. (A download that
// Playwright intercepts always ends as "canceled".)
let files = '', sender: Server;
test.beforeAll(async () => { sender = createServer((_q, r) => { setTimeout(() => { r.writeHead(200, { 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename=${MARKET_REPORT.file}` }); r.write('%PDF-1.4'); setTimeout(() => r.end(' test'), 500); }, 700); }).listen(0, '127.0.0.1'); await new Promise(ok => sender.once('listening', ok)); files = `http://127.0.0.1:${(sender.address() as AddressInfo).port}/`; });
test.afterAll(() => { sender.close(); });
const guard = createSignIn('browser-tests-only');
async function open(page: Page, hasWallet = true) {
  const owner = privateKeyToAccount(generatePrivateKey()), seen = { pages: [] as unknown[], fails: false, asked: 0 };
  if (hasWallet) {
    await page.exposeFunction('testSign', (raw: `0x${string}`) => owner.signMessage({ message: { raw } }));
    await page.addInitScript(address => {
      const w = window as unknown as { testSign(raw: unknown): Promise<string> }, provider = { on() {}, removeListener() {}, request: async ({ method, params }: { method: string; params?: unknown[] }) => method === 'eth_requestAccounts' ? [address] : method === 'eth_chainId' ? '0x1' : w.testSign(params![0]) };
      window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { provider, info: { uuid: 'test', name: 'Test wallet', icon: 'data:image/svg+xml;base64,PHN2Zy8+' } } })));
    }, owner.address);
  }
  const visitor = `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join('.')}`;
  await page.route('**/api/auth/*', r => { if (r.request().url().endsWith('/session')) seen.pages.push(r.request().postDataJSON().page); return r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': visitor } }); });
  await page.route('**/api/wallet-history/*/access', r => r.fulfill({ json: { visibleTo: null } }));
  await page.route('**/api/rewards/*', r => r.fulfill({ json: { address: owner.address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/portfolio/*', r => r.fulfill({ json: { ...structuredClone(example), address: owner.address } }));
  await page.route('**/api/market-report/*', r => {
    seen.asked++; const q = r.request(), u = new URL(q.url()), h = q.headers(), who = guard.who({ method: q.method(), originalUrl: u.pathname, get: (n: string) => h[n.toLowerCase()] } as never)?.address;
    if (who !== owner.address) return r.fulfill({ status: 401, json: { error: 'no', code: 'sign-in', now: Date.now() } });
    return seen.fails ? r.fulfill({ status: 503, json: { error: 'The report can’t be downloaded right now. Try again in a few minutes.' } }) : r.fulfill({ json: { path: files } });
  });
  await page.goto('/marketoutlook'); await expect(page.getByRole('heading', { name: MARKET_REPORT.title })).toBeVisible();
  return { owner, seen };
}
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`a sign-in brings the report and then Simple view on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const { owner, seen } = await open(page), button = page.getByRole('button', { name: 'Sign in with wallet to get the report' });
  await expect(button).toBeVisible(); expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44); expect(seen.asked).toBe(0); expect(await wide(page)).toBeLessThanOrEqual(0); await page.locator('.market-outlook-cover').evaluate((i: HTMLImageElement) => i.decode()); await page.screenshot({ path: `test-results/market-outlook-${width}.png`, fullPage: true });
  await button.click(); await expect(page.getByRole('dialog')).toContainText('Sign a short text with your wallet to show that it is yours.');
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: 'Sign in with Test wallet' }).click(); expect((await download).suggestedFilename()).toBe(MARKET_REPORT.file); expect(await (await download).failure()).toBeNull();
  await expect(page).toHaveURL(`/?wallet=${owner.address}`); await expect(page.locator('.loaded-wallet-context')).toContainText('Signed in with'); await expect(page.getByRole('heading', { name: 'Simple view', level: 1 })).toBeVisible(); expect(seen.pages).toEqual(['marketoutlook']);
  const notice = page.getByRole('region', { name: 'Your report' }); await expect(notice).toContainText('Your report is downloading.'); await expect(notice.getByRole('link', { name: 'download it here' })).toHaveAttribute('href', files); expect(await wide(page)).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/market-outlook-after-${width}.png` });
  await notice.getByRole('button', { name: 'Close' }).click(); await expect(notice).toHaveCount(0);
  // Signed in already: one button, without another signature.
  await page.goto('/marketoutlook'); const again = page.getByRole('button', { name: `Get the report with ${owner.address.slice(0, 6)}…${owner.address.slice(-4)}` }); await expect(page.getByRole('button', { name: 'Use another wallet' })).toBeVisible(); expect(await wide(page)).toBeLessThanOrEqual(0);
  seen.fails = true; await again.click(); await expect(page.getByRole('alert')).toHaveText('The report can’t be downloaded right now. Try again in a few minutes.'); await expect(page).toHaveURL(/\/marketoutlook\/?$/);
  seen.fails = false; const second = page.waitForEvent('download'); await again.click(); await second; expect(seen.pages).toHaveLength(1);
});
test('a phone without a wallet opens this page in the wallet’s app', async ({ browser }) => {
  const page = await browser.newPage({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', viewport: { width: 390, height: 844 } }); await open(page, false);
  await page.getByRole('button', { name: 'Sign in with wallet to get the report' }).click(); await expect(page.getByRole('link', { name: 'Open in MetaMask' })).toHaveAttribute('href', 'https://link.metamask.io/dapp/app.sberex.com/marketoutlook'); await page.close();
});
