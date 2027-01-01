// Verify the actual static artifact, including root/custom-domain or repository-path assets and API routing.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { resolve, extname, sep } from 'node:path';
import { chromium, expect } from '@playwright/test';
import { OFFER_KEY } from '../src/report-offer.js';
import { combinedExample } from '../src/example.js';
const liveFixture = structuredClone(combinedExample);
let tokenIndex = 1;
for (const protocol of liveFixture.protocols) for (const position of protocol.positions) for (const asset of position.assets) asset.address = `0x${(tokenIndex++).toString(16).padStart(40, '0')}`;
const basePath = process.env.PAGES_BASE_PATH || '/DeFiMon/';
const gaId = process.env.PAGES_GA_MEASUREMENT_ID || '';
// With several comma-separated servers the site starts on the first one.
const apiOrigin = (process.env.PAGES_API_BASE_URL || '').split(',')[0].trim().replace(/\/$/, '');
const root = resolve('dist');
const optionsHtml = await readFile(resolve(root,'options/index.html'),'utf8');
expect(optionsHtml).toContain('noindex,nofollow,noarchive');
expect(await readFile(resolve(root,'index.html'),'utf8')).not.toContain('noindex,nofollow,noarchive');
expect(await readFile(resolve(root,'marketoutlook/index.html'),'utf8')).toMatch(/<title>Bitcoin and Ether: 2027 outlook · DeFiMon<\/title>/);
expect(await readFile(resolve(root,'admin/index.html'),'utf8')).toMatch(/noindex,nofollow,noarchive[^]*<title>DeFiMon<\/title>/);
// A public page until 1 January 2027, now a part of /admin.
expect(existsSync(resolve(root,'protocols'))).toBe(false);
const mime: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff' };
const server = createServer(async (req, res) => {
  const path = new URL(req.url!, 'http://localhost').pathname;
  if (!path.startsWith(basePath)) { res.writeHead(404).end(); return; }
  const file = resolve(root, decodeURIComponent(path.slice(basePath.length)) || 'index.html');
  if (!file.startsWith(root + sep)) { res.writeHead(404).end(); return; }
  try { res.setHeader('Content-Type', mime[extname(file)] || 'application/octet-stream'); res.end(await readFile(file)); }
  catch { res.writeHead(404).end(); }
});
server.listen(0, '127.0.0.1');
await new Promise<void>(resolve => server.once('listening', resolve));
const address = server.address();
if (!address || typeof address === 'string') throw new Error('Missing test port');
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || (existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined) });
try {
  const page = await browser.newPage();
  // The popup about the report would stand before the page on the days it is shown.
  await page.addInitScript(key => localStorage.setItem(key, 'seen'), OFFER_KEY);
  const errors: string[] = [], assets: number[] = [], apiRequests: string[] = [], counted: string[] = [], came: string[] = [];
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.url().includes('/assets/')) assets.push(response.status()); });
  await page.route('**/api/**', route => {
    // Counts of opened pages for /admin (src/count-page.ts): the page's name, and once for a visit how it came.
    if (route.request().url().includes('/api/page-opened/')) { counted.push(route.request().url()); return route.fulfill({ status: 204 }); }
    if (route.request().url().endsWith('/api/came')) { came.push(route.request().postData() ?? ''); return route.fulfill({ status: 204 }); }
    apiRequests.push(route.request().url());
    if (route.request().url().endsWith('/safety-grades')) return route.fulfill({ json: { schemaVersion: 1, asOfSec: Math.floor(Date.now() / 1000), publicationStatus: 'current', methodologyVersion: '10.57', grades: [{ id: 'usdc-circle', grade: 'A+', score: 87, ratingStatus: 'rated' }] } });
    return route.fulfill({ json: route.request().url().includes('/portfolio/') ? liveFixture : route.request().url().endsWith('/recommendations') ? { alternatives: [], coverage: [], checkedAt: new Date().toISOString() } : { address: combinedExample.address, status: 'ok', networks: [] } });
  });
  // Analytics: serve an empty stand-in for Google's script so the check sends nothing to Google.
  const gaScripts: string[] = [];
  await page.route('https://www.googletagmanager.com/**', route => { gaScripts.push(route.request().url()); return route.fulfill({ contentType: 'text/javascript', body: '' }); });
  await page.route('https://*.google-analytics.com/**', route => route.abort());
  const url = `http://127.0.0.1:${address.port}${basePath}`;
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'Your DeFi money in plain words.' })).toBeVisible();
  const layer = async () => JSON.parse(await page.evaluate(() => JSON.stringify(((window as unknown as { dataLayer?: IArguments[] }).dataLayer ?? []).map(entry => Array.from(entry))))) as unknown[][];
  if (gaId) {
    // Consent Mode: both defaults precede 'config'; EEA/UK/CH start denied; the banner asks until the visitor chooses.
    const start = await layer();
    const commands = start.map(entry => entry[0] === 'js' ? 'js' : `${entry[0]}:${entry[1]}`);
    expect(commands.slice(0, 4)).toEqual(['consent:default', 'consent:default', 'js', `config:${gaId}`]);
    expect(start[0][2]).toMatchObject({ analytics_storage: 'denied', ad_storage: 'denied', region: expect.arrayContaining(['DE', 'GB', 'CH']) });
    expect(start[1][2]).toMatchObject({ analytics_storage: 'granted', ad_storage: 'denied' });
    const banner = page.getByRole('region', { name: 'Cookie choice' });
    await expect(banner).toBeVisible();
    await banner.getByRole('button', { name: 'Accept' }).click();
    await expect(banner).toBeHidden();
    expect((await layer()).at(-1)).toEqual(['consent', 'update', { ad_storage: 'denied', ad_user_data: 'denied', ad_personalization: 'denied', analytics_storage: 'granted' }]);
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Your DeFi money in plain words.' })).toBeVisible();
    await expect(banner).toBeHidden();
    expect((await layer()).slice(0, 3).map(entry => entry[1])).toEqual(['default', 'default', 'update']);
    await page.getByRole('button', { name: 'Cookie settings' }).click();
    await expect(banner).toContainText('Current choice: accepted');
    await banner.getByRole('button', { name: 'Decline' }).click();
    expect((await layer()).at(-1)).toMatchObject(['consent', 'update', { analytics_storage: 'denied' }]);
    await page.getByRole('button', { name: 'Cookie settings' }).click();
    await banner.getByRole('button', { name: 'Accept' }).click();
  } else {
    await expect(page.getByRole('region', { name: 'Cookie choice' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Cookie settings' })).toHaveCount(0);
  }
  await expect(page.getByRole('link', { name: 'DeFiMon home' })).toHaveAttribute('href', basePath);
  await page.getByRole('button', { name: /Explore an example/ }).click();
  await expect(page.getByText(/An example with made-up amounts/)).toBeVisible();
  await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Wallet overview', exact: true }).click();
  await expect(page.getByText(/Example only — all balances/)).toBeVisible();
  await page.getByLabel('Wallet address', { exact: true }).fill(combinedExample.address);
  await page.getByRole('button', { name: 'Check wallet' }).click();
  if (!apiOrigin) {
    await expect(page.getByRole('alert')).toContainText('Live wallet checks are not configured');
    expect(apiRequests).toEqual([]);
  } else {
    await expect(page.getByRole('region', { name: 'Wallet results' })).toBeVisible();
    await expect.poll(() => apiRequests.length).toBe(3);
    await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Recommendations', exact: true }).click();
    await expect.poll(() => apiRequests.length).toBe(4);
    expect(apiRequests.every(url => new URL(url).origin === new URL(apiOrigin).origin)).toBe(true);
  }
  expect([...new Set(counted.map(url => url.replace(apiOrigin, '')))].sort()).toEqual(apiOrigin ? ['/api/page-opened/overview', '/api/page-opened/recommendations', '/api/page-opened/simple?visit=1&came=landing%3Dsimple'] : []);
  // How the visitor came is told once, for the wallet that was checked.
  expect(came.map(body => Object.fromEntries(new URLSearchParams(body)))).toEqual(apiOrigin ? [{ address: combinedExample.address, landing: 'simple', page: 'overview', how: 'typed' }] : []);
  if (gaId) {
    expect(new Set(gaScripts)).toEqual(new Set([`https://www.googletagmanager.com/gtag/js?id=${gaId}`]));
    await page.getByRole('navigation', { name: 'Dashboard sections' }).getByRole('button', { name: 'Risk assessment', exact: true }).click();
    const all = await layer();
    const sent = JSON.stringify(all);
    const views = all.filter(entry => entry[0] === 'event' && entry[1] === 'page_view').map(entry => entry[2] as { page_location: string; page_title: string });
    expect(views.map(view => view.page_title)).toContain('DeFiMon · Risk assessment');
    expect(views.find(view => view.page_title === 'DeFiMon · Risk assessment')!.page_location).toContain('section=risk');
    expect(sent.toLowerCase()).not.toContain(combinedExample.address.toLowerCase().slice(2));
  } else expect(gaScripts).toEqual([]);
  expect(assets.length).toBeGreaterThan(0);
  expect(assets.every(status => status === 200)).toBe(true);
  expect(errors).toEqual([]);
  console.log(`GitHub Pages artifact passed: configured base-path assets, home link, example, live API configuration${gaId ? ', consent banner, and wallet-free Analytics page views' : ''}.`);
} finally { await browser.close(); server.close(); server.closeAllConnections(); }
