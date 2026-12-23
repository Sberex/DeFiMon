import { expect, it, vi } from 'vitest';
import { isAddress } from 'viem';
import { networks } from '../server/networks';
import { networkOrder } from '../src/networks';
import { readVaultFile, walletDigest, type MorphoVaultRow } from '../server/morpho-vault-list';
import { findNewVaults, readRoles, serializeVaults } from '../scripts/refresh-morpho-vaults';
import type { ChainClient } from '../server/rpc';
import { FACTORY, OTHER, USDC, V1, V2, WALLET } from './helpers/morpho-api';
it('has a readable list for every network where DeFiMon asks Morpho, without any wallet address', async () => {
  const file = await readVaultFile();
  // Avalanche vaults are found from the chain itself (server/morpho-native-avalanche.ts).
  expect(Object.keys(file.networks).sort()).toEqual(networkOrder.filter(n => networks[n].protocolIds.includes('morpho') && n !== 'avalanche').sort());
  let bad = 0;
  for (const entry of Object.values(file.networks)) {
    expect(entry!.block).toMatch(/^\d+$/); expect(new Set(entry!.vaults.map(v => v.address.toLowerCase())).size).toBe(entry!.vaults.length);
    for (const v of entry!.vaults) if (![v.address, v.asset, v.factory].every(a => isAddress(a)) || ![1, 2].includes(v.version) || typeof v.name !== 'string' || ![v.owner, v.curator, v.creator].every(d => d === null || /^[0-9a-f]{16}$/.test(d))) bad++;
  }
  expect(bad).toBe(0);
  expect(JSON.parse(serializeVaults(file))).toEqual(file);
});
const row: MorphoVaultRow = { address: V1, version: 1, name: 'First', asset: USDC, factory: FACTORY, owner: null, curator: null, creator: null };
const log = (address: string, vault: string) => ({ address, eventName: 'CreateMetaMorpho', args: { metaMorpho: vault, caller: WALLET, initialOwner: OTHER, asset: USDC, name: 'New', symbol: 'N' } });
it('adds only new vaults announced by a known factory and moves the block forward', async () => {
  const getLogs = vi.fn(async ({ fromBlock }: { fromBlock: bigint }) => fromBlock === 11n ? [log(FACTORY, V1), log(FACTORY, V2), log(OTHER, WALLET)] : []);
  const result = await findNewVaults({ getLogs } as unknown as ChainClient, { block: '10', vaults: [row] }, undefined, 25n, 10n, Date.now() + 5000);
  expect(result.block).toBe(25n);
  expect(result.vaults).toEqual([{ address: V2, version: 1, name: 'New', asset: USDC, factory: FACTORY, owner: walletDigest(OTHER), curator: null, creator: walletDigest(WALLET) }]);
});
it('asks for fewer blocks after a refusal and keeps the last good block when the provider keeps refusing', async () => {
  const sizes: bigint[] = [];
  const getLogs = vi.fn(async ({ fromBlock, toBlock }: { fromBlock: bigint; toBlock: bigint }) => { sizes.push(toBlock - fromBlock + 1n); if (toBlock - fromBlock >= 600n || fromBlock > 500n) throw new Error('limit'); return []; });
  const result = await findNewVaults({ getLogs } as unknown as ChainClient, { block: '0', vaults: [row] }, undefined, 5000n, 1000n, Date.now() + 5000, async () => {});
  expect(sizes.slice(0, 2)).toEqual([1000n, 500n]); expect(result).toEqual({ block: 500n, vaults: [] }); expect(getLogs).toHaveBeenCalledTimes(7);
});
it('updates owners and curators but keeps saved values when a read fails', async () => {
  const multicall = vi.fn(async () => [{ status: 'success', result: WALLET }, { status: 'failure' }, { status: 'success', result: 'Renamed' }]);
  expect(await readRoles({ multicall } as unknown as ChainClient, [{ ...row, curator: 'abc' }])).toEqual([{ ...row, name: 'Renamed', owner: walletDigest(WALLET), curator: 'abc' }]);
});
