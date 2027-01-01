import { afterAll, beforeAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dueScheduledSlot, mergeHistorySchedule, nextScheduledSave, parseHistoryScheduleInput, snapshotPath, type HistorySchedule } from '../src/history-schedule';
import { parseWalletHistory, type SavedWallet, type WalletHistoryFile } from '../src/wallet-history';
import { createWalletHistoryStore } from '../server/wallet-history-store';
import { createWalletSnapshotStore, type WalletSnapshot } from '../server/wallet-snapshot-store';
import { createApp } from '../server/app';
import { example } from '../src/example';
const firstTransaction = vi.hoisted(() => vi.fn<(wallet: string) => Promise<number | null>>());
vi.mock('../server/tx-history/first-transaction', () => ({ firstTransactionTime: firstTransaction }));
const t = (v: string) => Date.parse(v);
const wallet = '0x5ca1ab1e0000000000000000000000000000beef';
const schedule = (over: Partial<HistorySchedule> = {}): HistorySchedule => ({ enabled: true, intervalHours: 3, enabledAt: '2026-12-14T08:23:00.000Z', updatedAt: '2026-12-14T08:23:00.000Z', lastSavedAt: '2026-12-14T08:23:05.000Z', ...over });
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))); });
it('follows the owner example: checked at 08:23 every 3 hours saves at 09:00, 12:00, 15:00, 18:00', () => {
  const s = schedule();
  expect(nextScheduledSave(s, t('2026-12-14T08:24:00.000Z'))).toBe(t('2026-12-14T09:00:00.000Z'));
  expect(dueScheduledSlot(s, t('2026-12-14T08:59:59.000Z'))).toBeNull();
  expect(dueScheduledSlot(s, t('2026-12-14T09:03:00.000Z'))).toBe(t('2026-12-14T09:00:00.000Z'));
  const after9 = { ...s, lastSavedAt: '2026-12-14T09:03:30.000Z' };
  expect(dueScheduledSlot(after9, t('2026-12-14T10:00:00.000Z'))).toBeNull();
  expect(dueScheduledSlot(after9, t('2026-12-14T11:59:00.000Z'))).toBeNull();
  expect(nextScheduledSave(after9, t('2026-12-14T09:05:00.000Z'))).toBe(t('2026-12-14T12:00:00.000Z'));
  expect(dueScheduledSlot(after9, t('2026-12-14T12:02:00.000Z'))).toBe(t('2026-12-14T12:00:00.000Z'));
  expect(nextScheduledSave(after9, t('2026-12-14T15:10:00.000Z'))).toBe(t('2026-12-14T18:00:00.000Z'));
});
it('does not replay missed hours and stops when unchecked', () => {
  const s = schedule({ lastSavedAt: '2026-12-14T09:01:00.000Z' });
  // Scheduler down from 11:00 to 19:10: only the latest slot (18:00) is due.
  expect(dueScheduledSlot(s, t('2026-12-14T19:10:00.000Z'))).toBe(t('2026-12-14T18:00:00.000Z'));
  expect(dueScheduledSlot({ ...s, enabled: false }, t('2026-12-14T19:10:00.000Z'))).toBeNull();
  expect(nextScheduledSave({ ...s, enabled: false }, t('2026-12-14T19:10:00.000Z'))).toBeNull();
  // Checked exactly on the hour: the first automatic save is the following hour.
  expect(nextScheduledSave(schedule({ enabledAt: '2026-12-14T08:00:00.000Z', intervalHours: 1 }), t('2026-12-14T08:00:00.000Z'))).toBe(t('2026-12-14T09:00:00.000Z'));
});
it('accepts whole hours from 1 with no maximum and rejects anything else', () => {
  expect(parseHistoryScheduleInput({ enabled: true, intervalHours: 1 })).toEqual({ enabled: true, intervalHours: 1 });
  expect(parseHistoryScheduleInput({ enabled: true, intervalHours: 10000 }).intervalHours).toBe(10000);
  for (const v of [0, -1, 1.5, NaN, '3', null]) expect(() => parseHistoryScheduleInput({ enabled: true, intervalHours: v })).toThrow();
  expect(() => parseHistoryScheduleInput({ enabled: true, intervalHours: 2, extra: 1 })).toThrow();
});
it('keeps the newer user choice and the latest save independently when merging', () => {
  const user = schedule({ enabled: false, updatedAt: '2026-12-14T10:00:00.000Z', lastSavedAt: '2026-12-14T09:01:00.000Z' });
  const scheduler = schedule({ lastSavedAt: '2026-12-14T09:02:00.000Z', lastSavedFile: snapshotPath(wallet, '2026-12-14T09:02:00.000Z') });
  const merged = mergeHistorySchedule(scheduler, user)!;
  expect(merged.enabled).toBe(false); expect(merged.lastSavedAt).toBe('2026-12-14T09:02:00.000Z');
  expect(merged.lastSavedFile).toBe('analysis/wallet-history/0x5ca1ab1e0000000000000000000000000000beef-2026-12-14T09-02-00-000Z.json');
  const file = parseWalletHistory({ version: 1, wallets: [{ address: wallet, lastCheckedAt: '2026-12-14T08:00:00.000Z', manualLiquidationPrices: [], historySchedule: merged }] });
  expect(file.wallets[0].historySchedule).toEqual(merged);
  expect(() => parseWalletHistory({ version: 1, wallets: [{ address: wallet, lastCheckedAt: '2026-12-14T08:00:00.000Z', manualLiquidationPrices: [], historySchedule: { ...merged, intervalHours: 0 } }] })).toThrow();
});
it('re-anchors on checking, keeps the anchor on unchecking and records saves without overriding the choice', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'defimon-schedule-')); dirs.push(dir);
  let clock = t('2026-12-14T08:23:00.000Z');
  const store = createWalletHistoryStore({ path: join(dir, 'wallet-history.json'), token: () => undefined, fetcher: (async () => new Response('', { status: 404 })) as typeof fetch, now: () => clock });
  let w = (await store.saveHistorySchedule(wallet, { enabled: true, intervalHours: 3 })).wallet!;
  expect(w.historySchedule).toMatchObject({ enabled: true, intervalHours: 3, enabledAt: '2026-12-14T08:23:00.000Z' });
  clock = t('2026-12-14T09:02:00.000Z');
  w = (await store.recordHistorySave(wallet, '2026-12-14T09:02:00.000Z', snapshotPath(wallet, '2026-12-14T09:02:00.000Z'))).wallet!;
  expect(w.historySchedule).toMatchObject({ enabled: true, updatedAt: '2026-12-14T08:23:00.000Z', lastSavedAt: '2026-12-14T09:02:00.000Z' });
  clock = t('2026-12-14T10:40:00.000Z');
  w = (await store.saveHistorySchedule(wallet, { enabled: false, intervalHours: 3 })).wallet!;
  expect(w.historySchedule).toMatchObject({ enabled: false, enabledAt: '2026-12-14T08:23:00.000Z', lastSavedAt: '2026-12-14T09:02:00.000Z' });
  clock = t('2026-12-15T07:15:00.000Z');
  w = (await store.saveHistorySchedule(wallet, { enabled: true, intervalHours: 1 })).wallet!;
  expect(w.historySchedule).toMatchObject({ enabled: true, intervalHours: 1, enabledAt: '2026-12-15T07:15:00.000Z' });
  expect(JSON.parse(await readFile(join(dir, 'wallet-history.json'), 'utf8')).wallets[0].historySchedule.enabledAt).toBe('2026-12-15T07:15:00.000Z');
});
it('writes one public JSON file per save through GitHub without the embedded wallet history', async () => {
  const fetcher = vi.fn(async (_url: any, _init: any) => Response.json({}, { status: 201 }));
  const store = createWalletSnapshotStore({ token: () => 'secret', fetcher: fetcher as unknown as typeof fetch, drive: null });
  const portfolio = { ...structuredClone(example), address: wallet, walletHistory: { wallet: null } } as any;
  const result = await store.save({ version: 3, address: wallet, savedAt: '2026-12-14T09:02:00.000Z', reason: 'scheduled', scheduledFor: '2026-12-14T09:00:00.000Z', intervalHours: 3, source: 'fresh-check', portfolio, rewards: null });
  expect(result).toMatchObject({ file: 'analysis/wallet-history/0x5ca1ab1e0000000000000000000000000000beef-2026-12-14T09-02-00-000Z.json', synced: true, location: 'github' });
  const [url, init] = fetcher.mock.calls[0];
  expect(url).toBe(`https://api.github.com/repos/Sberex/DeFiMon/contents/${result.file}`);
  const body = JSON.parse(init.body); expect(body.message).toContain('[skip ci] [skip render]'); expect(body.sha).toBeUndefined();
  const saved = JSON.parse(Buffer.from(body.content, 'base64').toString());
  expect(saved).toMatchObject({ reason: 'scheduled', scheduledFor: '2026-12-14T09:00:00.000Z', intervalHours: 3 }); expect(saved.portfolio.walletHistory).toBeUndefined();
  expect(saved.portfolio.protocols.length).toBeGreaterThan(0);
  // Trimmed format: compact JSON on one line, like cookbook.json.
  const text = Buffer.from(body.content, 'base64').toString(); expect(text.trim()).not.toContain('\n'); expect(text).not.toContain('  "');
});
it('trims older indented snapshots without dropping Merkl campaigns, dust or unpriced balances', async () => {
  const { compactSnapshot, serializeSnapshot } = await import('../src/wallet-snapshot-compact');
  const portfolio = { ...structuredClone(example), address: wallet } as any;
  const rewards = { address: wallet, updatedAt: portfolio.updatedAt, status: 'ok', opportunities: [{ id: 'campaign' }], networks: [] } as any;
  const old = `${JSON.stringify({ version: 3, address: wallet.toUpperCase().replace('0X', '0x'), savedAt: '2026-12-15T10:00:00.000Z', reason: 'scheduled', intervalHours: 1, source: 'fresh-check', portfolio, rewards }, null, 2)}\n`;
  const once = serializeSnapshot(compactSnapshot(JSON.parse(old))), twice = serializeSnapshot(compactSnapshot(JSON.parse(once)));
  expect(twice).toBe(once); expect(once.length).toBeLessThan(old.length * 0.7);
  const parsed = JSON.parse(once);
  expect(parsed).toMatchObject({ version: 3, address: wallet, reason: 'scheduled' }); expect(parsed.rewards.opportunities).toEqual([{ id: 'campaign' }]);
  expect(JSON.stringify(parsed.portfolio)).toBe(JSON.stringify(compactSnapshot({ portfolio } as any).portfolio));
  expect(compactSnapshot({ version: 2, portfolio, rewards: { ...rewards, opportunities: undefined } } as any).version).toBe(2);
});
describe('history schedule API', () => {
  let server: Server, base: string, loads = 0, current: SavedWallet | null = null;
  const snapshots: WalletSnapshot[] = [];
  const response = () => ({ wallet: current, persistence: { mode: 'github' as const, synced: true } });
  const history = {
    readWallet: vi.fn(async () => response()), recordCheck: vi.fn(async () => response()), saveAlerts: vi.fn(async () => response()), savePrices: vi.fn(async () => response()),
    saveHistorySchedule: vi.fn(async (address: string, input: { enabled: boolean; intervalHours: number }) => { const at = new Date().toISOString(); current = { address: address.toLowerCase(), lastCheckedAt: at, manualLiquidationPrices: [], historySchedule: { ...current?.historySchedule, enabled: input.enabled, intervalHours: input.intervalHours, enabledAt: input.enabled ? at : current!.historySchedule!.enabledAt, updatedAt: at } }; return response(); }),
    recordHistorySave: vi.fn(async (_address: string, savedAt: string, file: string) => { current = { ...current!, historySchedule: { ...current!.historySchedule!, lastSavedAt: savedAt, lastSavedFile: file } }; return response(); }),
    extendHistory: vi.fn(async (_address: string, historyFrom: string) => { const at = new Date().toISOString(), old = current!.historySchedule; current = { ...current!, historySchedule: old?.enabled ? { ...old, historyFrom } : { ...old, intervalHours: 24, historyFrom, enabled: true, enabledAt: at, updatedAt: at } }; return response(); }),
    saveLimitAlerts: vi.fn(async (_address: string, enabled: boolean) => { current = { ...current!, limitAlerts: { enabled, updatedAt: new Date().toISOString() } }; return response(); }),
    saveLoanAlerts: vi.fn(async (_address: string, enabled: boolean) => { current = { ...current!, loanAlerts: { enabled, updatedAt: new Date().toISOString() } }; return response(); }),
    saveRoomAlert: vi.fn(async () => response()),
    recordManualSave: vi.fn(async (_address: string, savedAt: string) => { current = { ...current!, historySchedule: { ...current!.historySchedule!, lastManualSavedAt: savedAt } }; return response(); }),
  };
  const dispatch = vi.fn(async () => true);
  beforeAll(async () => {
    const app = createApp(async address => { loads++; return { ...structuredClone(example), address }; }, async address => ({ address, updatedAt: new Date().toISOString(), status: 'ok', networks: [] }) as any, undefined, undefined, undefined, history, undefined, undefined, undefined, undefined, undefined, undefined, { save: async s => { snapshots.push(s); return { file: snapshotPath(s.address, s.savedAt), synced: true, location: 'github' as const }; } }, null, null, null, undefined, dispatch);
    server = app.listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
    const a = server.address(); if (!a || typeof a === 'string') throw new Error(); base = `http://127.0.0.1:${a.port}`;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
  const post = (body: unknown) => fetch(`${base}/api/wallet-history/${example.address}/history-schedule`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  it('saves only the daily-rebuild preference: no wallet snapshot when checked, unchecked or when a person checks the wallet', async () => {
    const on = await post({ enabled: true, intervalHours: 24 }); expect(on.status).toBe(200);
    expect((await on.json()).wallet.historySchedule).toMatchObject({ enabled: true, intervalHours: 24 });
    expect((await fetch(`${base}/api/portfolio/${example.address}?chain=all&initiator=user`)).status).toBe(200);
    await new Promise(r => setTimeout(r, 100));
    const off = await (await post({ enabled: false, intervalHours: 24 })).json();
    expect(off.wallet.historySchedule.enabled).toBe(false);
    expect(snapshots).toHaveLength(0); expect(history.recordHistorySave).not.toHaveBeenCalled(); expect(history.recordManualSave).not.toHaveBeenCalled();
  });
  it('on a wallet without the daily rebuild, the first press turns it on from the 1st of the previous month; later presses add a month', async () => {
    const extend = () => fetch(`${base}/api/wallet-history/${example.address}/extend-history`, { method: 'POST' });
    await post({ enabled: false, intervalHours: 24 });
    const d = new Date(), monthsBack = (n: number) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1)).toISOString();
    const first = await (await extend()).json();
    expect(first).toMatchObject({ historyFrom: monthsBack(1), rebuild: 'started' });
    expect(first.wallet.historySchedule).toMatchObject({ enabled: true, historyFrom: monthsBack(1) });
    expect(dispatch).toHaveBeenCalledWith(example.address.toLowerCase());
    const second = await (await extend()).json();
    expect(second).toMatchObject({ historyFrom: monthsBack(2), rebuild: 'already-started' });
    expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('reaches back to the first transaction only for the wallets the owner listed on the server', async () => {
    const whole = () => fetch(`${base}/api/wallet-history/${example.address}/extend-history`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ whole: true }) });
    const before = history.extendHistory.mock.calls.length, saved = structuredClone(current);
    expect((await whole()).status).toBe(409); expect(history.extendHistory).toHaveBeenCalledTimes(before);
    vi.stubEnv('PRIVATE_WALLETS', example.address);
    try {
      firstTransaction.mockResolvedValueOnce(Date.parse('2017-07-15T11:56:07Z') / 1000);
      const answer = await whole(); expect(answer.status).toBe(200); expect(await answer.json()).toMatchObject({ historyFrom: '2017-07-01T00:00:00.000Z', wallet: { historySchedule: { enabled: true, historyFrom: '2017-07-01T00:00:00.000Z' } } });
      firstTransaction.mockResolvedValueOnce(null); expect((await whole()).status).toBe(409);
      firstTransaction.mockRejectedValueOnce(new Error('index down')); expect((await whole()).status).toBe(503); expect(history.extendHistory).toHaveBeenCalledTimes(before + 1);
    } finally { vi.unstubAllEnvs(); current = saved; }
  });
  it('requests a one-off rebuild with daily scheduling off, retries dispatch failures and limits duplicates', async () => {
    const address = '0x5ca1ab1e0000000000000000000000000000beef';
    const rebuild = (key: string = address, query = '') => fetch(`${base}/api/wallet-history/${key}/rebuild${query}`, { method: 'POST' });
    const saved = current;
    current = { address, lastCheckedAt: new Date().toISOString(), manualLiquidationPrices: [] };
    const before = structuredClone(current);
    const calls = dispatch.mock.calls.length;
    expect((await rebuild('bad')).status).toBe(400);
    expect((await rebuild(address, '?all=true')).status).toBe(400);
    expect((await rebuild(example.address)).status).toBe(409);
    dispatch.mockResolvedValueOnce(false);
    expect((await rebuild()).status).toBe(503);
    const accepted = await rebuild();
    expect(accepted.status).toBe(202);
    expect(await accepted.json()).toMatchObject({ rebuild: 'started', requestedAt: expect.any(Number) });
    expect((await rebuild()).status).toBe(429);
    expect(dispatch).toHaveBeenCalledTimes(calls + 2);
    expect(dispatch).toHaveBeenLastCalledWith(address);
    expect(current).toEqual(before);
    current = saved;
  });
  it('rejects intervals below one hour or fractional hours without saving', async () => {
    const count = snapshots.length;
    for (const intervalHours of [0, 0.5, -2]) expect((await post({ enabled: true, intervalHours })).status).toBe(400);
    expect(snapshots).toHaveLength(count);
  });
});
it('keeps only positions, tokens and rewards with a balance (dust and unpriced included) in compact snapshots', async () => {
  const { compactPortfolio, compactRewards } = await import('../src/wallet-snapshot-compact');
  const p = structuredClone(example) as any;
  const live = p.protocols[0].positions[0];
  const emptyAsset = { ...live.assets[0], symbol: 'ZERO', supplied: 0, borrowed: 0 };
  live.assets.push(emptyAsset);
  const dust = { ...structuredClone(live), id: 'dust', suppliedUsd: 0.001, debtUsd: 0, assets: [{ ...live.assets[0], supplied: 0.001, borrowed: 0 }] };
  const closed = { ...structuredClone(live), id: 'closed', suppliedUsd: 0, debtUsd: 0, assets: [{ ...live.assets[0], supplied: 0, borrowed: 0 }] };
  const unpriced = { ...structuredClone(live), id: 'unpriced', suppliedUsd: null, debtUsd: 0, assets: [{ ...live.assets[0], supplied: 5, borrowed: 0, priceUsd: null }] };
  p.protocols = [
    { ...p.protocols[0], coverage: 'long text', positions: [live, dust, closed, unpriced] },
    { id: 'morpho', name: 'Morpho', chain: 'Base', status: 'ok', coverage: 'text', positions: [] },
    { id: 'euler', name: 'Euler', chain: 'Base', status: 'partial', coverage: 'text', message: 'RPC failed', positions: [] },
  ];
  p.wallets = [
    { chain: 'Ethereum', status: 'ok', coverage: 'text', pricedValueUsd: 30, unpricedCount: 0, tokens: [{ address: 'native', symbol: 'ETH', balance: 0.02, priceUsd: 1500, valueUsd: 30 }, { address: '0x1', symbol: 'DUST', balance: 1, priceUsd: 0.001, valueUsd: 0.001 }, { address: '0x2', symbol: 'NOPRICE', balance: 3, priceUsd: null, valueUsd: null }] },
    { chain: 'Plasma', status: 'ok', coverage: 'text', pricedValueUsd: 0, unpricedCount: 0, tokens: [{ address: 'native', symbol: 'XPL', balance: 0, priceUsd: 1, valueUsd: 0 }] },
  ];
  p.networks = [{ chain: 'Ethereum', blockNumber: '1', updatedAt: p.updatedAt, status: 'ok' }, { chain: 'Plasma', blockNumber: '2', updatedAt: p.updatedAt, status: 'ok' }, { chain: 'Arc', blockNumber: null, updatedAt: p.updatedAt, status: 'error', message: 'down' }];
  const c = compactPortfolio(p);
  expect(c.protocols.map(x => x.id)).toEqual([p.protocols[0].id, 'euler']);
  expect(c.protocols[0].positions.map(x => x.id)).toEqual([live.id, 'dust', 'unpriced']);
  expect(c.protocols[0].positions[0].assets.map(a => a.symbol)).not.toContain('ZERO');
  expect(JSON.stringify(c)).not.toContain('long text');
  expect(c.protocols[1]).toMatchObject({ status: 'partial', message: 'RPC failed' });
  expect(c.wallets!.map(w => w.chain)).toEqual(['Ethereum']); expect(c.wallets![0].tokens.map(t => t.symbol)).toEqual(['ETH', 'DUST', 'NOPRICE']);
  expect(c.networks!.map(n => n.chain)).toEqual(['Ethereum', 'Arc']);
  const r = compactRewards({ address: wallet, updatedAt: p.updatedAt, status: 'ok', opportunities: [{} as any], networks: [
    { chain: 'Ethereum', status: 'ok', unclaimedUsd: 1, pendingUsd: 0, rewards: [{ address: '0x3', symbol: 'USDe', decimals: 18, unclaimed: 1, pending: 0, unclaimedRaw: '1000000000000000000', pendingRaw: '0', priceUsd: 1, unclaimedUsd: 1, pendingUsd: 0 }] },
    { chain: 'Base', status: 'ok', unclaimedUsd: 0, pendingUsd: 0, rewards: [] },
  ] })!;
  expect(r.networks.map(n => n.chain)).toEqual(['Ethereum']); expect(JSON.stringify(r)).not.toContain('unclaimedRaw'); expect(r.opportunities).toHaveLength(1);
});

it('saves to Google Drive when configured and falls back to GitHub when Drive fails', async () => {
  const uploads: { name: string; content: string; properties?: Record<string, string> }[] = [];
  const github = vi.fn(async (_url: any, _init: any) => Response.json({}, { status: 201 }));
  const base = { version: 3 as const, address: wallet, savedAt: '2026-12-14T19:00:00.000Z', reason: 'scheduled' as const, intervalHours: 1, source: 'fresh-check' as const, portfolio: { ...structuredClone(example), address: wallet }, rewards: null };
  const ok = createWalletSnapshotStore({ token: () => 'secret', fetcher: github as unknown as typeof fetch, drive: { upload: async (name, content, properties) => { uploads.push({ name, content, properties }); return { id: 'f1', webViewLink: 'https://drive.google.com/file/d/f1/view' }; } } });
  expect(await ok.save(base)).toEqual({ file: `google-drive:${wallet}-2026-12-14T19-00-00-000Z.json`, synced: true, location: 'google-drive', url: 'https://drive.google.com/file/d/f1/view' });
  expect(JSON.parse(uploads[0].content)).toMatchObject({ reason: 'scheduled', address: wallet }); expect(github).not.toHaveBeenCalled();
  expect(uploads[0].content.trim()).not.toContain('\n'); expect(uploads[0].properties).toEqual({ format: 'compact-json' });
  const failing = createWalletSnapshotStore({ token: () => 'secret', fetcher: github as unknown as typeof fetch, drive: { upload: async () => { throw new Error('Google sign-in failed (HTTP 400)'); } } });
  expect((await failing.save(base)).location).toBe('github'); expect(github).toHaveBeenCalledTimes(1);
  expect(parseWalletHistory({ version: 1, wallets: [{ address: wallet, lastCheckedAt: base.savedAt, manualLiquidationPrices: [], historySchedule: schedule({ lastSavedAt: base.savedAt, lastSavedFile: `google-drive:${wallet}-2026-12-14T19-00-00-000Z.json` }) }] }).wallets[0].historySchedule?.lastSavedFile).toContain('google-drive:');
});

it('spaces manual saves by the configured minutes since the last manual save', async () => {
  const { manualSaveAllowed } = await import('../src/history-schedule');
  const { parseAppConfig, manualSaveMinimumIntervalMinutes } = await import('../src/app-config');
  expect(manualSaveMinimumIntervalMinutes).toBe(60);
  const last = '2026-12-16T09:00:00.000Z', at = (m: number) => Date.parse(last) + m * 60_000;
  expect(manualSaveAllowed(undefined, at(0), 60)).toBe(true);
  expect(manualSaveAllowed(last, at(4), 60)).toBe(false);
  expect(manualSaveAllowed(last, at(59.9), 60)).toBe(false);
  expect(manualSaveAllowed(last, at(60), 60)).toBe(true);
  const base = { cookbook: { minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 }, testCases: { minimumPositions: 3 } };
  expect(parseAppConfig(base).walletHistory.manualSaveMinimumIntervalMinutes).toBe(60);
  expect(parseAppConfig({ ...base, walletHistory: { manualSaveMinimumIntervalMinutes: 15 } }).walletHistory.manualSaveMinimumIntervalMinutes).toBe(15);
  for (const bad of [0, 1.5, -5, '60']) expect(() => parseAppConfig({ ...base, walletHistory: { manualSaveMinimumIntervalMinutes: bad } })).toThrow(/manualSaveMinimumIntervalMinutes/);
  const a = schedule({ lastManualSavedAt: '2026-12-14T10:00:00.000Z' }), b = schedule({ updatedAt: '2026-12-14T11:00:00.000Z' });
  expect(mergeHistorySchedule(a, b)?.lastManualSavedAt).toBe('2026-12-14T10:00:00.000Z');
  expect(() => parseWalletHistory({ version: 1, wallets: [{ address: wallet, lastCheckedAt: last, manualLiquidationPrices: [], historySchedule: { ...a, lastManualSavedAt: 'soon' } }] })).toThrow();
});
describe('history start ("Add one more month")', async () => {
  const { historyStart, oneMonthEarlier, mergeHistorySchedule, parseHistorySchedule } = await import('../src/history-schedule');
  const now = Date.parse('2026-12-17T12:00:00.000Z');
  it('starts on the 1st of the previous month, or earlier where the person added months, never past 24 months', () => {
    expect(new Date(historyStart(now, null)).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    expect(new Date(historyStart(now, { historyFrom: '2026-11-01T00:00:00.000Z' })).toISOString()).toBe('2026-11-01T00:00:00.000Z');
    // Turned on with the old checkbox (no historyFrom saved): the old three-month window stays.
    expect(new Date(historyStart(now, { enabled: true } as never)).toISOString()).toBe('2026-09-01T00:00:00.000Z');
    expect(new Date(historyStart(now, { historyFrom: '2026-07-01T00:00:00.000Z' })).toISOString()).toBe('2026-07-01T00:00:00.000Z');
    expect(new Date(oneMonthEarlier(Date.parse('2026-01-01T00:00:00.000Z'), now)!).toISOString()).toBe('2025-12-01T00:00:00.000Z');
    expect(oneMonthEarlier(Date.parse('2024-12-01T00:00:00.000Z'), now)).toBeNull();
  });
  it('keeps the earlier start when two copies merge, and rejects a start that is not the 1st of a month', () => {
    const base = { enabled: true, intervalHours: 24, enabledAt: '2026-12-01T00:00:00.000Z', updatedAt: '2026-12-01T00:00:00.000Z' };
    expect(mergeHistorySchedule({ ...base, historyFrom: '2026-08-01T00:00:00.000Z' }, { ...base, updatedAt: '2026-12-02T00:00:00.000Z', historyFrom: '2026-07-01T00:00:00.000Z' })?.historyFrom).toBe('2026-07-01T00:00:00.000Z');
    expect(mergeHistorySchedule({ ...base, historyFrom: '2026-07-01T00:00:00.000Z' }, { ...base, updatedAt: '2026-12-02T00:00:00.000Z' })?.historyFrom).toBe('2026-07-01T00:00:00.000Z');
    expect(() => parseHistorySchedule({ ...base, historyFrom: '2026-07-15T00:00:00.000Z' })).toThrow();
  });
});
