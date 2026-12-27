/** Node 24. Offline unless --upload is explicit. Use the study export directory from the review pack. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const [dir, flag, ...extras] = process.argv.slice(2);
if (!dir || (flag && flag !== '--upload') || extras.length) {
  throw Error('Usage: node docs/options/save-research.mjs <export-directory> [--upload]');
}
const config = JSON.parse(await readFile(new URL('strategy-v1.json', import.meta.url), 'utf8')).storage;
assert.equal(config.provider, 'google-drive');
assert.equal(config.folder, 'DeFiMon Options');
const prefix = 'research-btc-eth-range-v1-';
const hash = data => createHash('sha256').update(data, 'utf8').digest('hex');

async function load(name) {
  const text = await readFile(join(dir, name), 'utf8');
  const body = JSON.parse(text);
  assert.equal(body.mode, 'historical-research');
  assert.equal(body.studyId, 'btc-eth-range-2026-v1');
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.forwardAccount, false);
  assert.ok(Buffer.byteLength(text) < config.maxFileBytes);
  return { name, text, body };
}
const index = await load(prefix + 'index.json');
assert.equal(index.body.files.length, 9);
const files = [];
for (const [i, ref] of index.body.files.entries()) {
  const month = '2026-' + String(i+4).padStart(2, '0');
  assert.equal(ref.name, prefix + month + '.json');
  const file = await load(ref.name);
  assert.equal(file.body.month, month);
  assert.equal(hash(file.text), ref.sha256);
  assert.equal(Buffer.byteLength(file.text), ref.bytes);
  files.push(file);
}
files.push(index);

// Preflight all conflicts, then write immutable files, index last. One operator at a time.
async function save(drive) {
  const existing = await drive.listDetailed(prefix);
  assert.ok(existing.length < 20000, 'Folder listing incomplete');
  const missing = [];
  for (const f of files) {
    const matches = existing.filter(r => r.name === f.name);
    if (matches.length > 1) throw Error('Duplicate Drive file: ' + f.name);
    if (matches.length === 0) missing.push(f);
    else if (await drive.download(matches[0].id) !== f.text) throw Error('Drive conflict: ' + f.name);
  }
  for (const file of missing) {
    const { id } = await drive.upload(file.name, file.text);
    if (await drive.download(id) !== file.text) throw Error('Drive verification failed: ' + file.name);
  }
  return missing.length;
}

if (flag === '--upload') {
  const { driveCredentials, createDriveClient } = await import('../../server/google-drive.ts');
  const credentials = driveCredentials();
  if (!credentials) throw Error('Missing DeFiMon Drive credentials. No files uploaded.');
  const written = await save(createDriveClient(credentials, fetch, config.folder));
  console.log('Google Drive verified', files.length, 'research files. Created', written);
} else {
  const stored = new Map();
  const mock = {
    async listDetailed() { return Array.from(stored.keys(), name => ({ name, id: name })); },
    async download(id) { return stored.get(id); },
    async upload(name, data) { assert(!stored.has(name)); stored.set(name, data); return { id: name }; }
  };
  assert.equal(await save(mock), files.length);
  assert.equal(await save(mock), 0);
  stored.set(index.name, '{}');
  stored.delete(files[0].name);
  await assert.rejects(save(mock), /Drive conflict/);
  assert(!stored.has(files[0].name));
  console.log('Offline check passed for nine months and index. No files uploaded.');
}
