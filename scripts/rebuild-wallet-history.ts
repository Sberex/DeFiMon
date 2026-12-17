import 'dotenv/config';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { defaultFrom, rebuildWalletHistory } from '../server/tx-history/engine.js';
import { defaultTxHistoryNetworks } from '../server/tx-history/chains.js';
import { driveScanStore, fileScanStore } from '../server/tx-history/scan-state.js';
import { WALLET_MONTHS_FOLDER, walletLedgerName, walletMonthsName } from '../src/wallet-months.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { historyStart } from '../src/history-schedule.js';
import { isSnapshotFileFor } from '../src/history-summary.js';
import { DEFAULT_API_ORIGINS, pickApiOrigin } from './api-origin.js';
import type { MerklRewards, NetworkId, Portfolio } from '../src/types.js';
import type { NameCache } from '../server/tx-history/protocols.js';
/** Contract names identified so far (one file for all wallets): in the Drive folder with --publish, else in --cache. */
const CONTRACT_NAMES = 'contract-names.json';
function nameCacheStore(drive: ReturnType<typeof createDriveClient> | null, cache: string | undefined) {
  if (!drive && !cache) return undefined;
  return {
    async read(): Promise<NameCache | null> {
      if (drive) { const f = await drive.find(CONTRACT_NAMES); if (f) return JSON.parse(await drive.download(f.id)) as NameCache; }
      if (cache) { try { return JSON.parse(await readFile(`${cache}/${CONTRACT_NAMES}`, 'utf8')) as NameCache; } catch { /* none yet */ } }
      return null;
    },
    async write(names: NameCache) {
      const text = JSON.stringify(names);
      if (drive) { const f = await drive.find(CONTRACT_NAMES); if (f) await drive.update(f.id, text); else await drive.upload(CONTRACT_NAMES, text); }
      if (cache) { await mkdir(cache, { recursive: true }); await writeFile(`${cache}/${CONTRACT_NAMES}`, text); }
    },
  };
}
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Rebuilds wallet history from transactions (History → Months). For every wallet with the history box checked
 * (analysis/wallet-history.json historySchedule.enabled), or the one given with --wallet, it first runs a fresh full
 * wallet check through the public DeFiMon API (all networks + Merkl rewards, as pressing Check wallet) and starts from
 * it (or from --anchor <file>; if the check fails, from the newest snapshot saved before snapshots were retired), reads
 * every transaction since the 1st of the month three months
 * back, and writes "<wallet>-months.json" and "<wallet>-ledger.json" to the Drive folder "DeFiMon wallet history months"
 * (with --publish) or to --out. Scanned logs are kept as "<wallet>-scan-<network>.json" in the same Drive folder (with
 * --publish) or in --cache, up to each network's finalized block, so the next run scans only newer blocks.
 * Usage: npm run rebuild:wallet-history -- [--wallet 0x…] [--anchor snapshot.json] [--networks ethereum,plasma] [--out dir] [--cache dir] [--publish]
 */
type Anchor = { savedAt: string; portfolio: Portfolio; rewards?: MerklRewards | null };
let apiBase: Promise<URL> | null = null;
/** A full wallet check (all networks) and its Merkl rewards from the public API, the same as Check wallet; null on failure. */
async function freshCheck(address: string): Promise<Anchor | null> {
  try {
    apiBase ??= pickApiOrigin(process.env.WALLET_HISTORY_API_BASE_URL, DEFAULT_API_ORIGINS);
    const base = await apiBase;
    const [p, r] = await Promise.all([
      fetch(new URL(`/api/portfolio/${address}?chain=all`, base), { signal: AbortSignal.timeout(300_000), cache: 'no-store' }),
      fetch(new URL(`/api/rewards/${address}`, base), { signal: AbortSignal.timeout(90_000), cache: 'no-store' }).catch(() => null),
    ]);
    if (!p.ok) return null;
    const portfolio = await p.json() as Portfolio;
    if (portfolio.address?.toLowerCase() !== address || !Array.isArray(portfolio.protocols)) return null;
    const rewards = r?.ok ? await r.json() as MerklRewards : null;
    return { savedAt: portfolio.updatedAt ?? new Date().toISOString(), portfolio, rewards: rewards && rewards.address?.toLowerCase() === address ? rewards : null };
  } catch { return null; }
}
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
async function main() {
  const publish = process.argv.includes('--publish'), out = arg('out'), cache = arg('cache');
  const networks = (arg('networks')?.split(',') ?? defaultTxHistoryNetworks()) as NetworkId[];
  const credentials = driveCredentials(), drive = credentials ? createDriveClient(credentials) : null;
  const months = credentials ? createDriveClient(credentials, fetch, WALLET_MONTHS_FOLDER) : null;
  // Saved preferences: which wallets have the daily rebuild on, and how far back each one reaches ("Add one more month").
  const saved = await readFile('analysis/wallet-history.json', 'utf8').then(text => parseWalletHistory(JSON.parse(text)).wallets).catch(() => []);
  const scheduleOf = (address: string) => saved.find(w => w.address.toLowerCase() === address)?.historySchedule ?? null;
  let wallets: string[];
  if (arg('wallet')) wallets = [arg('wallet')!.toLowerCase()];
  else wallets = saved.filter(w => w.historySchedule?.enabled).map(w => w.address.toLowerCase());
  let failed = 0;
  for (const address of wallets) {
    try {
      let snapshot: Anchor | null, file: string | null = null;
      if (arg('anchor')) { const raw = JSON.parse(await readFile(arg('anchor')!, 'utf8')); snapshot = raw.portfolio ? raw : { savedAt: raw.updatedAt, portfolio: raw }; file = arg('anchor')!; }
      else if ((snapshot = await freshCheck(address))) file = 'fresh wallet check';
      else {
        console.warn(`${address}: the fresh wallet check failed; starting from the newest saved snapshot`);
        if (!drive) throw new Error('Google Drive secrets are not configured, and no --anchor file was given.');
        const files = (await drive.listContaining(address)).filter(f => isSnapshotFileFor(address, f.name)).sort((a, b) => b.name.localeCompare(a.name));
        if (!files[0]) throw new Error('no saved snapshot to start from');
        snapshot = JSON.parse(await drive.download(files[0].id)) as Anchor; file = `google-drive:${files[0].name}`;
      }
      if (!snapshot) throw new Error('no wallet state to start from');
      const anchorTime = Math.floor(Date.parse(snapshot.portfolio.updatedAt ?? snapshot.savedAt) / 1000);
      const from = arg('from') ? Math.floor(Date.parse(arg('from')!) / 1000) : Math.floor(historyStart(anchorTime * 1000, scheduleOf(address)) / 1000);
      console.log(`${address}: rebuilding ${networks.join(', ')} from ${new Date(from * 1000).toISOString().slice(0, 10)} back from ${file}`);
      const started = Date.now();
      const { report, ledger } = await rebuildWalletHistory({ address, portfolio: snapshot.portfolio, rewards: snapshot.rewards ?? null, anchorTime, anchorFile: file, networks, from, cacheDir: cache, nameCache: nameCacheStore(publish ? months : null, cache), scanStore: publish && months ? driveScanStore(months, address, cache ? fileScanStore(cache, address) : undefined) : cache ? fileScanStore(cache, address) : undefined, log: m => console.log(`  ${m}`) });
      const ledgerFile = { version: 1 as const, address, generatedAt: report.generatedAt, rows: ledger };
      for (const m of report.months) console.log(`  ${m.month}: ${m.netValueStart.toFixed(0)} → ${m.netValueEnd.toFixed(0)}, in/out ${m.moneyInOut.toFixed(0)}, market ${m.market.toFixed(0)}, income ${m.income.total.toFixed(0)}, unexplained ${m.unexplained.toFixed(0)}, APR ${m.aprPct ?? '—'}%`);
      console.log(`  ${report.transactions.total} transactions, ${report.transactions.spamRemoved} spam removed, ${report.bridges.pairs} bridge pairs, ${Math.round((Date.now() - started) / 1000)} s`);
      if (out) { await mkdir(out, { recursive: true }); await writeFile(`${out}/${walletMonthsName(address)}`, `${JSON.stringify(report)}\n`); await writeFile(`${out}/${walletLedgerName(address)}`, `${JSON.stringify(ledgerFile)}\n`); }
      if (publish && months) {
        for (const [name, body] of [[walletMonthsName(address), report], [walletLedgerName(address), ledgerFile]] as const) {
          const existing = await months.find(name), text = `${JSON.stringify(body)}\n`;
          if (existing) await months.update(existing.id, text); else await months.upload(name, text);
        }
        console.log(`  saved to Google Drive folder "${WALLET_MONTHS_FOLDER}"`);
      }
    } catch (error) { failed++; console.error(`${address}: history not rebuilt (${error instanceof Error ? error.message : "error"})`); if (process.env.DEBUG) console.error(error); }
  }
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(`Rebuild failed: ${error instanceof Error ? error.message : 'error'}`); process.exitCode = 1; });
