import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { SNAPSHOT_FORMAT, compactSnapshot, serializeSnapshot } from '../src/wallet-snapshot-compact.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Moves wallet history files from analysis/wallet-history/ on GitHub to the "DeFiMon wallet history"
 * Google Drive folder: uploads each file in the trimmed format (skipped when Drive already has that name), then deletes it from
 * GitHub ([skip ci] [skip render]). Run by the monitor workflow, so files saved to GitHub while Drive was
 * unavailable are moved automatically. At most 50 files per run. Without --publish, only lists what it would move.
 * Usage: npm run move:wallet-history -- [--publish]
 */
const MAX_FILES_PER_RUN = 50;
async function main() {
  const publish = process.argv.includes('--publish');
  const credentials = driveCredentials();
  if (!credentials) { console.log('Google Drive secrets are not configured; wallet history stays on GitHub.'); return; }
  const token = process.env.GITHUB_TOKEN, repository = process.env.GITHUB_REPOSITORY || 'Sberex/DeFiMon', branch = process.env.WALLET_HISTORY_BRANCH || 'main';
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  const listing = await fetch(`https://api.github.com/repos/${repository}/contents/analysis/wallet-history?ref=${encodeURIComponent(branch)}`, { headers, signal: AbortSignal.timeout(15000) });
  if (listing.status === 404) { console.log('No wallet history files on GitHub.'); return; }
  if (!listing.ok) throw new Error(`Listing GitHub files failed (HTTP ${listing.status})`);
  const files = ((await listing.json()) as { name: string; path: string; sha: string; download_url: string; type: string }[])
    .filter(f => f.type === 'file' && /^0x[0-9a-f]{40}-.+\.json$/.test(f.name)).slice(0, MAX_FILES_PER_RUN);
  console.log(`${files.length} wallet history file(s) on GitHub to move.`);
  if (!publish) return;
  if (!token) throw new Error('GITHUB_TOKEN is required to delete moved files.');
  const drive = createDriveClient(credentials);
  let moved = 0, failed = 0;
  for (const file of files) {
    try {
      if (!(await drive.exists(file.name))) {
        const content = await fetch(file.download_url, { headers, signal: AbortSignal.timeout(30000) });
        if (!content.ok) throw new Error(`download HTTP ${content.status}`);
        // Stored trimmed (compact JSON), like files saved straight to Drive.
        await drive.upload(file.name, serializeSnapshot(compactSnapshot(JSON.parse(await content.text()))), { [SNAPSHOT_FORMAT.key]: SNAPSHOT_FORMAT.value });
      }
      const removed = await fetch(`https://api.github.com/repos/${repository}/contents/${file.path}`, { method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ branch, sha: file.sha, message: `Move wallet history snapshot to Google Drive [skip ci] [skip render]` }) });
      if (!removed.ok) throw new Error(`GitHub delete HTTP ${removed.status}`);
      moved++; console.log(`${file.name}: moved to Google Drive`);
    } catch (error) { failed++; console.error(`${file.name}: not moved (${error instanceof Error ? error.message : 'error'}); it stays on GitHub and is retried next run`); }
  }
  console.log(`Moved ${moved}, failed ${failed}.`);
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(`Moving wallet history to Google Drive failed: ${error instanceof Error ? error.message : 'error'}. Files stay on GitHub.`); process.exitCode = 1; });
