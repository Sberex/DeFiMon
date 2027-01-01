import { afterAll, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '../server/app';
import type { CookbookStore } from '../server/cookbook-store';
import type { WalletHistoryStore } from '../server/wallet-history-store';
import { unavailableMerkl } from '../server/merkl';
import { rememberWallets } from '../scripts/remember-wallets';
import { emptyCookbook } from '../src/cookbook';
import { example } from '../src/example';
const a = '0x1111111111111111111111111111111111111111', b = '0x2222222222222222222222222222222222222222';
const persistence = { mode: 'drive' as const, synced: true }, answer = { wallet: null, persistence };
const recordCheck = vi.fn(async (_address: string, _source: string) => answer), recordSeen = vi.fn(async (_addresses: readonly string[], _from: string) => {}), testCase = vi.fn(async (_portfolio: object) => {}), cookbook = vi.fn(async () => {});
let server: Server, origin: URL, dir: string, n = 0;
const sentFile = () => join(dir, `sent-${n}.json`), quiet = { say: () => {}, wait: async () => {} };
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'defimon-remember-'));
  const history = { recordCheck, recordSeen, readWallet: async () => answer } as unknown as WalletHistoryStore;
  const store = { record: cookbook, read: async () => ({ data: emptyCookbook(), persistence: { mode: 'local', synced: true } }) } as unknown as CookbookStore;
  server = createApp(async address => ({ ...structuredClone(example), address }), async address => unavailableMerkl(address), undefined, store, { record: testCase }, history, undefined, undefined, undefined, undefined, undefined, undefined, undefined, null, null, null, undefined, undefined, undefined, undefined, async name => ({ name, address: b })).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  origin = new URL(`http://127.0.0.1:${(server.address() as { port: number }).port}`);
});
// Scripts name the assistant that runs them, so the test says which one, on any computer.
beforeEach(() => { n++; vi.clearAllMocks(); vi.stubEnv('CLAUDECODE', '1'); });
afterAll(async () => { vi.unstubAllEnvs(); await new Promise(resolve => server.close(resolve)); await rm(dir, { recursive: true, force: true }); });
it('saves each wallet of a script once in wallet history, test cases and Cookbook', async () => {
  const options = { ...quiet, origin, sentFile: sentFile() };
  expect(await rememberWallets([a, a.toUpperCase().replace('0X', '0x'), undefined, '--spec', '0x' + '0'.repeat(40)], options)).toEqual({ saved: 1, failed: 0 });
  expect(recordCheck).toHaveBeenCalledTimes(1); expect(recordCheck.mock.calls[0][0]).toBe(a);
  expect(testCase).toHaveBeenCalledTimes(1); expect(cookbook).toHaveBeenCalledTimes(1);
  expect(await rememberWallets([a], options)).toEqual({ saved: 0, failed: 0 });
  expect(recordCheck).toHaveBeenCalledTimes(1);
});
it('reads again only the scanned wallets that qualify, and keeps the address of the others', async () => {
  expect(await rememberWallets([a, b], { ...quiet, origin, sentFile: sentFile(), fullCheck: x => x === a })).toEqual({ saved: 2, failed: 0 });
  expect(recordCheck.mock.calls.map(c => c[0])).toEqual([a]);
  await vi.waitFor(() => expect(recordSeen).toHaveBeenCalledWith([b], 'claude-test-script'));
});
it('reports a wallet that was not saved, tries it again next time and never throws', async () => {
  const say = vi.fn(), file = sentFile(), busy = vi.fn(async () => new Response('{}', { status: 429 }));
  expect(await rememberWallets([a], { ...quiet, say, origin, sentFile: file, fetcher: busy })).toEqual({ saved: 0, failed: 1 });
  expect(busy).toHaveBeenCalledTimes(3); expect(say.mock.calls.flat().join(' ')).toContain('could NOT be saved');
  expect(say.mock.calls.flat().join(' ')).not.toContain(a);
  const unsynced = async () => Response.json({ walletHistory: { persistence: { mode: 'drive', synced: false } } });
  expect((await rememberWallets([a], { ...quiet, origin, sentFile: file, fetcher: unsynced })).failed).toBe(1);
  await expect(readFile(file, 'utf8')).rejects.toThrow();
  expect((await rememberWallets([a], { ...quiet, origin, sentFile: file })).saved).toBe(1);
});
it('keeps addresses that reach the server without a check: rewards, names, the monitor and vaults', async () => {
  for (const path of [`/api/rewards/${a}`, `/api/portfolio/${a}?chain=base&initiator=monitor`]) {
    recordSeen.mockClear(); await fetch(new URL(path, origin));
    await vi.waitFor(() => expect(recordSeen).toHaveBeenCalledWith([a], 'other', { app: 'node' }));
  }
  recordSeen.mockClear(); await fetch(new URL('/api/ens/alice.eth', origin), { headers: { Origin: 'https://app.sberex.com' } });
  await vi.waitFor(() => expect(recordSeen).toHaveBeenCalledWith([b], 'web'));
  // The quote is refused for its missing action, before any network is asked. The wallet is kept all the same.
  recordSeen.mockClear();
  await fetch(new URL(`/api/morpho-vaults/ethereum/${b}/quote`, origin), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: a }) });
  await vi.waitFor(() => expect(recordSeen).toHaveBeenCalledWith([a], 'other', { app: 'node' }));
  expect(recordCheck).not.toHaveBeenCalled(); expect(cookbook).not.toHaveBeenCalled(); expect(testCase).not.toHaveBeenCalled();
  recordSeen.mockClear(); await fetch(new URL('/api/rewards/invalid', origin)); await new Promise(done => setTimeout(done, 50));
  expect(recordSeen).not.toHaveBeenCalled();
});
it('hands wallets to GitHub Actions, and asks a server only when that is not possible', async () => {
  vi.stubEnv('WALLET_HISTORY_API_BASE_URL', '');
  const file = sentFile(), handOver = vi.fn(async () => true), say = vi.fn(), fetcher = vi.fn(async () => new Response('{}', { status: 400 }));
  expect(await rememberWallets([a, b], { ...quiet, say, sentFile: file, handOver, fetcher, fullCheck: x => x === a })).toEqual({ saved: 2, failed: 0 });
  expect(handOver).toHaveBeenCalledWith({ full: [a], seen: [b] }); expect(fetcher).not.toHaveBeenCalled();
  expect(say.mock.calls.flat().join(' ')).not.toContain(a);
  await rememberWallets([a], { ...quiet, sentFile: file, handOver, fetcher }); expect(handOver).toHaveBeenCalledTimes(1);
  n++;
  await rememberWallets([a], { ...quiet, sentFile: sentFile(), handOver: async () => false, fetcher }); expect(fetcher).toHaveBeenCalled();
});
