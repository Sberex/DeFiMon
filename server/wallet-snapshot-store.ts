import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { snapshotPath, type WalletSnapshotReason } from '../src/history-schedule.js';
import type { MerklRewards, Portfolio } from '../src/types.js';
import { compactPortfolio, compactRewards } from '../src/wallet-snapshot-compact.js';
export interface WalletSnapshot {
  /** 2: compact snapshot (only positions, tokens and rewards with value; minified JSON). */
  version: 2;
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
export interface WalletSnapshotStore { save(snapshot: WalletSnapshot): Promise<{ file: string; synced: boolean }> }
/**
 * Writes one new JSON file per save to analysis/wallet-history/ through the GitHub Contents API
 * (commit marked [skip ci] [skip render]). Without a token the file is written on this machine only.
 */
export function createWalletSnapshotStore(options: { root?: string; token?: () => string | undefined; repository?: string; branch?: string; fetcher?: typeof fetch } = {}): WalletSnapshotStore {
  const root = options.root ?? fileURLToPath(new URL('..', import.meta.url));
  const token = options.token ?? (() => process.env.COOKBOOK_GITHUB_TOKEN), fetcher = options.fetcher ?? fetch;
  const repository = options.repository ?? 'Sberex/DeFiMon', branch = options.branch ?? 'main';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid wallet snapshot repository.');
  return {
    async save(snapshot) {
      const file = snapshotPath(snapshot.address, snapshot.savedAt);
      const body = `${JSON.stringify({ ...snapshot, address: snapshot.address.toLowerCase(), portfolio: compactPortfolio(snapshot.portfolio), rewards: compactRewards(snapshot.rewards) })}\n`;
      if (!token()) {
        const local = join(root, file);
        await mkdir(dirname(local), { recursive: true });
        await writeFile(local, body);
        return { file, synced: false };
      }
      const response = await fetcher(`https://api.github.com/repos/${repository}/contents/${file}`, {
        method: 'PUT',
        headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', Authorization: `Bearer ${token()}`, 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(30000),
        body: JSON.stringify({ branch, message: `Save wallet history snapshot (${snapshot.reason}) [skip ci] [skip render]`, content: Buffer.from(body).toString('base64') }),
      });
      if (!response.ok) throw new Error('Wallet snapshot could not be saved to GitHub.');
      return { file, synced: true };
    },
  };
}
