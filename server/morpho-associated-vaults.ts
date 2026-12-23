import type { Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import { networks } from './networks.js';
import { morphoApi } from './morpho-api.js';
import { fetchMorphoDiscovery, morphoToken, type MorphoDiscovery, type MorphoVaultRef } from './morpho-discovery.js';
import { morphoVaultDirectory, walletDigest } from './morpho-vault-list.js';
import { toMorphoFailure, type MorphoFailure } from './morpho-errors.js';
const roleNames = ['creator', 'curator', 'owner'] as const;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
/** Vaults that the wallet created, curates or owns, with or without a deposit. Current roles are confirmed on chain later. */
export async function fetchMorphoAssociatedVaults(wallet: Address, fetcher: typeof fetch = fetch, network: NetworkId = 'ethereum', load?: Parameters<typeof morphoVaultDirectory>[2]) {
  if (network === 'plasma') throw new Error('Morpho API does not support Plasma.');
  const api = morphoApi(fetcher), chainId = networks[network].id, digest = walletDigest(wallet);
  try {
    const directory = await morphoVaultDirectory(fetcher, network, load), warnings = new Set(directory.warnings);
    const vaults = await Promise.all(directory.vaults.flatMap(v => {
      const roles = roleNames.filter(role => v[role] === digest);
      return roles.length ? [{ ...v, roles }] : [];
    }).map(async (v): Promise<MorphoVaultRef | null> => {
      try { return { address: v.address, name: v.name, version: v.version, factory: v.factory, asset: await morphoToken(api, chainId, v.asset), roles: v.roles }; }
      catch { warnings.add('The asset of an associated Morpho vault could not be read, so that vault is left out.'); return null; }
    }));
    return { vaults: vaults.filter(v => v !== null), warnings: [...warnings], successfulFamilies: 1, failures: [] as MorphoFailure[] };
  } catch (error) {
    return { vaults: [] as MorphoVaultRef[], warnings: ['Morpho vault list is unavailable. Vaults created, curated or owned by this wallet have not been checked.'], successfulFamilies: 0, failures: [toMorphoFailure('vault list', error)] };
  }
}
export async function fetchMorphoPortfolioDiscovery(wallet: Address, fetcher: typeof fetch = fetch, network: NetworkId = 'ethereum'): Promise<MorphoDiscovery> {
  const [holdings, associated] = await Promise.all([fetchMorphoDiscovery(wallet, fetcher, network), fetchMorphoAssociatedVaults(wallet, fetcher, network)]);
  const warnings = new Set([...holdings.warnings, ...associated.warnings]);
  const vaults = new Map<string, MorphoVaultRef>();
  for (const v of [...holdings.vaults, ...associated.vaults]) {
    const key = v.address.toLowerCase(), existing = vaults.get(key);
    if (existing) {
      if (v.version !== existing.version || !same(v.factory, existing.factory) || !same(v.asset.address, existing.asset.address) || v.asset.decimals !== existing.asset.decimals) { warnings.add('Conflicting Morpho vault identities were excluded from role matching.'); continue; }
      existing.roles = [...new Set([...(existing.roles ?? []), ...(v.roles ?? [])])];
    } else vaults.set(key, { ...v, roles: v.roles ? [...v.roles] : undefined });
  }
  return { holdingsComplete: holdings.successfulFamilies === 3 && holdings.warnings.length === 0, markets: holdings.markets, vaults: [...vaults.values()], warnings: [...warnings], successfulFamilies: holdings.successfulFamilies + associated.successfulFamilies, failures: [...(holdings.failures ?? []), ...associated.failures] };
}
