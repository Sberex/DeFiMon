import { expect, it, vi } from 'vitest';
import { createV2FactoryDiscovery } from '../server/uniswap/v2-discovery';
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
it('checks every canonical pair at one block and returns only positive wallet balances', async () => {
  const f = fixture(), discover = createV2FactoryDiscovery();
  expect(await discover(f.client, wallet, 100n, 'arc')).toMatchObject({ complete: true, total: 2, checked: 2, pairs: [pair(1)] });
  expect(f.multicall.mock.calls.every(([c]) => c.blockNumber === 100n)).toBe(true);
  f.multicall.mockClear(); f.set({ owned: false, count: 3 });
  expect(await discover(f.client, wallet, 101n, 'arc')).toMatchObject({ complete: true, total: 3, checked: 3, pairs: [] });
  const enumerated = f.multicall.mock.calls.flatMap(([c]) => c.contracts).filter(c => c.functionName === 'allPairs');
  expect(enumerated.map(c => c.args[0])).toEqual([2n]);
  expect(f.multicall.mock.calls.every(([c]) => c.blockNumber === 101n)).toBe(true);
});
it('invalidates cached references on a reorg and keeps network caches isolated', async () => {
  const f = fixture(), discover = createV2FactoryDiscovery();
  await discover(f.client, wallet, 100n, 'arc'); f.multicall.mockClear(); f.set({ hash: `0x${'2'.repeat(64)}` });
  await discover(f.client, wallet, 101n, 'arc');
  expect(f.multicall.mock.calls.flatMap(([c]) => c.contracts).filter(c => c.functionName === 'allPairs')).toHaveLength(2);
  f.multicall.mockClear(); await discover(f.client, wallet, 101n, 'monad');
  expect(f.multicall.mock.calls.flatMap(([c]) => c.contracts).filter(c => c.functionName === 'allPairs')).toHaveLength(2);
});
it('retries failed balance rows and preserves partial positive holdings when reads remain unknown', async () => {
  const f = fixture(), base = f.client.multicall;
  let fail = true;
  f.client.multicall = (async (args: any) => {
    const rows = await base(args);
    return rows.map((r: any, i: number) => args.contracts[i].functionName === 'balanceOf' && args.contracts[i].address === pair(0) && fail ? { status: 'failure', error: Error('secret-rpc') } : r);
  }) as typeof base;
  const result = await createV2FactoryDiscovery()(f.client, wallet, 100n, 'monad');
  expect(result).toMatchObject({ complete: false, total: 2, checked: 1, pairs: [pair(1)] });
  expect(JSON.stringify(result)).not.toContain('secret');
  fail = false;
  expect((await createV2FactoryDiscovery()(f.client, wallet, 101n, 'monad')).complete).toBe(true);
});
it('keeps failed enumeration, malformed identities, and oversized factories incomplete', async () => {
  const f = fixture(); f.set({ count: 3 });
  expect(await createV2FactoryDiscovery(2)(f.client, wallet, 100n, 'arc')).toMatchObject({ complete: false, total: null, pairs: [] });
  expect(f.multicall).toHaveBeenCalledTimes(1);
  const g = fixture(), base = g.client.multicall;
  g.client.multicall = (async (args: any) => (await base(args)).map((r: any, i: number) => args.contracts[i].functionName === 'allPairs' ? { status: 'success', result: '0x0000000000000000000000000000000000000000' } : r)) as typeof base;
  expect((await createV2FactoryDiscovery()(g.client, wallet, 100n, 'arc')).complete).toBe(false);
  g.client.multicall = async () => { throw Error('private-rpc'); };
  const result = await createV2FactoryDiscovery()(g.client, wallet, 100n, 'arc');
  expect(result.complete).toBe(false); expect(JSON.stringify(result)).not.toContain('private');
});
