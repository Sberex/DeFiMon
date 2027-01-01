import type express from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import config from '../config/config.json' with { type: 'json' };
import { appName, arrivalFrom, NOT_SAID, wayName, type Arrival } from '../src/arrival.js';
import { MARKET_OUTLOOK } from '../src/market-report.js';
import type { Portfolio } from '../src/types.js';
import { addDay, emptyDay, featureOf, gmtDay, ownWork, parseUsage, pluginTools, usagePages, type Counts, type UsageDay, type UsageFile } from '../src/usage.js';
import type { CheckSource } from '../src/wallet-history.js';
import { checkSource, testScriptSource } from './chatgpt/check-source.js';
import { createDriveClient, driveCredentials } from './google-drive.js';
import type { SignIn } from './sign-in.js';
/**
 * Counts how DeFiMon is used (docs/website/admin.md): numbers for each day, never an address, a device or a person. They wait in memory and
 * are added to one private file a month in Google Drive, `usage-2027-01.json`, at most once in `admin.usageSaveMinutes` and before the server stops.
 */
export const USAGE_FOLDER = 'DeFiMon usage';
export const usageName = (day: string) => `usage-${day.slice(0, 7)}.json`;
type Drive = Pick<ReturnType<typeof createDriveClient>, 'peek' | 'download' | 'upload' | 'update'>;
export const usageDrive = (): Drive | null => { const credentials = driveCredentials(); return credentials ? createDriveClient(credentials, fetch, USAGE_FOLDER) : null; };
/** One wallet check, as the wallet history store tells it. `first`: the first one of this wallet from this source today. `back`: a person checked it on an earlier day. */
export interface CheckEvent { source: CheckSource; first: boolean; back: boolean }
export type Usage = ReturnType<typeof createUsage>;

export function createUsage(drive: Drive | null = null, now: () => number = Date.now, saveMs = config.admin.usageSaveMinutes * 60_000) {
  let waiting = new Map<string, UsageDay>(), timer: ReturnType<typeof setTimeout> | undefined, saving: Promise<unknown> = Promise.resolve(), problem = false;
  const kept = new Map<string, { until: number; file: UsageFile }>();
  const today = () => { const day = gmtDay(now()); let d = waiting.get(day); if (!d) waiting.set(day, d = emptyDay()); if (drive) { timer ??= setTimeout(() => { timer = undefined; void flush(); }, saveMs); timer.unref?.(); } return d; };
  const plus = (to: Counts, name: string) => { to[name] = (to[name] ?? 0) + 1; };
  const load = async (name: string) => { const found = await drive!.peek(name); return { found, file: found ? parseUsage(JSON.parse(await drive!.download(found.id))) : { version: 1 as const, days: {} } }; };
  /** Adds what waited to the saved months. What could not be saved waits for the next time. */
  function flush(): Promise<void> {
    const run = saving.then(async () => {
      if (timer) { clearTimeout(timer); timer = undefined; } if (!drive || !waiting.size) return;
      const batch = waiting; waiting = new Map(); problem = false;
      for (const name of new Set([...batch.keys()].map(usageName))) {
        const days = [...batch].filter(([day]) => usageName(day) === name);
        try {
          const { found, file } = await load(name); for (const [day, d] of days) file.days[day] = addDay(file.days[day] ?? emptyDay(), d);
          const text = `${JSON.stringify(file)}\n`; if (found) await drive.update(found.id, text); else await drive.upload(name, text);
          kept.set(name, { until: now() + 60_000, file });
        } catch { problem = true; console.warn('Usage counts could not be saved yet.'); for (const [day, d] of days) waiting.set(day, addDay(waiting.get(day) ?? emptyDay(), d)); }
      }
    });
    saving = run.catch(() => undefined); return run;
  }
  /** A wallet is counted once a day under a protocol, for as long as the server runs. */ let met = { day: '', wallets: new Set<string>() };
  return {
    flush,
    check({ source, first, back }: CheckEvent) { const d = today(); if (source !== MARKET_OUTLOOK) plus(d.checks, source); if (first) { plus(d.wallets, source); if (back) plus(d.back, source); } },
    /** Which protocols a person's wallet uses, and which could not be read in full. */
    portfolio(p: Portfolio) {
      const d = today(), day = gmtDay(now()), wallet = p.address.toLowerCase(), place = (r: { name: string; chain?: string }) => `${r.name} · ${r.chain ?? p.chain}`; if (met.day !== day || met.wallets.size > 20_000) met = { day, wallets: new Set() };
      const isNew = !met.wallets.has(wallet); met.wallets.add(wallet);
      for (const r of p.protocols) {
        if (r.status === 'error' || r.status === 'partial') plus(d.gaps, place(r));
        if (isNew && r.positions.some(x => x.assets.some(a => a.supplied > 0 || a.borrowed > 0))) plus(d.found, place(r));
      }
    },
    /** `came`: for a new visit, how it came. */
    opened(page: string, visit: boolean, came: Arrival | null) { const d = today(); plus(d.pages, page); if (visit) { d.visits++; plus(d.from, came ? wayName(came) : NOT_SAID); } },
    /** `status` 0: the person left before the answer came. */
    answered(feature: string, status: number, ms: number) {
      const d = today(); if (!status) { plus(d.left, feature); return; } if (status === 429) { plus(d.busy, feature); return; } if (status >= 500) { plus(d.failed, feature); return; } if (status >= 400) return;
      plus(d.used, feature); const seconds = Math.round(ms / 100) / 10, [n, all, slowest] = d.time[feature] ?? [0, 0, 0]; d.time[feature] = [n + 1, Math.round((all + seconds) * 10) / 10, Math.max(slowest, seconds)];
    },
    /** The last `days` days, oldest first, with what was not saved yet. A month that can't be read throws: a gap must not look like a day without visitors. */
    async read(days: number): Promise<{ days: { day: string; counts: UsageDay | null }[]; saved: boolean }> {
      const list = Array.from({ length: days }, (_, i) => gmtDay(now() - (days - 1 - i) * 86_400_000)), months = [...new Set(list.map(usageName))], files = new Map<string, UsageFile>();
      await saving;
      if (drive) await Promise.all(months.map(async name => { const have = kept.get(name); if (have && have.until > now()) { files.set(name, have.file); return; } const { file } = await load(name); files.set(name, file); kept.set(name, { until: now() + (name === usageName(list.at(-1)!) ? 60_000 : 3_600_000), file }); }));
      return { saved: !!drive && !problem, days: list.map(day => { const saved = files.get(usageName(day))?.days[day], more = waiting.get(day); return { day, counts: saved || more ? addDay(addDay(emptyDay(), saved ?? emptyDay()), more ?? emptyDay()) : null }; }) };
    },
  };
}

/** What a page of the website said about its visitor's way here. The app is taken from the browser's own name, never from the page. */
export const arrivalOf = (req: express.Request, said: Record<string, unknown>): Arrival | null => arrivalFrom({ ...said, app: appName(req.get('User-Agent')), tool: undefined }, name => Object.hasOwn(usagePages, name));
/** Requests that only tell something, and are never answered with more than "received". */
export const tellingLimit = () => rateLimit({ windowMs: 60_000, limit: config.admin.pagesPerMinute, standardHeaders: false, legacyHeaders: false, keyGenerator: req => ipKeyGenerator(req.get('CF-Connecting-IP') ?? req.ip ?? 'unknown'), handler: (_req, res) => { res.sendStatus(204); } });
/** Our own tests, jobs and alert monitor. */
export const isOurWork = (req: express.Request, signIn: SignIn) => !!testScriptSource(req.headers) || signIn.isJob(req) || req.query.initiator === 'monitor';
/** Watches what the website and the plugins ask for. Stands before every route, and never holds up or changes an answer. */
export function countUsage(app: express.Express, usage: Usage, signIn: SignIn) {
  const ours = (req: express.Request) => isOurWork(req, signIn);
  app.use(['/api', '/mcp'], (req, res, next) => {
    const began = performance.now(), path = req.originalUrl.split('?')[0]!, plugin = path.startsWith('/mcp');
    res.once('close', () => {
      const name = plugin ? req.body?.method === 'tools/call' && typeof req.body.params?.name === 'string' && Object.hasOwn(pluginTools, req.body.params.name) ? pluginTools[req.body.params.name]! : null : featureOf(req.method, path);
      if (!name || ours(req) || (plugin && ownWork.has(checkSource(req.headers, req.body)))) return;
      usage.answered(name, res.writableFinished ? res.statusCode : 0, performance.now() - began);
    });
    next();
  });
  // Sent by the public website each time a page is opened (src/count-page.ts). Nothing about the person is in it, and nothing is kept in the browser.
  app.post('/api/page-opened/:page', tellingLimit(), (req, res) => {
    const page = String(req.params.page); res.setHeader('Cache-Control', 'no-store'); res.sendStatus(204);
    if (Object.hasOwn(usagePages, page) && req.get('Origin') && !ours(req)) usage.opened(page, req.query.visit === '1', arrivalOf(req, { site: req.query.from, ...Object.fromEntries(new URLSearchParams(typeof req.query.came === 'string' ? req.query.came : '')) }));
  });
}
