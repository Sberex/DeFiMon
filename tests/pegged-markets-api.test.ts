import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import type { DiscoveryQuery, DiscoveryResult } from '../src/market-discovery';
import { strategyMarket } from './fixtures/strategies';
const WBTC = { address: '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', name: 'WBTC', category: 'Other' as const };
const CBBTC = { address: '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', name: 'cbBTC', category: 'Other' as const };
const USDC = { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', name: 'USDC', category: 'Stablecoin' as const };
let server: Server, base: string;
const load = vi.fn(async (query: DiscoveryQuery): Promise<DiscoveryResult> => ({
  query,
  checkedAt: '2026-12-13T12:00:00Z',
  markets: [
    strategyMarket({ market: 'btc-pair', supplyAsset: WBTC, borrowAsset: CBBTC }),
    strategyMarket({ market: 'stable-debt', supplyAsset: WBTC, borrowAsset: USDC }),
  ],
  coverage: [],
  messages: [],
}));
beforeAll(async () => {
  server = createApp(undefined, undefined, undefined, undefined, undefined, undefined, load).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  base = `http://127.0.0.1:${a.port}`;
});
afterAll(() => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))));
const post = (body: unknown, path = '/api/btc-markets') =>
  fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

it('rejects non-BTC assets and extra parameters before discovery', async () => {
  const before = load.mock.calls.length;
  for (const body of [{ supply: ['USDC'], borrow: [] }, { supply: [], borrow: ['wsBTCD'] }, { supply: null, borrow: null }, { supply: [], borrow: [], x: 1 }]) {
    const r = await post(body);
    expect(r.status).toBe(400);
    expect((await r.json()).error).toContain('BTC or Savings BTC');
  }
  expect((await post({ supply: [], borrow: [] }, '/api/btc-markets?rpc=x')).status).toBe(400);
  expect(load.mock.calls.length).toBe(before);
});

it('returns only BTC-to-BTC pairs and shares the discovery run', async () => {
  const r = await post({ supply: [], borrow: [] });
  expect(r.status).toBe(200);
  expect(r.headers.get('cache-control')).toBe('no-store');
  const body = await r.json();
  expect(body.query).toEqual({ supply: [], borrow: [] });
  expect(body.markets.map((m: { market: string }) => m.market)).toEqual(['btc-pair']);
  expect(load).toHaveBeenLastCalledWith({ supply: null, borrow: null });
  const before = load.mock.calls.length;
  // Ordinary Any/Any discovery reuses the same cached run.
  expect((await post({ supply: null, borrow: null }, '/api/market-discovery')).status).toBe(200);
  expect(load.mock.calls.length).toBe(before);
});

it('runs one narrowed discovery per chosen pair and filters several chosen assets afterwards', async () => {
  await post({ supply: ['WBTC'], borrow: ['cbBTC'] });
  expect(load).toHaveBeenLastCalledWith({ supply: 'WBTC', borrow: 'cbBTC' });
  load.mockClear();
  const r = await post({ supply: ['LBTC', 'WBTC'], borrow: ['tBTC'] });
  expect(load.mock.calls.map(([q]) => q)).toEqual([{ supply: 'LBTC', borrow: 'tBTC' }, { supply: 'WBTC', borrow: 'tBTC' }]);
  expect((await r.json()).markets).toEqual([]);
});

it('serves the ETH search on its own endpoint with ETH-only validation', async () => {
  const WETH = { address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', name: 'WETH', category: 'Other' as const };
  const WSTETH = { address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', name: 'wstETH', category: 'Other' as const };
  const bad = await post({ supply: ['WBTC'], borrow: [] }, '/api/eth-markets');
  expect(bad.status).toBe(400);
  expect((await bad.json()).error).toContain('ETH or Savings ETH');
  load.mockResolvedValueOnce({ query: { supply: 'wstETH', borrow: null }, checkedAt: '2026-12-15T12:00:00Z', coverage: [], messages: [], markets: [
    strategyMarket({ market: 'eth-pair', supplyAsset: WSTETH, borrowAsset: WETH }),
    strategyMarket({ market: 'eth-stable', supplyAsset: WSTETH, borrowAsset: USDC }),
    strategyMarket({ market: 'btc-pair', supplyAsset: WBTC, borrowAsset: CBBTC }),
  ] });
  const r = await post({ supply: ['wstETH'], borrow: [] }, '/api/eth-markets');
  expect(r.status).toBe(200);
  const body = await r.json();
  expect(body.query).toEqual({ supply: ['wstETH'], borrow: [] });
  expect(body.markets.map((m: { market: string }) => m.market)).toEqual(['eth-pair']);
});

it('does not expose provider details on failure', async () => {
  load.mockRejectedValueOnce(Error('https://provider/private-secret'));
  const r = await post({ supply: ['FBTC'], borrow: [] });
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain('private-secret');
});
