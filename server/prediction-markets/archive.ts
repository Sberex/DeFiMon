import { createDriveClient, driveCredentials } from '../google-drive.js';
import {
  assets,
  day,
  hour,
  iso,
  method,
  missing,
  nextSettlements,
  type Asset,
  type ForecastHistory,
} from '../../src/prediction-markets/shared.js';
import { assembleSnapshot, type EvidenceReader } from './snapshot.js';
import { closeAt, createCollector, type Capture } from './sources.js';
import { evidence, recordForecast, type Observation } from './scoring.js';
import { buildHistory, emptyHistory } from './history.js';
import config from '../../config/config.json' with { type: 'json' };

const folder = 'DeFiMon Prediction Markets';
const prefix = 'noon-ny-v1-' + method;
type Collect = ReturnType<typeof createCollector>;
type Store = Pick<ReturnType<typeof createDriveClient>, 'find' | 'download' | 'upload' | 'update'>;
type Ledger = { version: string; last: string; rows: Observation[] };
type PublicHistory = { version: string; stamp: string; result: Record<Asset, ForecastHistory> };
type Report = { version: string; generated: string; result: Record<string, ReturnType<typeof evidence>> };
export function privateStore() {
  const auth = driveCredentials();
  if (!auth) throw Error('Configure private Google Drive credentials on the single prediction worker.');
  return createDriveClient(
    auth,
    (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(12000) }),
    folder,
  );
}
const key = (asset: Asset, end: number, at: number) =>
  [asset, new Date(end).getUTCDay(), Math.round((end - at) / hour)].join('-');
async function save(store: Store, name: string, value: unknown) {
  const existing = await store.find(name);
  const body = JSON.stringify(value);
  if (existing) {
    await store.update(existing.id, body);
    return existing.id;
  }
  return (await store.upload(name, body)).id;
}
async function load<T>(store: Store, name: string): Promise<T | null> {
  const ref = await store.find(name);
  return ref ? JSON.parse(await store.download(ref.id)) : null;
}

/** Tries again inside the decision minute when a source fails, since the minute cannot be repeated. */
async function capture(
  asset: Asset,
  cutoff: number,
  clock: () => number,
  collect: Collect,
): Promise<Capture | null> {
  let best: Capture | null = null;
  for (let attempt = 0; attempt < 3 && clock() < cutoff + 60000; attempt++) {
    try {
      const c = await collect(asset);
      if (c.at >= cutoff && c.at < cutoff + 60000) {
        best = c;
        if (c.books.size) return c;
      }
    } catch {
      // The next attempt, or a missed row, says it.
    }
  }
  return best;
}
/**
 * One designated writer. A late recovery records missed decisions, never substitutes a later capture.
 * Returns the ID of the reliability report, or null while the first forecast is still to come.
 */
export async function runCutoff(
  store: Store,
  clock = Date.now,
  collect = createCollector(),
  settlement = closeAt,
) {
  const now = clock(),
    today = iso(now).slice(0, 10);
  const decision = Date.parse(today) + 3 * hour;
  if (now < decision) throw Error('Wait until the 03:00 UTC decision.');
  const index = prefix + '-index.json';
  const ledger = (await load<Ledger>(store, index)) ?? { version: prefix, last: '', rows: [] };
  if (ledger.version !== prefix || ledger.last > today) throw Error('Incompatible forecast ledger');
  // A first start after the decision minute begins with tomorrow, not with a day of missing rows.
  const early = prefix + '-' + today + '-forecast.json';
  if (!ledger.last && now >= decision + 60000 && !(await store.find(early))) return null;
  const start = ledger.last ? Date.parse(ledger.last) + day : Date.parse(today);
  for (let t = start; t <= Date.parse(today); t += day) {
    const date = iso(t).slice(0, 10),
      cutoff = t + 3 * hour;
    const name = prefix + '-' + date + '-forecast.json';
    const saved = await load<{ rows: Observation[] }>(store, name);
    if (saved) ledger.rows.push(...saved.rows);
    else {
      const captures = await Promise.all(assets.map((asset) => capture(asset, cutoff, clock, collect)));
      const snapshots = assets.map((asset, i) => {
        const raw = captures[i];
        return raw
          ? assembleSnapshot(raw, raw.at, (end, at) => evidence(ledger.rows, asset, end, at, false))
          : missing(asset, cutoff, 'MISSED_CUTOFF');
      });
      const rows = snapshots.flatMap((s) => s.dates.map((r) => recordForecast(s, r, ledger.rows)));
      await store.upload(
        name,
        JSON.stringify({
          version: prefix,
          decision: iso(cutoff),
          rows,
          snapshots,
          inputs: captures.map((c) => c && { ...c, books: [...c.books] }),
        }),
      );
      ledger.rows.push(...rows);
    }
    ledger.last = date;
  }
  const pending = new Map(
    ledger.rows.filter((r) => !r.known && r.end + 60000 <= clock()).map((r) => [r.asset + '-' + r.end, r]),
  );
  for (const { asset, end } of pending.values()) {
    const name = prefix + '-' + asset + '-' + iso(end).slice(0, 10) + '-close.json';
    let result = await load<{ known: number; close: number }>(store, name);
    if (!result) {
      const price = await settlement(asset, end).catch(() => null);
      if (price === null) continue;
      result = { close: price, known: clock() };
      await store.upload(
        name,
        JSON.stringify({ ...result, asset, end, source: 'Binance ' + asset + '/USDT', openUtc: iso(end - 60000) }),
      );
    }
    for (const r of ledger.rows) if (r.asset === asset && r.end === end) Object.assign(r, result);
  }
  // Daily files remain immutable. Limit the working set to two years.
  ledger.rows = ledger.rows.filter((x) => x.at >= now - 730 * day);
  // Nothing new since the last complete run: leave the files as they are.
  const historyName = prefix + '-history.json';
  const stamp = ledger.last + '/' + ledger.rows.filter((r) => r.known).length;
  if ((await load<PublicHistory>(store, historyName))?.stamp === stamp) {
    const done = await store.find(prefix + '-reliability.json');
    if (done) return done.id;
  }
  await save(store, index, ledger);
  const report: Report = { version: prefix, generated: iso(clock()), result: {} };
  // Precompute the matched groups once on the worker, never bootstrap on an HTTP request.
  for (const a of assets)
    for (let i = 1; i <= 7; i++) {
      const at = decision + i * day;
      for (const slot of nextSettlements(at)) {
        const end = Date.parse(slot.settleUtc);
        report.result[key(a, end, at)] = evidence(ledger.rows, a, end, at);
      }
    }
  const id = await save(store, prefix + '-reliability.json', report);
  // Last, because its stamp says that everything above is saved.
  const history: PublicHistory = { version: prefix, stamp, result: buildHistory(ledger.rows, clock()) };
  await save(store, historyName, history);
  return id;
}

/** The public history, found by its name. Null when Google Drive is not set up on this server. */
export function historyReader(
  store: Pick<ReturnType<typeof createDriveClient>, 'peek' | 'download'> | null = driveCredentials()
    ? privateStore()
    : null,
  clock = Date.now,
) {
  if (!store) return null;
  let last: PublicHistory | null | undefined,
    expires = 0,
    pending: Promise<void> | undefined;
  return async (asset: Asset): Promise<ForecastHistory> => {
    if (clock() >= expires && !pending)
      pending = (async () => {
        try {
          const ref = await store.peek(prefix + '-history.json');
          const value: PublicHistory | null = ref ? JSON.parse(await store.download(ref.id)) : null;
          if (value && (value.version !== prefix || !value.result?.[asset])) throw Error('Invalid history');
          last = value;
          expires = clock() + config.predictionHistory.reuseMinutes * 60000;
        } catch (error) {
          // Keep the last good copy and ask again after a minute.
          expires = clock() + 60000;
          if (last === undefined) throw error;
        }
      })().finally(() => {
        pending = undefined;
      });
    await pending;
    if (last === undefined) throw Error('History unavailable');
    return last?.result[asset] ?? emptyHistory(asset);
  };
}

/** API instances can only read an explicitly configured report. No Drive access in the default mode. */
export function reportReader(id = process.env.PREDICTION_MARKETS_RESULTS_ID): EvidenceReader | undefined {
  if (!id || !/^[\w-]+$/.test(id)) return;
  let cache: Promise<Report> | undefined,
    expires = 0;
  return async (asset) => {
    if (!cache || Date.now() >= expires) {
      expires = Date.now() + 600000;
      cache = privateStore()
        .download(id)
        .then((body) => {
          const report: Report = JSON.parse(body);
          if (report.version !== prefix || !report.result || !Number.isFinite(Date.parse(report.generated)))
            throw Error('Invalid report');
          return report;
        });
    }
    const report = await cache;
    return (end, at) => {
      const available = Date.parse(report.generated) <= at && at - Date.parse(report.generated) < 48 * hour;
      const noon = Date.parse(nextSettlements(at)[0].date);
      const decision = noon + 3 * hour;
      const stats = available ? report.result[key(asset, end, decision)] : undefined;
      if (stats && at >= decision && at < decision + 60000) return stats;
      // A scheduled cohort can inform a separate study, never calibrate an unmatched live lead.
      return {
        calibration: { errors: [], through: null, tested: false },
        reliability: [],
        scheduled: stats?.reliability ?? [],
      };
    };
  };
}
