import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { driveCredentials, createDriveClient } from '../google-drive.js';
import { dayOf, lastWindow, planned, shift } from './day.js';
import { FORMAT, kinds, settings, type FileDay, type Kind, type Collector, type Loan } from './types.js';
import { check, partOf } from './checks.js';
export type Drive = Pick<
  ReturnType<typeof createDriveClient>,
  'uploadBytes' | 'replaceBytes' | 'downloadBytes' | 'listDetailed' | 'confirmBytes'
>;
type Entry = Awaited<ReturnType<Drive['listDetailed']>>[number];
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const nameOf = (kind: Kind, day: string) => kind + '-' + day + '.jsonl.gz';
export function privateDrive() {
  const credentials = driveCredentials();
  if (!credentials) throw Error('Drive settings missing');
  return createDriveClient(credentials, fetch, 'DeFiMon market archive');
}
export async function openArchive(drive: Drive = privateDrive()) {
  const entries = new Map<string, Entry>();
  // Drive's name contains operator matches prefixes only. Filter suffixes locally.
  for (const e of await drive.listDetailed('')) {
    if (!/^(options|loans|rewards|yields)-\d{4}-\d{2}-\d{2}\.jsonl\.gz$/.test(e.name)) continue;
    if (!e.appProperties || e.name !== nameOf(e.appProperties.kind as Kind, e.appProperties.day))
      throw Error('Bad archive metadata');
    planned(e.appProperties.day);
    if (entries.has(e.name)) throw Error('Duplicate day');
    entries.set(e.name, e);
  }
  function list(kind: Kind) {
    return [...entries.values()]
      .filter((e) => e.appProperties?.kind === kind)
      .map((e) => ({
        day: e.appProperties!.day,
        state: e.appProperties!.state,
        rows: Number(e.appProperties!.rows),
        bytes: Number(e.size),
        saved: Number(e.appProperties!.saved),
        missing: Number(e.appProperties!.missing),
      }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }
  async function read(kind: Kind, day: string): Promise<FileDay | null> {
    const e = entries.get(nameOf(kind, day));
    if (!e) return null;
    const bytes = await drive.downloadBytes(e.id);
    if (digest(bytes) !== e.appProperties?.sha256) throw Error('Archive checksum mismatch');
    const [header, ...rows] = gunzipSync(bytes)
      .toString()
      .trimEnd()
      .split('\n')
      .map((l) => JSON.parse(l));
    if (header.format !== FORMAT) throw Error('Unsupported archive format');
    if (
      header.t !== 'header' ||
      header.day !== day ||
      header.kind !== kind ||
      header.planned !== planned(day) ||
      rows.length !== Number(e.appProperties.rows)
    )
      throw Error('Archive metadata mismatch');
    return { header, rows };
  }
  async function write(file: FileDay) {
    const { header, rows } = file,
      { kind, day, parts } = header,
      name = nameOf(kind, day);
    const bytes = gzipSync([header, ...rows].map((r) => JSON.stringify(r)).join('\n') + '\n');
    const missing = Object.values(parts).filter((p) => p.state === 'missing').length;
    const props = {
      kind,
      day,
      rows: String(rows.length),
      sha256: digest(bytes),
      state: missing ? 'partial' : Object.values(parts).some((p) => p.filled) ? 'filled' : 'complete',
      saved: String(Object.keys(parts).length - missing),
      missing: String(missing),
    };
    let id = entries.get(name)?.id;
    for (let i = 0; i < 2; i++) {
      try {
        const pending = { ...props, state: 'partial' };
        if (id) await drive.replaceBytes(id, bytes, pending);
        else id = (await drive.uploadBytes(name, bytes, pending)).id;
        entries.set(name, { id, name, appProperties: pending, size: String(bytes.length) });
        await read(kind, day);
        if (props.state !== 'partial') {
          // Finalize metadata only after verifying the uploaded bytes.
          await drive.confirmBytes(id, props);
          entries.set(name, { id, name, appProperties: props, size: String(bytes.length) });
        }
        return;
      } catch (e) {
        if (i) throw e;
        // If the create response was lost, recover the file before retrying.
        if (!id) {
          const latest = (await drive.listDetailed(name)).filter((e) => e.name === name);
          if (latest.length > 1 || latest.some((e) => e.appProperties?.sha256 !== props.sha256)) throw Error('Archive conflict');
          id = latest[0]?.id;
        }
      }
    }
  }
  async function save(kind: Kind, day: string, parts: string[], collect: Collector, now = () => Math.floor(Date.now() / 1000)) {
    const days = list(kind);
    if (days.some((d) => d.day === day && ['complete', 'filled'].includes(d.state))) return;
    const file: FileDay = (await read(kind, day)) ?? {
      header: { t: 'header', format: FORMAT, day, kind, planned: planned(day), parts: {} },
      rows: [],
    };
    const prior = days.filter((d) => d.day < day).reverse();
    const history = new Map<string, Promise<FileDay | null>>();
    function previous(d: string) {
      if (!history.has(d)) history.set(d, read(kind, d));
      return history.get(d)!;
    }
    const known = kind === 'loans' && prior.length ? Object.keys((await previous(prior[0].day))?.header.parts ?? {}) : [];
    const missing = [...new Set([...parts, ...known, ...Object.keys(file.header.parts)])].filter(
      (k) => file.header.parts[k]?.state !== 'saved',
    );
    let gaps = 0;
    const tasks = missing.map((part) => async () => {
      const tries = (file.header.parts[part]?.tries ?? 0) + 1;
      try {
        let old: FileDay | null = null;
        for (const d of prior) {
          old = await previous(d.day);
          if (old?.header.parts[part]?.state === 'saved') break;
        }
        const prev = old?.rows.filter((r) => partOf(r) === part) ?? [];
        // During repairs, include markets found after the gap, without using their later values.
        const latest =
          kind === 'loans'
            ? days
                .slice()
                .reverse()
                .find((d) => d.day > day)
            : undefined;
        const newer = latest
          ? ((await previous(latest.day))?.rows
              .filter((r) => r.t === 'loan' && partOf(r) === part && !prev.some((p) => p.t === 'loan' && p.id === r.id))
              .map((r) => ({ ...r, flags: ['unlisted'] })) ?? [])
          : [];
        const batch = await collect(kind, part, day, [...prev, ...newer]);
        // A market of a later day that did not exist yet leaves no row.
        const later = new Set(newer.map((r) => (r as Loan).id));
        const rows = batch.rows.filter((r) => r.t !== 'loan' || !later.has(r.id) || r.supplied || r.debt || r.deposit);
        if (rows.some((r) => partOf(r) !== part)) throw Error('Part mismatch');
        const time = batch.time ?? now(),
          filled = day < dayOf(now() * 1000);
        const lastTry = filled ? tries >= settings.acceptShortAfterTries : lastWindow(now() * 1000);
        const result = check(rows, prev, planned(day), lastTry);
        gaps += result.gaps;
        file.rows.push(...rows);
        file.header.parts[part] = {
          state: 'saved',
          time,
          tries,
          block: batch.block,
          rows: rows.length,
          ...(result.short ? { short: true } : {}),
          ...(filled ? { filled: true } : {}),
          ...(now() > planned(day) + settings.lateAfterMinutes * 60 ? { late: true } : {}),
        };
      } catch {
        file.header.parts[part] = { state: 'missing', tries, reason: 'Source or coverage check failed' };
      }
    });
    await Promise.all(
      Array.from({ length: 8 }, async () => {
        while (tasks.length) await tasks.shift()!();
      }),
    );
    await write(file);
    const all = Object.values(file.header.parts),
      gone = Object.keys(file.header.parts).filter((k) => file.header.parts[k].state === 'missing'),
      n = gone.length;
    console.log(
      kind,
      'rows',
      file.rows.length,
      'saved',
      Object.keys(file.header.parts).length - n,
      'missing',
      n,
      'short',
      all.filter((p) => p.short).length,
      'mark gaps',
      gaps,
      // Names of networks and lenders only: the log is public.
      ...gone.sort(),
    );
    return n;
  }
  function days(kind: Kind, end = dayOf()) {
    const records = list(kind),
      map = new Map(records.map((d) => [d.day, d]));
    const result = [];
    const first = kinds
      .flatMap((k) =>
        list(k)
          .filter((r) => r.state !== 'filled')
          .map((r) => r.day),
      )
      .sort()[0];
    const start = [first, records[0]?.day].filter(Boolean).sort()[0];
    for (let day = start; day && day <= end; day = shift(day, 1))
      result.push(map.get(day) ?? { day, state: 'missing', rows: 0, bytes: 0, saved: 0, missing: 1 });
    return result;
  }
  return { list, read, save, days };
}
export type Archive = Awaited<ReturnType<typeof openArchive>>;
