import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { DATA_FILES, GITHUB_DATA_FILES, dataFilesFromEnv, serializeDataFile, type DataFileName } from '../server/data-files.js';
import { mergeWalletHistory, parseWalletHistory } from '../src/wallet-history.js';
import { mergeCookbooks, parseCookbook } from '../src/cookbook.js';
import { parseTestCases } from '../server/test-cases.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Keeps DeFiMon's shared JSON data files in Google Drive ("DeFiMon data" folder), run first in the monitor workflow:
 * 1. A copy still on GitHub (from before the move, or written by an older server) is merged into Drive:
 *    wallet history, Cookbook and test cases are merged entry by entry; for alert and Telegram files an
 *    existing Drive copy wins. With --publish the GitHub copy is then deleted ([skip ci] [skip render]).
 * 2. The Drive copies are written to analysis/ in this checkout, so the tracker scripts read current data.
 * Files in GITHUB_DATA_FILES (cookbook.json) stay on GitHub: if the GitHub copy is missing, the Drive copy is
 * written back to GitHub (with --publish); they are never moved to Drive.
 * Without Google Drive secrets nothing changes (files stay on GitHub).
 * Usage: npm run sync:data-files [-- --publish]
 */
type Merge = (drive: unknown, github: unknown) => unknown;
const merges: Partial<Record<DataFileName, Merge>> = {
  'wallet-history.json': (d, g) => mergeWalletHistory(parseWalletHistory(d), parseWalletHistory(g)),
  'cookbook.json': (d, g) => mergeCookbooks(parseCookbook(d), parseCookbook(g)),
  'test-cases.json': (d, g) => parseTestCases([...parseTestCases(d), ...parseTestCases(g)]),
};
async function main() {
  const publish = process.argv.includes('--publish'), files = dataFilesFromEnv();
  if (!files) { console.log('Google Drive secrets are not configured; data files stay on GitHub.'); return; }
  const token = process.env.GITHUB_TOKEN, repository = process.env.GITHUB_REPOSITORY || 'Sberex/DeFiMon', branch = process.env.DATA_FILES_BRANCH || 'main';
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
  let failed = 0;
  for (const name of GITHUB_DATA_FILES) {
    const path = `analysis/${name}`;
    try {
      if (await readFile(path, 'utf8').then(() => true, () => false)) continue;
      const drive = await files.read(path);
      if (!drive) continue;
      if (!publish) { console.log(`${name}: would copy the Google Drive version back to GitHub`); continue; }
      if (!token) throw new Error('GITHUB_TOKEN is required to copy the file back to GitHub');
      const content = serializeDataFile(drive.data);
      const response = await fetch(`https://api.github.com/repos/${repository}/contents/${path}`, { method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(30000), body: JSON.stringify({ branch, message: `Move ${name} back to GitHub [skip ci] [skip render]`, content: Buffer.from(content).toString('base64') }) });
      // 422: the server created the file in the meantime.
      if (!response.ok && response.status !== 422) throw new Error(`could not be copied back to GitHub (HTTP ${response.status}); retried next run`);
      await mkdir('analysis', { recursive: true }); await writeFile(path, content);
      console.log(`${name}: copied from Google Drive back to GitHub`);
    } catch (error) { failed++; console.error(`${name}: ${error instanceof Error ? error.message : 'sync failed'}`); }
  }
  for (const name of DATA_FILES) {
    if (GITHUB_DATA_FILES.includes(name)) continue;
    const path = `analysis/${name}`;
    try {
      const local = await readFile(path, 'utf8').then(text => JSON.parse(text) as unknown, () => undefined);
      let drive = await files.read(path);
      if (local !== undefined) {
        const merge = merges[name];
        const next = !drive ? local : merge ? merge(drive.data, local) : drive.data;
        if (!drive || JSON.stringify(next) !== JSON.stringify(drive.data)) {
          if (!publish) console.log(`${name}: would copy the GitHub version into Google Drive`);
          else if (await files.write(path, next, drive?.version ?? null) === 'conflict') throw new Error('changed in Google Drive during the copy; retried next run');
          else console.log(`${name}: ${drive ? 'merged into' : 'copied to'} Google Drive`);
        }
        if (publish) {
          if (!token) throw new Error('GITHUB_TOKEN is required to delete the GitHub copy');
          const meta = await fetch(`https://api.github.com/repos/${repository}/contents/${path}?ref=${encodeURIComponent(branch)}`, { headers, signal: AbortSignal.timeout(15000) });
          if (meta.ok) {
            const { sha } = await meta.json();
            const removed = await fetch(`https://api.github.com/repos/${repository}/contents/${path}`, { method: 'DELETE', headers: { ...headers, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000), body: JSON.stringify({ branch, sha, message: `Move ${name} to Google Drive [skip ci] [skip render]` }) });
            if (!removed.ok) throw new Error(`GitHub copy could not be deleted (HTTP ${removed.status}); retried next run`);
            console.log(`${name}: removed from GitHub`);
          } else if (meta.status !== 404) throw new Error(`GitHub copy could not be checked (HTTP ${meta.status})`);
        }
        drive = await files.read(path);
      }
      if (drive) { await mkdir('analysis', { recursive: true }); await writeFile(path, serializeDataFile(drive.data)); }
    } catch (error) { failed++; console.error(`${name}: ${error instanceof Error ? error.message : 'sync failed'}`); }
  }
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(`Data file sync failed: ${error instanceof Error ? error.message : 'error'}`); process.exitCode = 1; });
