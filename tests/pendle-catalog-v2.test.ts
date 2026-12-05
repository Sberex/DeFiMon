import { expect, it, vi } from 'vitest';
import { createPendleCatalog, readPendle } from '../server/pendle';
import { loadPendleV2Catalog } from '../server/pendle-catalog-v2';
import type { ChainClient } from '../server/rpc';
const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as `0x${string}`;
const compact = (n = 1) => ({ chainId: 1, address: address(100 + n), expiry: '2027-05-31T00:00:00Z', pt: `1-${address(1)}`, yt: `1-${address(2)}`, sy: `1-${address(3)}`, accountingAsset: `1-${address(4)}`, underlyingAsset: `1-${address(4)}`, timestamp: '2026-01-01T00:00:00Z', details: { impliedApy: .5 } });
const assets = () => ['PT-USDe', 'YT-USDe', 'SY-USDe', 'USDe'].map((symbol, i) => ({ chainId: 1, address: address(i + 1), symbol, decimals: 18, price: { usd: .99 }, priceUpdatedAt: '2026-12-05T10:00:00Z' }));
const json = (value: unknown) => new Response(JSON.stringify(value));

it.each(['http', 'schema'])('recovers a cold catalog %s failure with paginated v2 identities and expanded metadata', async failure => {
  const fetcher = vi.fn(async (url: any) => {
    const u = new URL(url);
    if (u.pathname === '/core/v1/1/markets') return failure === 'http' ? new Response('', { status: 410 }) : json({ markets: [] });
    if (u.pathname.endsWith('/assets/all')) return json(assets());
    const skip = Number(u.searchParams.get('skip'));
    // The server may cap pages below the requested limit. Follow actual rows.
    return json({ total: 2, skip, results: [compact(skip + 1)] });
  });
  const catalog = createPendleCatalog(fetcher as any, Date.now, async () => {});
  const markets = await catalog('ethereum'); expect(markets).toHaveLength(2);
  expect(markets[0].pt.address).toBe(address(1));
  expect(markets[0].accountingAsset.symbol).toBe('USDe');
  expect(markets[0].accountingAsset.priceUpdatedAt).toBe('2026-12-05T10:00:00Z');
  // A market creation timestamp or an untimestamped APY is not a fresh quote.
  expect(markets[0].dataUpdatedAt).toBeUndefined(); expect(markets[0].impliedApy).toBeUndefined();
  const c = { multicall: vi.fn(async () => [{ status: 'success', result: 0n }, { status: 'success', result: 0n }]) } as unknown as ChainClient;
  const result = await readPendle(c, address(99), 123n, 'ethereum', catalog);
  expect(result.coverage).toMatchObject({ status: 'ok', marketCount: 2, balanceDiscoveryComplete: true });
  expect(result.tokens).toEqual([]); expect(fetcher).toHaveBeenCalledTimes(4);
  const timestamp = Math.floor(Date.parse('2026-12-05T10:05:00Z') / 1000);
  const heldClient = {
    multicall: async () => [{ status: 'success', result: 10n ** 18n }, { status: 'success', result: 0n }],
    getBlock: async () => ({ timestamp: BigInt(timestamp) }),
    readContract: async ({ functionName }: any) => {
      if (functionName === 'readTokens') return [address(3), address(1), address(2)];
      if (functionName === 'expiry') return BigInt(Date.parse(compact().expiry) / 1000);
      if (functionName === 'decimals') return 18;
      if (functionName === 'assetInfo') return [0, address(4), 18];
      if (functionName === 'getPtToAssetRate') return 99n * 10n ** 16n;
      throw Error('Unexpected contract read');
    },
  } as unknown as ChainClient;
  const held = await readPendle(heldClient, address(99), 123n, 'ethereum', catalog, async (_network, market) => ({ ...markets.find(m => m.address === market)!, impliedApy: .12, underlyingApy: .05, liquidity: { usd: 500 }, dataUpdatedAt: new Date(timestamp * 1000).toISOString() }));
  expect(held.coverage.status).toBe('ok'); expect(held.tokens).toHaveLength(1);
  expect(held.tokens[0].balance).toBe(1); expect(held.tokens[0].valueUsd).toBeCloseTo(.9801);
  expect(held.tokens[0].pendle?.impliedApy).toBe(.12);

});
it.each(['wrong-prefix', 'duplicate', 'truncated', 'missing-asset', 'wrong-asset-chain'])('rejects unverified v2 coverage (%s)', async problem => {
  const m = compact(); if (problem === 'wrong-prefix') m.pt = `42161-${address(1)}`;
  const list = assets(); if (problem === 'missing-asset') list.pop(); if (problem === 'wrong-asset-chain') list[0].chainId = 42161;
  const page = async (url: string) => {
    if (url.includes('/assets/all')) return json(list);
    const skip = Number(new URL(url).searchParams.get('skip'));
    return json({ total: ['duplicate', 'truncated'].includes(problem) ? 2 : 1, skip, results: problem === 'truncated' && skip ? [] : [m] });
  };
  await expect(loadPendleV2Catalog('ethereum', page)).rejects.toThrow();
});
it('preserves canonical cross-chain accounting units without accepting cross-chain PT contracts', async () => {
  const m = compact(); m.accountingAsset = `42161-${address(4)}`;
  const result = await loadPendleV2Catalog('ethereum', async url => url.includes('/v2/') ? json({ total: 1, results: [m] }) : json(assets().map(a => ({ ...a, chainId: url.includes('/42161/') ? 42161 : 1 }))));
  expect(result[0].accountingAsset.chainId).toBe(42161);
  expect(result[0].pt.chainId).toBe(1);
});
