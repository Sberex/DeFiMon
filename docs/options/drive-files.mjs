/**
 * Single-writer reference for section 15. Inject the server Google Drive client.
 * Each example batch and view fits one file. Split larger inputs upstream.
 * An exception stops the writer until the caller verifies recovery.
 */
import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { readFileSync } from 'node:fs';

const { storage } = JSON.parse(readFileSync(new URL('strategy-v1.json', import.meta.url)));
const digest = text => createHash('sha256').update(text, 'utf8').digest('hex');
function encode(value) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, 'utf8') >= storage.maxFileBytes) throw Error('Split the batch before upload');
  return text;
}
function validate(ok, message) {
  if (!ok) throw Error(message);
}
export function initialHead(runId) {
  validate(/^[A-Za-z0-9_-]{1,64}$/.test(runId), 'Invalid run');
  return { schemaVersion: storage.schemaVersion, runId, revision: 0, batch: null, view: null, history: null };
}
async function readHead(drive, headId, runId) {
  const h = JSON.parse(await drive.download(headId));
  validate(h.runId === runId && h.schemaVersion === storage.schemaVersion &&
    Number.isSafeInteger(h.revision) && h.revision >= 0, 'Invalid head');
  if (h.revision === 0) validate(isDeepStrictEqual(h, initialHead(runId)), 'Invalid initial head');
  else validate(h.batch?.id && h.view?.id, 'Incomplete head');
  return h;
}
async function verified(drive, ref) {
  const text = await drive.download(ref.id);
  validate(digest(text) === ref.sha256, 'Drive digest mismatch');
  return JSON.parse(text);
}
async function stage(drive, name, value) {
  const text = encode(value);
  const { id } = await drive.upload(name, text);
  validate(typeof id === 'string' && id.length > 0, 'Missing file ID');
  const ref = { id, sha256: digest(text) };
  await verified(drive, ref);
  return ref;
}
export async function readView(reader, headId, runId) {
  const head = await readHead(reader, headId, runId);
  if (!head.view) return null;
  const view = await verified(reader, head.view);
  validate(view.runId === runId && view.revision === head.revision, 'Mixed revisions');
  return view;
}
// Full replay for a small fixture. The worker should index from a verified checkpoint.
export async function restore(reader, headId, runId) {
  const head = await readHead(reader, headId, runId);
  let ref = head.batch;
  const records = new Map();
  for (let revision = head.revision; revision > 0; revision--) {
    const batch = await verified(reader, ref);
    validate(batch.runId === runId && batch.revision === revision && !records.has(batch.change.key), 'Broken history');
    records.set(batch.change.key, batch);
    ref = batch.previous;
  }
  validate(ref === null, 'Unexpected earlier batch');
  if (head.history) {
    const month = await verified(reader, head.history);
    validate(month.runId === runId && month.revision <= head.revision, 'Invalid checkpoint');
  }
  return { head, records };
}

// A single worker calls this serially. The reader has no upload or update capability.
export async function commit(drive, headId, state, change, publicProjection, closedMonth) {
  const { head, records } = state;
  const { runId } = head;
  validate(typeof change.key === 'string' && change.key.length > 0, 'Missing operation key');
  const day = new Date(change.utc).toISOString().slice(0, 10);
  const expected = { schemaVersion: storage.schemaVersion, runId, revision: head.revision + 1 };
  async function unchanged() {
    validate(isDeepStrictEqual(head, await readHead(drive, headId, runId)), 'Head changed');
  }
  await unchanged();
  const prior = records.get(change.key);
  if (prior) {
    validate(isDeepStrictEqual(prior.change, change), 'Conflicting replay');
    return prior.revision;
  }
  let history = head.history;
  if (closedMonth) {
    validate(/^\d{4}-(0[1-9]|1[0-2])$/.test(closedMonth.month) && closedMonth.month < day.slice(0,7), 'Open month');
    history = await stage(drive, `history-${runId}-${closedMonth.month}-p1.json`,
      { ...expected, closedMonth, previous: head.history, through: head.batch });
  }
  const batch = { ...expected, previous: head.batch, change };
  const tag = `r${expected.revision}.json`;
  const batchRef = await stage(drive, `data-${runId}-${day}-${tag}`, batch);
  const view = await stage(drive, `view-${runId}-${tag}`, { ...expected, data: publicProjection });
  const next = { ...expected, history, batch: batchRef, view };
  await unchanged();
  let uncertain;
  try { await drive.update(headId, encode(next)); }
  catch (err) { uncertain = err; }
  const saved = await readHead(drive, headId, runId);
  if (!isDeepStrictEqual(saved, next)) throw uncertain ?? Error('Unverified head');
  state.head = saved;
  records.set(change.key, batch);
  return saved.revision;
}
