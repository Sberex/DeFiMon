import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { getAddress } from 'viem';
import { alertRunEvent } from '../server/alert-run.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { applyMerklApr } from '../src/merkl-rates.js';
import { merklUnknownOn } from '../src/merkl-wallet.js';
import type { MerklRewards, NetworkId, Portfolio } from '../src/types.js';
import { advancePositionAlerts, emptyPositionAlertState, emptyPositionNotifications, enabledPositionWatches, evaluatePosition, parsePositionAlertState, parsePositionNotifications, type PositionObservation, type PositionWatch } from '../server/position-alert-tracker.js';
import { dataFilesFromEnv } from '../server/data-files.js';
import { watchKey } from '../src/alert-rules.js';
import { POSITION_NOTIFICATIONS_PATH, POSITION_STATE_PATH, publishPositionObservations } from '../server/position-alert-store.js';
import { publicChecks } from './public-log.js';
import { DEFAULT_API_ORIGINS, apiOrigins } from './api-origin.js';
import { firstGoodReading } from './first-good-reading.js';
import { readCoinPrices } from '../server/coin-prices.js';
import { WALLET_GUARD_PATH, advanceGuard, applyScan, emptyWalletGuard, failedScan, guardPlaces, guardedWallets, loansFound, onlyGuarded, parseWalletGuard, scanDue, type WalletGuardFile } from '../server/wallet-guard.js';
import { jobHeaders } from '../server/sign-in.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Checks the saved alerts "A forced sale is near" and "A loan costs more than it earns". Each wallet/network is read through a DeFiMon server: the workflow runs
 * one on GitHub's machine, so the check uses no Render traffic, and asks the live one only when that fails
 * (the same check and numbers as the website, with matched Merkl reward APRs), using initiator=monitor so
 * the read is not recorded as a wallet check. In wallets that are watched as a whole it also reads the places where a full reading
 * found loans, repeats that full reading every few hours, and checks the prices of their coins (server/wallet-guard.ts). Usage: npm run track:positions -- --dry-run|--publish
 */
const publish = process.argv.includes('--publish');
if (process.argv.slice(2).some(arg => !['--publish', '--dry-run'].includes(arg)) || publish && process.argv.includes('--dry-run')) throw Error('Usage: npm run track:positions -- --dry-run|--publish');
const MOST_PROTOCOLS = 20, isLocal = (origin: string) => ['127.0.0.1', 'localhost'].includes(new URL(origin).hostname);
const readJson = (path: string, fallback: unknown) => readFile(path, 'utf8').then(text => JSON.parse(text) as unknown, () => fallback);
try {
  const origins = apiOrigins(process.env.POSITION_ALERT_API_BASE_URL, DEFAULT_API_ORIGINS);
  const history = parseWalletHistory(JSON.parse(await readFile('analysis/wallet-history.json', 'utf8'))), on = guardedWallets(history);
  const state = parsePositionAlertState(await readJson(POSITION_STATE_PATH, emptyPositionAlertState())), notifications = parsePositionNotifications(await readJson(POSITION_NOTIFICATIONS_PATH, emptyPositionNotifications()));
  const watches = enabledPositionWatches(history, state.watches.map(w => w.watch)), known = new Set(watches.map(watchKey));
  // Without the file of the watched wallets, the rules of single positions are still checked.
  const files = publish && on.length ? dataFilesFromEnv() : null, guardVersion: { value: string | null } = { value: null };
  let guard: WalletGuardFile | null = emptyWalletGuard();
  if (on.length) try { const saved = files ? await files.read(WALLET_GUARD_PATH) : null; guardVersion.value = saved?.version ?? null; guard = parseWalletGuard(files ? saved?.data ?? emptyWalletGuard() : await readJson(WALLET_GUARD_PATH, emptyWalletGuard())); }
    catch { guard = null; }
  const deadline = Date.now() + 240000;
  interface Group { address: string; network: NetworkId; watches: PositionWatch[]; protocols: Set<string> }
  const groups = new Map<string, Group>(), groupOf = (address: string, network: NetworkId) => { const key = `${address}:${network}`; if (!groups.has(key)) groups.set(key, { address, network, watches: [], protocols: new Set() }); return groups.get(key)!; };
  for (const w of watches) { const group = groupOf(w.address, w.network); group.watches.push(w); group.protocols.add(w.protocol); }
  for (const wallet of guard ? on : []) for (const [network, protocols] of guardPlaces(guard!, wallet)) for (const p of protocols) groupOf(wallet.address, network).protocols.add(p);
  const rewards = new Map<string, Promise<MerklRewards | null>>();
  const rewardsFor = (address: string, base: string) => {
    const key = `${base} ${address}`;
    if (!rewards.has(key)) rewards.set(key, fetch(new URL(`/api/rewards/${getAddress(address)}`, base), { headers: jobHeaders(), signal: AbortSignal.timeout(90000), cache: 'no-store' }).then(r => r.ok ? r.json() as Promise<MerklRewards> : null).catch(() => null));
    return rewards.get(key)!;
  };
  const observations: PositionObservation[] = [], queue = [...groups.values()];
  await Promise.all(Array.from({ length: Math.min(queue.length, 2) }, async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      const { address, network } = group, wallet = on.find(w => w.address === address);
      if (Date.now() > deadline) { observations.push(...group.watches.map(watch => ({ watch, checkedAt: new Date().toISOString(), blockNumber: null, status: 'error' as const, message: 'The monitoring run reached its time limit. The last result is kept.' }))); continue; }
      observations.push(...await firstGoodReading(origins, async base => {
        // Position-only reading (~12 KB of RPC requests instead of ~3 MB for the whole wallet); an API that does not
        // support it yet (before its deploy) answers 400, and the full reading is used once.
        const url = (protocols?: string) => new URL(`/api/portfolio/${getAddress(address)}?chain=${network}&initiator=monitor${protocols ? `&protocols=${protocols}` : ''}`, base);
        const get = (protocols?: string) => fetch(url(protocols), { headers: jobHeaders(), signal: AbortSignal.timeout(180000), cache: 'no-store' });
        let [response, merkl] = await Promise.all([get(group.protocols.size > MOST_PROTOCOLS ? undefined : [...group.protocols].join(',')), rewardsFor(address, base)]);
        if (response.status === 400) response = await get();
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const portfolio: Portfolio = await response.json();
        if (portfolio.address?.toLowerCase() !== address.toLowerCase() || !Array.isArray(portfolio.protocols)) throw Error('Unexpected wallet response');
        const ratesComplete = !!merkl && merkl.address?.toLowerCase() === address.toLowerCase() && merkl.aprStatus === 'ok' && !merklUnknownOn(portfolio).length;
        const checked = applyMerklApr(portfolio, ratesComplete ? merkl : null).portfolio, checkedAt = new Date().toISOString();
        return [...group.watches, ...(wallet ? loansFound(checked, network, wallet, known, watchKey) : [])].map(watch => evaluatePosition(checked, watch, checkedAt, ratesComplete));
      }, error => group.watches.map(watch => ({ watch, checkedAt: new Date().toISOString(), blockNumber: null, status: 'error' as const, message: `The wallet check failed (${error instanceof Error ? error.message.slice(0, 80) : 'error'}). The last result is kept.` })), () => Date.now() > deadline));
    }
  }));
  const runAt = new Date().toISOString(), runEvent = alertRunEvent(process.env);
  const next = advancePositionAlerts(history, state, notifications, observations, runAt, runEvent);
  const summary = publish ? await publishPositionObservations(observations, runAt, { token: process.env.GITHUB_TOKEN ?? '', repository: process.env.GITHUB_REPOSITORY ?? 'Sberex/DeFiMon', branch: process.env.POSITION_TRACKER_BRANCH ?? 'main', eventName: runEvent, dataFiles: dataFilesFromEnv() }) : { committed: false, added: next.added, watches: watches.length };
  if (on.length && !guard) { console.log('The file of the watched wallets could not be read. Coins and new loans were not checked.'); process.exitCode = 1; }
  else if (guard && on.length) try {
    // The full reading asks many blockchain questions, so it goes only through the server on this machine, for one wallet in each run.
    const before = guard, wallet = on.find(w => scanDue(before, w, Date.now())), server = origins.find(isLocal);
    if (wallet && server) guard = await fetch(new URL(`/api/portfolio/${getAddress(wallet.address)}?chain=all&initiator=monitor`, server), { headers: jobHeaders(), signal: AbortSignal.timeout(240000), cache: 'no-store' }).then(async r => { if (!r.ok) throw Error(`HTTP ${r.status}`); return applyScan(before, wallet, await r.json() as Portfolio, new Date().toISOString()); }).catch(() => failedScan(before, wallet, new Date().toISOString()));
    const prices = await readCoinPrices(guard.wallets.filter(w => on.some(o => o.address === w.address)).flatMap(w => w.coins)), at = new Date().toISOString(); let told = 0;
    for (const w of on) { const next = advanceGuard(guard, w, { observations, keyOf: watchKey, prices }, at); guard = next.file; told += next.told; }
    // A file that could not be read again would also stop the delivery of every message, so it is checked first.
    guard = parseWalletGuard(onlyGuarded(guard, on));
    if (files && await files.write(WALLET_GUARD_PATH, guard, guardVersion.value) !== 'ok') throw Error('The file of the watched wallets changed during the check');
    // Counts only: the log is public.
    console.log(JSON.stringify({ watchedWallets: on.length, fullReading: wallet ? server ? guard.wallets.find(w => w.address === wallet.address)?.scan?.complete ? 'complete' : 'with gaps' : 'needs a server on this machine' : 'not due', coinPrices: prices.now.size, messages: told, ...(publish ? {} : { guard }) }));
  } catch (error) { console.log(`The coins and new loans of watched wallets were not checked (${error instanceof Error ? error.message.slice(0, 80) : 'error'}).`); process.exitCode = 1; }
  const errors = observations.filter(o => o.status === 'error');
  // The workflow's log is public: wallets, positions and figures are printed only by a dry run.
  console.log(JSON.stringify({ mode: publish ? 'publish' : 'dry-run', checkedAt: runAt, ...summary, successful: observations.filter(o => o.status === 'ok').length, inactive: observations.filter(o => o.status === 'inactive').length, ...(publish ? publicChecks(observations) : { errors: errors.map(o => ({ address: o.watch.address, network: o.watch.network, protocol: o.watch.protocol, positionId: o.watch.positionId, message: o.message })), observations: observations.filter(o => o.status === 'ok').map(o => ({ address: o.watch.address, network: o.watch.network, protocol: o.watch.protocol, positionId: o.watch.positionId, metrics: o.metrics })), newNotifications: next.notifications.notifications.slice(notifications.notifications.length) }) }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, `### Position alerts (borrow APR, forced sale, position APR)\n\nChecked ${watches.length} saved positions: ${observations.filter(o => o.status === 'ok').length} successful, ${errors.length} unavailable, ${summary.added} new notifications.\n`, { flag: 'a' });
  if (errors.length) process.exitCode = 1;
} catch (error) {
  console.error(`Position alert tracking failed (${error instanceof Error ? error.message.slice(0, 120) : 'error'}). Existing results and notifications were not replaced. Credentials are never printed.`);
  process.exitCode = 1;
}
