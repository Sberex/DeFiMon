import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDriveDataFiles, dataFileName, type DataFiles } from '../server/data-files';
import { createWalletHistoryStore } from '../server/wallet-history-store';
import { createCookbookStore } from '../server/cookbook-store';
import { createTestCasesStore } from '../server/test-cases';
import { publishLiquidityObservations, LIQUIDITY_NOTIFICATIONS_PATH, LIQUIDITY_STATE_PATH } from '../server/liquidity-alert-store';
import { advanceLiquidityAlerts, emptyLiquidityNotifications, emptyLiquidityState } from '../server/liquidity-alert-tracker';
import { createTelegramStore, TELEGRAM_DELIVERIES_PATH } from '../server/telegram-alert-store';
import { deliverTelegramAlerts, telegramAlertText } from '../server/telegram-alerts';
import { createApp } from '../server/app';
import { defaultAlertRules } from '../src/alert-rules';
import { cookbookPositions, emptyCookbook } from '../src/cookbook';
import type { LiquidityObservation, LiquidityWatch } from '../server/liquidity-alert-reader';
import { snapshot as cookbookSnapshot } from './fixtures/cookbook';
import { snapshot as telegramSnapshot, at, liquidity, utilization } from './fixtures/telegram';

/** In-memory stand-in for the Google Drive data folder, with the same version check as the real one. */
function memoryDrive(initial: Record<string, unknown> = {}, onWrite?: (path: string, files: Map<string, { data: unknown; version: string }>) => void) {
  let sequence = 0;
  const files = new Map(Object.entries(initial).map(([path, data]) => [path, { data: structuredClone(data), version: `v${++sequence}` }]));
  const writes: string[] = [];
  const drive: DataFiles = {
    read: vi.fn(async path => { const file = files.get(path); return file ? structuredClone(file) : null; }),
    write: vi.fn(async (path, data, version) => {
      onWrite?.(path, files);
      if ((files.get(path)?.version ?? null) !== version) return 'conflict' as const;
      files.set(path, { data: structuredClone(data), version: `v${++sequence}` }); writes.push(path); return 'ok' as const;
    }),
  };
  return { drive, files, writes, data: (path: string) => files.get(path)?.data as any };
}
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))); });
async function local(name: string) { const dir = await mkdtemp(join(tmpdir(), 'defimon-data-')); dirs.push(dir); return join(dir, name); }
const time = '2026-11-22T10:00:00.000Z', later = '2026-11-22T10:05:00.000Z';
const address = '0x1111111111111111111111111111111111111111';

it('keeps only allowlisted file names in the Drive folder', () => {
  expect(dataFileName('analysis/cookbook.json')).toBe('cookbook.json');
  expect(() => dataFileName('analysis/other.json')).toThrow();
  expect(() => dataFileName('../secrets.json')).toThrow();
});

it('refuses a Drive write when the file changed since it was read', async () => {
  const calls: string[] = [];
  let version = '7';
  const fetcher = vi.fn(async (url: any, init: any = {}) => {
    const u = new URL(url), method = init.method ?? 'GET';
    calls.push(`${method} ${u.pathname}`);
    if (u.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'access', expires_in: 3600 });
    if (u.pathname === '/drive/v3/files' && u.searchParams.get('q')?.includes('mimeType')) return Response.json({ files: [{ id: 'folder' }] });
    if (u.pathname === '/drive/v3/files') return Response.json({ files: [{ id: 'file-1', version }] });
    if (method === 'PATCH') { version = '8'; return Response.json({ id: 'file-1' }); }
    throw Error(`Unexpected ${method} ${u}`);
  }) as unknown as typeof fetch;
  const files = createDriveDataFiles({ clientId: 'id', clientSecret: 'secret', refreshToken: 'refresh' }, fetcher);
  expect(await files.write('analysis/cookbook.json', emptyCookbook(), '6')).toBe('conflict');
  expect(calls.some(c => c.startsWith('PATCH'))).toBe(false);
  expect(await files.write('analysis/cookbook.json', emptyCookbook(), '7')).toBe('ok');
  expect(calls.filter(c => c.startsWith('PATCH'))).toHaveLength(1);
});

it('saves wallet history preferences to Google Drive and retries after a concurrent change', async () => {
  let raced = false;
  const other = '0x2222222222222222222222222222222222222222';
  const m = memoryDrive({ 'analysis/wallet-history.json': { version: 1, wallets: [] } }, (path, files) => {
    if (raced) return; raced = true;
    const file = files.get(path)!; files.set(path, { data: { version: 1, wallets: [{ address: other, lastCheckedAt: time, manualLiquidationPrices: [], alerts: [] }] }, version: 'raced' });
    void file;
  });
  const store = createWalletHistoryStore({ path: await local('wallet-history.json'), dataFiles: m.drive, now: () => Date.parse(time) });
  const result = await store.recordCheck(address, 'web');
  expect(result.persistence.mode).toBe('drive');
  expect(result.wallet?.address).toBe(address);
  expect(m.data('analysis/wallet-history.json').wallets.map((w: any) => w.address).sort()).toEqual([address, other]);
  expect(result.persistence.synced).toBe(true);
});

it('records Cookbook positions and test cases in Google Drive', async () => {
  const m = memoryDrive();
  const cookbook = createCookbookStore({ path: await local('cookbook.json'), dataFiles: m.drive, now: () => Date.parse(time) });
  await cookbook.record(cookbookSnapshot());
  expect(cookbookPositions(m.data('analysis/cookbook.json'))).toHaveLength(1);
  expect((await cookbook.read()).persistence.synced).toBe(true);
  const testCases = createTestCasesStore({ path: await local('test-cases.json'), dataFiles: m.drive });
  const portfolio = cookbookSnapshot(.2, time, address), original = portfolio.protocols[0].positions[0];
  portfolio.protocols[0].positions = Array.from({ length: 3 }, (_, i) => ({ ...structuredClone(original), id: `loan-${i}` }));
  await testCases.record(portfolio);
  expect(m.data('analysis/test-cases.json')).toEqual([address]);
});

it('publishes alert notifications before the baseline in Google Drive', async () => {
  const watch: LiquidityWatch = { address, network: 'ethereum', protocol: 'morpho', positionId: 'market-one', ruleUpdatedAt: time };
  const history = { version: 1, wallets: [{ address, lastCheckedAt: time, manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'morpho', positionId: 'market-one', updatedAt: time, rules: { ...defaultAlertRules(), newLiquidityAdded: true } }] }] };
  const observation = (amount: string, block: string, checkedAt: string): LiquidityObservation => ({ watch, checkedAt, blockNumber: block, status: 'ok', readings: [{ market: '0x2222222222222222222222222222222222222222', marketAddress: '0x2222222222222222222222222222222222222222', token: '0x3333333333333333333333333333333333333333', symbol: 'USDC', decimals: 6, rawAmount: amount, label: 'Test market', note: 'Available cash' }] });
  const initial = advanceLiquidityAlerts(history as any, emptyLiquidityState(), emptyLiquidityNotifications(), [observation('100000000', '100', time)], time);
  const m = memoryDrive({ 'analysis/wallet-history.json': history, [LIQUIDITY_STATE_PATH]: initial.state, [LIQUIDITY_NOTIFICATIONS_PATH]: initial.notifications });
  const r = await publishLiquidityObservations([observation('250000000', '102', later)], later, { token: '', repository: 'test/repo', dataFiles: m.drive });
  expect(r).toMatchObject({ committed: true, added: 1 });
  expect(m.writes).toEqual([LIQUIDITY_NOTIFICATIONS_PATH, LIQUIDITY_STATE_PATH]);
  expect(m.data(LIQUIDITY_NOTIFICATIONS_PATH).notifications.at(-1).liquidityChange).toBe('150');
  expect(m.data(LIQUIDITY_STATE_PATH).watches[0].baselines[0].rawAmount).toBe('250000000');
  // A rerun with the same reading changes nothing.
  expect(await publishLiquidityObservations([observation('250000000', '102', later)], later, { token: '', repository: 'test/repo', dataFiles: m.drive })).toMatchObject({ committed: false });
  await expect(publishLiquidityObservations([], later, { token: '', repository: 'test/repo', dataFiles: memoryDrive().drive })).rejects.toThrow('wallet history missing');
});

it('records Telegram deliveries in Google Drive without touching other files', async () => {
  const s = telegramSnapshot();
  const m = memoryDrive({ [TELEGRAM_DELIVERIES_PATH]: s.state, 'analysis/wallet-history.json': s.history, 'analysis/liquidity-alert-notifications.json': { version: 1, notifications: [liquidity] }, 'analysis/utilization-alert-notifications.json': { version: 1, notifications: [utilization] } });
  const store = createTelegramStore({ token: '', repository: '', dataFiles: m.drive });
  const send = vi.fn(async (_text: string) => ({ ok: true as const, messageId: 4 }));
  const result = await deliverTelegramAlerts({ store, send, owner: 'worker', now: () => Date.parse(at(2)), sleep: async () => {} });
  expect(result.sent).toBe(2);
  expect(new Set(m.writes)).toEqual(new Set([TELEGRAM_DELIVERIES_PATH]));
  expect(m.data(TELEGRAM_DELIVERIES_PATH).deliveries.every((d: any) => d.status === 'sent')).toBe(true);
  expect(send.mock.calls.every(([text]) => !text.includes('/api/data/'))).toBe(true);
});

it('sends the messages about a watched wallet from Google Drive', async () => {
  const s = telegramSnapshot(), address = s.history.wallets[0].address, alert = { id: 'b'.repeat(64), type: 'guard' as const, address, timestamp: at(1), text: 'A coin loses its price: sUSDe' };
  const m = memoryDrive({ [TELEGRAM_DELIVERIES_PATH]: s.state, 'analysis/wallet-history.json': { ...s.history, wallets: [{ ...s.history.wallets[0], alerts: [], loanAlerts: { enabled: true, updatedAt: at(0) } }] }, 'analysis/liquidity-alert-notifications.json': { version: 1, notifications: [] }, 'analysis/utilization-alert-notifications.json': { version: 1, notifications: [] }, 'analysis/wallet-guard.json': { version: 1, wallets: [], notifications: [alert] } });
  const send = vi.fn(async (_text: string) => ({ ok: true as const, messageId: 4 }));
  expect((await deliverTelegramAlerts({ store: createTelegramStore({ token: '', repository: '', dataFiles: m.drive }), send, owner: 'worker', now: () => Date.parse(at(2)), sleep: async () => {} })).sent).toBe(1); expect(send).toHaveBeenCalledWith(alert.text);
});
it('does not link Telegram alerts to private data files', () => {
  expect(telegramAlertText(utilization)).not.toContain('/api/data/');
});

it('never serves private data files, and serves one wallet its own monitor status only', async () => {
  const mine = '0x1111111111111111111111111111111111111111', other = '0x2222222222222222222222222222222222222222';
  const watch = (address: string) => ({ watch: { address, network: 'ethereum', protocol: 'aave-v3', positionId: 'p', ruleUpdatedAt: '2026-12-01T00:00:00.000Z', extra: 'x' }, checkedAt: '2026-12-01T00:00:00.000Z', status: 'ok' });
  const m = memoryDrive({ 'analysis/liquidity-alert-state.json': { version: 1, lastRunAt: null, watches: [watch(mine), watch(other)] }, 'analysis/wallet-history.json': { version: 1, wallets: [{ address: mine }] } });
  const server = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, m.drive).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const a = server.address(); if (!a || typeof a === 'string') throw Error();
  const get = (path: string) => fetch(`http://127.0.0.1:${a.port}${path}`, { redirect: 'manual' });
  try {
    for (const name of ['wallet-history.json', 'test-cases.json', 'liquidity-alert-state.json', 'liquidity-alert-notifications.json', 'utilization-alert-state.json', 'utilization-alert-notifications.json', 'position-alert-state.json', 'position-alert-notifications.json', 'telegram-deliveries.json', 'secrets.json'])
      expect((await get(`/api/data/${name}`)).status).toBe(404);
    expect((await get('/api/data/cookbook.json?token=x')).status).toBe(404);
    const ok = await get(`/api/monitor-status/liquidity/${mine}?minute=5`);
    expect(ok.status).toBe(200);
    const body = await ok.json();
    expect(body.watches).toEqual([{ watch: { address: mine, network: 'ethereum', protocol: 'aave-v3', positionId: 'p', ruleUpdatedAt: '2026-12-01T00:00:00.000Z' }, checkedAt: '2026-12-01T00:00:00.000Z', status: 'ok' }]);
    expect(JSON.stringify(body)).not.toContain(other);
    expect((await get(`/api/monitor-status/utilization/${mine}`)).status).toBe(404);
    expect((await get(`/api/monitor-status/position/${mine}`)).status).toBe(400);
    expect((await get('/api/monitor-status/liquidity/not-a-wallet')).status).toBe(400);
  } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
});
it('keeps the Cookbook on GitHub when a token is set, seeding the first GitHub copy from Google Drive', async () => {
  const other = '0x4444444444444444444444444444444444444444';
  const m = memoryDrive();
  const seed = createCookbookStore({ path: await local('cookbook.json'), dataFiles: m.drive, token: () => undefined, now: () => Date.parse(time) });
  await seed.record(cookbookSnapshot(.3, time, other));
  let github: { content: string; sha: string } | null = null;
  const fetcher = vi.fn(async (_url: any, init: any) => {
    if (init?.method === 'PUT') { const body = JSON.parse(init.body); expect(body.sha).toBe(github?.sha); github = { content: body.content, sha: `sha-${Math.random()}` }; return Response.json({}); }
    return github ? Response.json({ encoding: 'base64', content: github.content, sha: github.sha }) : new Response('{}', { status: 404 });
  }) as unknown as typeof fetch;
  const store = createCookbookStore({ path: await local('cookbook.json'), dataFiles: m.drive, token: () => 'test-token', fetcher, now: () => Date.parse(time) });
  const writesBefore = m.writes.length;
  await store.record(cookbookSnapshot());
  const saved = JSON.parse(Buffer.from(github!.content, 'base64').toString());
  expect(cookbookPositions(saved).map(p => p.address.toLowerCase()).sort()).toEqual([address, other].sort());
  expect(m.writes.length).toBe(writesBefore);
});
it('redirects the public Cookbook file to GitHub instead of serving it through the API', async () => {
  const app = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, memoryDrive().drive);
  const server = app.listen(0); const port = (server.address() as any).port;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/data/cookbook.json`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('https://raw.githubusercontent.com/Sberex/DeFiMon/main/analysis/cookbook.json');
  } finally { server.close(); }
});
