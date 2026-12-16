import 'dotenv/config';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { SNAPSHOT_FORMAT, compactSnapshot, serializeSnapshot } from '../src/wallet-snapshot-compact.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Rewrites saved wallet history snapshots in the trimmed format: compact content (version 2/3 rules) and compact JSON
 * without indentation, the same way cookbook.json is stored. Nothing that History or the summary step reads is removed
 * (Merkl campaigns, dust and unpriced balances stay).
 *   npm run compact:wallet-history                      local analysis/wallet-history/*.json
 *   npm run compact:wallet-history -- --drive [--publish]  files in the "DeFiMon wallet history" Drive folder
 * Drive mode rewrites at most MAX_DRIVE_FILES_PER_RUN files per run, marks each rewritten file with the
 * format=compact-json app property and skips marked files, so the monitor workflow finishes the backlog over a few runs.
 * Without --publish it only reports what it would rewrite.
 */
const MAX_DRIVE_FILES_PER_RUN = 150;
const SNAPSHOT_NAME = /^0x[0-9a-f]{40}-.+\.json$/;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
export function trimSnapshotText(text: string): string { return serializeSnapshot(compactSnapshot(JSON.parse(text))); }
async function local() {
  const dir = 'analysis/wallet-history';
  let before = 0, after = 0, count = 0;
  for (const name of (await readdir(dir).catch(() => [] as string[])).filter(n => SNAPSHOT_NAME.test(n)).sort()) {
    const path = `${dir}/${name}`, text = await readFile(path, 'utf8'), body = trimSnapshotText(text);
    before += Buffer.byteLength(text); after += Buffer.byteLength(body); count++;
    if (body !== text) await writeFile(path, body);
  }
  console.log(`${count} wallet history files: ${kb(before)} → ${kb(after)}`);
}
async function drive(publish: boolean) {
  const credentials = driveCredentials();
  if (!credentials) { console.log('Google Drive secrets are not configured; nothing to rewrite.'); return; }
  const client = createDriveClient(credentials);
  const all = (await client.listDetailed('0x')).filter(f => SNAPSHOT_NAME.test(f.name));
  const todo = all.filter(f => f.appProperties?.[SNAPSHOT_FORMAT.key] !== SNAPSHOT_FORMAT.value);
  console.log(`${all.length} wallet history file(s) in Drive, ${todo.length} not yet in the trimmed format.`);
  if (!publish || !todo.length) return;
  let before = 0, after = 0, done = 0, failed = 0;
  for (const file of todo.slice(0, MAX_DRIVE_FILES_PER_RUN)) {
    try {
      const text = await client.download(file.id), body = trimSnapshotText(text);
      await client.replace(file.id, body, { [SNAPSHOT_FORMAT.key]: SNAPSHOT_FORMAT.value });
      before += Buffer.byteLength(text); after += Buffer.byteLength(body); done++;
    } catch (error) { failed++; console.error(`${file.name}: not rewritten (${error instanceof Error ? error.message : 'error'}); retried next run`); }
  }
  const left = todo.length - done;
  const summary = `Trimmed ${done} wallet history file(s): ${kb(before)} → ${kb(after)}${before ? ` (${Math.round((1 - after / before) * 100)}% smaller)` : ''}; ${left} left${failed ? `, ${failed} failed` : ''}.`;
  console.log(summary);
  if (process.env.GITHUB_ACTIONS) console.log(`::notice title=Wallet history trimming::${summary}`);
}
if (process.argv[1]?.includes('compact-wallet-history')) {
  const run = process.argv.includes('--drive') ? drive(process.argv.includes('--publish')) : local();
  run.catch(error => { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; });
}
