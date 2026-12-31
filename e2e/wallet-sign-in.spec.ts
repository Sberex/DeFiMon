import { test, expect, type Page, type Route } from '@playwright/test';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { createSignIn } from '../server/sign-in';
import { example } from '../src/example';
import type { MyAnswers } from '../src/address-questions';
import { SIGN_IN_FIRST } from '../src/site';
// Signing in with a wallet (docs/operations/wallet-sign-in.md). The wallet is a key made for one test. The text and the signature go
// through the real server, and the private routes below open only for a request that the server's own check accepts.
const guard = createSignIn('browser-tests-only'), friend = `0x${'27'.repeat(20)}`, hot = `0x${'45'.repeat(20)}`;
const paid = (id: string, day: string, usd: number, address: string, answer: 'mine' | 'person' | 'new-money') => ({ id, time: `2026-${day}T12:00:00.000Z`, network: 'ethereum' as const, hash: `0x${id}`, usd, coins: `${usd} USDC`, address, answer });
const answers = (address: string): MyAnswers => ({ address, updatedAt: '2026-11-02T00:00:00.000Z', waiting: false, answers: [
  { key: 'exchange:Kraken', direction: 'in', name: 'Kraken', addresses: [hot], usd: 5_300, answer: 'mine', payments: [paid('b1', '10-05', 5_000, hot, 'mine'), paid('b2', '10-09', 300, hot, 'mine')], unlisted: 1, savedAt: '2026-11-02T00:00:00.000Z', signedIn: false },
  { key: `address:${friend}`, direction: 'in', name: null, addresses: [friend], usd: 3_000, answer: 'person', payments: [paid('a1', '10-20', 3_000, friend, 'person')], unlisted: 0, savedAt: '2026-11-02T00:00:00.000Z', signedIn: true }] });
interface Site { visibleTo: null | 'everyone' | 'owner'; changes: unknown[]; signed: string[]; asked: string[]; /** In SIGN_IN_FIRSTS: closed from the first sign-in on. */ secret?: 'waiting' | 'locked' }
/** The wallet whose sign-in the server's own check finds in a request. */
const ownerOf = (r: Route) => { const q = r.request(), u = new URL(q.url()), h = q.headers(); return guard.who({ method: q.method(), originalUrl: u.pathname + u.search, get: (n: string) => h[n.toLowerCase()] } as never)?.address; };
/** Opens History of a new wallet in a browser that has that wallet, on the given account. */
async function open(page: Page, { wallet = 'owner', section = 'history', secret }: { wallet?: 'owner' | 'other' | 'none'; section?: string; secret?: Site['secret'] } = {}) {
  const owner = privateKeyToAccount(generatePrivateKey()), other = privateKeyToAccount(generatePrivateKey()), holder: PrivateKeyAccount = wallet === 'other' ? other : owner, site: Site = { visibleTo: null, changes: [], signed: [], asked: [], secret };
  if (wallet !== 'none') {
    await page.exposeFunction('testSign', async (method: string, params: string[]) => { site.asked.push(method); if (method !== 'personal_sign') return null; site.signed.push(Buffer.from(params[0]!.slice(2), 'hex').toString()); return holder.signMessage({ message: { raw: params[0] as `0x${string}` } }); });
    await page.addInitScript(address => {
      const w = window as unknown as { refuse?: boolean; testSign(method: string, params?: unknown[]): Promise<string> };
      const provider = { on() {}, removeListener() {}, request: async ({ method, params }: { method: string; params?: unknown[] }) => { if (method === 'eth_requestAccounts') { await w.testSign(method); return [address]; } if (method === 'eth_chainId') return '0x1'; if (w.refuse) throw Object.assign(new Error('no'), { code: 4001 }); return w.testSign(method, params); } };
      const tell = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: { provider, info: { uuid: 'test', name: 'Test wallet', icon: 'data:image/svg+xml;base64,PHN2Zy8+' } } })); window.addEventListener('eip6963:requestProvider', tell);
    }, holder.address);
  }
  const isOwner = (r: Route) => ownerOf(r) === owner.address, visitor = `10.${[0, 0, 0].map(() => Math.floor(Math.random() * 256)).join('.')}`;
  // The server counts the sign-ins of one visitor, and each test is a visitor of its own.
  await page.route('**/api/auth/*', r => r.continue({ headers: { ...r.request().headers(), 'cf-connecting-ip': visitor } }));
  const saved = (mine: boolean) => ({ wallet: { address: owner.address, lastCheckedAt: '2026-12-02T02:00:00.000Z', manualLiquidationPrices: [], ...(mine || site.visibleTo !== 'owner' ? { historySchedule: { enabled: true, intervalHours: 24, enabledAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z' } } : {}) }, persistence: { mode: 'drive', synced: true }, ...(mine || site.visibleTo !== 'owner' ? {} : { closed: true }) });
  const hidden = (r: Route) => site.secret === 'locked' && !isOwner(r), refuse = (r: Route) => r.fulfill({ status: 401, json: { error: SIGN_IN_FIRST, code: 'sign-in', now: Date.now() } });
  const no = (r: Route) => site.secret === 'locked' ? refuse(r) : r.fulfill({ status: 401, json: { error: 'Sign in with this wallet to see this.', code: 'sign-in', now: Date.now() } });
  await page.route('**/api/rewards/*', r => hidden(r) ? refuse(r) : r.fulfill({ json: { address: owner.address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] } }));
  await page.route('**/api/portfolio/*', r => hidden(r) ? refuse(r) : r.fulfill({ json: { ...structuredClone(example), address: owner.address, walletHistory: saved(isOwner(r)) } }));
  await page.route(/\/api\/wallet-history\/0x[0-9a-f]{40}$/i, r => hidden(r) ? refuse(r) : r.fulfill({ json: saved(isOwner(r)) }));
  await page.route(/\/api\/wallet-history\/0x[0-9a-f]{40}\/(months|progress|recent)$/i, r => (site.visibleTo === 'owner' || site.secret === 'locked') && !isOwner(r) ? no(r) : r.fulfill({ status: 404, json: { error: 'No history yet.' } }));
  await page.route('**/api/wallet-history/*/access', r => { const who = ownerOf(r); if (who === other.address && r.request().url().includes(who)) return r.fulfill({ json: { visibleTo: null } }); if (!isOwner(r)) return no(r); if (site.secret) site.secret = 'locked'; if (r.request().method() === 'POST') { const v = r.request().postDataJSON() as { visibleTo?: Site['visibleTo'] }; if (v.visibleTo) site.visibleTo = v.visibleTo; } return r.fulfill({ json: { visibleTo: site.visibleTo, ...(site.secret ? { secret: true } : {}) } }); });
  await page.route('**/api/wallet-history/*/answers', r => isOwner(r) ? r.fulfill({ json: answers(owner.address.toLowerCase()) }) : no(r));
  await page.route('**/api/wallet-history/*/answers/change', r => { if (!isOwner(r)) return no(r); site.changes.push(r.request().postDataJSON()); return r.fulfill({ json: { saved: true } }); });
  await page.goto(`/?wallet=${owner.address}&section=${section}`); if (secret !== 'locked') await expect(page.locator('.loaded-wallet-context')).toContainText(owner.address);
  return { owner, other, site };
}
const signIn = async (page: Page) => { await page.getByRole('button', { name: 'Sign in with wallet' }).click(); await page.getByRole('button', { name: 'Sign in with Test wallet' }).click(); };
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`the owner signs in, changes an answer and closes the pages on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const { owner, site } = await open(page), mine = page.getByRole('region', { name: 'My answers' }), short = `${owner.address.slice(0, 6)}…${owner.address.slice(-4)}`;
  const button = page.getByRole('button', { name: 'Sign in with wallet' }); await expect(button).toBeVisible(); expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44); await expect(mine).toHaveCount(0); expect(site.asked).toEqual([]);
  await page.screenshot({ path: `test-results/sign-in-open-${width}.png` }); await button.click(); const dialog = page.getByRole('dialog', { name: 'Sign in with wallet' }); await expect(dialog).toContainText(`Sign a short text with ${short}`); await dialog.screenshot({ path: `test-results/sign-in-dialog-${width}.png` });
  // A refusal in the wallet changes nothing, and the second try works.
  await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = true; }); await page.getByRole('button', { name: 'Sign in with Test wallet' }).click(); await expect(page.getByRole('alert')).toHaveText('You are not signed in. Nothing was changed.');
  await page.evaluate(() => { (window as unknown as { refuse: boolean }).refuse = false; }); await page.getByRole('button', { name: 'Try again' }).click(); await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.locator('.loaded-wallet-context')).toContainText(`Signed in with ${short}`); expect(site.signed).toHaveLength(1); expect(site.signed[0]).toContain('It is not a transaction and costs nothing.'); expect(site.signed[0]).toContain(`127.0.0.1:3001 wants you to sign in with your Ethereum account:\n${owner.address}`);
  await mine.getByRole('button', { name: 'See my answers' }).click(); await expect(mine).toContainText('2 answers, largest first.'); await expect(mine).toContainText('Saved without signing in. Check that it is right.'); expect(await wide(page)).toBeLessThanOrEqual(0); await mine.screenshot({ path: `test-results/my-answers-${width}.png` });
  await mine.getByRole('button', { name: 'Change the answer about Kraken, came in' }).click(); await expect(mine.getByRole('heading', { name: 'What is the money from Kraken?' })).toBeFocused(); await expect(mine.getByRole('radio', { name: 'Mine, another wallet or account' })).toBeChecked(); await expect(mine.getByRole('button', { name: 'Save the change' })).toBeDisabled();
  await mine.getByText('New money, such as salary').click(); await mine.screenshot({ path: `test-results/my-answers-change-${width}.png` }); await mine.getByRole('button', { name: 'Save the change' }).click(); await expect(mine).toContainText('The change is saved.'); await expect(mine.getByRole('button', { name: 'Correct my history now' })).toBeVisible();
  expect(site.changes).toEqual([{ basedOn: '2026-11-02T00:00:00.000Z', key: 'exchange:Kraken', direction: 'in', answer: 'new-money' }]);
  await page.getByRole('radio', { name: /Only me/ }).check(); await expect(page.getByRole('region', { name: 'Who can see this wallet' })).toContainText('Closed to everyone else within a few minutes, also in Claude and ChatGPT.'); expect(site.visibleTo).toBe('owner'); expect(await wide(page)).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/only-me-${width}.png` });
  // The sign-in outlives a reload, no other code can read its key, and nothing of it is in the address or a cookie.
  await page.reload(); await expect(page.locator('.loaded-wallet-context')).toContainText('Signed in with'); await expect(page.getByRole('radio', { name: /Only me/ })).toBeChecked(); await expect(page.getByRole('region', { name: 'Automatic history' }).or(page.getByRole('region', { name: 'History months' })).first()).toBeVisible();
  expect(await page.evaluate(async () => { const db = await new Promise<IDBDatabase>(ok => { const r = indexedDB.open('defimon-sign-in'); r.onsuccess = () => ok(r.result); }), kept = await new Promise<{ key: CryptoKeyPair }>(ok => { const r = db.transaction('kept').objectStore('kept').get('vault'); r.onsuccess = () => ok(r.result); }); db.close(); return [kept.key.privateKey.extractable, document.cookie, location.href.includes('session')]; })).toEqual([false, '', false]);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await expect(page.getByRole('heading', { name: 'The owner of this wallet keeps this page private' })).toBeVisible(); await expect(mine).toHaveCount(0); await page.screenshot({ path: `test-results/private-page-${width}.png` });
  await page.reload(); await expect(page.getByRole('heading', { name: 'The owner of this wallet keeps this page private' })).toBeVisible();
  // Signing in on the closed page brings everything back, the settings too.
  await signIn(page); await expect(page.getByRole('radio', { name: /Only me/ })).toBeChecked(); await expect(mine).toBeVisible(); await expect(page.getByRole('heading', { name: 'The owner of this wallet keeps this page private' })).toHaveCount(0);
});
test('Alerts closes with History, and “Sign out everywhere” asks first', async ({ page }) => {
  const { site } = await open(page, { section: 'alerts' }); await signIn(page); await page.getByRole('radio', { name: /Only me/ }).check(); await expect.poll(() => site.visibleTo).toBe('owner');
  await page.getByRole('button', { name: 'Sign out everywhere' }).click(); await page.getByRole('button', { name: 'Yes, sign out everywhere' }).click(); await expect(page.getByRole('region', { name: 'Alerts' }).getByRole('heading', { name: 'The owner of this wallet keeps this page private' })).toBeVisible();
});
for (const [name, width, height] of [['a computer', 1280, 900], ['a phone', 390, 844]] as const) test(`a private wallet is shown to its owner only on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); const { owner } = await open(page, { section: 'overview', secret: 'locked' }), closed = page.getByRole('region', { name: 'Sign in', exact: true });
  await expect(closed).toContainText(`Sign in with ${owner.address.slice(0, 6)}…${owner.address.slice(-4)} to see this page.`); expect(await page.locator('body').innerText()).not.toMatch(/is private|secret/i); await expect(page.locator('[class*="private" i],[aria-label*="private" i]')).toHaveCount(0); await expect(page.locator('.loaded-wallet-context')).toHaveCount(0); await expect(page.locator('.dashboard-content')).toBeHidden(); await expect(page.getByRole('alert')).toHaveCount(0); expect(await wide(page)).toBeLessThanOrEqual(0); await page.screenshot({ path: `test-results/private-wallet-${width}.png` });
  // Pages about markets stay open.
  await page.goto(`/?wallet=${owner.address}&section=cookbook`); await expect(closed).toBeVisible(); await expect(page.locator('.dashboard-content')).toBeVisible(); await page.goto(`/?wallet=${owner.address}&section=overview`);
  await signIn(page); await expect(page.locator('.loaded-wallet-context')).toContainText('Signed in with'); await expect(closed).toHaveCount(0); await expect(page.locator('.dashboard-content')).toContainText('Net value');
  // Signing out takes everything about the wallet off the page.
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await expect(closed).toBeVisible(); await expect(page.locator('.loaded-wallet-context')).toHaveCount(0); await expect(page.locator('.dashboard-content')).toBeHidden();
});
for (const wallet of ['owner', 'other'] as const) test(`the name of a private wallet leads ${wallet === 'owner' ? 'its owner' : 'nobody else'} to the address`, async ({ page }) => {
  const { owner, other } = await open(page, { wallet, section: 'overview', secret: 'locked' }), closed = page.getByRole('region', { name: 'Sign in', exact: true }), short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`; const tried: number[] = [];
  await page.route('**/api/ens/*', r => { const who = ownerOf(r); tried.push(who === owner.address ? 200 : who ? 403 : 401); return who === owner.address ? r.fulfill({ json: { name: 'alice.eth', address: owner.address } }) : r.fulfill({ status: who ? 403 : 401, json: { error: SIGN_IN_FIRST, code: 'sign-in', now: Date.now() } }); });
  await page.goto('/?wallet=alice.eth&section=overview'); await expect(closed).toContainText('Sign in with the wallet behind alice.eth to see this page.'); await expect(page.locator('.dashboard-content')).toBeHidden(); await expect(page.getByRole('alert')).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign in with wallet' }).click(); await expect(page.getByRole('dialog')).toContainText('Sign a short text with the wallet behind alice.eth'); expect((await page.content()).toLowerCase()).not.toContain(owner.address.slice(2, 6).toLowerCase()); await page.getByRole('button', { name: 'Sign in with Test wallet' }).click();
  if (wallet === 'other') { await expect(closed).toContainText(`You are signed in with ${short(other.address)}, which is another wallet.`); expect(page.url()).toContain('wallet=alice.eth'); expect(page.url()).not.toContain('0x'); expect(tried).not.toContain(200); return; }
  await expect(page.locator('.loaded-wallet-context')).toContainText('Signed in with'); await expect(closed).toHaveCount(0); await expect(page.locator('.dashboard-content')).toContainText('Net value');
  // Signed in already: the name opens the wallet at once.
  await page.goto('/?wallet=alice.eth&section=overview'); await expect(page.locator('.dashboard-content')).toContainText('Net value'); await expect(closed).toHaveCount(0);
});
test('the first sign-in locks a private wallet, and the page says so', async ({ page }) => {
  await open(page, { secret: 'waiting' }); await signIn(page); await expect(page.getByRole('region', { name: 'Who can see this wallet' })).toContainText('Only you can see this wallet.'); await expect(page.getByRole('radio', { name: /Only me/ })).toHaveCount(0);
  await page.getByRole('button', { name: 'Sign out', exact: true }).click(); await expect(page.getByRole('region', { name: 'Sign in', exact: true })).toBeVisible();
});
test('another account of the wallet app, or no wallet at all, opens nothing', async ({ page, browser }) => {
  const { owner, other, site } = await open(page, { wallet: 'other' }), short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`; await signIn(page);
  await expect(page.getByRole('alert')).toHaveText(`Test wallet is on ${short(other.address)}. This page is about ${short(owner.address)}. Choose that account in Test wallet and try again.`); expect(site.signed).toEqual([]); await page.getByRole('button', { name: 'Close' }).click(); await expect(page.getByRole('button', { name: 'Sign in with wallet' })).toBeVisible();
  const second = await browser.newPage(); await open(second, { wallet: 'none' }); await second.getByRole('button', { name: 'Sign in with wallet' }).click(); await expect(second.getByRole('dialog')).toContainText('No wallet found in this browser'); await second.close();
  const phone = await browser.newPage({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', viewport: { width: 390, height: 844 } }), { owner: his } = await open(phone, { wallet: 'none' }); await phone.getByRole('button', { name: 'Sign in with wallet' }).click();
  const link = phone.getByRole('link', { name: 'Open in MetaMask' }); await expect(link).toHaveAttribute('href', 'https://link.metamask.io/dapp/app.sberex.com'); const links = phone.getByRole('link', { name: /^Open in / }); await expect(links).toHaveCount(5); for (const l of await links.all()) expect((await l.getAttribute('href'))!.toLowerCase()).not.toContain(his.address.slice(2).toLowerCase()); expect(await wide(phone)).toBeLessThanOrEqual(0); expect((await phone.getByRole('button', { name: 'Copy the link' }).boundingBox())!.height).toBeGreaterThanOrEqual(44); await phone.getByRole('dialog').screenshot({ path: 'test-results/sign-in-phone-no-wallet.png' }); await phone.close();
});
