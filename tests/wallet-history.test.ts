import { expect, it, vi, afterEach } from 'vitest';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWalletHistoryStore } from '../server/wallet-history-store';
import { mergeRyskOpenings, parseRyskOpening, mergeWalletHistory, parseManualPriceInput, parseWalletHistory, savedManualPrices, type WalletHistoryFile } from '../src/wallet-history';
import { example } from '../src/example';
import config from '../config/config.json';
const a = '0xe16be042f9433779909a972669be3a2003956348', b = '0xc6dd9976066f3364b4d6a72cd4f1fa0468327aa7', token = '0x1111111111111111111111111111111111111111';
const day = '2026-11-21T10:00:00.000Z', later = '2026-11-21T11:00:00.000Z';
const input = { network: 'ethereum' as const, protocol: 'aave-v3', positionId: 'pool-1', pricesUsd: { [token]: 0.8 } };
const empty = (): WalletHistoryFile => ({ version: 1, wallets: [] });
const dirs: string[] = [];
afterEach(async () => { await Promise.all(dirs.splice(0).map(d => rm(d, { recursive: true, force: true }))); });
async function path() { const dir = await mkdtemp(join(tmpdir(), 'defimon-history-')); dirs.push(dir); return join(dir, 'wallet-history.json'); }
function github(initial = empty()) {
  let data = structuredClone(initial), sha = 'one';
  const fetcher = vi.fn(async (_url: any, init: any) => {
    if (init.method !== 'PUT') return Response.json({ sha, encoding: 'base64', content: Buffer.from(JSON.stringify(data)).toString('base64') });
    const body = JSON.parse(init.body); expect(body.sha).toBe(sha);
    expect(body.message).toContain('[skip ci] [skip render]');
    data = JSON.parse(Buffer.from(body.content, 'base64').toString()); sha += 'next'; return Response.json({});
  });
  return { fetcher, get: () => structuredClone(data), change: (v: WalletHistoryFile) => { data = v; sha += 'other'; } };
}
it('deduplicates case variants and merges the latest check separately from per-position price timestamps', () => {
  const file = parseWalletHistory({ version: 1, wallets: [
    { address: a.toUpperCase().replace('0X', '0x'), lastCheckedAt: later, manualLiquidationPrices: [{ ...input, updatedAt: day }] },
    { address: a, lastCheckedAt: day, manualLiquidationPrices: [{ ...input, pricesUsd: { [token]: 0 }, updatedAt: later }] },
  ] });
  expect(file.wallets).toHaveLength(1); expect(file.wallets[0].address).toBe(a);
  expect(file.wallets[0].lastCheckedAt).toBe(later);
  expect(file.wallets[0].manualLiquidationPrices[0]).toMatchObject({ updatedAt: later, pricesUsd: { [token]: 0 } });
});
it('keeps different networks, protocols, markets and wallets separate', () => {
  const rows = [input, { ...input, network: 'arbitrum' as const }, { ...input, protocol: 'compound' }, { ...input, positionId: 'pool-2' }].map(p => ({ ...p, updatedAt: day }));
  const data = parseWalletHistory({ version: 1, wallets: [{ address: a, lastCheckedAt: day, manualLiquidationPrices: rows }, { address: b, lastCheckedAt: day, manualLiquidationPrices: [] }] });
  expect(mergeWalletHistory(data, data).wallets).toHaveLength(2);
  expect(data.wallets.find(w => w.address === a)?.manualLiquidationPrices).toHaveLength(4);
});
it('rejects malformed records, unsupported chains, extra fields, invalid contracts and invalid price values', () => {
  for (const v of [{ ...input, network: 'moon' }, { ...input, positionId: '' }, { ...input, address: a }, ...[-1, NaN, Infinity, undefined, '0.8', null].map(price => ({ ...input, pricesUsd: { [token]: price } })), { ...input, pricesUsd: { ETH: 1 } }, { ...input, pricesUsd: {} }]) expect(() => parseManualPriceInput(v)).toThrow();
  for (const v of [[], { version: 2, wallets: [] }, { version: 1, wallets: [{ address: a, lastCheckedAt: 'yesterday', manualLiquidationPrices: [] }] }]) expect(() => parseWalletHistory(v)).toThrow();
});
it('restores only current manual collateral fields, ignoring removed assets and a changed largest collateral', () => {
  const p = structuredClone(example.protocols[0].positions[0]);
  p.id = 'pool-1'; p.debtUsd = 100;
  p.assets = [
    { ...p.assets[0], address: token, supplied: 1, borrowed: 0, priceUsd: 1, collateral: true, liquidationThreshold: .8 },
    { ...p.assets[0], address: b, supplied: 10, borrowed: 0, priceUsd: 10, collateral: true, liquidationThreshold: .8 },
  ];
  const wallet = { address: a, lastCheckedAt: day, manualLiquidationPrices: [{ ...input, pricesUsd: { [token]: 0, [b]: 9 }, updatedAt: day }] };
  expect(savedManualPrices(wallet, 'ethereum', 'aave-v3', p)).toEqual({ prices: { [token]: '0' }, updatedAt: day });
  wallet.manualLiquidationPrices[0].pricesUsd[token] = 0.00000001;
  expect(savedManualPrices(wallet, 'ethereum', 'aave-v3', p).prices[token]).toBe('0.00000001');
  wallet.manualLiquidationPrices[0].pricesUsd[token] = 1e22;
  expect(savedManualPrices(wallet, 'ethereum', 'aave-v3', p).prices[token]).toBe('10000000000000000000000');
  expect(savedManualPrices(wallet, 'base', 'aave-v3', p).prices).toEqual({});
  expect(savedManualPrices(wallet, 'ethereum', 'compound', p).prices).toEqual({});
});
it('logs every address once and updates the recent check without deleting its calculated assumptions', async () => {
  const g = github(), file = await path(); let now = Date.parse(day);
  const store = createWalletHistoryStore({ path: file, token: () => 'test-secret', fetcher: g.fetcher, now: () => now });
  await store.recordCheck(a, 'web'); await store.savePrices(a, input); now = Date.parse(later);
  await Promise.all([store.recordCheck(a.toUpperCase().replace('0X', '0x'), 'claude'), store.recordCheck(b, 'web')]);
  const result = await store.readWallet(a);
  expect(result.persistence.synced).toBe(true); expect(g.get().wallets).toHaveLength(2);
  expect(result.wallet?.lastCheckedAt).toBe(later); expect(result.wallet?.manualLiquidationPrices[0].pricesUsd).toEqual(input.pricesUsd);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(g.get()); expect(JSON.stringify(g.get())).not.toContain('test-secret');
});
it('replaces prices only for the recalculated market and restores from GitHub after a restart', async () => {
  const g = github(), store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => Date.parse(day) });
  await store.recordCheck(a, 'web'); await store.savePrices(a, input); await store.savePrices(a, { ...input, positionId: 'pool-2' });
  await store.savePrices(a, { ...input, pricesUsd: { [token]: 0 } });
  const restarted = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher });
  const response = await restarted.readWallet(a);
  expect(response.wallet?.manualLiquidationPrices).toHaveLength(2);
  expect(response.wallet?.manualLiquidationPrices.find(p => p.positionId === 'pool-1')?.pricesUsd).toEqual({ [token]: 0 });
  expect(response.wallet?.manualLiquidationPrices.find(p => p.positionId === 'pool-2')?.pricesUsd).toEqual({ [token]: .8 });
});
it('merges concurrent GitHub edits after conflicts instead of losing another wallet or its newer prices', async () => {
  const g = github(); let conflict = true;
  const fetcher = vi.fn(async (...args: Parameters<typeof fetch>) => {
    if (args[1]?.method === 'PUT' && conflict) {
      conflict = false;
      g.change({ version: 1, wallets: [{ address: b, lastCheckedAt: later, manualLiquidationPrices: [{ ...input, updatedAt: later }] }] });
      return Response.json({}, { status: 409 });
    }
    return g.fetcher(...args);
  });
  const store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher, now: () => Date.parse(day) });
  expect((await store.recordCheck(a, 'web')).persistence.synced).toBe(true);
  expect(g.get().wallets.map(w => w.address)).toEqual([a,b].sort());
  expect(g.get().wallets.find(w => w.address === b)?.manualLiquidationPrices[0].updatedAt).toBe(later);
});
it('retains failed GitHub saves locally for retry and does not replace malformed existing JSON', async () => {
  const g = github(), file = await path(); let fail = true;
  const fetcher = vi.fn(async (...args: Parameters<typeof fetch>) => {
    if (args[1]?.method === 'PUT' && fail) throw new Error('private-token');
    return g.fetcher(...args);
  });
  const store = createWalletHistoryStore({ path: file, token: () => 'test', fetcher });
  expect((await store.recordCheck(a, 'web')).persistence.synced).toBe(false);
  expect((await store.savePrices(a, input)).persistence.synced).toBe(false);
  expect(JSON.parse(await readFile(file, 'utf8')).wallets[0].manualLiquidationPrices).toHaveLength(1);
  fail = false; expect((await store.recordCheck(a, 'web')).persistence.synced).toBe(true);
  const corrupt = await path(); await writeFile(corrupt, 'broken JSON');
  const invalid = createWalletHistoryStore({ path: corrupt, fetcher: g.fetcher, token: () => 'test' });
  await expect(invalid.recordCheck(a, 'web')).rejects.toThrow('Existing records');
  expect(await readFile(corrupt, 'utf8')).toBe('broken JSON');
});

it('does not overwrite malformed remote history when a new lookup can only be retained locally', async () => {
  const fetcher = vi.fn(async (_url: any, _init: any) => Response.json({ sha: 'broken', encoding: 'base64', content: Buffer.from('broken JSON').toString('base64') }));
  const store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: fetcher as any });
  const result = await store.recordCheck(a, 'web');
  expect(result.wallet?.address).toBe(a); expect(result.persistence.synced).toBe(false);
  // Only read requests are permitted after parsing the remote contents fails.
  expect(fetcher.mock.calls.some((args: any) => args[1]?.method === 'PUT')).toBe(false);
});

it('persists and restores alert preferences through rechecks, price saves, updates and restart without losing independent records', async () => {
  const { defaultAlertRules } = await import('../src/alert-rules');
  const rule = { network: 'ethereum' as const, protocol: 'aave-v3', positionId: 'pool-1', rules: { ...defaultAlertRules(), newLiquidityAdded: true, utilizationAbove: { enabled: true, thresholdPercent: 90 }, positionAprBelow: { enabled: true, thresholdPercent: -2 } } };
  const g = github(), file = await path(); let now = Date.parse(day);
  const store = createWalletHistoryStore({ path: file, token: () => 'test', fetcher: g.fetcher, now: () => now });
  await store.recordCheck(a, 'web'); const first = await store.saveAlerts(a, rule);
  await store.saveAlerts(a, { ...rule, network: 'arbitrum' });
  await store.savePrices(a, input); now = Date.parse(later); await store.recordCheck(a, 'web');
  const cleared = await store.saveAlerts(a, { ...rule, positionId: 'POOL-1', rules: defaultAlertRules() });
  expect(cleared.wallet?.alerts).toHaveLength(2); expect(cleared.wallet?.manualLiquidationPrices).toHaveLength(1);
  expect(cleared.wallet?.alerts?.find(x => x.network === 'ethereum')?.updatedAt).not.toBe(first.wallet?.alerts?.[0].updatedAt);
  const restarted = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher });
  const restored = await restarted.readWallet(a);
  expect(restored.persistence.synced).toBe(true);
  expect(restored.wallet?.alerts?.find(x => x.network === 'ethereum')?.rules).toEqual(defaultAlertRules());
  expect(restored.wallet?.alerts?.find(x => x.network === 'arbitrum')?.rules.utilizationAbove.thresholdPercent).toBe(90);
  expect(restored.wallet?.alerts?.find(x => x.network === 'arbitrum')?.rules.newLiquidityAdded).toBe(true);
  expect(JSON.parse(await readFile(file, 'utf8'))).toEqual(g.get());
});

it('keeps concurrent alert edits and price updates when a GitHub write conflicts', async () => {
  const { defaultAlertRules } = await import('../src/alert-rules');
  const rule = { network: 'ethereum' as const, protocol: 'aave-v3', positionId: 'pool-1', rules: defaultAlertRules() };
  const g = github(); let conflict = true;
  const fetcher = vi.fn(async (...args: Parameters<typeof fetch>) => {
    if (args[1]?.method === 'PUT' && conflict) {
      conflict = false;
      g.change({ version: 1, wallets: [{ address: a, lastCheckedAt: day, manualLiquidationPrices: [{ ...input, updatedAt: later }], alerts: [{ ...rule, network: 'base', updatedAt: later }] }] });
      return Response.json({}, { status: 409 });
    }
    return g.fetcher(...args);
  });
  const store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher, now: () => Date.parse(day) });
  const result = await store.saveAlerts(a, rule);
  expect(result.persistence.synced).toBe(true);
  expect(result.wallet?.alerts).toHaveLength(2); expect(result.wallet?.manualLiquidationPrices[0].updatedAt).toBe(later);
});

it('keeps history local when Drive is missing even with a public Cookbook credential', async () => {
  vi.stubEnv('COOKBOOK_GITHUB_TOKEN', 'test');
  const request = vi.fn(async () => new Response(null, {status:404}));
  vi.stubGlobal('fetch', request);
  try {
    const store = createWalletHistoryStore({path: await path(), dataFiles:null});
    expect((await store.recordCheck(a, 'web')).persistence).toMatchObject({mode:'local', synced:false});
    expect(request).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  }
});
it('keeps the limit alert when the history schedule or the history start changes', async () => {
  const g = github(), store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => Date.parse(day) });
  await store.recordCheck(a, 'web'); const on = (await store.saveLimitAlerts(a, true)).wallet!.limitAlerts; expect(on!.enabled).toBe(true);
  await store.saveHistorySchedule(a, { enabled: true, intervalHours: 24 }); await store.extendHistory(a, '2026-08-01T00:00:00.000Z'); expect(g.get().wallets[0].limitAlerts).toEqual(on);
  expect((await store.saveLimitAlerts(a, false)).wallet!.limitAlerts!.enabled).toBe(false);
});
it('keeps the switch for all loans apart from the one for limits, the latest choice wins, and only a few wallets can have it', async () => {
  let now = Date.parse(day); const g = github(), store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => now += 1000 });
  const wallets = Array.from({ length: config.alerts.mostWatchedWallets + 1 }, (_, i) => `0x${String(i + 1).repeat(40)}`); for (const w of wallets) await store.recordCheck(w, 'web');
  for (const w of wallets.slice(0, -1)) expect((await store.saveLoanAlerts(w, true)).wallet!.loanAlerts!.enabled).toBe(true);
  await expect(store.saveLoanAlerts(wallets.at(-1)!, true)).rejects.toThrow('Switch one off first'); expect((await store.saveLoanAlerts(wallets[0], true)).wallet!.limitAlerts).toBeUndefined();
  const on = g.get(); expect((await store.saveLoanAlerts(wallets[0], false)).wallet!.loanAlerts!.enabled).toBe(false); expect(mergeWalletHistory(g.get(), on).wallets.find(w => w.address === wallets[0])!.loanAlerts!.enabled).toBe(false);
  expect((await store.saveLoanAlerts(wallets.at(-1)!, true)).wallet!.loanAlerts!.enabled).toBe(true);
  await store.saveHistorySchedule(wallets[1], { enabled: true, intervalHours: 24 }); expect(g.get().wallets.find(w => w.address === wallets[1])!.loanAlerts!.enabled).toBe(true);
  expect(() => parseWalletHistory({ version: 1, wallets: [{ address: a, lastCheckedAt: day, manualLiquidationPrices: [], loanAlerts: { enabled: 'yes', updatedAt: day } }] })).toThrow();
});
it('keeps verified Rysk opening transactions only for wallets with history on, and validates them', async () => {
  const opening = { positionId: `ethereum:${a}:1:${token}`, tx: '0x' + 'ab'.repeat(32), block: '26000000', opened: 1790000000 };
  const withEntry = { ...opening, entry: { block: '26000000', capitalUsd: 1999.6, premiumUsd: 5 } };
  expect(() => parseWalletHistory({ version: 1, wallets: [{ address: a, lastCheckedAt: day, manualLiquidationPrices: [], ryskOpenings: [{ ...opening, tx: '0x12' }] }] })).toThrow();
  const merged = mergeWalletHistory(parseWalletHistory({ version: 1, wallets: [{ address: a, lastCheckedAt: day, manualLiquidationPrices: [], ryskOpenings: [opening] }] }),
    { version: 1, wallets: [{ address: a, lastCheckedAt: day, manualLiquidationPrices: [], ryskOpenings: [withEntry] }] });
  expect(merged.wallets[0].ryskOpenings).toEqual([withEntry]);
  // The settlement transaction joins the saved opening later, and a check that did not find it does not remove it.
  const settlement = { ...opening, settlementTx: '0x' + 'cd'.repeat(32) };
  expect(mergeRyskOpenings([withEntry], [settlement])).toEqual([{ ...withEntry, settlementTx: settlement.settlementTx }]);
  expect(mergeRyskOpenings([settlement], [withEntry])).toEqual([{ ...withEntry, settlementTx: settlement.settlementTx }]);
  expect(parseRyskOpening(settlement)).toEqual(settlement);
  expect(() => parseRyskOpening({ ...opening, settlementTx: '0x12' })).toThrow();
  const g = github(), store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => Date.parse(day) });
  await store.recordCheck(a, 'web');
  await store.saveRyskOpenings!(a, [opening]);
  expect(await store.ryskOpenings!(a)).toBeNull();
  expect(g.get().wallets[0].ryskOpenings).toBeUndefined();
  await store.saveHistorySchedule(a, { enabled: true, intervalHours: 24 });
  await store.saveRyskOpenings!(a, [withEntry]);
  expect(await store.ryskOpenings!(a)).toEqual([withEntry]);
  expect(g.get().wallets[0].ryskOpenings).toEqual([withEntry]);
  await store.saveHistorySchedule(a, { enabled: true, intervalHours: 12 });
  expect(g.get().wallets[0].ryskOpenings).toEqual([withEntry]);
});

it('marks which application checked a wallet, keeps the latest time per application and never returns it', async () => {
  const g = github(), file = await path(); let now = Date.parse(day);
  const store = createWalletHistoryStore({ path: file, token: () => 'test', fetcher: g.fetcher, now: () => now });
  await store.recordCheck(a, 'web'); now = Date.parse(later);
  const response = await store.recordCheck(a, 'claude');
  await store.saveHistorySchedule(a, { enabled: true, intervalHours: 24 }); await store.savePrices(a, input);
  expect(response.wallet).toMatchObject({ address: a, lastCheckedAt: later }); expect(JSON.stringify(response)).not.toContain('checkedFrom');
  expect(g.get().wallets[0].checkedFrom).toEqual({ web: day, claude: later });
  const at = (checkedFrom?: object) => ({ version: 1, wallets: [{ address: a, lastCheckedAt: day, ...(checkedFrom ? { checkedFrom } : {}), manualLiquidationPrices: [] }] });
  expect(mergeWalletHistory(parseWalletHistory(at({ web: later })), parseWalletHistory(at({ web: day, 'claude-test-script': day }))).wallets[0].checkedFrom).toEqual({ web: later, 'claude-test-script': day });
  expect(parseWalletHistory(at()).wallets[0]).not.toHaveProperty('checkedFrom');
  for (const bad of [{ phone: day }, { web: 'today' }, []]) expect(() => parseWalletHistory(at(bad))).toThrow();
});
it('never adds or marks a private wallet by a check, but keeps what the owner sets for it', async () => {
  const g = github(); let now = Date.parse(day);
  const store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => now, privateWallets: () => new Set([a]) });
  expect(await store.recordCheck(a.toUpperCase().replace('0X', '0x'), 'web')).toMatchObject({ wallet: null, persistence: { synced: true } });
  await store.recordSeen!([a, b], 'web');
  expect(g.get().wallets.map(w => w.address)).toEqual([b]);
  const set = await store.savePrices(a, input); now = Date.parse(later);
  const checked = await store.recordCheck(a, 'web');
  expect(checked.wallet).toEqual(set.wallet); expect(checked.wallet?.manualLiquidationPrices).toHaveLength(1);
  expect(g.get().wallets.find(w => w.address === a)?.checkedFrom).toBeUndefined();
  expect(g.get().wallets.find(w => w.address === a)?.firstSeen).toBeUndefined();
});
it('keeps an address that was only seen, once, and never changes a saved wallet', async () => {
  const g = github(), c = '0x' + '3'.repeat(40);
  const first = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => Date.parse(day) });
  await first.recordCheck(a, 'web');
  // A restarted server knows nothing yet: the saved record of `a` must survive.
  const store = createWalletHistoryStore({ path: await path(), token: () => 'test', fetcher: g.fetcher, now: () => Date.parse(later) });
  await store.recordSeen!([b, a.toUpperCase().replace('0X', '0x'), b, c], 'borrowers');
  expect(g.get().wallets.map(w => w.address)).toEqual([a, b, c].sort());
  expect(g.get().wallets.find(w => w.address === a)).toMatchObject({ lastCheckedAt: day, firstSeen: { at: day, from: 'web' }, checkedFrom: { web: day } });
  for (const address of [b, c]) expect(g.get().wallets.find(w => w.address === address)?.firstSeen?.from).toBe('borrowers');
  expect(g.get().wallets.find(w => w.address === b)?.checkedFrom).toBeUndefined();
  const requests = g.fetcher.mock.calls.length;
  await store.recordSeen!([a, b], 'other');
  expect(g.fetcher.mock.calls.length).toBe(requests);
});
it('keeps when and from where a new wallet first came, never returns it, and gives none to an older wallet', async () => {
  const old = { address: b, lastCheckedAt: day, manualLiquidationPrices: [] }, g = github({ version: 1, wallets: [old] }), file = await path(); let now = Date.parse(later);
  const store = createWalletHistoryStore({ path: file, token: () => 'test', fetcher: g.fetcher, now: () => now });
  const response = await store.recordCheck(a, 'claude'); const at = response.wallet!.lastCheckedAt;
  now += 60_000; await store.recordCheck(a, 'web'); await store.saveHistorySchedule(a, { enabled: true, intervalHours: 24 }); await store.savePrices(a, input); await store.recordCheck(b, 'web');
  expect(JSON.stringify(response)).not.toContain('firstSeen');
  expect(g.get().wallets.find(w => w.address === a)?.firstSeen).toEqual({ at, from: 'claude' });
  expect(g.get().wallets.find(w => w.address === b)).not.toHaveProperty('firstSeen');
  // A server that could not read the storage takes an older wallet for new. The saved record corrects it.
  const file1 = (wallet: object) => parseWalletHistory({ version: 1, wallets: [{ address: b, lastCheckedAt: later, manualLiquidationPrices: [], ...wallet }] });
  const taken = file1({ firstSeen: { at: later, from: 'web' } }), saved = parseWalletHistory({ version: 1, wallets: [old] });
  for (const merged of [mergeWalletHistory(saved, taken), mergeWalletHistory(taken, saved)]) expect(merged.wallets[0]).not.toHaveProperty('firstSeen');
  expect(mergeWalletHistory(taken, file1({ firstSeen: { at: day, from: 'borrowers' } })).wallets[0].firstSeen).toEqual({ at: day, from: 'borrowers' });
  for (const bad of [null, [], { at: later }, { at: 'today', from: 'web' }, { at: later, from: 'phone' }]) expect(() => file1({ firstSeen: bad })).toThrow();
});
