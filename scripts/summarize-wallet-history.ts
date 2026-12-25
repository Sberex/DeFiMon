import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { createHistorySummaryStore } from '../server/history-summary-store.js';
import { HISTORY_FORMULA, HISTORY_SUMMARY_FOLDER, MERKL_LOST_ISSUE, isSnapshotFileFor, mergeHistorySummary, summarizeSnapshot, type HistoryPoint } from '../src/history-summary.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import type { MerklOpportunity } from '../src/types.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Keeps the History page's per-wallet summaries up to date. For every wallet with saved history, lists its
 * snapshot files in the "DeFiMon wallet history" Drive folder, summarizes the ones not yet in its summary
 * (same arithmetic as Wallet overview) and writes "<wallet>-summary.json" to the "DeFiMon wallet history
 * summaries" folder. The first run fills in all earlier snapshots, at most 150 snapshot downloads per run;
 * the rest follow on later runs. Run by the monitor workflow after the wallet history saves.
 * Usage: npm run summarize:wallet-history [-- --publish]
 */
const MAX_DOWNLOADS_PER_RUN = 150;
async function main() {
  const publish = process.argv.includes('--publish');
  const credentials = driveCredentials();
  if (!credentials) { console.log('Google Drive secrets are not configured; History summaries are not updated.'); return; }
  const file = parseWalletHistory(JSON.parse(await readFile('analysis/wallet-history.json', 'utf8')));
  const wallets = file.wallets.filter(w => w.historySchedule?.lastSavedAt).map(w => w.address.toLowerCase());
  const snapshots = createDriveClient(credentials), summaries = createHistorySummaryStore(createDriveClient(credentials, fetch, HISTORY_SUMMARY_FOLDER));
  let budget = MAX_DOWNLOADS_PER_RUN, failed = 0;
  for (const address of wallets) {
    if (budget <= 0) break;
    try {
      const current = await summaries.read(address);
      // Points made with an older formula are recomputed from their snapshot, like new ones.
      const files = (await snapshots.listContaining(address)).filter(f => isSnapshotFileFor(address, f.name)).sort((a, b) => a.name.localeCompare(b.name));
      // Older snapshots without Merkl campaigns borrow them from the newest snapshot that saved them (at most 3 tries).
      let reference: MerklOpportunity[] | null = null;
      const saved = new Map((current?.summary.points ?? []).map(p => [p.file, p]));
      const needsWork = files.some(f => { const p = saved.get(f.name); return !p || (p.formula ?? 1) < HISTORY_FORMULA || p.issues.includes(MERKL_LOST_ISSUE); });
      if (!needsWork) { console.log(`${address}: ${saved.size} summarized, nothing new`); continue; }
      for (const f of [...files].reverse().slice(0, 3)) {
        if (budget <= 0) break;
        budget--;
        const s = JSON.parse(await snapshots.download(f.id).catch(() => 'null'));
        // Newer saves keep the programmes with the wallet check, so only an older save has rules to lend.
        if (s?.rewards?.opportunities && !s.portfolio?.merkl) { reference = s.rewards.opportunities; break; }
      }
      const known = new Set(current?.summary.points.filter(p => (p.formula ?? 1) >= HISTORY_FORMULA && !(reference && p.issues.includes(MERKL_LOST_ISSUE))).map(p => p.file) ?? []);
      const pending = files.filter(f => !known.has(f.name));
      const batch = pending.slice(0, budget);
      budget -= batch.length;
      const points: HistoryPoint[] = [];
      for (const f of batch) {
        try {
          const snapshot = JSON.parse(await snapshots.download(f.id));
          if (snapshot?.address?.toLowerCase() !== address || !snapshot.portfolio) throw new Error('not a snapshot of this wallet');
          points.push(summarizeSnapshot(snapshot, f.name, reference));
        } catch (error) { failed++; console.error(`${f.name}: not summarized (${error instanceof Error ? error.message : 'error'})`); }
      }
      console.log(`${address}: ${known.size} summarized, ${points.length} new, ${pending.length - batch.length} left for later runs`);
      if (!points.length || !publish) continue;
      const result = await summaries.write(mergeHistorySummary(current?.summary ?? null, address, points), current?.version ?? null);
      if (result === 'conflict') console.log(`${address}: summary changed during this run; the new points are added on the next run`);
    } catch (error) { failed++; console.error(`${address}: History summary not updated (${error instanceof Error ? error.message : 'error'})`); }
  }
  if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(`History summaries failed: ${error instanceof Error ? error.message : 'error'}. Existing summaries were not changed.`); process.exitCode = 1; });
