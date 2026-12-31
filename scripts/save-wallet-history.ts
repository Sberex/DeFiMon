import parameters from '../config/config.json' with { type: 'json' };
import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress } from 'viem';
import { dueScheduledSlot } from '../src/history-schedule.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { testScriptHeaders } from './test-script-headers.js';
import type { MerklRewards, Portfolio } from '../src/types.js';
import { createWalletHistoryStore } from '../server/wallet-history-store.js';
import { createWalletSnapshotStore } from '../server/wallet-snapshot-store.js';
import { DEFAULT_API_ORIGINS, pickApiOrigin } from './api-origin.js';
import { jobHeaders } from '../server/sign-in.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Scheduled "Save wallet history every N hours" saves, run by the alert monitor workflow every 5 minutes.
 * For each wallet whose box is checked and whose latest full-hour slot has no save yet, this runs a full
 * wallet check through the public DeFiMon API (all networks + Merkl rewards, the same as pressing Check wallet)
 * and writes analysis/wallet-history/<wallet>-<time>.json. Missed slots are not replayed.
 * Usage: npm run save:wallet-history [-- --publish]
 */
const MAX_WALLETS_PER_RUN = parameters.walletHistory.walletsPerRun;
async function main() {
  const publish = process.argv.includes('--publish');
  const token = () => publish ? process.env.GITHUB_TOKEN : undefined;
  const branch = process.env.WALLET_HISTORY_BRANCH || 'main';
  const base = await pickApiOrigin(process.env.WALLET_HISTORY_API_BASE_URL, DEFAULT_API_ORIGINS);
  const history = createWalletHistoryStore({ token, branch, dataFiles: publish ? undefined : null }), snapshots = createWalletSnapshotStore({ token, branch });
  const file = parseWalletHistory(JSON.parse(await readFile('analysis/wallet-history.json', 'utf8')));
  const now = Date.now();
  const due = file.wallets.flatMap(wallet => {
    // Re-read through the store below; this pass only finds candidates.
    const slot = wallet.historySchedule ? dueScheduledSlot(wallet.historySchedule, now) : null;
    return slot === null ? [] : [{ wallet, slot }];
  }).sort((a, b) => a.slot - b.slot).slice(0, MAX_WALLETS_PER_RUN);
  console.log(`Wallet history: ${due.length} scheduled save${due.length === 1 ? '' : 's'} due.`);
  let failed = 0;
  for (const { wallet } of due) {
    const address = getAddress(wallet.address);
    try {
      // Confirm against the latest stored copy (Google Drive), so a box unchecked since checkout is respected.
      const latest = (await history.readWallet(address)).wallet?.historySchedule;
      const slot = latest ? dueScheduledSlot(latest, Date.now()) : null;
      if (!latest || slot === null) { console.log(`${address}: no longer due`); continue; }
      const [portfolioResponse, rewardsResponse] = await Promise.all([
        fetch(new URL(`/api/portfolio/${address}?chain=all`, base), { headers: { ...testScriptHeaders(), ...jobHeaders() }, signal: AbortSignal.timeout(240000), cache: 'no-store' }),
        fetch(new URL(`/api/rewards/${address}`, base), { headers: jobHeaders(), signal: AbortSignal.timeout(60000), cache: 'no-store' }).catch(() => null),
      ]);
      if (!portfolioResponse.ok) throw new Error();
      const portfolio: Portfolio = await portfolioResponse.json();
      if (portfolio.address.toLowerCase() !== wallet.address || !Array.isArray(portfolio.protocols)) throw new Error();
      const rewards: MerklRewards | null = rewardsResponse?.ok ? await rewardsResponse.json() : null;
      if (rewards && rewards.address.toLowerCase() !== wallet.address) throw new Error();
      const savedAt = new Date().toISOString();
      const saved = await snapshots.save({ version: 3, address: wallet.address, savedAt, reason: 'scheduled', scheduledFor: new Date(slot).toISOString(), intervalHours: latest.intervalHours, source: 'fresh-check', portfolio, rewards });
      await history.recordHistorySave(address, savedAt, saved.file);
      console.log(`${address}: saved ${saved.file}${saved.synced ? '' : ' (local only)'}`);
    } catch { failed++; console.error(`${address}: scheduled wallet history save failed; it will be retried on the next run`); }
  }
  if (failed) process.exitCode = 1;
}
main().catch(() => { console.error('Scheduled wallet history saves failed. Existing files were not changed.'); process.exitCode = 1; });
