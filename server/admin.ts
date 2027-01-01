import express from 'express';
import { rateLimit } from 'express-rate-limit';
import config from '../config/config.json' with { type: 'json' };
import type { AdminJob, AdminService, AdminUsage, AdminWallet, AdminWallets } from '../src/admin.js';
import type { SavedWallet } from '../src/wallet-history.js';
import { presentRules } from '../src/alert-rules.js';
import { MARKET_OUTLOOK } from '../src/market-report.js';
import type { DataFiles } from './data-files.js';
import { privateWalletsFromEnv } from './cookbook-store.js';
import { nodeInUse } from './nodes.js';
import { SettingsError, type SettingsFile } from './settings-file.js';
import { sendSignInError } from './sign-in.js';
import { parseTelegramState } from './telegram-alerts.js';
import type { Usage } from './usage.js';
import type { Gate, WalletAccess } from './wallet-access.js';
import type { WalletHistoryStore } from './wallet-history-store.js';
import type { WalletMonthsStore } from './wallet-months-store.js';
import { shownUnsupportedProtocols } from '../src/unsupported-protocols.js';
/**
 * The private service behind app.sberex.com/admin (docs/website/admin.md). One guard stands in front of every route: only the signed-in
 * owner of a wallet in PRIVATE_WALLETS passes (`checkAdmin` in server/wallet-access.ts). The key of our own jobs opens nothing here.
 */
export const USAGE_DAYS = 180;
/** Our automatic jobs on GitHub. `hours`: a job whose last run is older than this is late. Null: it runs only when something starts it. */
export const JOBS: readonly { file: string; name: string; about: string; hours: number | null }[] = [
  { file: 'pages.yml', name: 'Publish the website', about: 'After every change, with all tests', hours: null },
  { file: 'market-liquidity-monitor.yml', name: 'Telegram alerts', about: 'Every 5 minutes', hours: 1 },
  { file: 'wallet-history-rebuild.yml', name: 'Rebuild History', about: 'Every day, with three checks', hours: 26 },
  { file: 'market-archive.yml', name: 'Market archive', about: 'Every day', hours: 26 },
  { file: 'prediction-history.yml', name: 'Price forecasts', about: 'Every day', hours: 26 },
  { file: 'merkl-coverage.yml', name: 'Check Merkl rewards', about: 'Every day', hours: 30 },
  { file: 'pool-catalog.yml', name: 'List of liquidity pools', about: 'Every day', hours: 30 },
  { file: 'uniswap-v2-pools.yml', name: 'List of Uniswap v2 pools', about: 'Every day', hours: 30 },
  { file: 'morpho-vaults.yml', name: 'List of Morpho vaults', about: 'Every day', hours: 30 },
  { file: 'risk-rates.yml', name: 'Chances behind possible losses', about: 'Every month', hours: 32 * 24 },
];
export type JobsReader = () => Promise<AdminJob[]>;
export function githubJobs({ token = () => process.env.COOKBOOK_GITHUB_TOKEN, fetcher = fetch, now = Date.now, repository = 'Sberex/DeFiMon' }: { token?: () => string | undefined; fetcher?: typeof fetch; now?: () => number; repository?: string } = {}): JobsReader {
  let kept: { until: number; jobs: Promise<AdminJob[]> } | null = null;
  async function read(job: typeof JOBS[number]): Promise<AdminJob> {
    const url = `https://github.com/${repository}/actions/workflows/${job.file}`, common = { name: job.name, about: job.about, url };
    const ask = (key?: string) => fetcher(`https://api.github.com/repos/${repository}/actions/workflows/${job.file}/runs?per_page=1&exclude_pull_requests=true`, { headers: { Accept: 'application/vnd.github+json', ...(key ? { Authorization: `Bearer ${key}` } : {}) }, signal: AbortSignal.timeout(10_000) });
    try {
      // The repository is public, so the question works without a key too. The key may have no right to read jobs.
      const key = token(); let r = await ask(key); if (!r.ok && key) r = await ask(); if (!r.ok) throw new Error();
      const run = (await r.json() as { workflow_runs: { status: string; conclusion: string | null; run_started_at: string; html_url: string }[] }).workflow_runs[0]; if (!run) return { ...common, state: 'unknown', at: null };
      const late = job.hours !== null && now() - Date.parse(run.run_started_at) > job.hours * 3_600_000;
      return { ...common, url: run.html_url, at: run.run_started_at, state: late ? 'late' : run.status !== 'completed' ? 'running' : ['success', 'skipped', 'neutral', 'cancelled'].includes(run.conclusion ?? '') ? 'ok' : 'failed' };
    } catch { return { ...common, state: 'unknown', at: null }; }
  }
  return () => { if (!kept || kept.until <= now()) kept = { until: now() + config.admin.jobsCacheMinutes * 60_000, jobs: Promise.all(JOBS.map(read)) }; return kept.jobs; };
}

const alertsOn = (w: SavedWallet) => !!(w.limitAlerts?.enabled || w.loanAlerts?.enabled || w.roomAlerts?.some(a => a.enabled) || w.alerts?.some(a => { const r = presentRules(a.rules); return a.rules.rysk?.enabled || r.forcedSale || r.costsBelowPercent !== null || r.freeMoney || r.borrowMore; }));
/** When its owner was last signed in, as far as it is known: a sign-in, the report of /marketoutlook, or a choice only the owner can make. Our own test wallets sign in too, and don't count. */
function ownerSeen(w: SavedWallet, choice?: WalletAccess): { signedInAt?: string; closed?: true } {
  if (w.checkedFrom && Object.keys(w.checkedFrom).every(s => s.endsWith('-test-script'))) return {};
  const signedInAt = [w.signedInAt, w.checkedFrom?.[MARKET_OUTLOOK], choice?.updatedAt].filter(at => at !== undefined).sort().at(-1); return { ...(signedInAt ? { signedInAt } : {}), ...(choice?.visibleTo === 'owner' ? { closed: true } : {}) };
}
export const adminWallet = (w: SavedWallet, choice?: WalletAccess): AdminWallet => ({ address: w.address, lastCheckedAt: w.lastCheckedAt, ...(w.firstSeen ? { firstSeen: w.firstSeen } : {}), ...(w.checkedFrom ? { checkedFrom: w.checkedFrom } : {}), ...(w.ways ? { ways: w.ways } : {}), ...(w.historySchedule?.enabled ? { history: true as const } : {}), ...(alertsOn(w) ? { alerts: true as const } : {}), ...ownerSeen(w, choice) });

export interface AdminParts { gate: Gate; history?: WalletHistoryStore; usage: Usage; files: DataFiles | null; settings: SettingsFile; jobs: JobsReader; /** Has the list of protocols DeFiMon does not support. */ months?: WalletMonthsStore | null; now?: () => number }
export function adminRouter({ gate, history, usage, files, settings, jobs, months, now = Date.now }: AdminParts): express.Router {
  const router = express.Router(), startedAt = new Date(now() - process.uptime() * 1000).toISOString();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); res.setHeader('X-Robots-Tag', 'noindex'); next(); });
  router.use((req, res, next) => { gate.checkAdmin(req).then(() => next(), error => { sendSignInError(res, error); }); });
  // After the guard, so that strangers can't use up the owner's requests.
  router.use(rateLimit({ windowMs: 60_000, limit: config.admin.requestsPerMinute, standardHeaders: true, legacyHeaders: false, keyGenerator: () => 'admin', message: { error: 'Too many requests. Wait a minute and try again.' } }));
  const failed = (res: express.Response, what: string) => { res.status(503).json({ error: `${what} could not be read right now. Try again in a few minutes.` }); };
  /** Whether this wallet opens the page. */
  router.get('/open', (_req, res) => { res.json({ open: true }); });
  router.get('/usage', async (_req, res) => { try { res.json({ at: new Date(now()).toISOString(), ...await usage.read(USAGE_DAYS) } satisfies AdminUsage); } catch { failed(res, 'The counts'); } });
  router.get('/wallets', async (_req, res) => {
    try {
      if (!history?.readAll) throw new Error(); const [{ wallets, persistence }, choices] = await Promise.all([history.readAll(), months?.allAccess?.().catch(() => null)]);
      res.json({ at: new Date(now()).toISOString(), wallets: wallets.map(w => adminWallet(w, choices?.get(w.address.toLowerCase()))), choicesRead: !!choices, storage: persistence } satisfies AdminWallets);
    } catch { failed(res, 'The saved wallets'); }
  });
  router.get('/protocols', async (_req, res) => {
    try {
      if (!months?.unsupportedProtocols) throw new Error(); const file = await months.unsupportedProtocols();
      if (file) res.json(shownUnsupportedProtocols(file, privateWalletsFromEnv())); else res.status(404).json({ error: 'The list has not been made yet. It is written after the daily rebuild of History.' });
    } catch { failed(res, 'The list of protocols'); }
  });
  async function alerts(): Promise<AdminService['alerts']> {
    if (!files) return null;
    try {
      const [state, sent] = await Promise.all([files.read('analysis/position-alert-state.json'), files.read('analysis/telegram-deliveries.json')]), since = now() - 30 * 86_400_000;
      const last = (state?.data as { lastRunAt?: unknown } | null)?.lastRunAt, recent = sent ? parseTelegramState(sent.data).deliveries.filter(d => Date.parse(d.lastAttemptAt) >= since) : [], done = recent.filter(d => d.status === 'sent');
      return { lastRunAt: typeof last === 'string' ? last : null, sent: done.length, failed: recent.filter(d => d.status === 'failed').length, lastSentAt: done.map(d => d.sentAt!).sort().at(-1) ?? null };
    } catch { return null; }
  }
  router.get('/service', async (_req, res) => {
    const [told, list] = await Promise.all([alerts(), jobs()]);
    res.json({ at: new Date(now()).toISOString(), startedAt, version: process.env.RENDER_GIT_COMMIT?.slice(0, 7) ?? null, memoryMb: Math.round(process.memoryUsage.rss() / 1_048_576), nodes: nodeInUse(process.env.ETHEREUM_RPC_URL), storage: !!files, canSaveSettings: !!process.env.COOKBOOK_GITHUB_TOKEN, alerts: told, jobs: list } satisfies AdminService);
  });
  const refused = (res: express.Response, error: unknown) => { if (error instanceof SettingsError) res.status(error.status).json({ error: error.message }); else failed(res, 'The settings'); };
  router.get('/settings', async (_req, res) => { try { res.json(await settings.read()); } catch (error) { refused(res, error); } });
  let saving = false;
  router.post('/settings', express.json({ limit: '32kb' }), async (req, res) => {
    if (saving) { res.status(409).json({ error: 'Settings are being saved right now. Try again in a moment.' }); return; }
    saving = true; try { res.json(await settings.save(req.body?.version, req.body?.changes)); } catch (error) { refused(res, error); } finally { saving = false; }
  });
  router.use((_req, res) => { res.status(404).json({ error: 'Endpoint not found' }); });
  return router;
}
