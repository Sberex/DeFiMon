import { expect, it } from 'vitest';
import { readStableVault } from '../server/adapters/stable-vaults';
import { stableVaults, vaults as v } from '../server/deployments/stable-vaults';
import { marketProtocolIds, networks } from '../server/networks';
import type { ChainClient } from '../server/rpc';
import { supportFromNames } from '../server/tx-history/unsupported-registry';

const wallet = '0x0000000000000000000000000000000000000001';
const block = 26000000n, one = 10n ** 18n;
function fixture(values: Record<string, unknown>) {
  return {
    async readContract({address, functionName, blockNumber}: any) {
      if (blockNumber !== block) throw Error('unpinned');
      const result = values[address + ':' + functionName] ?? values[functionName];
      if (result === undefined) throw Error('private endpoint');
      return result;
    },
    async getBlock() { return { timestamp: 1800000000n }; },
    async multicall({contracts, blockNumber}: any) {
      if (blockNumber !== block || contracts.length !== 61) throw Error();
      return contracts.map((_: unknown, i: number) => i === 30 ? one : 0n);
    },
  } as unknown as ChainClient;
}
it('attributes only reviewed deployments to the Ethereum readers', () => {
  const check = supportFromNames({});
  for (const [id, addresses] of [
    ['re-protocol', [v.re, v.reUSD]], ['axis', [v.susdx, v.origin]], ['3jane', [v.usd3, v.helper, v.marginHelper]],
  ] as const) {
    expect(networks.ethereum.protocolIds).toContain(id);
    expect(marketProtocolIds('ethereum')).not.toContain(id);
    for (const address of addresses) {
      expect(check('ethereum', address)).toEqual({protocol: stableVaults[id].name, status: 'overview'});
      expect(check('base', address)).toBeNull();
    }
  }
});
it('uses only direct Re shares and rejects stale fallback valuations', async () => {
  const c = fixture({balanceOf: 2n * one, shareToken: v.reUSD, latestRoundData: [1n,one,0n,1n,1n]});
  const r = await readStableVault(c,wallet,block,'re-protocol',async () => new Map());
  expect(r.positions[0]).toMatchObject({receiptTokens:[v.reUSD],suppliedUsd:null,assets:[{supplied:2}]});
  expect(r.status).toBe('partial');
});
it('separates Axis active, burned, and escrowed shares and values them once', async () => {
  const c = fixture({getAccountState:[2n*one,3n*one,4n*one,5n*one],asset:v.usdx,balanceOf:one,
    convertToAssets:15n*one/10n,lpTokenAddress:v.ogUSDx,globalLiabilityShares:one,previewRedemption:[one,one/2n]});
  const r = await readStableVault(c,wallet,block,'axis',async () => new Map([[v.usdx,1]]));
  expect(r.status).toBe('ok');
  expect(r.positions.map(p=>p.suppliedUsd)).toEqual([5,4,3,.5,.5]);
  expect(r.positions.flatMap(p=>p.receiptTokens)).toEqual([v.susdx,v.ogUSDx]);
});
it('counts active, pending and exited margin without duplicating exit buckets or commitments', async () => {
  const c = fixture({balanceOf:0n,allVaults:[wallet,wallet],getAccount:[100n,2000n,10n,100n,0n,0n,30n,100n],
    assetConfig:[v.helper],asset:v.usdc,decimals:6,convertToAssets:140000000n});
  const r = await readStableVault(c,wallet,block,'3jane',async () => new Map([[v.usdc,.99]]));
  expect(r.positions).toHaveLength(1);
  expect(r.positions[0].suppliedUsd).toBeCloseTo(138.6);
  expect(r.positions[0].receiptTokens).toEqual([]);
});
it('keeps USD3 shares visible when the margin factory fails', async () => {
  const c = fixture({[v.usd3+':balanceOf']:2000000n,[v.susd3+':balanceOf']:0n,asset:v.usdc,convertToAssets:1100000n});
  const r = await readStableVault(c,wallet,block,'3jane',async () => new Map([[v.usdc,1]]));
  expect(r).toMatchObject({status:'partial',balanceDiscoveryComplete:false,positions:[{receiptTokens:[v.usd3],suppliedUsd:2.2}]});
  expect(r.message).not.toContain('private endpoint');
});
