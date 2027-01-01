import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';
import { createSignIn, jobHeaders } from '../server/sign-in.js';
import { createUsage, USAGE_FOLDER, usageName } from '../server/usage.js';
import { createWalletHistoryStore } from '../server/wallet-history-store.js';
import { example } from '../src/example.js';
import { SITE } from '../src/site.js';
import { addDay, emptyDay, FEATURES, featureOf, parseUsage, pluginTools, usagePages } from '../src/usage.js';
// Counts of how DeFiMon is used, for /admin (docs/website/admin.md). They hold numbers only.
const A = `0x${'a1'.repeat(20)}`, B = `0x${'b2'.repeat(20)}`, HOUR = 3_600_000;
/** One Drive folder in memory. */
function drive(files: Record<string, string> = {}) {
  const all = new Map(Object.entries(files)), state = { fails: false, writes: 0 }, ok = () => { if (state.fails) throw new Error('Drive said no'); };
  const put = async (name: string, text: string) => { ok(); state.writes++; all.set(name, text); return { id: name } as never; };
  return { all, state, file: (name: string) => JSON.parse(all.get(name) ?? 'null'), peek: async (name: string) => { ok(); return all.has(name) ? { id: name } as never : null; }, download: async (id: string) => { ok(); return all.get(id)!; }, upload: put, update: put as never };
}
afterEach(() => { vi.restoreAllMocks(); });

describe('the counts', () => {
  it('are added to one file a month, and a later save adds to the earlier one', async () => {
    let now = Date.parse('2027-01-31T23:00:00Z'); const d = drive(), u = createUsage(d, () => now);
    u.opened('simple', true, { site: 'x.com' }); u.opened('history', false, null); u.check({ source: 'web', first: true, back: false }); now += 2 * HOUR; u.opened('simple', true, null);
    await u.flush(); expect([...d.all.keys()].sort()).toEqual(['usage-2027-01.json', 'usage-2027-02.json']); await u.flush(); expect(d.state.writes).toBe(2);
    u.opened('simple', false, null); await u.flush(); expect(d.file(usageName('2027-02-01')).days['2027-02-01']).toMatchObject({ visits: 1, pages: { simple: 2 }, from: { 'Typed in, or not said': 1 } });
    const { days, saved } = await u.read(3); expect(saved).toBe(true); expect(days.map(x => [x.day, x.counts?.visits ?? null])).toEqual([['2027-01-30', null], ['2027-01-31', 1], ['2027-02-01', 1]]); expect(days[1]!.counts).toMatchObject({ pages: { simple: 1, history: 1 }, from: { X: 1 }, checks: { web: 1 }, wallets: { web: 1 }, back: {} });
  });
  it('wait when Drive does not answer, and none is counted twice', async () => {
    const d = drive(), now = Date.parse('2027-01-05T12:00:00Z'), u = createUsage(d, () => now); vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    u.opened('simple', true, null); d.state.fails = true; await u.flush(); u.opened('simple', true, null); await expect(u.read(1)).rejects.toThrow();
    d.state.fails = false; expect(await u.read(1)).toMatchObject({ saved: false, days: [{ counts: { visits: 2 } }] }); await u.flush(); expect(await u.read(1)).toMatchObject({ saved: true, days: [{ counts: { visits: 2, pages: { simple: 2 } } }] }); expect(d.file('usage-2027-01.json').days['2027-01-05'].visits).toBe(2);
  });
  it('never replace a file they can’t read', async () => {
    const d = drive({ 'usage-2027-01.json': '{"version":2}' }), u = createUsage(d, () => Date.parse('2027-01-05T12:00:00Z')); vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    u.opened('simple', true, null); await u.flush(); expect(d.state.writes).toBe(0); expect(d.all.get('usage-2027-01.json')).toBe('{"version":2}');
    for (const days of [{ monday: emptyDay() }, { '2027-01-05': { ...emptyDay(), visits: -1 } }, { '2027-01-05': { ...emptyDay(), pages: { simple: 'x' } } }, { '2027-01-05': { ...emptyDay(), time: { a: [1, 2] } } }]) expect(() => parseUsage({ version: 1, days })).toThrow('Not a usage file.');
    expect(parseUsage({ version: 1, days: { '2027-01-05': emptyDay() } }).days).toHaveProperty('2027-01-05');
  });
  it('work without Drive for as long as the server runs', async () => { const u = createUsage(null, () => Date.parse('2027-01-05T12:00:00Z')); u.opened('simple', true, null); await u.flush(); expect(await u.read(1)).toMatchObject({ saved: false, days: [{ counts: { visits: 1 } }] }); });
  it('keep answers, refusals, failures and people who left apart, and time only answers', async () => {
    const u = createUsage(null); for (const [status, ms] of [[200, 2_000], [200, 4_000], [429, 1], [503, 90_000], [0, 30_000], [400, 5], [404, 5]] as const) u.answered('Wallet check', status, ms);
    expect((await u.read(1)).days[0]!.counts).toMatchObject({ used: { 'Wallet check': 2 }, busy: { 'Wallet check': 1 }, failed: { 'Wallet check': 1 }, left: { 'Wallet check': 1 }, time: { 'Wallet check': [2, 6, 4] } });
  });
  it('count a wallet once a day under each protocol, and each time one could not be read', async () => {
    const u = createUsage(null), p = { ...structuredClone(example), address: A as `0x${string}` }, used = p.protocols.filter(r => r.positions.some(x => x.assets.some(a => a.supplied > 0 || a.borrowed > 0))); p.protocols[0]!.status = 'partial';
    u.portfolio(p); u.portfolio(p); u.portfolio({ ...p, address: B as `0x${string}` }); const c = (await u.read(1)).days[0]!.counts!; expect(Object.values(c.found).reduce((n, x) => n + x, 0)).toBe(used.length * 2); expect(Object.values(c.gaps)).toEqual([3]); expect(Object.keys(c.gaps)[0]).toMatch(/^.+ · [A-Z][a-z]+$/); expect(JSON.stringify(c)).not.toContain('0x');
  });
  it('fold names over a limit into "others", so that no file grows without end', () => { const d = emptyDay(), many = emptyDay(); for (let i = 0; i < 400; i++) many.from[`site-${i}.com`] = 1; addDay(d, many); expect(Object.keys(d.from)).toHaveLength(301); expect(d.from.others).toBe(100); });
  it('have a folder of their own', () => { expect(USAGE_FOLDER).toBe('DeFiMon usage'); });
  it('every rule for what people ask has a name of its own, and the first that fits counts', () => {
    expect(new Set(FEATURES.map(([, n]) => n)).size).toBe(FEATURES.length); expect(featureOf('GET', `/api/portfolio/${A}`)).toBe('Wallet check'); expect(featureOf('POST', `/api/wallet-history/${A}/rebuild`)).toBe('History rebuild started'); expect(featureOf('GET', '/api/health')).toBeNull(); expect(featureOf('GET', '/api/admin/usage')).toBeNull();
  });
});

describe('a wallet check', () => {
  it('tells which source it is, and whether the wallet came back on a later day', async () => {
    let now = Date.parse('2027-01-02T10:00:00Z'); const told: unknown[] = [], secret = `0x${'5c'.repeat(20)}`; let text = JSON.stringify({ version: 1, wallets: [{ address: secret, lastCheckedAt: '2027-01-01T00:00:00.000Z', manualLiquidationPrices: [] }] });
    const dataFiles = { read: async () => ({ data: JSON.parse(text), version: text }), write: async (_p: string, v: unknown) => { text = JSON.stringify(v); return text; } } as never;
    const dir = await mkdtemp(join(tmpdir(), 'defimon-usage-')); const store = createWalletHistoryStore({ path: join(dir, 'wallet-history.json'), dataFiles, now: () => now, onCheck: c => { told.push(c); }, privateWallets: () => new Set([secret]) });
    await store.recordCheck(A, 'claude-test-script'); await store.recordCheck(A, 'web'); await store.recordCheck(A, 'web'); now += 24 * HOUR; await store.recordCheck(A, 'claude'); await store.recordCheck(B, 'claude-test-script'); now += 24 * HOUR; await store.recordCheck(B, 'web'); await store.recordCheck(secret, 'web');
    expect(told).toEqual([{ source: 'claude-test-script', first: true, back: false }, { source: 'web', first: true, back: false }, { source: 'web', first: false, back: false }, { source: 'claude', first: true, back: true }, { source: 'claude-test-script', first: true, back: false }, { source: 'web', first: true, back: false }]);
    // The admin page gets every saved wallet but the ones in PRIVATE_WALLETS, also when such a wallet is in the file.
    expect(text).toContain(secret); const { wallets } = await store.readAll!(); expect(wallets.map(w => w.address).sort()).toEqual([A, B]); await rm(dir, { recursive: true, force: true });
  });
});

describe('the server', () => {
  let server: Server | null = null; afterEach(async () => { await new Promise(r => server ? server.close(r) : r(null)); server = null; vi.unstubAllEnvs(); });
  const SECRET = 'a-secret-only-this-test-knows', none = undefined;
  async function start() {
    const usage = createUsage(null), load = vi.fn(async () => ({ ...structuredClone(example), address: A })) as never;
    server = createApp(load, none, none, none, none, none, none, none, none, none, none, none, none, null, null, none, none, none, none, none, none, none, none, createSignIn(SECRET), none, none, usage).listen(0, '127.0.0.1'); await new Promise(r => server!.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, ask = async (path: string, method = 'GET', headers: Record<string, string> = {}, body?: unknown) => { const r = await fetch(base + path, { method, headers: { 'User-Agent': 'a browser', ...headers, ...(body ? { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' } : {}) }, ...(body ? { body: JSON.stringify(body) } : {}) }); await r.text(); return r.status; };
    return { ask, counts: async () => { await new Promise(r => setTimeout(r, 20)); return (await usage.read(1)).days[0]!.counts ?? emptyDay(); } };
  }
  it('counts what people ask for, but not our tests, our jobs or the monitor', async () => {
    const { ask, counts } = await start(), path = `/api/portfolio/${A}?chain=ethereum`;
    expect(await ask(path)).toBe(200); await ask(path, 'GET', { 'User-Agent': 'Claude-test-script' }); await ask(path, 'GET', jobHeaders(SECRET)); await ask(`${path}&initiator=monitor`); await ask('/api/health');
    const c = await counts(); expect(c.used).toEqual({ 'Wallet check': 1 }); expect(JSON.stringify(c)).not.toContain('0x'); expect(Object.values(c.found).every(n => n <= 2)).toBe(true);
  });
  it('counts the tools of the plugins', async () => {
    vi.stubEnv('DEFIMON_MCP_ENABLED', 'true'); const { ask, counts } = await start(), call = (name: string, agent: string) => ask('/mcp', 'POST', { 'User-Agent': agent }, { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: { address: 'nobody' } } });
    await call('get_portfolio', 'Claude-User'); await call('get_portfolio', 'Claude-test-script'); await call('toString', 'Claude-User'); await ask('/mcp', 'POST', {}, { jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const c = await counts(); expect({ ...c.used, ...c.failed }).toEqual({ [pluginTools.get_portfolio!]: 1 });
  });
  it('counts pages that the website names, and always gives the same answer', async () => {
    const { ask, counts } = await start(), from = { Origin: SITE };
    expect(await ask('/api/page-opened/simple?visit=1&from=www.google.com', 'POST', from)).toBe(204); for (const [path, headers] of [['simple', {}], ['nothing', from], ['constructor', from], ['simple', { ...from, 'User-Agent': 'Claude-test-script' }]] as [string, Record<string, string>][]) expect(await ask(`/api/page-opened/${path}`, 'POST', headers)).toBe(204);
    expect(await ask('/api/page-opened/history', 'POST', from)).toBe(204); expect(await counts()).toMatchObject({ visits: 1, pages: { simple: 1, history: 1 }, from: { Google: 1 } }); expect(Object.keys(usagePages)).toContain('simple');
    // The words of a link count on their own, and an app names itself in every request.
    await ask(`/api/page-opened/simple?visit=1&came=${encodeURIComponent('site=reddit.com&source=Reddit&campaign=Launch')}`, 'POST', from); await ask('/api/page-opened/simple?visit=1&came=', 'POST', { ...from, 'User-Agent': 'Mozilla/5.0 Telegram-Android/11' });
    expect(await counts()).toMatchObject({ visits: 3, from: { Google: 1, 'Reddit · launch': 1, Telegram: 1 } });
  });
});
