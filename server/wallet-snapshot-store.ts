import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshotPath, type WalletSnapshotReason } from '../src/history-schedule.js';
import type { MerklRewards, Portfolio } from '../src/types.js';
import { compactPortfolio, compactRewards } from '../src/wallet-snapshot-compact.js';
import { createDriveClient, driveCredentials } from './google-drive.js';
export interface WalletSnapshot {
  /** 2: compact snapshot (only positions, tokens and rewards with value); Merkl opportunities were dropped.
   *  3: as 2, keeping Merkl opportunities, so Merkl APR (and Monthly NPL, APR) can be recomputed. */
  version: 3;
  address: string;
  savedAt: string;
  reason: WalletSnapshotReason;
  /** The full hour this scheduled save belongs to (scheduled saves only). */
  scheduledFor?: string;
  intervalHours: number;
  /** `loaded-wallet`: the result the user had just loaded; `fresh-check`: a new full wallet check. */
  source: 'loaded-wallet' | 'fresh-check';
  portfolio: Portfolio;
  rewards: MerklRewards | null;
}
export interface SavedSnapshot {
  /** `google-drive:<name>` in the owner's Drive folder, or `analysis/wallet-history/<name>` on GitHub. */
  file: string; synced: boolean; location: 'google-drive' | 'github' | 'local'; url?: string;
}
export interface WalletSnapshotStore { save(snapshot: WalletSnapshot): Promise<SavedSnapshot> }
/**
 * Writes one new JSON file per save. With Google Drive secrets (GDRIVE_*), files go to the
 * "DeFiMon wallet history" folder in the owner's Drive. Without them, or when Drive fails, the file is
 * written to analysis/wallet-history/ through the GitHub Contents API (commit marked [skip ci] [skip render]),
 * so nothing is lost; the monitor workflow later moves such files to Drive. Without any token the file is
 * written on this machine only.
 */
export function createWalletSnapshotStore(options: { root?: string; token?: () => string | undefined; repository?: string; branch?: string; fetcher?: typeof fetch; drive?: Pick<ReturnType<typeof createDriveClient>, 'upload'> | null } = {}): WalletSnapshotStore {
  const root = options.root ?? fileURLToPath(new URL('..', import.meta.url));
  const token = options.token ?? (() => process.env.COOKBOOK_GITHUB_TOKEN), fetcher = options.fetcher ?? fetch;
  const repository = options.repository ?? 'Sberex/DeFiMon', branch = options.branch ?? 'main';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid wallet snapshot repository.');
  const credentials = options.drive === undefined ? driveCredentials() : null;
  const drive = options.drive !== undefined ? options.drive : credentials ? createDriveClient(credentials, fetcher) : null;
  return {
    async save(snapshot) {
      const file = snapshotPath(snapshot.address, snapshot.savedAt), name = file.split('/').at(-1)!;
      const body = `${JSON.stringify({ ...snapshot, address: snapshot.address.toLowerCase(), portfolio: compactPortfolio(snapshot.portfolio), rewards: compactRewards(snapshot.rewards) }, null, 2)}\n`;
      if (drive) {
        try { const uploaded = await drive.upload(name, body); return { file: `google-drive:${name}`, synced: true, location: 'google-drive', ...(uploaded.webViewLink ? { url: uploaded.webViewLink } : {}) }; }
        catch (error) { console.error(`Google Drive save failed; saving to GitHub instead. ${error instanceof Error ? error.message : ''}`); }
      }
      if (!token()) {
        const local = join(root, file);
        await mkdir(dirname(local), { recursive: true });
        await writeFile(local, body);
        return { file, synced: false, location: 'local' };
      }
      const response = await fetcher(`https://api.github.com/repos/${repository}/contents/${file}`, {
        method: 'PUT',
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ branch, message: `Save wallet history snapshot (${snapshot.reason}) [skip ci] [skip render]`, content: Buffer.from(body).toString('base64') }),
      });
      if (!response.ok) throw new Error('Wallet snapshot could not be saved to GitHub.');
      return { file, synced: true, location: 'github', url: `https://github.com/${repository}/blob/${branch}/${file}` };
    },
  };
}
