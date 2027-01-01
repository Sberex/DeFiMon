import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../config/config.json' with { type: 'json' };
import { createApp } from '../server/app.js';
import { createWalletHistoryStore } from '../server/wallet-history-store.js';
import { callerOf } from '../server/chatgpt/check-source.js';
import type { AdminUsage, AdminWallet } from '../src/admin.js';
import { broughtBy, daysOf, figures, moreAbout } from '../src/admin-figures.js';
import { addWay, appName, arrivalFrom, mergeWays, NOT_SAID, parseArrival, placeName, siteName, wayName, type Arrival } from '../src/arrival.js';
import { readArrival } from '../src/count-page.js';
import { example } from '../src/example.js';
import { postLink } from '../src/PostLink.js';
import { SITE } from '../src/site.js';
import { emptyDay, usagePages } from '../src/usage.js';
import { mergeWalletHistory, parseWalletHistory } from '../src/wallet-history.js';
// How people reached DeFiMon (docs/website/where-people-come-from.md). Every address here is invented.
const A = `0x${'a1'.repeat(20)}`, B = `0x${'b2'.repeat(20)}`, C = `0x${'c3'.repeat(20)}`, HIDDEN = `0x${'d4'.repeat(20)}`, DAY = 86_400_000, isPage = (n: string) => Object.hasOwn(usagePages, n), from = (said: Record<string, unknown>) => arrivalFrom(said, isPage);
const undo: (() => unknown)[] = []; afterEach(async () => { vi.restoreAllMocks(); vi.unstubAllEnvs(); for (const f of undo.splice(0).reverse()) await f(); });

describe('what is said about the way here', () => {
  it('keeps the website, the words of the link, the pages and the way the address came', () => {
    expect(from({ site: 'www.Reddit.com', source: 'Reddit', medium: 'social', campaign: 'Report 2027', landing: 'marketoutlook', page: 'simple', how: 'typed', app: 'Telegram' })).toEqual({ site: 'reddit.com', source: 'reddit', medium: 'social', campaign: 'report 2027', app: 'Telegram', landing: 'marketoutlook', page: 'simple', how: 'typed' });
  });
  it('drops what it does not know, and words that could name a person', () => {
    for (const site of ['localhost', '1.2.3.4', 'x.com/page', '<b>.com', `${'a'.repeat(80)}.com`, '', null, ['x.com']]) expect(siteName(site)).toBeNull();
    for (const word of [A, `ref ${A.slice(0, 12)}`, 'somebody@example.com', '380501234567', 'f'.repeat(32), '<script>', '=1+1', '', 5, null]) expect(from({ source: word, campaign: word })).toBeNull();
    expect(from({ landing: 'nowhere', page: 'constructor', how: 'phone', ip: '1.2.3.4', country: 'UA' })).toBeNull(); expect(from({ campaign: 'z'.repeat(200) })!.campaign).toHaveLength(60);
  });
  it('gives the same place one name', () => {
    for (const [name, all] of Object.entries({ X: ['t.co', 'x.com', 'mobile.twitter.com', 'twitter', 'X'], Reddit: ['old.reddit.com', 'com.reddit.frontpage', 'reddit'], Telegram: ['t.me', 'web.telegram.org', 'org.telegram.messenger'], Google: ['google.com', 'google.com.ua', 'google.de', 'google.co.uk'], Gmail: ['mail.google.com'], Gemini: ['gemini.google.com'], 'ChatGPT website': ['chatgpt.com'], 'Another page of DeFiMon': [new URL(SITE).host] })) for (const said of all) expect(placeName(said), said).toBe(name);
    for (const other of ['notx.com', 'googleads.example', 'blog.example.com']) expect(placeName(other)).toBe(other);
  });
  it('names a visit by the words of its link, then its website, then its app', () => {
    const all: Arrival = { source: 'telegram', campaign: 'launch', site: 't.co', app: 'X' }; expect(wayName(all)).toBe('Telegram · launch'); expect(wayName({ ...all, campaign: undefined, source: undefined })).toBe('X'); expect(wayName({ app: 'MetaMask app' })).toBe('MetaMask app'); expect(wayName({ landing: 'simple' })).toBe(NOT_SAID);
  });
  it('knows the apps that open links themselves, and never takes the phone or the version', () => {
    expect(appName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605 MetaMaskMobile/7.1')).toBe('MetaMask app'); expect(appName('Mozilla/5.0 (Linux; Android 15) Chrome/140 Telegram-Android/11.2 (Google Pixel 9)')).toBe('Telegram'); for (const plain of [undefined, 'Mozilla/5.0 (Windows NT 10.0) Chrome/140 Safari/537.36']) expect(appName(plain)).toBeUndefined();
  });
  it('names the program and the tool of a plugin', () => {
    expect(callerOf({ 'user-agent': 'claude-code/2.1 (cli)' }, { params: { name: 'get_portfolio' } })).toEqual({ app: 'claude-code', tool: 'get_portfolio' }); expect(callerOf({ 'user-agent': 'python-requests/2.32' })).toEqual({ app: 'python-requests' }); expect(callerOf({ 'user-agent': 'Mozilla/5.0 (X11)' })).toEqual({ app: 'A browser' }); expect(callerOf({})).toBeUndefined();
  });
});

describe('the page', () => {
  const read = (search: string, referrer: string) => readArrival({ search, hostname: 'app.sberex.com' }, referrer);
  it('reads the website that led here and the words of the link', () => {
    expect(read('?utm_source=x&utm_campaign=launch&wallet=0x1', 'https://t.co/abc')).toEqual({ came: { site: 't.co', source: 'x', campaign: 'launch' }, inside: false }); expect(read('?ref=forum&utm_source=', '')).toEqual({ came: { source: 'forum' }, inside: false }); expect(read('', 'android-app://org.telegram.messenger/')).toMatchObject({ came: { site: 'org.telegram.messenger' } });
  });
  it('takes the way along from one page of DeFiMon to another, and believes nobody else about it', () => {
    const carried = `?came=${encodeURIComponent('site=reddit.com&landing=simple')}`; expect(read(carried, 'https://app.sberex.com/')).toEqual({ came: { site: 'reddit.com', landing: 'simple' }, inside: true }); expect(read(carried, 'https://bad.example/')).toEqual({ came: { site: 'bad.example' }, inside: false }); expect(read('', 'https://app.sberex.com/')).toMatchObject({ inside: true });
  });
  it('makes links for posts that are read back the same', () => {
    const link = postLink('marketoutlook', 'x', 'social', ' 2027 Report! '); expect(link).toBe(`${SITE}/marketoutlook?utm_source=x&utm_medium=social&utm_campaign=2027-report`); expect(wayName(arrivalFrom(read(new URL(link).search, '').came as Record<string, unknown>, isPage)!)).toBe('X · 2027-report');
    expect(postLink('simple', '', 'referral', '')).toBe(`${SITE}/?utm_source=other&utm_medium=referral`); expect(postLink('discovery', 'Crypto forum', 'referral', 'a')).toContain('?section=discovery&utm_source=crypto-forum&');
  });
});

const at = '2027-02-01T10:00:00.000Z';
describe('the saved record', () => {
  async function start(hidden: string[] = [], arrivalWaitMs = 0) {
    const dir = await mkdtemp(join(tmpdir(), 'defimon-arrival-')), path = join(dir, 'history.json'), clock = { now: Date.parse(at) }, checks: string[] = []; undo.push(() => rm(dir, { recursive: true, force: true }));
    const store = createWalletHistoryStore({ path, now: () => clock.now, dataFiles: null, privateWallets: () => new Set(hidden), onCheck: c => checks.push(c.source), arrivalWaitMs });
    return { store, clock, checks, saved: async (a = A) => parseWalletHistory(JSON.parse(await readFile(path, 'utf8'))).wallets.find(w => w.address === a) };
  }
  it('has how the first visitor came, and each later way with its days, and returns neither', async () => {
    const { store, clock, saved } = await start(), came: Arrival = { site: 'reddit.com', campaign: 'launch', landing: 'simple', page: 'simple', how: 'typed' };
    store.noteArrival!(A.toUpperCase().replace('0X', '0x'), { came }); const told = await store.recordCheck(A, 'web'); expect(JSON.stringify(told)).not.toContain('reddit'); clock.now += 60_000; await store.recordCheck(A, 'web');
    expect(await saved()).toMatchObject({ firstSeen: { at, from: 'web', came }, ways: [{ from: 'web', came, first: at, days: 1 }] });
    // The next day: the same way counts one more day, whatever page it was on. Another way stands on its own.
    clock.now += DAY; store.noteArrival!(A, { came: { ...came, page: 'history', how: 'link' } }); await store.recordCheck(A, 'web'); clock.now += 1000; store.noteArrival!(A, { came: { landing: 'simple' } }); await store.recordCheck(A, 'web'); await store.saveLimitAlerts(A, true);
    const w = (await saved())!; expect(w.firstSeen).toEqual({ at, from: 'web', came }); expect(w.ways).toMatchObject([{ came: { landing: 'simple' }, days: 1 }, { came, days: 2 }]);
  });
  it('believes a note for half an hour, only about its own address, and never for a plugin', async () => {
    const { store, clock, saved } = await start(); store.noteArrival!(A, { came: { site: 'x.com' } }); await store.recordCheck(B, 'web'); await store.recordCheck(A, 'claude', { app: 'claude-code', tool: 'get_portfolio' }); clock.now += 31 * 60_000; await store.recordCheck(A, 'web');
    expect((await saved(B))!.firstSeen).not.toHaveProperty('came'); expect(await saved()).toMatchObject({ firstSeen: { from: 'claude', came: { app: 'claude-code', tool: 'get_portfolio' } }, ways: [{ from: 'claude' }] });
  });
  it('adds to a first visit what is told a moment later: after an ENS name, or a sign-in', async () => {
    const { store, clock, saved } = await start(); await store.recordSeen!([A], 'web'); clock.now += 2000; store.noteArrival!(A, { came: { site: 'x.com', how: 'name' } }); await store.recordCheck(A, 'web'); expect((await saved())!.firstSeen).toEqual({ at, from: 'web', came: { site: 'x.com', how: 'name' } });
    await store.recordSeen!([B], 'web'); clock.now += DAY; store.noteArrival!(B, { came: { site: 'x.com' } }); await store.recordCheck(B, 'web'); expect((await saved(B))!.firstSeen).not.toHaveProperty('came');
  });
  it('waits a moment for what is told, when the check arrives first', async () => {
    const { store, checks, saved } = await start([HIDDEN], 5_000), began = Date.now(), check = store.recordCheck(A, 'web'), own = store.recordCheck(B, 'web'); await new Promise(done => setTimeout(done, 20));
    store.noteArrival!(A, { came: { site: 'x.com' } }); store.noteArrival!(B, { own: true }); await Promise.all([check, own]); expect((await saved())!.firstSeen).toMatchObject({ from: 'web', came: { site: 'x.com' } }); expect((await saved(B))!.firstSeen).toMatchObject({ from: 'admin' }); expect(checks.sort()).toEqual(['admin', 'web']);
    // The page of a vault, or a wallet name: the address is saved without a check.
    const seen = store.recordSeen!([C], 'web'); await new Promise(done => setTimeout(done, 20)); store.noteArrival!(C, { came: { site: 'x.com' } }); await seen; expect((await saved(C))!.firstSeen).toMatchObject({ came: { site: 'x.com' } });
    // Told before, a plugin, or a private wallet: nothing to wait for.
    await store.recordCheck(A, 'web'); await store.recordCheck(A, 'claude'); await store.recordCheck(HIDDEN, 'web'); expect(Date.now() - began).toBeLessThan(4_000);
    // Nothing is told: somebody who declined the cookies. The check is saved all the same.
    const short = await start([], 20); await short.store.recordCheck(A, 'web'); expect((await short.saved())!.firstSeen).toEqual({ at, from: 'web' });
  });
  it('tells checks of whoever runs DeFiMon from those of visitors', async () => {
    const { store, clock, checks, saved } = await start(); await store.recordSeen!([A], 'web'); clock.now += 1000; store.noteArrival!(A, { own: true }); await store.recordCheck(A, 'web'); expect(checks).toEqual(['admin']);
    const w = (await saved())!; expect(w).toMatchObject({ firstSeen: { at, from: 'admin' }, checkedFrom: { admin: expect.any(String) } }); expect(w.checkedFrom).not.toHaveProperty('web'); expect(w).not.toHaveProperty('ways');
  });
  it('has the time of the latest sign-in, adds a new address for it, and returns nothing of it', async () => {
    const { store, clock, saved } = await start([HIDDEN]); store.noteArrival!(A, { came: { site: 'x.com' } }); await store.recordSignIn!(A.toUpperCase().replace('0X', '0x')); expect(await saved()).toMatchObject({ signedInAt: at, lastCheckedAt: at, firstSeen: { at, from: 'web', came: { site: 'x.com' } } });
    clock.now += DAY; const told = await store.recordCheck(A, 'web'), checked = (await saved())!.lastCheckedAt; expect(told.wallet).not.toHaveProperty('signedInAt'); expect((await saved())!.signedInAt).toBe(at); clock.now += DAY; await store.recordSignIn!(A); expect(await saved()).toMatchObject({ signedInAt: '2027-02-03T10:00:00.000Z', lastCheckedAt: checked });
    await store.recordSignIn!(HIDDEN); expect(await saved(HIDDEN)).toBeUndefined(); const file = (signedInAt: unknown) => parseWalletHistory({ version: 1, wallets: [{ address: A, lastCheckedAt: at, manualLiquidationPrices: [], signedInAt }] }); expect(() => file('yesterday')).toThrow(); expect(() => file({})).toThrow(); expect(mergeWalletHistory(file('2027-02-05T10:00:00.000Z'), file(at)).wallets[0]!.signedInAt).toBe('2027-02-05T10:00:00.000Z');
  });
  it('keeps no note and no record of a private wallet', async () => { const { store, saved } = await start([A]); store.noteArrival!(A, { came: { site: 'x.com' } }); await store.recordCheck(A, 'web'); await store.recordCheck(B, 'web'); expect(await saved()).toBeUndefined(); });
  it('is the same from whichever copy it is put together, and stays short', () => {
    const x = addWay(undefined, 'web', { site: 'x.com' }, at), later = addWay(x, 'web', { site: 'x.com' }, '2027-02-03T10:00:00.000Z'); expect(mergeWays(x, later)).toEqual(mergeWays(later, x)); expect(mergeWays(later, later)).toEqual(later); expect(later[0]).toMatchObject({ first: at, days: 2 });
    const many = Array.from({ length: config.admin.waysPerWallet + 3 }, (_, i) => i).reduce((all, i) => addWay(all, 'web', { site: `site-${i}.com` }, new Date(Date.parse(at) + i * DAY).toISOString()), x); expect(many).toHaveLength(config.admin.waysPerWallet); expect(many[0]!.came.site).toBe(`site-${config.admin.waysPerWallet + 2}.com`);
    const file = (w: object) => parseWalletHistory({ version: 1, wallets: [{ address: A, lastCheckedAt: at, manualLiquidationPrices: [], ...w }] }), plain = file({ firstSeen: { at, from: 'web' } }), full = file({ firstSeen: { at, from: 'web', came: { site: 'x.com' } }, ways: x }); for (const both of [mergeWalletHistory(plain, full), mergeWalletHistory(full, plain)]) expect(both).toEqual(full);
    for (const bad of [{ firstSeen: { at, from: 'web', came: {} } }, { firstSeen: { at, from: 'web', came: { ip: '1.2.3.4' } } }, { ways: {} }, { ways: [{ ...x[0], days: 0 }] }, { ways: [{ ...x[0], from: 'phone' }] }, { ways: [{ ...x[0], came: { how: 'phone' } }] }]) expect(() => file(bad), JSON.stringify(bad)).toThrow(); expect(() => parseArrival({ site: 'a'.repeat(61) })).toThrow();
  });
});

describe('the server', () => {
  it('takes the note of the website only, before the check it belongs to', async () => {
    const notes: unknown[] = [], history = { noteArrival: (...a: unknown[]) => { notes.push(a); }, recordCheck: async () => ({ wallet: null, persistence: {} }), recordSeen: async () => undefined } as never, app = createApp(async wallet => ({ ...structuredClone(example), address: wallet }) as never, undefined, undefined, undefined, undefined, history), server = await new Promise<Server>(done => { const s = app.listen(0, '127.0.0.1', () => done(s)); }); undo.push(() => new Promise(done => server.close(done)));
    const send = async (body: string, headers: Record<string, string> = { Origin: SITE }) => (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/came`, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', ...headers }, body })).status;
    expect(await send(`address=${A}&site=t.co&landing=simple&how=typed&app=Nokia&tool=x&from=admin`, { Origin: SITE, 'User-Agent': 'Mozilla/5.0 TwitterAndroid' })).toBe(204); expect(await send(`address=${B}&own=1&site=t.co`)).toBe(204); expect(notes).toEqual([[A, { came: { site: 't.co', app: 'X', landing: 'simple', how: 'typed' } }], [B, { own: true }]]);
    for (const [body, headers] of [['address=nobody&site=t.co'], [`address=${A}`], ['site=t.co'], [`address=${A}&address=${B}&site=t.co`], [`address=${A}&site=t.co`, {}], [`address=${A}&site=t.co`, { Origin: SITE, 'User-Agent': 'Claude-test-script' }]] as [string, Record<string, string>?][]) expect(await send(body, headers)).toBe(204); expect(notes).toHaveLength(2);
    expect(await send(`address=${A}&site=t.co`, { Origin: 'https://bad.example' })).toBe(403); expect(await send(`address=${A}&site=${'a'.repeat(5000)}`)).toBe(413); expect(notes).toHaveLength(2);
  });
});

it('the admin page puts visits and the wallets they brought in one row', () => {
  const now = Date.parse('2027-02-10T12:00:00.000Z'), seen = (day: string, source: string, came?: Arrival, last = day, more: Partial<AdminWallet> = {}): AdminWallet => ({ address: A, lastCheckedAt: `2027-02-${last}T00:00:00.000Z`, firstSeen: { at: `2027-02-${day}T00:00:00.000Z`, from: source as 'web', ...(came ? { came } : {}) }, checkedFrom: { [source]: `2027-02-${last}T00:00:00.000Z` }, ...more });
  const usage: AdminUsage = { at: new Date(now).toISOString(), saved: true, days: daysOf(now, 180).map(day => ({ day, counts: day === '2027-02-09' ? { ...emptyDay(), visits: 7, from: { 't.co': 2, X: 1, 'X · launch': 4 } } : null })) };
  const f = figures(usage, [seen('08', 'web', { site: 'x.com', landing: 'simple', how: 'typed' }, '09', { alerts: true }), seen('09', 'marketoutlook', { site: 't.co', landing: 'marketoutlook', how: 'wallet' }), seen('09', 'web', { source: 'x', campaign: 'launch', landing: 'simple', how: 'typed' }), seen('09', 'web'), seen('07', 'other', { app: 'curl' }), seen('09', 'claude', { app: 'claude-code' }), seen('09', 'admin'), seen('09', 'claude-test-script')], 7, true);
  expect(f.ways).toEqual([{ name: 'X', visits: 3, wallets: 2, back: 1, on: 1 }, { name: 'X · launch', visits: 4, wallets: 1, back: 0, on: 0 }, { name: 'Claude plugin', visits: null, wallets: 1, back: 0, on: 0 }, { name: 'Did not say · curl', visits: null, wallets: 1, back: 0, on: 0 }, { name: 'Website, not known how', visits: null, wallets: 1, back: 0, on: 0 }]);
  expect(f.from).toEqual([{ name: 'X · launch', n: 4 }, { name: 'X', n: 3 }]); expect(f.landings).toEqual([{ name: 'Simple view', n: 2 }, { name: '2027 report page', n: 1 }]); expect(f.hows[0]).toEqual({ name: 'Typed or pasted the address', n: 2 });
  expect(broughtBy({ at, from: 'admin' })).toBe('You'); expect(moreAbout({ at, from: 'web', came: { source: 'reddit', medium: 'social', site: 't.co', app: 'X', landing: 'simple', page: 'history', how: 'link' } })).toBe('social · from X · in X · first page: Simple view · address given on: History · Opened a link with the address in it');
});
