import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import config from '../config/config.json' with { type: 'json' };
import { adminWallet, githubJobs, JOBS } from '../server/admin.js';
import { createApp } from '../server/app.js';
import { SettingsError } from '../server/settings-file.js';
import { createSignIn, jobHeaders, proofText, PROOF_HEADER } from '../server/sign-in.js';
import { createUsage } from '../server/usage.js';
import type { AdminUsage, AdminWallet } from '../src/admin.js';
import { daysOf, featureRows, figures, isOurs, lastByPeople, standsOut, walletLists } from '../src/admin-figures.js';
import { SITE } from '../src/site.js';
import { emptyDay, type UsageDay } from '../src/usage.js';
// /admin (docs/website/admin.md): who gets in, what the server tells, and the figures on the page. Every key here is made for one test and holds nothing.
const SECRET = 'a-secret-only-this-test-knows', text = (b: ArrayBuffer) => Buffer.from(b).toString('base64url'), PATHS = ['open', 'usage', 'wallets', 'protocols', 'service', 'settings'];

describe('the server', () => {
  let server: Server | null = null;
  afterEach(async () => { await new Promise(r => server ? server.close(r) : r(null)); server = null; vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  async function start(secret: string | null = SECRET) {
    const owner = privateKeyToAccount(generatePrivateKey()), stranger = privateKeyToAccount(generatePrivateKey()), none = undefined, state = { access: null as null | { signedOutAt: string | null }, unreadable: false, wallets: true, list: true, choices: true }; vi.stubEnv('PRIVATE_WALLETS', `0x${'77'.repeat(20)},${owner.address}`);
    const wallet = { address: `0x${'a1'.repeat(20)}`, lastCheckedAt: '2027-01-01T00:00:00.000Z', manualLiquidationPrices: [{ secretPrice: 1 }], historySchedule: { enabled: true }, signedInAt: '2027-01-02T00:00:00.000Z' };
    const history = { readAll: async () => { if (!state.wallets) throw new Error('Drive said no'); return { wallets: [wallet], persistence: { mode: 'drive', synced: true } }; }, recordSeen: async () => undefined } as never;
    const months = { access: async (address: string) => { if (state.unreadable) throw new Error('Drive said no'); return state.access && { version: 1, address, visibleTo: null, updatedAt: '2026-12-01T00:00:00.000Z', ...state.access }; }, saveAccess: async () => undefined, allAccess: async () => { if (!state.choices) throw new Error('Drive said no'); return new Map([[wallet.address, { version: 1, address: wallet.address, visibleTo: 'owner', signedOutAt: null, updatedAt: '2027-01-03T00:00:00.000Z' }], [owner.address.toLowerCase(), { version: 1, address: owner.address, visibleTo: 'owner', signedOutAt: null, updatedAt: '2027-01-03T00:00:00.000Z' }]]); }, unsupportedProtocols: async () => state.list && { version: 1, generatedAt: '2027-01-01T00:00:00.000Z', wallets: [{ address: owner.address.toLowerCase() }, { address: wallet.address }], protocols: [] } } as never;
    const settings = { read: vi.fn(async () => ({ settings: {}, version: 'one', waiting: [], log: [], canSave: true })), save: vi.fn(async (version: unknown) => { if (version !== 'one') throw new SettingsError('Changed.', 409); return { settings: {}, version: 'two', waiting: [], log: [], canSave: true }; }) }, usage = createUsage(null); usage.opened('simple', true, null);
    server = createApp(none, none, none, none, none, history, none, none, none, none, none, none, none, null, null, months, none, none, none, none, none, none, none, createSignIn(secret), none, none, usage, settings as never, async () => []).listen(0, '127.0.0.1');
    await new Promise(r => server!.once('listening', r)); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
    const call = async (path: string, headers: Record<string, string> = {}, body?: unknown) => { const r = await fetch(base + path, { method: body ? 'POST' : 'GET', headers: { Origin: SITE, ...headers, ...(body ? { 'Content-Type': 'application/json' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null), headers: r.headers }; };
    async function login(who: PrivateKeyAccount) {
      const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair, sign = async (w: string) => text(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(w)));
      const { message, challenge } = (await call('/auth/challenge', {}, { address: who.address, chainId: 1, key: text(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer) })).json, { session } = (await call('/auth/session', {}, { challenge, signature: await who.signMessage({ message }), proof: await sign(challenge) })).json;
      return async (path: string, body?: unknown) => { const at = Date.now(); return call(path, { Authorization: `DeFiMon ${session}`, [PROOF_HEADER]: `${at}.${await sign(proofText(body ? 'POST' : 'GET', `/api${path}`, at, session))}` }, body); };
    }
    return { owner, stranger, state, settings, call, login };
  }
  it('opens to the signed-in owner of a wallet in PRIVATE_WALLETS, and never names that wallet', async () => {
    const { owner, login, state } = await start(), mine = await login(owner); for (const p of PATHS) { const r = await mine(`/admin/${p}`); expect(r.status, p).toBe(200); expect(r.headers.get('cache-control')).toBe('no-store'); expect(r.headers.get('x-robots-tag')).toBe('noindex'); expect(JSON.stringify(r.json).toLowerCase()).not.toContain(owner.address.slice(2).toLowerCase()); }
    expect((await mine('/admin/usage')).json).toMatchObject({ saved: false }); expect((await mine('/admin/usage')).json.days.at(-1).counts).toMatchObject({ visits: 1 }); expect((await mine('/admin/wallets')).json).toMatchObject({ choicesRead: true, wallets: [{ address: `0x${'a1'.repeat(20)}`, lastCheckedAt: '2027-01-01T00:00:00.000Z', history: true, signedInAt: '2027-01-03T00:00:00.000Z', closed: true }] }); expect((await mine('/admin/wallets')).json.wallets).toHaveLength(1); state.choices = false; expect((await mine('/admin/wallets')).json).toMatchObject({ choicesRead: false, wallets: [{ signedInAt: '2027-01-02T00:00:00.000Z' }] });
    expect((await mine('/admin/protocols')).json.wallets).toEqual([{ address: `0x${'a1'.repeat(20)}` }]); state.list = false; expect((await mine('/admin/protocols')).status).toBe(404);
    expect((await mine('/admin/service')).json).toMatchObject({ storage: false, alerts: null, jobs: [] }); expect((await mine('/admin/more')).status).toBe(404);
  });
  it('stays closed to everybody else: nobody, another wallet, the key of our own jobs', async () => {
    const { stranger, login, call, settings } = await start(), other = await login(stranger), change = { version: 'one', changes: [] };
    for (const p of [...PATHS, 'more']) { expect((await call(`/admin/${p}`)).status, p).toBe(401); expect((await call(`/admin/${p}`, jobHeaders(SECRET))).status, p).toBe(401); const r = await other(`/admin/${p}`); expect(r.status, p).toBe(403); expect(r.json.error).toBe('This page is not for this wallet.'); }
    expect((await call('/admin/settings', {}, change)).status).toBe(401); expect((await call('/admin/settings', jobHeaders(SECRET), change)).status).toBe(401); expect((await other('/admin/settings', change)).status).toBe(403); expect(settings.read).not.toHaveBeenCalled(); expect(settings.save).not.toHaveBeenCalled();
  });
  it('closes after “Sign out everywhere”, and when it can’t be checked', async () => {
    const { owner, login, state } = await start(), mine = await login(owner); state.unreadable = true; expect((await mine('/admin/wallets')).status).toBe(503);
    state.unreadable = false; state.access = { signedOutAt: new Date(Date.now() + 60_000).toISOString() }; vi.spyOn(Date, 'now').mockReturnValue(Date.now() + config.signIn.accessCacheSeconds * 1000 + 1); expect((await mine('/admin/wallets')).status).toBe(401);
  });
  it('is closed on a server without sign-in', async () => { const { call } = await start(null); for (const p of PATHS) expect((await call(`/admin/${p}`)).status).toBe(503); });
  it('saves settings for the owner, and passes on why it did not', async () => {
    const { owner, login, settings, state } = await start(), mine = await login(owner), changes = [{ path: ['a', 'b'], value: 1 }]; expect((await mine('/admin/settings', { version: 'one', changes })).json).toMatchObject({ version: 'two' }); expect(settings.save).toHaveBeenCalledWith('one', changes);
    expect(await mine('/admin/settings', { version: 'old', changes })).toMatchObject({ status: 409, json: { error: 'Changed.' } }); state.wallets = false; expect(await mine('/admin/wallets')).toMatchObject({ status: 503, json: { error: 'The saved wallets could not be read right now. Try again in a few minutes.' } });
  });
});

describe('our automatic jobs', () => {
  const now = Date.parse('2027-01-10T12:00:00Z'), run = (hoursAgo: number, more = {}) => ({ status: 'completed', conclusion: 'success', run_started_at: new Date(now - hoursAgo * 3_600_000).toISOString(), html_url: 'https://github.com/run', ...more });
  it('are told apart: worked, failed, running, late, not known', async () => {
    const answers: Record<string, unknown> = { 'pages.yml': run(500), 'market-liquidity-monitor.yml': run(3), 'wallet-history-rebuild.yml': run(5, { conclusion: 'failure' }), 'market-archive.yml': run(1, { status: 'in_progress', conclusion: null }), 'prediction-history.yml': null };
    const fetcher = vi.fn(async (url: string) => { const file = /workflows\/([^/]+)\/runs/.exec(url)![1]!; return file in answers ? Response.json({ workflow_runs: answers[file] ? [answers[file]] : [] }) : Response.json({}, { status: 500 }); });
    const read = githubJobs({ token: () => undefined, fetcher: fetcher as never, now: () => now }), jobs = await read(); expect(jobs.slice(0, 6).map(j => j.state)).toEqual(['ok', 'late', 'failed', 'running', 'unknown', 'unknown']); await read(); expect(fetcher).toHaveBeenCalledTimes(JOBS.length);
  });
  it('are asked again without the key when the key may not read them', async () => { const fetcher = vi.fn(async (_u: string, i: RequestInit) => 'Authorization' in (i.headers as object) ? Response.json({}, { status: 403 }) : Response.json({ workflow_runs: [run(0)] })); expect((await githubJobs({ token: () => 'k', fetcher: fetcher as never, now: () => now })()).every(j => j.state === 'ok')).toBe(true); });
  it('exist in the repository', async () => { const { readdir } = await import('node:fs/promises'), files = await readdir(new URL('../.github/workflows', import.meta.url)); for (const j of JOBS) expect(files).toContain(j.file); });
});
it('a saved wallet is told without its prices and alert rules', () => {
  const w = { address: '0xa', lastCheckedAt: '2027-01-01T00:00:00.000Z', manualLiquidationPrices: [{}], limitAlerts: { enabled: true, updatedAt: 'x' }, firstSeen: { at: 'x', from: 'web' } } as never; expect(adminWallet(w)).toEqual({ address: '0xa', lastCheckedAt: '2027-01-01T00:00:00.000Z', firstSeen: { at: 'x', from: 'web' }, alerts: true });
});
it('a wallet counts as signed in by what only its owner can do, and never for our own tests', () => {
  const w = (more: object) => ({ address: '0xa', lastCheckedAt: '2027-01-01T00:00:00.000Z', manualLiquidationPrices: [], ...more }) as never, choice = (visibleTo: 'everyone' | 'owner' | null) => ({ version: 1 as const, address: '0xa', visibleTo, signedOutAt: null, updatedAt: '2027-01-05T00:00:00.000Z' }), told = (...a: Parameters<typeof adminWallet>) => { const { signedInAt, closed } = adminWallet(...a); return [signedInAt?.slice(8, 10), closed]; };
  expect(told(w({}))).toEqual([undefined, undefined]); expect(told(w({ signedInAt: '2027-01-04T00:00:00.000Z', checkedFrom: { web: 'x', marketoutlook: '2027-01-02T00:00:00.000Z' } }))).toEqual(['04', undefined]); expect(told(w({ checkedFrom: { marketoutlook: '2027-01-02T00:00:00.000Z' } }))).toEqual(['02', undefined]);
  expect(told(w({}), choice('owner'))).toEqual(['05', true]); expect(told(w({}), choice('everyone'))).toEqual(['05', undefined]); expect(told(w({}), choice(null))).toEqual(['05', undefined]); expect(told(w({ checkedFrom: { 'claude-test-script': 'x' } }), choice('owner'))).toEqual([undefined, undefined]);
  expect(Object.entries(walletLists).map(([name, has]) => [name, [{ ...adminWallet(w({ signedInAt: '2027-01-04T00:00:00.000Z', historySchedule: { enabled: true }, checkedFrom: { web: 'x' } }), choice('owner')) }, adminWallet(w({ checkedFrom: { 'claude-test-script': 'x' }, limitAlerts: { enabled: true } }))].map(has)])).toEqual([['people', [true, false]], ['ours', [false, true]], ['history', [true, false]], ['signed', [true, false]], ['closed', [true, false]], ['alerts', [false, true]], ['all', [true, true]]]);
});

describe('the figures', () => {
  const at = '2027-02-10T12:00:00.000Z', now = Date.parse(at), day = (d: Partial<UsageDay>): UsageDay => ({ ...emptyDay(), ...d }), usage = (days: Record<string, UsageDay>): AdminUsage => ({ at, saved: true, days: daysOf(now, 180).map(d => ({ day: d, counts: days[d] ?? null })) });
  const wallets: AdminWallet[] = [
    { address: '0x1', lastCheckedAt: '2027-02-09T00:00:00.000Z', firstSeen: { at: '2027-02-09T00:00:00.000Z', from: 'web' }, checkedFrom: { web: '2027-02-09T00:00:00.000Z' } }, { address: '0x2', lastCheckedAt: '2027-02-10T00:00:00.000Z', firstSeen: { at: '2027-01-30T00:00:00.000Z', from: 'claude' }, checkedFrom: { claude: '2027-01-30T00:00:00.000Z', 'claude-test-script': '2027-02-10T00:00:00.000Z' } },
    { address: '0x3', lastCheckedAt: '2027-02-08T00:00:00.000Z', firstSeen: { at: '2027-02-08T00:00:00.000Z', from: 'claude-test-script' }, checkedFrom: { 'claude-test-script': '2027-02-08T00:00:00.000Z' } }, { address: '0x4', lastCheckedAt: '2026-11-08T00:00:00.000Z' },
  ];
  it('count new, checked and returned wallets, without our own tests unless asked', () => {
    const u = usage({ '2027-01-27': day({ visits: 4 }), '2027-02-04': day({ visits: 3, back: { web: 1, 'claude-test-script': 9 }, pages: { simple: 2, history: 5 }, from: { 'x.com': 1 } }), '2027-02-10': day({ visits: 2, back: { claude: 2 } }) }), f = figures(u, wallets, 7, false);
    expect(f).toMatchObject({ visits: 5, visitsBefore: 0, newWallets: 1, newBefore: 1, checked: 1, back: 3, backBefore: 0, bySource: [{ name: 'Website', n: 1 }], pages: [{ name: 'History', n: 5 }, { name: 'Simple view', n: 2 }], from: [{ name: 'X', n: 1 }], countedFrom: null }); expect(f.perDay).toHaveLength(7); expect(f.perDay.filter(d => d.n)).toEqual([{ day: '2027-02-09', n: 1 }]);
    expect(figures(u, wallets, 7, true)).toMatchObject({ newWallets: 2, checked: 3 });
    // A period that was not counted from its first day says so, and is not compared.
    expect(figures(u, wallets, 30, false)).toMatchObject({ visits: 9, countedFrom: '2027-01-27', visitsBefore: null, newBefore: null });
  });
  it('tell a wallet of our tests from one that a person checked', () => { expect(wallets.map(isOurs)).toEqual([false, false, true, false]); expect(wallets.map(lastByPeople)).toEqual(['2027-02-09T00:00:00.000Z', '2027-01-30T00:00:00.000Z', null, null]); });
  it('say what stands out: no answer first, then busy, then slow, and nothing about rare cases', () => {
    const many = config.admin.leastTimes * 20, slow = config.admin.slowSeconds + 1, d = day({ used: { 'Wallet check': many, Recommendations: many, History: many, 'Merkl rewards': 1 }, failed: { Recommendations: many, 'Merkl rewards': 1 }, busy: { History: many }, left: { 'Wallet check': 1 }, time: { 'Wallet check': [many, many * slow, 90] }, gaps: { 'Aave v3 · Ethereum': many } }), said = standsOut(d);
    expect(said[0]).toBe(`Recommendations: no answer ${many.toLocaleString('en-US')} of ${(many * 2).toLocaleString('en-US')} times (50%).`); expect(said[1]).toMatch(/^History: refused as busy/); expect(said.join()).toContain(`an answer takes ${slow} seconds on average, and 1 of ${(many + 1).toLocaleString('en-US')} times the visitor left before it.`); expect(said.join()).toContain(`Aave v3 on Ethereum could not be read in full in ${many.toLocaleString('en-US')} of ${many.toLocaleString('en-US')} wallet checks.`); expect(said.join()).not.toContain('Merkl'); expect(standsOut(emptyDay())).toEqual([]);
    expect(featureRows(d)[0]).toMatchObject({ asked: many * 2 }); expect(featureRows(d).find(r => r.name === 'History')).toMatchObject({ average: null, slowest: null });
  });
  it('name pages nobody opened once enough pages were', () => { const said = standsOut(day({ pages: { simple: config.admin.leastTimes * 10 } })); expect(said).toHaveLength(1); expect(said[0]).toMatch(/^Nobody opened .*Cookbook/); expect(said[0]).not.toContain('Options'); });
});
