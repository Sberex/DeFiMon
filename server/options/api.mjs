import { Router } from 'express';
import { gzipSync } from 'node:zlib';
import { rateLimit } from 'express-rate-limit';
import { drive, headOf, read, fast, firstRun, stale } from './storage.mjs';
import { profiles } from './engine.mjs';
import { digest } from './markets.mjs';
import cfg from '../../docs/options/strategy-v1.json' with { type: 'json' };

/** How the page's API reads one paper run. The improved method has its own (v2/run.mjs). */
export const firstView = {
  ...firstRun,
  version: 'range-v1',
  profiles,
  files: async () => ({ head: process.env.OPTIONS_DRIVE_HEAD_ID, status: process.env.OPTIONS_DRIVE_STATUS_ID }),
  busy: fast,
  late: (beat, utc, now) =>
    stale(beat, now) || now - Date.parse(utc) > cfg.schedule.idleStaleAfterSeconds * 1000,
};
export function reader(c, headId, statusId, method = firstView) {
  const { run, busy } = method;
  let loading,
    cache,
    until = 0;
  const load = async () => {
    const [head, status] = await Promise.all([headOf(c, headId, method), c.download(statusId).then(JSON.parse)]);
    if (!head.view || status.runId !== run || head.revision < (cache?.view.revision ?? 0))
      throw Error('Unpublished');
    const view = head.revision === cache?.view.revision ? cache.view : await read(c, head.view);
    if (view.runId !== run || view.revision !== head.revision || !view.data?.accounts)
      throw Error('Mixed revisions');
    cache = { view, heartbeat: status.at, active: busy(Date.now()) };
    until = Date.now() + (cache.active ? 5000 : 60000);
    return cache;
  };
  return async () => {
    if (Date.now() < until && busy(Date.now()) === cache.active) return cache;
    if (!loading)
      loading = load()
        .catch((e) => {
          if (cache) return { ...cache, heartbeat: null };
          throw e;
        })
        .finally(() => {
          loading = null;
        });
    return loading;
  };
}
function csv(rows) {
  const fields = [
    'id',
    'accountId',
    'asset',
    'time',
    'label',
    'side',
    'shares',
    'state',
    'reason',
    'cost',
    'payout',
    'profit',
    'settledUtc',
  ];
  return [
    fields.join(','),
    ...rows.map((row) =>
      fields
        .map((k) => {
          const x = String(row[k] ?? '');
          return (
            '"' + (/^\s*[=+@-]/.test(x) && !/^-\d+(\.\d+)?$/.test(x) ? "'" : '') + x.replaceAll('"', '""') + '"'
          );
        })
        .join(','),
    ),
  ].join('\r\n');
}
export function optionsRouter(source, method = firstView, connect = drive) {
  const { run, profiles } = method;
  const router = Router();
  router.use(rateLimit({ limit: 120, windowMs: 60000, standardHeaders: true, legacyHeaders: false }));
  router.use(async (req, res) => {
    res.set('Cache-Control', 'private, no-cache').set('X-Robots-Tag', 'noindex, nofollow, noarchive');
    if (!['GET', 'HEAD'].includes(req.method) || (!source && process.env.OPTIONS_PUBLISH_ENABLED !== 'true'))
      return res.sendStatus(404);
    const [path, id, extra] = req.path.slice(1).split('/');
    if (
      extra !== undefined ||
      (id && path !== 'journal') ||
      !['overview', 'performance', 'events', 'journal', 'journal.csv'].includes(path)
    )
      return res.sendStatus(404);
    const q = req.query;
    const accountId = q.accountId ?? profiles[0].accountId;
    const index = profiles.findIndex((a) => a.accountId === accountId);
    if (
      index < 0 ||
      Object.keys(q).some(
        (k) =>
          !['accountId', 'revision', 'asset', 'status', 'limit', 'cursor', 'version'].includes(k) ||
          typeof q[k] !== 'string',
      ) ||
      (q.asset !== undefined && !['ETH', 'BTC'].includes(q.asset)) ||
      (q.status !== undefined && !['open', 'settled', 'reserved', 'skipped'].includes(q.status)) ||
      !/^(100|[1-9]\d?)$/.test(q.limit ?? '50') ||
      !/^\d{1,8}$/.test(q.cursor ?? '0') ||
      !/^\d+$/.test(q.revision ?? '0') ||
      (q.version !== undefined && q.version !== method.version)
    )
      return res.sendStatus(400);
    try {
      if (!source) {
        const client = connect();
        const files = await method.files(client);
        // The run has not created its files yet.
        if (!files) return res.sendStatus(404);
        source = reader({ download: client.download }, files.head, files.status, method);
      }
      const { view, heartbeat } = await source();
      if (q.revision !== undefined && q.revision !== String(view.revision)) return res.sendStatus(409);
      const v = view.data;
      const now = Date.now(),
        late = method.late(heartbeat, view.utc, now);
      const scoped = (r) =>
        r.accountId === accountId && (!q.asset || r.asset === q.asset) && (!q.status || q.status === r.state);
      let data;
      if (path === 'overview') {
        const { curve, ...summary } = v.results[index] ?? {};
        data = {
          account: v.accounts[index],
          accounts: v.accounts.map((a) => ({ accountId: a.accountId, initial: a.initial })),
          performance: v.results[index] ? summary : null,
          capacity: v.capacity,
          phase: late ? 'delayed' : v.phase,
          health: v.health,
          missed: v.missed,
          firstDay: v.firstDay,
          counts: Object.fromEntries(
            ['reserved', 'open', 'settled', 'skipped'].map((s) => [
              s,
              v.journal.filter((r) => r.accountId === accountId && r.state === s).length,
            ]),
          ),
        };
      } else if (path === 'events')
        data = v.events
          .filter((e) => !q.asset || q.asset === e.asset)
          .map(({ candidates, ...e }) => ({
            ...e,
            candidate: late || v.accounts[index].blocked || v.phase === 'paused' ? null : candidates?.[index],
          }));
      else if (path === 'performance')
        data = { result: v.results[index], capacity: v.capacity, forecast: v.forecast };
      else {
        const rows = v.journal.filter(scoped);
        if (path === 'journal.csv') data = csv(rows);
        else if (id) {
          data = rows.find((r) => r.id === id);
          if (!data) return res.sendStatus(404);
        } else {
          const start = Number(q.cursor ?? 0),
            end = start + Number(q.limit ?? 50);
          data = { rows: rows.slice(start, end), next: end < rows.length ? String(end) : null };
        }
      }
      const isCsv = path === 'journal.csv';
      const body = isCsv
        ? data
        : JSON.stringify({
            schemaVersion: 1,
            runId: run,
            revision: String(view.revision),
            asOfUtc: view.utc,
            stale: late,
            data,
          });
      res
        .type(isCsv ? 'text/csv' : 'application/json')
        .vary('Accept-Encoding')
        .set('ETag', 'W/"' + digest(body) + '"');
      if (req.fresh) return res.status(304).end();
      if (body.length > 1000 && req.acceptsEncodings('gzip'))
        return res.set('Content-Encoding', 'gzip').send(gzipSync(body));
      return res.send(body);
    } catch {
      return res.status(503).json({ error: 'Verified paper snapshot unavailable' });
    }
  });
  return router;
}
