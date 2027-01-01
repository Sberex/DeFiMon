import parameters from '../config/config.json' with { type: 'json' };
import 'dotenv/config';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { createWalletHistoryStore } from './wallet-history-store.js';
import { createTestCasesStore } from './test-cases.js';
import { createCookbookStore } from './cookbook-store.js';
import { withTodaysLabels } from './cookbook-labels.js';
import { createWalletSnapshotStore } from './wallet-snapshot-store.js';
import { dataFilesFromEnv } from './data-files.js';
import { walletMonthsStoreFromEnv } from './wallet-months-store.js';
import { historySummaryStoreFromEnv } from './history-summary-store.js';
import { createBadDays } from './bad-day.js';
import { readExchanges } from './exchanges/reader.js';
import { readHyperliquid } from './hyperliquid/reader.js';
import { createUsage, usageDrive } from './usage.js';
import { createApp } from './app.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY || process.env.https_proxy || process.env.http_proxy) setGlobalDispatcher(new EnvHttpProxyAgent());
// Cookbook uploads (~1.3 MB each) are batched: at most one upload per COOKBOOK_SYNC_DELAY_MS (default 10 minutes,
// shorter than Render's 15-minute idle spin-down). Queued changes are uploaded before the server stops.
const defaultSyncDelay = parameters.dataRefresh.cookbookUploadMinutes * 60_000;
const cookbookSyncDelay = Number(process.env.COOKBOOK_SYNC_DELAY_MS ?? defaultSyncDelay);
const cookbook = createCookbookStore({ labels: withTodaysLabels, syncDelayMs: Number.isFinite(cookbookSyncDelay) ? cookbookSyncDelay : defaultSyncDelay });
const usage = createUsage(usageDrive());
const app = createApp(undefined, undefined, undefined, cookbook, createTestCasesStore(), createWalletHistoryStore({ onCheck: usage.check, arrivalWaitMs: parameters.admin.arrivalWaitMs }), undefined, undefined, undefined, undefined, undefined, undefined, createWalletSnapshotStore(), dataFilesFromEnv(), historySummaryStoreFromEnv(), walletMonthsStoreFromEnv(), undefined, undefined, undefined, readHyperliquid, undefined, readExchanges, createBadDays(), undefined, undefined, undefined, usage);
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
app.use(express.static(dist));
app.get('/{*path}', (req, res) => {
  if (req.path.startsWith('/api/')) { res.status(404).json({ error: 'Endpoint not found' }); return; }
  res.sendFile(`${dist}/index.html`);
});
const port = Number(process.env.PORT || 3001);
const server = app.listen(port, '0.0.0.0', () => console.log(`DeFiMon server listening on port ${port}`));
let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => {
  if (stopping) return; stopping = true;
  server.close();
  // Render allows 30 s after SIGTERM; give the queued Cookbook upload and the counts of today up to 25 s. The signal only gets here because the
  // start script in package.json begins with `exec`: otherwise a shell stands between and the queue is lost.
  void Promise.race([Promise.allSettled([cookbook.flush?.(), usage.flush()]), new Promise(resolve => setTimeout(resolve, 25000))]).catch(() => {}).finally(() => process.exit(0));
});
