import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import type { DiscoveryQuery, DiscoveryResult } from '../src/market-discovery';
let server: Server, base: string;
const load = vi.fn(async (query: DiscoveryQuery): Promise<DiscoveryResult> => ({
  query,
  checkedAt: '2026-11-26T17:00:00Z',
  markets: [],
  coverage: [],
  messages: [],
}));
beforeAll(async () => {
  server = createApp(
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    load,
  ).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const a = server.address();
  if (!a || typeof a === 'string') throw Error();
  base = `http://127.0.0.1:${a.port}`;
});
afterAll(
  () =>
    new Promise<void>((resolve, reject) =>
      server.close((e) => (e ? reject(e) : resolve())),
    ),
);
const post = (body: unknown) =>
  fetch(`${base}/api/market-discovery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
it('rejects unconfigured tokens and arbitrary parameters before discovery', async () => {
  const before = load.mock.calls.length;
  for (const query of [
    { supply: 'invented', borrow: null },
    { supply: null },
    { supply: null, borrow: null, provider: 'https://private' },
    { supply: 123, borrow: null },
    null,
  ])
    expect((await post(query)).status).toBe(400);
  expect(load.mock.calls.length).toBe(before);
});
it('searches without wallet parameters and deduplicates repeated searches', async () => {
  const query = { supply: 'sUSDai', borrow: 'USDC' };
  const before = load.mock.calls.length;
  const r = await post(query);
  expect(r.status).toBe(200);
  expect(r.headers.get('cache-control')).toBe('no-store');
  expect(await r.json()).toMatchObject({ query: { supply: ['sUSDai'], borrow: ['USDC'] }, markets: [] });
  await post(query);
  expect(load.mock.calls.length).toBe(before + 1);
});
it('does not cache failures or expose provider details', async () => {
  load.mockRejectedValueOnce(Error('https://provider/private-secret'));
  const r = await post({ supply: 'scrvUSD', borrow: null });
  expect(r.status).toBe(503);
  expect(await r.text()).not.toContain('private-secret');
  expect((await post({ supply: 'scrvUSD', borrow: null })).status).toBe(200);
});
it('shares in-flight work for broad wildcard requests', async () => {
  let finish!: (value: DiscoveryResult) => void;
  const pending = new Promise<DiscoveryResult>((resolve) => {
    finish = resolve;
  });
  load.mockReturnValueOnce(pending);
  const a = post({ supply: null, borrow: null });
  await vi.waitFor(() =>
    expect(load).toHaveBeenCalledWith({ supply: null, borrow: null }),
  );
  const before = load.mock.calls.length,
    b = post({ supply: null, borrow: null });
  finish({
    query: { supply: null, borrow: null },
    checkedAt: '2026-11-26T17:00:00Z',
    markets: [],
    coverage: [],
    messages: [],
  });
  expect((await a).status).toBe(200);
  expect((await b).status).toBe(200);
  expect(load.mock.calls.length).toBe(before);
});

it('validates leveraged searches and shares cached reader work while filtering strategy responses only', async () => {
  const { strategyMarket } = await import('./fixtures/strategies');
  const strategyPost = (body: unknown) => fetch(`${base}/api/leveraged-strategies`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const before = load.mock.calls.length;
  for (const body of [{ supply: 'WETH', borrow: null }, { supply: 'sUSDai', borrow: 'sUSDai' }, { supply: null, borrow: null, healthFactor: 2 }]) expect((await strategyPost(body)).status).toBe(400);
  expect(load.mock.calls.length).toBe(before);
  const query = { supply: 'sUSDai', borrow: null };
  load.mockResolvedValueOnce({ query, checkedAt: '2026-11-27T00:00:00Z', markets: [strategyMarket(), strategyMarket({ borrowApr: .1 })], coverage: [], messages: [] });
  const response = await strategyPost(query);
  expect(response.status).toBe(200);
  expect((await response.json()).markets).toMatchObject([{ modelledApr: expect.closeTo(.295, 10) }]);
  const ordinary = await post(query);
  expect((await ordinary.json()).markets).toHaveLength(2);
  expect(load.mock.calls.length).toBe(before + 1);
});

it('returns individual Aave eMode rows without expanding the shared cache used for the best leveraged strategy',async()=>{
 const {strategyMarket}=await import('./fixtures/strategies');
 const query={supply:'sUSDS',borrow:'USDC'};
 const m=strategyMarket({protocol:'Aave v3',collateralLtv:.7,lltv:.75,borrowingModes:[{id:0,label:'Standard collateral',ltv:.7,lltv:.75},{id:2,label:'Stablecoin mode',ltv:.9,lltv:.92}]});
 const before=load.mock.calls.length;load.mockResolvedValueOnce({query,checkedAt:'2026-11-27T00:00:00Z',markets:[m],coverage:[],messages:[]});
 const result=await(await post(query)).json();expect(result.markets.map((m:any)=>m.borrowingMode.id)).toEqual([0,2]);
 const strategy=await fetch(`${base}/api/leveraged-strategies`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(query)});
 expect((await strategy.json()).markets).toHaveLength(1);expect(load.mock.calls.length).toBe(before+1);
});

it('accepts several assets per side, runs one narrowed discovery per chosen pair and keeps only the chosen pairs', async () => {
  const usdc = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', usdt = '0xdac17f958d2ee523a2206206994597c13d831ec7', dai = '0x6b175474e89094c44da98b954eedeac495271d0f';
  const row = (market: string, supply: string, borrow: string | null) => ({ targetId: 'discovery-loans', protocol: 'Morpho', network: 'ethereum', market, label: market, block: '1', url: 'https://app.morpho.org/', note: '', supplyApr: 0, borrowApr: borrow ? 0.05 : null, lltv: 0.9, supplyAsset: { address: supply, name: supply, category: 'Stablecoin' }, borrowAsset: borrow ? { address: borrow, name: borrow, category: 'Stablecoin' } : null, totalSupplyApr: 0, liquidityUsd: 1 });
  const own = vi.fn(async (query: DiscoveryQuery) => ({ query, checkedAt: '2026-12-13T12:00:00Z', coverage: [], messages: [], markets: [row('usdc-usdt', usdc, usdt), row('dai-usdt', dai, usdt), row('usdt-usdc', usdt, usdc), row('usdc-dai', usdc, dai), row('usdc-deposit', usdc, null)] }) as DiscoveryResult);
  const app = createApp(undefined, undefined, undefined, undefined, undefined, undefined, own).listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => app.once('listening', resolve));
  const address = app.address();
  if (!address || typeof address === 'string') throw Error();
  const post = (body: unknown) => fetch(`http://127.0.0.1:${address.port}/api/market-discovery`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const load = own;
  try {
  const r = await post({ supply: ['USDC', 'DAI'], borrow: ['USDT', 'USDC'] });
  expect(r.status).toBe(200);
  // An open "Any asset" run times out across every token, so each chosen pair gets its own narrowed run.
  expect(load.mock.calls.map(([q]) => q)).toEqual([{ supply: 'DAI', borrow: 'USDC' }, { supply: 'DAI', borrow: 'USDT' }, { supply: 'USDC', borrow: 'USDC' }, { supply: 'USDC', borrow: 'USDT' }]);
  const body = await r.json();
  expect(body.query).toEqual({ supply: ['DAI', 'USDC'], borrow: ['USDC', 'USDT'] });
  // Rows repeated by several runs are listed once.
  expect(body.markets.map((m: { market: string }) => m.market)).toEqual(['usdc-usdt', 'dai-usdt']);
  // Cached narrowed runs are reused by a later list search.
  load.mockClear();
  await post({ supply: ['USDC', 'DAI'], borrow: ['USDT'] });
  expect(load).not.toHaveBeenCalled();
  // Several supply assets with Any borrow asset: one run per supply asset.
  await post({ supply: ['USDC', 'DAI'], borrow: [] });
  expect(load.mock.calls.map(([q]) => q)).toEqual([{ supply: 'DAI', borrow: null }, { supply: 'USDC', borrow: null }]);
  for (const bad of [{ supply: ['USDC', 'USDC'], borrow: [] }, { supply: ['USDC', 'invented'], borrow: [] }, { supply: [1], borrow: [] }, { supply: Array(21).fill('USDC'), borrow: [] }])
    expect((await post(bad)).status).toBe(400);
  } finally { await new Promise<void>((resolve) => app.close(() => resolve())); }
});
it('applies the strategy eligibility rules to every asset in a list', async () => {
  const strategy = (body: unknown) => fetch(`${base}/api/leveraged-strategies`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const before = load.mock.calls.length;
  expect((await strategy({ supply: ['sUSDai', 'WBTC'], borrow: [] })).status).toBe(400);
  expect((await strategy({ supply: [], borrow: ['USDC', 'sUSDai'] })).status).toBe(400);
  expect(load.mock.calls.length).toBe(before);
});
