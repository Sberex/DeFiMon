import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress } from 'viem';
import { alertRunEvent } from '../server/alert-run.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { applyMerklApr } from '../src/merkl-rates.js';
import { merklUnknownOn } from '../src/merkl-wallet.js';
import type { MerklRewards, Portfolio } from '../src/types.js';
import { advancePositionAlerts, emptyPositionAlertState, emptyPositionNotifications, enabledPositionWatches, evaluatePosition, parsePositionAlertState, parsePositionNotifications, type PositionObservation, type PositionWatch } from '../server/position-alert-tracker.js';
import { dataFilesFromEnv } from '../server/data-files.js';
import { POSITION_NOTIFICATIONS_PATH, POSITION_STATE_PATH, publishPositionObservations } from '../server/position-alert-store.js';
import { publicChecks } from './public-log.js';
import { DEFAULT_API_ORIGINS, apiOrigins } from './api-origin.js';
import { firstGoodReading } from './first-good-reading.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Checks saved "Borrow APR higher than supply APR", "Health factor is lower than 1.01" and
 * "Position total APR is lower than X%" rules. Each wallet/network is read through a DeFiMon server: the workflow runs
 * one on GitHub's machine, so the check uses no Render traffic, and asks the live one only when that fails
 * (the same check and numbers as the website, with matched Merkl reward APRs), using initiator=monitor so
 * the read is not recorded as a wallet check. Usage: npm run track:positions -- --dry-run|--publish
 */
const publish = process.argv.includes('--publish');
if (process.argv.slice(2).some(arg => !['--publish', '--dry-run'].includes(arg)) || publish && process.argv.includes('--dry-run')) throw Error('Usage: npm run track:positions -- --dry-run|--publish');
const readJson = (path: string, fallback: unknown) => readFile(path, 'utf8').then(text => JSON.parse(text) as unknown, () => fallback);
try {
  const origins = apiOrigins(process.env.POSITION_ALERT_API_BASE_URL, DEFAULT_API_ORIGINS);
  const history = parseWalletHistory(JSON.parse(await readFile('analysis/wallet-history.json', 'utf8'))), watches = enabledPositionWatches(history);
  const state = parsePositionAlertState(await readJson(POSITION_STATE_PATH, emptyPositionAlertState())), notifications = parsePositionNotifications(await readJson(POSITION_NOTIFICATIONS_PATH, emptyPositionNotifications()));
  const deadline = Date.now() + 240000;
  const groups = new Map<string, PositionWatch[]>();
  for (const w of watches) { const key = `${w.address}:${w.network}`; groups.set(key, [...(groups.get(key) ?? []), w]); }
  const rewards = new Map<string, Promise<MerklRewards | null>>();
  const rewardsFor = (address: string, base: string) => {
    const key = `${base} ${address}`;
    if (!rewards.has(key)) rewards.set(key, fetch(new URL(`/api/rewards/${getAddress(address)}`, base), { signal: AbortSignal.timeout(90000), cache: 'no-store' }).then(r => r.ok ? r.json() as Promise<MerklRewards> : null).catch(() => null));
    return rewards.get(key)!;
  };
  const observations: PositionObservation[] = [], queue = [...groups.values()];
  await Promise.all(Array.from({ length: Math.min(queue.length, 2) }, async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      const { address, network } = group[0];
      if (Date.now() > deadline) { observations.push(...group.map(watch => ({ watch, checkedAt: new Date().toISOString(), blockNumber: null, status: 'error' as const, message: 'The monitoring run reached its time limit. The last result is kept.' }))); continue; }
      observations.push(...await firstGoodReading(origins, async base => {
        // Position-only reading (~12 KB of RPC requests instead of ~3 MB for the whole wallet); an API that does not
        // support it yet (before its deploy) answers 400, and the full reading is used once.
        const url = (protocols?: string) => new URL(`/api/portfolio/${getAddress(address)}?chain=${network}&initiator=monitor${protocols ? `&protocols=${protocols}` : ''}`, base);
        const get = (protocols?: string) => fetch(url(protocols), { signal: AbortSignal.timeout(180000), cache: 'no-store' });
        let [response, merkl] = await Promise.all([get([...new Set(group.map(w => w.protocol))].join(',')), rewardsFor(address, base)]);
        if (response.status === 400) response = await get();
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const portfolio: Portfolio = await response.json();
        if (portfolio.address?.toLowerCase() !== address.toLowerCase() || !Array.isArray(portfolio.protocols)) throw Error('Unexpected wallet response');
        const ratesComplete = !!merkl && merkl.address?.toLowerCase() === address.toLowerCase() && merkl.aprStatus === 'ok' && !merklUnknownOn(portfolio).length;
        const checked = applyMerklApr(portfolio, ratesComplete ? merkl : null).portfolio, checkedAt = new Date().toISOString();
        return group.map(watch => evaluatePosition(checked, watch, checkedAt, ratesComplete));
      }, error => group.map(watch => ({ watch, checkedAt: new Date().toISOString(), blockNumber: null, status: 'error' as const, message: `The wallet check failed (${error instanceof Error ? error.message.slice(0, 80) : 'error'}). The last result is kept.` })), () => Date.now() > deadline));
    }
  }));
  const runAt = new Date().toISOString(), runEvent = alertRunEvent(process.env);
  const next = advancePositionAlerts(history, state, notifications, observations, runAt, runEvent);
  const summary = publish ? await publishPositionObservations(observations, runAt, { token: process.env.GITHUB_TOKEN ?? '', repository: process.env.GITHUB_REPOSITORY ?? 'Sberex/DeFiMon', branch: process.env.POSITION_TRACKER_BRANCH ?? 'main', eventName: runEvent, dataFiles: dataFilesFromEnv() }) : { committed: false, added: next.added, watches: watches.length };
  const errors = observations.filter(o => o.status === 'error');
  // The workflow's log is public: wallets, positions and figures are printed only by a dry run.
  console.log(JSON.stringify({ mode: publish ? 'publish' : 'dry-run', checkedAt: runAt, ...summary, successful: observations.filter(o => o.status === 'ok').length, inactive: observations.filter(o => o.status === 'inactive').length, ...(publish ? publicChecks(observations) : { errors: errors.map(o => ({ address: o.watch.address, network: o.watch.network, protocol: o.watch.protocol, positionId: o.watch.positionId, message: o.message })), observations: observations.filter(o => o.status === 'ok').map(o => ({ address: o.watch.address, network: o.watch.network, protocol: o.watch.protocol, positionId: o.watch.positionId, metrics: o.metrics })), newNotifications: next.notifications.notifications.slice(notifications.notifications.length) }) }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, `### Position alerts (borrow APR, health factor, position APR)\n\nChecked ${watches.length} saved positions: ${observations.filter(o => o.status === 'ok').length} successful, ${errors.length} unavailable, ${summary.added} new notifications.\n`, { flag: 'a' });
  if (errors.length) process.exitCode = 1;
} catch (error) {
  console.error(`Position alert tracking failed (${error instanceof Error ? error.message.slice(0, 120) : 'error'}). Existing results and notifications were not replaced. Credentials are never printed.`);
  process.exitCode = 1;
}
