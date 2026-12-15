import { expect, it, vi } from 'vitest';
import { createV2FactoryDiscovery } from '../server/uniswap/v2-discovery';
import { createV2PoolListReader, type V2PoolList } from '../server/uniswap/v2-liquid-pools';
import { uniswapDeployments } from '../server/uniswap/deployments';
import type { ChainClient } from '../server/rpc';
import { callFromMulticall } from './fixtures/lean-multicall';
const wallet = '0x1111111111111111111111111111111111111111';
const pair = (i: number) => `0x${(i + 1).toString(16).padStart(40, '0')}` as `0x${string}`;
function fixture() {
  let count = 2, owned = true, hash = `0x${'1'.repeat(64)}`;
  const multicall = vi.fn(async ({ contracts, blockNumber }: any) => contracts.map((c: any) => ({ status: 'success', result:
    c.functionName === 'allPairsLength' ? BigInt(count) : c.functionName === 'allPairs' ? pair(Number(c.args[0])) : owned && c.address === pair(1) ? 10n : 0n })));
  const getBlock = vi.fn(async () => ({ hash }));
  const client: any = { multicall, getBlock };
  client.call = callFromMulticall(client);
  return { client: client as ChainClient, multicall, getBlock, set: (v: { count?: number; owned?: boolean; hash?: string }) => { count = v.count ?? count; owned = v.owned ?? owned; hash = v.hash ?? hash; } };
}
const listOf = (networks: Record<string, number>, updatedAt = new Date().toISOString()): V2PoolList => ({ version: 1, updatedAt, minimumLiquidityUsd: 1000,
  networks: Object.fromEntries(Object.entries(networks).map(([n, count]) => [n, { factory: (uniswapDeployments as any)[n].factory, block: '90', totalPairs: 5000, pricedPairs: 4000, pairs: Array.from({ length: count }, (_, i) => pair(i)) }])) });
it('reads balances only in the listed liquid pools, at one block, and returns positive balances', async () => {
  const f = fixture(), discover = createV2FactoryDiscovery({ list: async () => listOf({ arc: 2 }) });
  expect(await discover(f.client, wallet, 100n, 'arc')).toMatchObject({ complete: true, total: 2, checked: 2, pairs: [pair(1)], listed: { minimumLiquidityUsd: 1000, factoryPairs: 5000 } });
  const contracts = f.multicall.mock.calls.flatMap(([c]) => c.contracts);
  expect(contracts.every(c => c.functionName === 'balanceOf')).toBe(true);
  expect(contracts).toHaveLength(2);
  expect(f.multicall.mock.calls.every(([c]) => c.blockNumber === 100n)).toBe(true);
});
it('scans nothing without a list for the network, or when the listed factory differs', async () => {
  const f = fixture();
  for (const list of [async () => null, async () => listOf({ monad: 2 }), async () => { const l = listOf({ arc: 2 }); l.networks.arc!.factory = '0x9999999999999999999999999999999999999999'; return l; }]) {
    const result = await createV2FactoryDiscovery({ list })(f.client, wallet, 100n, 'arc');
    expect(result).toMatchObject({ complete: false, total: null, pairs: [] });
    expect(result.message).toContain('liquid Uniswap v2 pools');
  }
  expect(f.multicall).not.toHaveBeenCalled();
});
it('retries failed balance rows and preserves partial positive holdings when reads remain unknown', async () => {
  const f = fixture(), base = f.client.multicall;
  let fail = true;
  f.client.multicall = (async (args: any) => {
    const rows = await base(args);
    return rows.map((r: any, i: number) => args.contracts[i].functionName === 'balanceOf' && args.contracts[i].address === pair(0) && fail ? { status: 'failure', error: Error('secret-rpc') } : r);
  }) as typeof base;
  const discover = createV2FactoryDiscovery({ list: async () => listOf({ monad: 2 }) });
  const result = await discover(f.client, wallet, 100n, 'monad');
  expect(result).toMatchObject({ complete: false, total: 2, checked: 1, pairs: [pair(1)] });
  expect(JSON.stringify(result)).not.toContain('secret');
  fail = false;
  expect((await discover(f.client, wallet, 101n, 'monad')).complete).toBe(true);
  const g = fixture(); g.client.multicall = async () => { throw Error('private-rpc'); };
  const failed = await discover(g.client, wallet, 100n, 'monad');
  expect(failed.complete).toBe(false); expect(JSON.stringify(failed)).not.toContain('private');
});
it('loads the pool list from GitHub, falls back to the deployed copy, and ignores stale lists', async () => {
  let clock = Date.parse('2026-12-15T12:00:00Z');
  const fresh = listOf({ arc: 1 }, '2026-12-15T03:00:00Z');
  const fetcher = vi.fn(async () => Response.json(fresh)) as unknown as typeof fetch;
  const read = createV2PoolListReader({ fetcher, now: () => clock, localPath: '/nonexistent.json' });
  expect((await read())?.networks.arc?.pairs).toHaveLength(1);
  await read(); expect(fetcher).toHaveBeenCalledTimes(1);
  clock += 4 * 24 * 3600_000;
  expect(await read()).toBeNull();
  const offline = createV2PoolListReader({ fetcher: (async () => { throw Error('offline'); }) as unknown as typeof fetch, now: () => Date.parse('2026-12-15T12:00:00Z'), localPath: '/nonexistent.json' });
  expect(await offline()).toBeNull();
});
