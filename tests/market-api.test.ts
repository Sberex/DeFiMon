import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import type { ComparisonTarget, MarketSearch } from '../src/market-comparison';
const target: ComparisonTarget = { id: 'pair', network: 'ethereum', supplied: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', borrowed: '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f' };
const load = vi.fn(async (_targets: ComparisonTarget[]): Promise<MarketSearch> => ({ checkedAt: '2026-11-15T12:00:00Z', coverage: [], alternatives: [] }));
let server: Server, base: string;
beforeAll(async () => {
  server = createApp(undefined, undefined, load).listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  const address = server.address(); if (!address || typeof address === 'string') throw new Error(); base = `http://127.0.0.1:${address.port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())));
const post = (body: unknown) => fetch(`${base}/api/recommendations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
it('validates bounded token-only requests before calling a market source', async () => {
  const before = load.mock.calls.length;
  for (const targets of [[], Array.from({ length: 41 }, (_, i) => ({ ...target, id: String(i) })), [target, target], [{ ...target, network: 'unsupported' }], [{ ...target, supplied: 'bad' }], [{ ...target, supplied: 12 }], [{ ...target, borrowed: 123 }], [{ ...target, supplyBasket: ['bad'] }], [{ ...target, arbitraryUrl: 'https://example.com' }], [{ ...target, deposit: 5 }], ...[0, -1, '5', null, 1e19].map(deposit => [{ ...target, borrowed: undefined, deposit }])]) {
    expect((await post({ targets })).status).toBe(400);
  }
  expect(load.mock.calls.length).toBe(before);
});
it('takes the amount of a deposit that could move', async () => {
  expect((await post({ targets: [{ ...target, borrowed: undefined, deposit: 12.5 }] })).status).toBe(200);
  expect(load.mock.calls.at(-1)).toEqual([[{ id: 'pair', network: 'ethereum', supplied: target.supplied, deposit: 12.5 }]]);
});
it('uses a recent search again, unless new rates are asked for', async () => {
  const other = { ...target, supplied: '0x5a98fcbea516cf06857215779fd812ca3bef1b32' }, before = load.mock.calls.length, ask = (id: string, query = '') => fetch(`${base}/api/recommendations${query}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ targets: [{ ...other, id }] }) });
  load.mockResolvedValueOnce({ checkedAt: '2026-11-15T12:00:00Z', coverage: [{ protocol: 'Morpho', network: 'ethereum', status: 'error' }], alternatives: [] });
  expect((await ask('first')).status).toBe(200); expect(await (await ask('second')).json()).toMatchObject({ targetIds: ['second'], checkedAt: '2026-11-15T12:00:00Z' });
  expect(load.mock.calls.length).toBe(before + 1);
  expect((await ask('third', '?fresh=1')).status).toBe(200); expect(load.mock.calls.length).toBe(before + 2);
});
it('says when two other searches are running', async () => {
  let finish = () => {}; const wait = new Promise<void>(resolve => { finish = resolve; }), slow = async (): Promise<MarketSearch> => { await wait; return { checkedAt: '2026-11-15T12:00:00Z', coverage: [], alternatives: [] }; };
  const pair = (n: number) => ({ targets: [{ ...target, supplied: `0x${String(n).repeat(40)}` }] }), before = load.mock.calls.length;
  load.mockImplementationOnce(slow).mockImplementationOnce(slow);
  const running = [post(pair(1)), post(pair(2))]; await vi.waitFor(() => expect(load.mock.calls.length).toBe(before + 2));
  const third = await post(pair(3)); expect(third.status).toBe(429); expect(third.headers.get('retry-after')).toBe('10');
  // The same pair as a search that runs: it waits for that one.
  running.push(post(pair(1))); finish();
  expect((await Promise.all(running)).map(r => r.status)).toEqual([200, 200, 200]); expect(load.mock.calls.length).toBe(before + 2);
  expect((await post(pair(3))).status).toBe(200);
});
it('returns fresh search results without accepting or logging wallet/provider credentials', async () => {
  const response = await post({ targets: [target] });
  expect(response.status).toBe(200); expect(response.headers.get('cache-control')).toBe('no-store');
  expect(await response.json()).toMatchObject({ alternatives: [], coverage: [] });
});
it('returns a safe error when a source orchestration fails', async () => {
  load.mockRejectedValueOnce(new Error('https://private-provider/secret-key'));
  const response = await post({ targets: [{ ...target, supplied: `0x${'4'.repeat(40)}` }] });
  expect(response.status).toBe(503); expect(await response.text()).not.toContain('secret-key');
});
