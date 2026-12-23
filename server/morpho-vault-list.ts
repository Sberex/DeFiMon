import { readFile } from 'node:fs/promises';
import { keccak256, zeroAddress, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import { networks } from './networks.js';
import { morphoAddress, morphoApi } from './morpho-api.js';
/**
 * Morpho's Read API lists only the vaults that Morpho promotes (about 1 in 16). DeFiMon keeps the rest itself in
 * analysis/morpho-vaults.json: every vault known on 2026-12-23, extended daily from the factories' own creation
 * events by scripts/refresh-morpho-vaults.ts. Both lists are only a way to find a vault: its factory, asset and
 * roles are read on chain before it is shown. The file is public, so it holds a short digest of each owner, curator
 * and creator instead of the wallet address: enough to recognise a wallet that is being checked.
 */
export interface MorphoVaultRow { address: Address; version: 1 | 2; name: string; asset: Address; factory: Address; owner: string | null; curator: string | null; creator: string | null }
export interface MorphoVaultFile { schemaVersion: 1; updatedAt: string; networks: Partial<Record<NetworkId, { block: string; vaults: MorphoVaultRow[] }>> }
export const MORPHO_VAULTS_PATH = new URL('../analysis/morpho-vaults.json', import.meta.url);
export const walletDigest = (wallet: Address) => keccak256(wallet.toLowerCase() as Address).slice(2, 18);
export const roleDigest = (value: unknown) => { if (value === null || value === undefined) return null; const a = morphoAddress(value); return a === zeroAddress ? null : walletDigest(a); };
export function parseVaultRow(value: Record<string, unknown>, version: 1 | 2): MorphoVaultRow {
  const address = morphoAddress(value.vault_address), factory = morphoAddress(value.factory_address), asset = morphoAddress(value.asset_address);
  if ([address, factory, asset].includes(zeroAddress)) throw new Error('Invalid vault');
  return { address, version, name: typeof value.name === 'string' && value.name ? value.name.slice(0, 256) : address, asset, factory, owner: roleDigest(value.owner), curator: roleDigest(value.curator), creator: version === 1 ? roleDigest(value.creator_address) : null };
}
export async function readVaultFile(): Promise<MorphoVaultFile> {
  const file = JSON.parse(await readFile(MORPHO_VAULTS_PATH, 'utf8')) as MorphoVaultFile;
  if (file.schemaVersion !== 1 || !file.networks) throw new Error('Unsupported vault file');
  return file;
}
let saved: Promise<MorphoVaultFile> | undefined;
const savedVaults = async (network: NetworkId) => {
  saved ??= readVaultFile();
  try { return (await saved).networks[network]?.vaults ?? null; } catch { saved = undefined; return null; }
};
/** Every known vault on one network, Morpho's listed vaults first. Throws only when Morpho's own list cannot be read. */
export async function morphoVaultDirectory(fetcher: typeof fetch, network: NetworkId, load: (network: NetworkId) => Promise<MorphoVaultRow[] | null> = savedVaults): Promise<{ vaults: MorphoVaultRow[]; warnings: string[] }> {
  const api = morphoApi(fetcher), chainId = networks[network].id, warnings = new Set<string>();
  const [v1, v2, known] = await Promise.all([api.listedVaults(chainId, 1), api.listedVaults(chainId, 2), load(network)]);
  const vaults = new Map<string, MorphoVaultRow>();
  for (const [version, list] of [[1, v1], [2, v2]] as const) {
    if (!list.complete) warnings.add(`Morpho’s V${version} vault list was incomplete. Some vaults may be missing.`);
    for (const row of list.rows) {
      try {
        if (row.chain_id !== chainId) throw new Error('Wrong chain');
        const vault = parseVaultRow(row, version);
        vaults.set(vault.address.toLowerCase(), vault);
      } catch { warnings.add('Some Morpho vault records were invalid and were excluded.'); }
    }
  }
  if (!known) warnings.add('DeFiMon’s saved list of Morpho vaults is unavailable. Vaults that Morpho does not list may be missing.');
  for (const vault of known ?? []) if (!vaults.has(vault.address.toLowerCase())) vaults.set(vault.address.toLowerCase(), vault);
  return { vaults: [...vaults.values()], warnings: [...warnings] };
}
