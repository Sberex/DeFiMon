import 'dotenv/config';
import { rememberWallets } from './remember-wallets.js';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { rebuildWalletHistory } from '../server/tx-history/engine.js';
import { defaultTxHistoryNetworks } from '../server/tx-history/chains.js';
import { drivePriceStore } from '../server/tx-history/price-cache.js';
import { driveScanStore, fileScanStore } from '../server/tx-history/scan-state.js';
import { WALLET_MONTHS_FOLDER, walletLedgerName, walletMonthsName, walletProgressName, type RebuildProgress } from '../src/wallet-months.js';
import { createProgressTracker } from '../server/tx-history/progress.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { historyStart } from '../src/history-schedule.js';
import { dailyDeadline, needsRebuild, publishHistory, savedAnswers, savedReport, valuationTime } from './history-publication.js';
import { freshCheck, type Anchor } from './history-check.js';
import { checkLimits } from './limit-check.js';
import { dataFilesFromEnv } from '../server/data-files.js';
import { checksLine, publicText } from './public-log.js';
import type { NetworkId } from '../src/types.js';
import { questionsName } from '../src/address-questions.js';
import type { TagCache } from '../server/exchange-tags.js';
import type { NameCache } from '../server/tx-history/protocols.js';
/** Contract names identified so far (one file for all wallets): in the Drive folder with --publish, else in --cache. */
const CONTRACT_NAMES = 'contract-names.json';
/** Public name tags of addresses looked up so far: in the Drive folder with --publish, and never in the job's own cache then. */
const ADDRESS_TAGS = 'address-tags.json';
/** Live progress for History's tracker: written to the Drive folder at most every 15 s (and at the end), in order. */
function progressWriter(drive: ReturnType<typeof createDriveClient> | null, address: string) {
  let last = 0, chain = Promise.resolve(), id: string | null | undefined;
  const write = (p: RebuildProgress) => { chain = chain.then(async () => {
    if (!drive) return;
    const text = JSON.stringify(p);
    if (id === undefined) id = (await drive.find(walletProgressName(address)))?.id ?? null;
    if (id) await drive.update(id, text); else id = (await drive.upload(walletProgressName(address), text) as { id?: string } | undefined)?.id ?? null;
  }).catch(() => { /* the tracker is best effort; the rebuild goes on */ }); return chain; };
  return { maybe(p: RebuildProgress) { if (Date.now() - last >= 15_000) { last = Date.now(); void write(p); } }, now: write };
}
function jsonStore<T>(name: string, drive: ReturnType<typeof createDriveClient> | null, cache: string | undefined) {
  if (!drive && !cache) return undefined;
  return {
    async read(): Promise<T | null> {
      if (drive) { const f = await drive.find(name); if (f) return JSON.parse(await drive.download(f.id)) as T; }
      if (cache) { try { return JSON.parse(await readFile(`${cache}/${name}`, 'utf8')) as T; } catch { /* none yet */ } }
      return null;
    },
    async write(value: T) {
      const text = JSON.stringify(value);
      if (drive) { const f = await drive.find(name); if (f) await drive.update(f.id, text); else await drive.upload(name, text); }
      if (cache) { await mkdir(cache, { recursive: true }); await writeFile(`${cache}/${name}`, text); }
    },
  };
}
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Rebuilds wallet history from transactions (History → Months). For every wallet with its history on
 * (analysis/wallet-history.json historySchedule.enabled), or the one given with --wallet, it first runs a fresh full
 * wallet check through the public DeFiMon API (all networks + Merkl rewards, as pressing Check wallet) and starts from
 * it (or from --anchor <file> for local analysis only), reads
 * every transaction since the history start (src/history-schedule.ts historyStart: the 1st of the previous month or the earlier month added),
 * and writes "<wallet>-months.json" and "<wallet>-ledger.json" to the Drive folder "DeFiMon wallet history months"
 * (with --publish) or to --out. Scanned logs are kept as "<wallet>-scan-<network>.json" in the same Drive folder (with
 * --publish) or in --cache, up to each network's finalized block, so the next run scans only newer blocks.
 * Usage: npm run rebuild:wallet-history -- [--wallet 0x…] [--anchor snapshot.json] [--networks ethereum,plasma] [--out dir] [--cache dir] [--publish]
 */
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
async function main() {
  const publish = process.argv.includes('--publish'), out = arg('out'), cache = arg('cache');
  const networks = (arg('networks')?.split(',') ?? defaultTxHistoryNetworks()) as NetworkId[];
  const credentials = driveCredentials();
  if (publish && !credentials) throw new Error('Publishing History requires Google Drive credentials');
  if (publish && arg('anchor')) throw new Error('--anchor is for local analysis only');
  const dueOnly = process.argv.includes('--due-only');
  const deadline = dailyDeadline(Date.now());
  const months = credentials ? createDriveClient(credentials, fetch, WALLET_MONTHS_FOLDER) : null;
  // Saved preferences: which wallets have the daily rebuild on, and how far back each one reaches ("Add one more month").
  const saved = await readFile('analysis/wallet-history.json', 'utf8').then(text => parseWalletHistory(JSON.parse(text)).wallets).catch(error => {
    if (publish || !arg('wallet')) throw error;
    return [];
  });
  const scheduleOf = (address: string) => saved.find(w => w.address.toLowerCase() === address)?.historySchedule ?? null;
  let wallets: string[];
  if (arg('wallet')) wallets = [arg('wallet')!.toLowerCase()];
  else wallets = saved.filter(w => w.historySchedule?.enabled).map(w => w.address.toLowerCase());
  let failed = 0;
  for (const [index, address] of wallets.entries()) {
    const name = publish ? `Wallet ${index + 1} of ${wallets.length}` : address, say = (text: string) => console.log(publish ? publicText(text, address, name) : text);
    let heartbeat: ReturnType<typeof setInterval> | undefined;
    let onFail: ((message: string) => Promise<unknown>) | null = null;
    try {
      const previous = publish && months ? await savedReport(months, address) : null;
      const start = historyStart(Date.now(), scheduleOf(address));
      if (dueOnly && !needsRebuild(previous?.report, deadline, start)) {
        say(`${address}: already refreshed for this daily run`);
        continue;
      }
      if (dueOnly) say(`${address}: missing fresh History since ${new Date(deadline).toISOString()} or earlier months requested`);
      const writer = progressWriter(publish ? months : null, address);
      const tracker = createProgressTracker(address, ['hyperliquid', ...networks], Math.floor(start / 1000));
      onFail = message => { tracker.finish(false, message); return writer.now(tracker.snapshot()); };
      // Price downloads and archive reads may not emit any new progress counts for a long time.
      let checkingWallet = true;
      const currentProgress = () => checkingWallet ? { ...tracker.snapshot(), step: 'Checking Wallet overview' } : tracker.snapshot();
      await writer.now(currentProgress());
      if (publish) heartbeat = setInterval(() => {
        const progress = currentProgress();
        if (progress.status === 'running') writer.maybe(progress);
      }, 60_000);
      let snapshot: Anchor | null;
      const file = arg('anchor') ?? 'fresh wallet check';
      if (arg('anchor')) {
        const raw = JSON.parse(await readFile(file, 'utf8'));
        snapshot = raw.portfolio ? raw : { savedAt: raw.updatedAt, portfolio: raw };
      } else {
        const minimum = Math.max(previous ? valuationTime(previous.report) : -Infinity, dueOnly ? deadline : -Infinity);
        snapshot = await freshCheck(address, fetch, undefined, undefined, minimum);
      }
      if (!snapshot) {
        await onFail('No fresh Wallet overview valuation after retries. Any previous report is unchanged.');
        onFail = null;
        throw new Error('No fresh wallet valuation after retries');
      }
      if (snapshot.portfolio.address.toLowerCase() !== address) throw new Error('Snapshot belongs to a different wallet');
      snapshot.portfolio.updatedAt ??= snapshot.savedAt;
      const anchorTime = Math.floor(Date.parse(snapshot.portfolio.updatedAt ?? snapshot.savedAt) / 1000);
      const from = arg('from') ? Math.floor(Date.parse(arg('from')!) / 1000) : Math.floor(historyStart(anchorTime * 1000, scheduleOf(address)) / 1000);
      say(`${address}: rebuilding ${networks.join(', ')} from ${new Date(from * 1000).toISOString().slice(0, 10)} back from ${file}`);
      const started = Date.now();
      checkingWallet = false;
      const { report, ledger, questions } = await rebuildWalletHistory({ address, portfolio: snapshot.portfolio, rewards: snapshot.rewards ?? null, anchorTime, anchorFile: file, networks, from, cacheDir: cache,
        exchangeSaved: previous?.report.exchange, exchangePartsSaved: previous?.report.exchangeParts, exchangesSaved: previous?.report.exchanges, tradingSaved: previous?.report.trading, networksSaved: previous?.report.networks,
        priceStore: publish && months ? drivePriceStore(months) : undefined,
        ...(publish && months ? { answers: () => savedAnswers(months, address) } : {}), tagStore: jsonStore<TagCache>(ADDRESS_TAGS, publish ? months : null, publish ? undefined : cache),
        nameCache: jsonStore<NameCache>(CONTRACT_NAMES, publish ? months : null, cache), scanStore: publish && months ? driveScanStore(months, address, cache ? fileScanStore(cache, address) : undefined) : cache ? fileScanStore(cache, address) : undefined, progress: e => { tracker.event(e); writer.maybe(tracker.snapshot()); }, log: m => say(`  ${m}`) });
      if (!publish) console.log('Wallet overview reconciliation', report.closing);
      const ledgerFile = { version: 1 as const, address, generatedAt: report.generatedAt, rows: ledger };
      if (!publish) for (const m of report.months) console.log(`  ${m.month}: ${m.netValueStart.toFixed(0)} → ${m.netValueEnd.toFixed(0)}, in/out ${m.moneyInOut.toFixed(0)}, market ${m.market.toFixed(0)}, income ${m.income.total.toFixed(0)}, unexplained ${m.unexplained.toFixed(0)}, APR ${m.aprPct ?? '—'}%`);
      say(publish ? `  ${report.months.length} months rebuilt in ${Math.round((Date.now() - started) / 1000)} s` : `  ${report.transactions.total} transactions, ${report.transactions.spamRemoved} spam removed, ${report.bridges.pairs} bridge pairs, ${Math.round((Date.now() - started) / 1000)} s`);
      if (out) { await mkdir(out, { recursive: true }); await writeFile(`${out}/${walletMonthsName(address)}`, `${JSON.stringify(report)}\n`); await writeFile(`${out}/${walletLedgerName(address)}`, `${JSON.stringify(ledgerFile)}\n`); await writeFile(`${out}/${questionsName(address)}`, `${JSON.stringify(questions)}\n`); }
      if (publish && months) {
        await publishHistory(months, report, ledgerFile, questions);
        console.log(`  ${checksLine(report)}`);
        console.log(`  saved to Google Drive folder "${WALLET_MONTHS_FOLDER}"`);
        tracker.finish(true); await writer.now(tracker.snapshot());
        // The person asked to be told when a limit is crossed. A fault here never undoes the saved History.
        const alert = saved.find(w => w.address.toLowerCase() === address)?.limitAlerts, files = alert?.enabled ? dataFilesFromEnv() : null;
        if (alert && files && report.closing) await checkLimits(files, { address, since: alert.updatedAt }, snapshot.portfolio, report.closing.overviewUsd).then(() => console.log('  limits checked'), () => console.log('  limits could not be checked'));
      }
    } catch (error) { failed++; console.error(publicText(`${address}: history not rebuilt (${error instanceof Error ? error.message : 'error'})`, address, name)); await onFail?.('The rebuild stopped with an error; the previous history stays on the page.'); if (process.env.DEBUG) console.error(error); }
    finally { clearInterval(heartbeat); }
  }
  // The daily run takes its wallets from the saved list. Only a run on your own computer can bring a new one.
  if (!publish) await rememberWallets(wallets);
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(`Rebuild failed: ${error instanceof Error ? error.message : 'error'}`); process.exitCode = 1; });
