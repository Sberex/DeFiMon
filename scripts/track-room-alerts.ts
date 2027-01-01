import 'dotenv/config';
import { readFile, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { alertRunEvent } from '../server/alert-run.js';
import { dataFilesFromEnv } from '../server/data-files.js';
import { ROOM_NOTIFICATIONS_PATH, ROOM_STATE_PATH, advanceRoomAlerts, emptyRoomNotifications, emptyRoomState, parseRoomNotifications, parseRoomState, publishRoomAlerts, roomChoices } from '../server/room-alerts.js';
import { observeRoom } from '../server/room-reader.js';
import { makeClient } from '../server/rpc.js';
import { parseWalletHistory } from '../src/wallet-history.js';
import { publicChecks } from './public-log.js';
/** Checks the alert "Room in a full market" (docs/alerts/alerts.md). Usage: npm run track:room -- --dry-run|--publish */
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
const publish = process.argv.includes('--publish');
if (process.argv.slice(2).some(arg => !['--publish', '--dry-run'].includes(arg)) || publish && process.argv.includes('--dry-run')) throw Error('Usage: npm run track:room -- --dry-run|--publish');
const readJson = (path: string, fallback: unknown) => readFile(path, 'utf8').then(text => JSON.parse(text) as unknown, () => fallback);
try {
  const history = parseWalletHistory(JSON.parse(await readFile('analysis/wallet-history.json', 'utf8'))), choices = roomChoices(history);
  const state = parseRoomState(await readJson(ROOM_STATE_PATH, emptyRoomState())), notifications = parseRoomNotifications(await readJson(ROOM_NOTIFICATIONS_PATH, emptyRoomNotifications())), signal = AbortSignal.timeout(90_000);
  const observations = await observeRoom(choices, n => makeClient(n, process.env[`${n.toUpperCase()}_RPC_URL`] || (n === 'ethereum' ? 'https://eth.drpc.org' : undefined), signal));
  const runAt = new Date().toISOString(), runEvent = alertRunEvent(process.env), next = advanceRoomAlerts(history, state, notifications, observations, runAt, runEvent);
  // Without a choice there is nothing to save, and Google Drive is not asked.
  const summary = publish && (choices.length || state.watches.length) ? await publishRoomAlerts(observations, runAt, { token: process.env.GITHUB_TOKEN ?? '', repository: process.env.GITHUB_REPOSITORY ?? 'Sberex/DeFiMon', branch: process.env.FREE_MONEY_TRACKER_BRANCH ?? 'main', eventName: runEvent, dataFiles: dataFilesFromEnv() }) : { committed: false, added: next.added, watches: choices.length };
  const errors = observations.filter(o => o.status === 'error');
  // The workflow's log is public: wallets, markets with their coins and figures are printed only by a dry run.
  console.log(JSON.stringify({ mode: publish ? 'publish' : 'dry-run', checkedAt: runAt, ...summary, successful: observations.filter(o => o.status === 'ok').length, ...(publish ? publicChecks(observations) : { observations, messages: next.notifications.notifications.slice(next.notifications.notifications.length - next.added) }) }, null, 2));
  if (process.env.GITHUB_STEP_SUMMARY) await writeFile(process.env.GITHUB_STEP_SUMMARY, `### Room in full markets\n\nChecked ${choices.length} chosen coins: ${errors.length} unavailable, ${summary.added} new notifications.\n`, { flag: 'a' });
  if (errors.length) process.exitCode = 1;
} catch (error) { console.error(`The check of full markets failed (${error instanceof Error ? error.message.slice(0, 120) : 'error'}). Saved readings and messages were not replaced. Credentials are never printed.`); process.exitCode = 1; }
