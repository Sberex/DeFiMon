import { expect, it, vi } from 'vitest';
import { fetchMorphoAssociatedVaults, fetchMorphoPortfolioDiscovery } from '../server/morpho-associated-vaults';
import { walletDigest, type MorphoVaultRow } from '../server/morpho-vault-list';
import { FACTORY, morphoServer, OTHER, page, positions, USDC, V1, V2, vaultDetail, WALLET } from './helpers/morpho-api';
const me = walletDigest(WALLET), listed = (version: 1 | 2, roles: object, chain_id = 1) => ({ chain_id, vault_address: version === 1 ? V1 : V2, name: 'Listed vault', asset_address: USDC, factory_address: FACTORY, owner: OTHER, curator: null, ...roles });
const saved = (roles: Partial<MorphoVaultRow>, address: MorphoVaultRow['address'] = V1): MorphoVaultRow => ({ address, version: 1, name: 'Saved vault', asset: USDC, factory: FACTORY, owner: null, curator: null, creator: null, ...roles });
const none = async () => [];
it('finds vaults by creator, curator and owner in both versions without needing a deposit', async () => {
  const { fetcher } = morphoServer({ '/v0/vaults-v1': () => page([listed(1, { creator_address: WALLET, owner: WALLET, curator: WALLET })]), '/v0/vaults-v2': () => page([listed(2, { curator: WALLET })]) });
  const result = await fetchMorphoAssociatedVaults(WALLET, fetcher, 'ethereum', none);
  expect(result).toMatchObject({ successfulFamilies: 1, warnings: [], failures: [] });
  expect(result.vaults.map(v => [v.address, v.version, v.roles])).toEqual([[V1, 1, ['creator', 'curator', 'owner']], [V2, 2, ['curator']]]);
});
it('finds a vault that Morpho does not list from the saved list, and prefers Morpho’s own row when both have it', async () => {
  const { fetcher } = morphoServer({ '/v0/vaults-v2': () => page([listed(2, {})]) });
  const result = await fetchMorphoAssociatedVaults(WALLET, fetcher, 'ethereum', async () => [saved({ owner: me }), saved({ owner: me, version: 2 }, V2)]);
  expect(result.vaults.map(v => [v.name, v.roles])).toEqual([['Saved vault', ['owner']]]);
});
it('says when the saved list is missing or a listed row is invalid', async () => {
  const { fetcher } = morphoServer({ '/v0/vaults-v1': () => page([listed(1, { owner: WALLET }, 8453)]) });
  const result = await fetchMorphoAssociatedVaults(WALLET, fetcher, 'ethereum', async () => null);
  expect(result.vaults).toEqual([]); expect(result.warnings.join(' ')).toMatch(/saved list.*unavailable/); expect(result.warnings.join(' ')).toContain('invalid');
});
it('asks for the vault lists once for many wallets', async () => {
  const { fetcher, count } = morphoServer();
  await fetchMorphoAssociatedVaults(WALLET, fetcher, 'ethereum', none); await fetchMorphoAssociatedVaults(OTHER, fetcher, 'ethereum', none);
  expect(count('/v0/vaults-v1')).toBe(1); expect(count('/v0/vaults-v2')).toBe(1);
});
it('merges deposits and roles once per contract', async () => {
  const { fetcher } = morphoServer({ [`/v0/vaults-v1/users/${WALLET}/positions`]: () => positions([{ chain_id: 1, vault_address: V1 }]), [`/v0/vaults-v1/1:${V1}`]: () => vaultDetail(V1), '/v0/vaults-v1': () => page([listed(1, { owner: WALLET })]) });
  const result = await fetchMorphoPortfolioDiscovery(WALLET, fetcher);
  expect(result.vaults).toHaveLength(1); expect(result.vaults[0].roles).toEqual(['owner']);
  expect(result).toMatchObject({ successfulFamilies: 4, holdingsComplete: true, warnings: [] });
});
it('keeps personal holdings complete when only the vault list fails, and never the other way round', async () => {
  const down = () => new Response('{}', { status: 503 });
  const lists = await fetchMorphoPortfolioDiscovery(WALLET, morphoServer({ '/v0/vaults-v1': down }).fetcher, 'arbitrum');
  expect(lists).toMatchObject({ holdingsComplete: true, successfulFamilies: 3 }); expect(lists.failures?.map(f => f.family)).toEqual(['vault list']); expect(lists.warnings).toHaveLength(1);
  const held = await fetchMorphoPortfolioDiscovery(WALLET, morphoServer({ [`/v0/blue/users/${WALLET}/positions`]: down }).fetcher);
  expect(held).toMatchObject({ holdingsComplete: false, successfulFamilies: 3 });
});
it('does not query Plasma', async () => {
  const load = vi.fn(async () => new Response('{}'));
  await expect(fetchMorphoAssociatedVaults(WALLET, load as typeof fetch, 'plasma')).rejects.toThrow('does not support Plasma');
  expect(load).not.toHaveBeenCalled();
});
