import { gzipSync, gunzipSync } from 'node:zlib';
import { isDeepStrictEqual } from 'node:util';
import { createDriveClient, driveCredentials } from '../google-drive.ts';
import { initialHead } from '../../docs/options/drive-files.mjs';
import { digest } from './markets.mjs';
import { day, iso, projection } from './engine.mjs';
import cfg from '../../docs/options/strategy-v1.json' with { type: 'json' };
export const run = process.env.OPTIONS_RUN_ID || 'range-v1';
/** What the storage needs to know about a paper run. The improved method brings its own (v2/run.mjs). */
export const firstRun = { run, strategy: digest(cfg), project: projection };
export function drive(folder = cfg.storage.folder) {
  const auth = driveCredentials();
  if (!auth) throw Error('Missing private Drive configuration');
  return createDriveClient(
    auth,
    (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(15000) }),
    folder,
  );
}
export function fast(t) {
  const h = iso(t).slice(11, 16);
  return h >= cfg.schedule.fastWindowStartUtc && h < cfg.schedule.fastWindowEndUtc;
}
/** The run that starts in this period stays on until the trading window has closed. */
export function session(t) {
  const h = iso(t).slice(11, 16);
  return h >= cfg.schedule.sessionStartUtc && h < cfg.schedule.fastWindowEndUtc;
}
export function stale(at, t) {
  return (
    !Number.isFinite(at) ||
    at > t + 500 ||
    (fast(t) && !fast(at)) ||
    t - at > 1000 * (fast(at) ? cfg.schedule.staleAfterSeconds : cfg.schedule.idleStaleAfterSeconds)
  );
}
function verify(ok) {
  if (!ok) throw Error('Options Drive integrity failure');
}
export async function bootstrap(client, { run } = firstRun) {
  const head = initialHead(run);
  if ((await client.find('head-' + run + '.json')) || (await client.find('status-' + run + '.json')))
    throw Error('Existing run. Reuse the pinned IDs.');
  for (const [name, value] of [
    ['status', { runId: run, at: null }],
    ['head', head],
  ]) {
    const body = JSON.stringify(value);
    const { id } = await client.upload(name + '-' + run + '.json', body);
    verify((await client.download(id)) === body);
    // Logs of GitHub Actions are public. There the owner copies the ID from the file's Drive link.
    console.log(
      process.env.GITHUB_ACTIONS === 'true'
        ? 'Created ' + name + '-' + run + '.json'
        : 'OPTIONS_DRIVE_' + name.toUpperCase() + '_ID=' + id,
    );
  }
}
async function stage(c, name, obj) {
  const data = gzipSync(JSON.stringify(obj)).toString('base64'),
    parts = [];
  for (let i = 0; i < data.length; i += 3800000) {
    const body = JSON.stringify({ encoding: 'gzip+base64', part: parts.length, data: data.slice(i, i + 3800000) });
    const { id } = await c.upload(name + '-p' + parts.length + '.json', body);
    verify((await c.download(id)) === body);
    parts.push({ id, hash: digest(body) });
  }
  return parts;
}
// Older flat references remain readable. Keep the latest two four-size
// decisions in the live part because marks can change every preview.
async function checkpoint(c, name, obj, prior, published = false) {
  const data = published ? obj.data : obj;
  if (data.journal.length < 32 && !(data.scores?.length >= 32)) return stage(c, name, obj);
  const rows = data.journal;
  const history = { journal: published ? rows.slice(8) : rows.slice(0, -8) };
  const current = { ...data, journal: published ? rows.slice(0, 8) : rows.slice(-8) };
  if (!published) {
    history.scores = data.scores;
    current.scores = [];
  }
  const hash = digest(history);
  const [archive, live] = await Promise.all([
    prior?.hash === hash ? prior.archive : stage(c, name + '-archive', history),
    stage(c, name, published ? { ...obj, data: current } : current),
  ]);
  return { archive, hash, live, published };
}
export async function read(c, ref) {
  if (Array.isArray(ref)) return readParts(c, ref);
  const [obj, history] = await Promise.all([readParts(c, ref.live), readParts(c, ref.archive)]);
  verify(digest(history) === ref.hash);
  if (ref.published) obj.data.journal.push(...history.journal);
  else {
    obj.journal = history.journal.concat(obj.journal);
    obj.scores = history.scores;
  }
  return obj;
}
async function readParts(c, ref) {
  const pieces = await Promise.all(
    ref.map(async ({ id, hash }, i) => {
      const body = await c.download(id);
      verify(digest(body) === hash);
      const part = JSON.parse(body);
      verify(part.part === i);
      return part.data;
    }),
  );
  return JSON.parse(gunzipSync(Buffer.from(pieces.join(''), 'base64'), { maxOutputLength: 64000000 }));
}
export async function headOf(c, id, { run, strategy } = firstRun) {
  const h = JSON.parse(await c.download(id));
  verify(h.runId === run && h.schemaVersion === 1 && Number.isSafeInteger(h.revision) && h.revision >= 0);
  if (!h.revision) verify(isDeepStrictEqual(h, initialHead(run)));
  else verify(h.view && h.batch && h.ledger && h.strategy === strategy);
  return h;
}
export async function openStore(c, headId, statusId, plan = firstRun) {
  const { run, strategy, project } = plan;
  let head = await headOf(c, headId, plan);
  verify(JSON.parse(await c.download(statusId)).runId === run);
  const state = head.revision
    ? await read(c, head.ledger)
    : {
        journal: [],
        events: [],
        marks: {},
        health: {},
        scores: [],
        pendingScores: [],
        phase: 'observing',
        firstDay: day(Date.now() + 86400000),
      };
  if (head.revision) {
    const batch = await read(c, head.batch);
    verify(
      head.ledgerHash === digest(state) &&
        batch.revision === head.revision &&
        batch.runId === run &&
        isDeepStrictEqual(batch.ledger, head.ledger) &&
        new Set(state.journal.map((r) => r.id)).size === state.journal.length,
    );
  }
  async function heartbeat() {
    const value = JSON.stringify({ runId: run, at: Date.now() });
    await c.update(statusId, value);
  }
  async function commit(key, evidence, now = Date.now()) {
    if (head.key === key) throw Error('Duplicate options revision');
    const revision = head.revision + 1,
      month = day(now).slice(0, 7),
      tag = run + '-' + day(now) + '-r' + revision;
    const sameDay = head.utc?.slice(0, 10) === day(now);
    let history = head.history;
    if (!sameDay && head.revision) {
      const backup = JSON.stringify(head);
      const { id } = await c.upload('backup-' + tag + '.json', backup);
      verify((await c.download(id)) === backup);
      const previous = head.utc.slice(0, 7);
      if (previous !== month) {
        const prior = await read(c, head.ledger);
        history = await stage(c, 'history-' + run + '-' + previous + '-r' + revision, {
          month: previous,
          previous: history,
          through: head.batch,
          closing: prior.journal.filter(
            (r) => r.state === 'open' || day(r.time).startsWith(previous) || r.settledUtc?.startsWith(previous),
          ),
          marks: prior.marks,
        });
      }
    }
    // The committed batch is the audit trail. Reuse unchanged account checkpoints.
    const ledgerHash = digest(state);
    const ledger =
      head.ledgerHash === ledgerHash ? head.ledger : await checkpoint(c, 'ledger-' + tag, state, head.ledger);
    const common = { runId: run, revision, utc: iso(now), key };
    const [batch, view] = await Promise.all([
      stage(c, 'data-' + tag, { ...common, previous: head.batch, ledger, evidence }),
      checkpoint(c, 'view-' + tag, { ...common, data: project(state, now) }, head.view, true),
    ]);
    const next = { ...common, ledger, ledgerHash, history, batch, view, schemaVersion: 1, strategy };
    verify(isDeepStrictEqual(await headOf(c, headId, plan), head));
    try {
      await c.update(headId, JSON.stringify(next));
    } catch {
      /* Read back uncertain commits before proceeding. */
    }
    verify(isDeepStrictEqual(await headOf(c, headId, plan), next));
    head = next;
  }
  return {
    state,
    commit,
    heartbeat,
    get head() {
      return head;
    },
  };
}
