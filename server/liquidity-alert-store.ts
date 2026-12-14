import type { AlertRunEvent } from './alert-run.js';
import { parseWalletHistory, type WalletHistoryFile } from '../src/wallet-history.js';
import { advanceLiquidityAlerts, emptyLiquidityNotifications, emptyLiquidityState, parseLiquidityNotifications, parseLiquidityState } from './liquidity-alert-tracker.js';
import type { LiquidityObservation } from './liquidity-alert-reader.js';
import type { DataFiles } from './data-files.js';
export const LIQUIDITY_STATE_PATH = 'analysis/liquidity-alert-state.json';
export const LIQUIDITY_NOTIFICATIONS_PATH = 'analysis/liquidity-alert-notifications.json';
export interface TrackerPublishOptions { token: string; repository: string; branch?: string; fetcher?: typeof fetch; eventName?: AlertRunEvent; /** Google Drive data files; when set, GitHub is not used. */ dataFiles?: DataFiles | null }
/** One Git commit atomically advances baselines and appends notifications. */
export async function publishLiquidityObservations(observations: LiquidityObservation[], runAt: string, options: TrackerPublishOptions) {
  return publishTrackerFiles(runAt, options, { statePath: LIQUIDITY_STATE_PATH, notificationsPath: LIQUIDITY_NOTIFICATIONS_PATH, label: 'market liquidity', transition: (history, state, notifications) => advanceLiquidityAlerts(history, parseLiquidityState(state), parseLiquidityNotifications(notifications), observations, runAt, options.eventName) });
}
export async function publishTrackerFiles(runAt: string, options: TrackerPublishOptions, tracker: { statePath: string; notificationsPath: string; label: string; transition: (history: WalletHistoryFile, state: unknown, notifications: unknown) => { state: { watches: unknown[] }; notifications: unknown; added: number } }) {
  if (options.dataFiles) return publishTrackerFilesToDrive(options.dataFiles, tracker);
  const { token, repository } = options, branch = options.branch ?? 'main', fetcher = options.fetcher ?? fetch;
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[\w./-]+$/.test(branch)) throw Error('Tracker publishing requires a repository and contents-write token.');
  const root = `https://api.github.com/repos/${repository}`;
  async function request(path: string, method = 'GET', body?: unknown) {
    const r = await fetcher(`${root}${path}`, { method, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000), cache: 'no-store' });
    return r;
  }
  async function json(path: string, method = 'GET', body?: unknown) {
    const r = await request(path, method, body); if (!r.ok) throw Error(`GitHub tracker operation failed (${r.status}).`); return r.json();
  }
  async function read(path: string, head: string, fallback?: unknown) {
    const r = await request(`/contents/${path}?ref=${head}`);
    if (r.status === 404 && fallback !== undefined) return fallback;
    if (!r.ok) throw Error(`Tracker source could not be read (${r.status}).`);
    let data = await r.json();
    if (data.encoding === 'none' && /^[\da-f]{40}$/.test(data.sha)) data = await json(`/git/blobs/${data.sha}`);
    if (data.encoding !== 'base64' || typeof data.content !== 'string') throw Error('Tracker source content unavailable.');
    return JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
  }
  for (let attempt = 0; attempt < 5; attempt++) {
    const ref = await json(`/git/ref/heads/${encodeURIComponent(branch)}`), head = ref.object?.sha;
    if (typeof head !== 'string' || !/^[\da-f]{40}$/.test(head)) throw Error('Invalid branch head.');
    const history = parseWalletHistory(await read('analysis/wallet-history.json', head)) as WalletHistoryFile;
    const state = await read(tracker.statePath, head, emptyLiquidityState());
    const notifications = await read(tracker.notificationsPath, head, emptyLiquidityNotifications());
    const next = tracker.transition(history, state, notifications);
    if (JSON.stringify(next.state) === JSON.stringify(state) && JSON.stringify(next.notifications) === JSON.stringify(notifications)) return { committed: false, added: 0, watches: next.state.watches.length };
    const parent = await json(`/git/commits/${head}`), tree: { path: string; mode: string; type: string; sha: string }[] = [];
    for (const [path, value] of [[tracker.statePath, next.state], [tracker.notificationsPath, next.notifications]] as const) {
      const blob = await json('/git/blobs', 'POST', { content: `${JSON.stringify(value, null, 2)}\n`, encoding: 'utf-8' });
      tree.push({ path, mode: '100644', type: 'blob', sha: blob.sha });
    }
    const mergedTree = await json('/git/trees', 'POST', { base_tree: parent.tree.sha, tree });
    const commit = await json('/git/commits', 'POST', { message: `Track ${tracker.label}: ${next.added} change notifications [skip ci] [skip render]`, tree: mergedTree.sha, parents: [head] });
    const update = await request(`/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', { sha: commit.sha, force: false });
    if (update.ok) return { committed: true, added: next.added, watches: next.state.watches.length };
    if (![409, 422].includes(update.status)) throw Error(`Tracker commit could not be published (${update.status}).`);
    // A dashboard save or another commit moved main: reload all three JSON files
    // and recompute against the fresh baseline without repeating on-chain reads.
  }
  throw Error('Tracker branch changed repeatedly; retry this workflow run. No commit was overwritten.');
}

type Tracker = Parameters<typeof publishTrackerFiles>[2];
/**
 * Drive version of the tracker publish. Drive cannot write two files in one commit, so notifications are
 * written first and the baseline second: if the baseline write fails, the next run recomputes against the old
 * baseline and finds the same notification IDs already saved, so nothing is duplicated or lost.
 */
async function publishTrackerFilesToDrive(files: DataFiles, tracker: Tracker) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const [historyFile, stateFile, notificationsFile] = await Promise.all([files.read('analysis/wallet-history.json'), files.read(tracker.statePath), files.read(tracker.notificationsPath)]);
    if (!historyFile) throw Error('Tracker source could not be read (wallet history missing).');
    const history = parseWalletHistory(historyFile.data) as WalletHistoryFile;
    const state = stateFile?.data ?? emptyLiquidityState(), notifications = notificationsFile?.data ?? emptyLiquidityNotifications();
    const next = tracker.transition(history, state, notifications);
    const notificationsChanged = JSON.stringify(next.notifications) !== JSON.stringify(notifications), stateChanged = JSON.stringify(next.state) !== JSON.stringify(state);
    if (!notificationsChanged && !stateChanged) return { committed: false, added: 0, watches: next.state.watches.length };
    if (notificationsChanged && await files.write(tracker.notificationsPath, next.notifications, notificationsFile?.version ?? null) === 'conflict') continue;
    if (stateChanged && await files.write(tracker.statePath, next.state, stateFile?.version ?? null) === 'conflict') continue;
    return { committed: true, added: next.added, watches: next.state.watches.length };
  }
  throw Error('Tracker files changed repeatedly; retry this workflow run. No file was overwritten.');
}
