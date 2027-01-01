import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import type { WalletHistoryStore } from '../server/wallet-history-store';
import { example } from '../src/example';
const records: string[] = [], saves: any[] = [];
const saved = { address: example.address.toLowerCase(), lastCheckedAt: '2026-11-21T10:00:00.000Z', manualLiquidationPrices: [] };
const store: WalletHistoryStore = {
  saveAlerts: vi.fn(async (address, input) => ({ wallet: { ...saved, address: address.toLowerCase(), alerts: [{ ...input, updatedAt: '2026-11-22T11:00:00.000Z' }] }, persistence: { mode: 'github' as const, synced: true } })),
  recordCheck: vi.fn(async address => { records.push(address.toLowerCase()); return { wallet: { ...saved, address: address.toLowerCase() }, persistence: { mode: 'github' as const, synced: true } }; }),
  readWallet: vi.fn(async () => ({ wallet: saved, persistence: { mode: 'github' as const, synced: true } })),
  saveHistorySchedule: vi.fn(async () => ({ wallet: saved, persistence: { mode: 'github' as const, synced: true } })),
  recordHistorySave: vi.fn(async () => ({ wallet: saved, persistence: { mode: 'github' as const, synced: true } })),
  saveLimitAlerts: vi.fn(async (address, enabled) => ({ wallet: { ...saved, address: address.toLowerCase(), limitAlerts: { enabled, updatedAt: '2026-12-22T11:00:00.000Z' } }, persistence: { mode: 'github' as const, synced: true } })),
  saveLoanAlerts: vi.fn(async (address, enabled) => ({ wallet: { ...saved, address: address.toLowerCase(), loanAlerts: { enabled, updatedAt: '2026-12-31T11:00:00.000Z' } }, persistence: { mode: 'github' as const, synced: true } })),
  saveRoomAlert: vi.fn(async (address, input, symbol) => ({ wallet: { ...saved, address: address.toLowerCase(), roomAlerts: [{ ...input, symbol: symbol ?? 'cbBTC', updatedAt: '2027-01-01T11:00:00.000Z' }] }, persistence: { mode: 'github' as const, synced: true } })),
  recordManualSave: vi.fn(async () => ({ wallet: saved, persistence: { mode: 'github' as const, synced: true } })),
  extendHistory: vi.fn(async () => ({ wallet: saved, persistence: { mode: 'github' as const, synced: true } })),
  savePrices: vi.fn(async (address, input) => { saves.push({ address, input }); return { wallet: { ...saved, address: address.toLowerCase(), manualLiquidationPrices: [{ ...input, updatedAt: '2026-11-21T11:00:00.000Z' }] }, persistence: { mode: 'github' as const, synced: true } }; }),
};
let server: Server, base: string;
let fail = false;
beforeAll(async () => {
  server = createApp(async address => { if (fail) throw new Error('private-provider-secret'); return { ...structuredClone(example), address }; }, undefined, undefined, undefined, undefined, store).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error(); base = `http://127.0.0.1:${address.port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
it('records every valid attempted lookup, including failed providers, and embeds the saved wallet parameters', async () => {
  const count = records.length;
  for (const suffix of ['', '', '']) {
    const response = await fetch(`${base}/api/portfolio/${example.address}${suffix}`);
    expect(response.status).toBe(200); expect((await response.json()).walletHistory.wallet).toEqual(saved);
  }
  fail = true; const failed = await fetch(`${base}/api/portfolio/${example.address}`); fail = false;
  expect(failed.status).toBe(503); expect(await failed.text()).not.toContain('private-provider-secret');
  expect(records).toHaveLength(count + 4);
  await fetch(`${base}/api/portfolio/invalid`); expect(records).toHaveLength(count + 4);
});
it('returns only the requested wallet without adding a check when reading saved parameters', async () => {
  const count = records.length;
  const response = await fetch(`${base}/api/wallet-history/${example.address}`);
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await response.json()).wallet.address).toBe(example.address.toLowerCase()); expect(records).toHaveLength(count);
});
it('saves valid zero-valued collateral assumptions and rejects malformed or excessive writes', async () => {
  const url = `${base}/api/wallet-history/${example.address}/liquidation-prices`;
  const body = { network: 'ethereum', protocol: 'aave-v3', positionId: 'pool-1', pricesUsd: { '0x1111111111111111111111111111111111111111': 0 } };
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  expect(response.status).toBe(200); expect((await response.json()).wallet.manualLiquidationPrices[0]).toMatchObject(body); expect(saves.at(-1).input).toEqual(body);
  const count = saves.length;
  for (const value of [{ ...body, network: 'moon' }, { ...body, positionId: '' }, { ...body, pricesUsd: { token: -1 } }, { ...body, wallet: example.address }, { ...body, pricesUsd: {} }]) {
    expect((await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) })).status).toBe(400);
  }
  expect(saves).toHaveLength(count);
});
it('does not turn a history save failure into a failed wallet analysis', async () => {
  vi.mocked(store.recordCheck).mockRejectedValueOnce(new Error('private-github-secret'));
  const response = await fetch(`${base}/api/portfolio/${example.address}`);
  expect(response.status).toBe(200);
  const data = await response.json(); expect(data.protocols.length).toBeGreaterThan(0); expect(data.walletHistory.persistence.synced).toBe(false);
  expect(JSON.stringify(data)).not.toContain('private-github-secret');
});

it('saves scoped alert rules with timestamps and rejects invalid thresholds without writing', async () => {
  const { defaultAlertRules } = await import('../src/alert-rules');
  const body = { network: 'ethereum', protocol: 'aave-v3', positionId: 'aave-main', rules: { ...defaultAlertRules(), utilizationAbove: { enabled: true, thresholdPercent: 95 }, positionAprBelow: { enabled: true, thresholdPercent: -1 } } };
  const url = `${base}/api/wallet-history/${example.address}/alerts`;
  const send = (body: unknown) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const response = await send(body);
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
  expect((await response.json()).wallet.alerts[0]).toMatchObject({ ...body, updatedAt: '2026-11-22T11:00:00.000Z' });
  const count = vi.mocked(store.saveAlerts).mock.calls.length;
  expect((await send({ ...body, rules: { ...body.rules, utilizationAbove: { enabled: true, thresholdPercent: 101 } } })).status).toBe(400);
  expect((await send({ ...body, network: 'invalid' })).status).toBe(400);
  expect(vi.mocked(store.saveAlerts)).toHaveBeenCalledTimes(count);
  vi.mocked(store.saveAlerts).mockRejectedValueOnce(new Error('private-github-key'));
  const failed = await send(body); expect(failed.status).toBe(503); expect(await failed.text()).not.toContain('private-github-key');
});
it('turns the limit alert on or off with one exact field', async () => {
  const post = (body: unknown, address = example.address as string) => fetch(`${base}/api/wallet-history/${address}/limit-alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const ok = await post({ enabled: true }); expect(ok.status).toBe(200); expect((await ok.json()).wallet.limitAlerts.enabled).toBe(true);
  for (const bad of [{}, { enabled: 'yes' }, { enabled: true, more: 1 }, []]) expect((await post(bad)).status).toBe(400);
  expect((await post({ enabled: true }, '0x12')).status).toBe(400); expect(store.saveLimitAlerts).toHaveBeenCalledTimes(1);
});

it('watches all loans and coins of a wallet, and says when too many wallets are watched', async () => {
  const { TooManyWatched } = await import('../server/wallet-history-store'), post = (body: unknown) => fetch(`${base}/api/wallet-history/${example.address}/loan-alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const ok = await post({ enabled: true }); expect(ok.status).toBe(200); expect((await ok.json()).wallet.loanAlerts.enabled).toBe(true); expect((await post({ enabled: 1 })).status).toBe(400);
  vi.mocked(store.saveLoanAlerts).mockRejectedValueOnce(new TooManyWatched()); const full = await post({ enabled: true }); expect(full.status).toBe(409); expect((await full.json()).error).toMatch(/^Only \d+ wallets can be watched/);
  vi.mocked(store.saveLoanAlerts).mockRejectedValueOnce(new Error('private-github-key')); const failed = await post({ enabled: true }); expect(failed.status).toBe(503); expect(await failed.text()).not.toContain('private-github-key');
});

it('marks website checks as web, named test scripts by assistant and other direct calls as other', async () => {
  await fetch(`${base}/api/portfolio/${example.address}?initiator=user`);
  expect(store.recordCheck).toHaveBeenLastCalledWith(example.address, 'web');
  await fetch(`${base}/api/portfolio/${example.address}`);
  expect(store.recordCheck).toHaveBeenLastCalledWith(example.address, 'other', { app: 'node' });
  for (const [name, source, query] of [['Claude-test-script', 'claude-test-script', ''], ['ChatGPT-test-script', 'chatgpt-test-script', '?initiator=user']]) {
    await fetch(`${base}/api/portfolio/${example.address}${query}`, { headers: { 'User-Agent': name } });
    expect(store.recordCheck).toHaveBeenLastCalledWith(example.address, source);
  }
});
