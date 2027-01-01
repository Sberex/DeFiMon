import { parseWalletHistory } from '../src/wallet-history.js';
import { FREE_MONEY_NOTIFICATIONS_PATH, emptyFreeMoneyAlerts, parseFreeMoneyAlerts } from './free-money.js';
import { emptyPositionNotifications, parsePositionNotifications } from './position-alert-tracker.js';
import { POSITION_NOTIFICATIONS_PATH } from './position-alert-store.js';
import { parseTelegramState, type TelegramStore, type TelegramState, type TelegramSnapshot } from './telegram-alerts.js';
import type { DataFiles } from './data-files.js';
import { LIMIT_ALERTS_PATH, emptyLimitAlerts, parseLimitAlerts } from './limit-alerts.js';
import { ROOM_NOTIFICATIONS_PATH, emptyRoomNotifications, parseRoomNotifications } from './room-alerts.js';
import { WALLET_GUARD_PATH, emptyWalletGuard, parseWalletGuard } from './wallet-guard.js';
export const TELEGRAM_DELIVERIES_PATH = 'analysis/telegram-deliveries.json';
export function createTelegramStore(options: { token: string; repository: string; branch?: string; fetcher?: typeof fetch; dataFiles?: DataFiles | null }): TelegramStore {
  if (options.dataFiles) return createDriveTelegramStore(options.dataFiles);
  const { token, repository } = options, branch = options.branch ?? 'main', fetcher = options.fetcher ?? fetch;
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository) || !/^[\w./-]+$/.test(branch)) throw Error('Telegram delivery needs a repository and contents-write credential.');
  const root = `https://api.github.com/repos/${repository}`;
  async function request(path: string, method = 'GET', body?: unknown) {
    return fetcher(root + path, { method, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(15000), cache: 'no-store' });
  }
  async function json(path: string, method = 'GET', body?: unknown): Promise<any> { const r = await request(path, method, body); if (!r.ok) throw Error('Telegram GitHub storage operation failed.'); return r.json(); }
  async function file(path: string, head: string) {
    let data = await json(`/contents/${path}?ref=${head}`);
    if (data.encoding === 'none' && /^[\da-f]{40}$/.test(data.sha)) data = await json(`/git/blobs/${data.sha}`);
    if (data.encoding !== 'base64' || typeof data.content !== 'string') throw Error('Telegram source file unavailable.');
    return JSON.parse(Buffer.from(data.content, 'base64').toString('utf8'));
  }
  async function snapshot(): Promise<{ head: string; snapshot: TelegramSnapshot }> {
    const ref = await json(`/git/ref/heads/${encodeURIComponent(branch)}`), head = ref.object?.sha;
    if (typeof head !== 'string' || !/^[\da-f]{40}$/.test(head)) throw Error('Telegram source branch unavailable.');
    const [state, history, freeMoney, position, room] = await Promise.all([file(TELEGRAM_DELIVERIES_PATH, head), file('analysis/wallet-history.json', head), file(FREE_MONEY_NOTIFICATIONS_PATH, head).catch(() => emptyFreeMoneyAlerts()), file(POSITION_NOTIFICATIONS_PATH, head).catch(() => emptyPositionNotifications()), file(ROOM_NOTIFICATIONS_PATH, head).catch(() => emptyRoomNotifications())]);
    const notifications = [...parseRoomNotifications(room).notifications, ...parseFreeMoneyAlerts(freeMoney).notifications, ...parsePositionNotifications(position).notifications];
    if (new Set(notifications.map(n => n.id)).size !== notifications.length) throw Error('Duplicate alert identifiers.');
    return { head, snapshot: { state: parseTelegramState(state), history: parseWalletHistory(history), notifications } };
  }
  return {
    read: async () => (await snapshot()).snapshot,
    update: async change => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const { head, snapshot: current } = await snapshot(), next: TelegramState = parseTelegramState(change(structuredClone(current.state), current));
        if (JSON.stringify(next) === JSON.stringify(current.state)) return next;
        const parent = await json(`/git/commits/${head}`), blob = await json('/git/blobs', 'POST', { content: JSON.stringify(next, null, 2) + '\n', encoding: 'utf-8' });
        const tree = await json('/git/trees', 'POST', { base_tree: parent.tree.sha, tree: [{ path: TELEGRAM_DELIVERIES_PATH, mode: '100644', type: 'blob', sha: blob.sha }] });
        const commit = await json('/git/commits', 'POST', { message: 'Update Telegram alert delivery receipts [skip ci] [skip render]', tree: tree.sha, parents: [head] });
        const update = await request(`/git/refs/heads/${encodeURIComponent(branch)}`, 'PATCH', { sha: commit.sha, force: false });
        if (update.ok) return next;
        if (![409,422].includes(update.status)) throw Error('Telegram delivery checkpoint could not be published; a message may already have been sent.');
      }
      throw Error('Telegram delivery branch changed repeatedly; a message may already have been sent.');
    },
  };
}

/** Drive version: the inputs are read separately; receipts are written with a version check. */
function createDriveTelegramStore(files: DataFiles): TelegramStore {
  async function snapshot() {
    const [state, history, freeMoney, position] = await Promise.all([TELEGRAM_DELIVERIES_PATH, 'analysis/wallet-history.json', FREE_MONEY_NOTIFICATIONS_PATH, POSITION_NOTIFICATIONS_PATH].map(path => files.read(path)));
    const options = history && parseWalletHistory(history.data).wallets.some(w => w.alerts?.some(a => a.rules.rysk?.enabled))
      ? (await files.read('rysk-alerts.json'))?.data as import('./rysk/alerts.js').RyskStore | undefined : undefined;
    const limits = history && parseWalletHistory(history.data).wallets.some(w => w.limitAlerts?.enabled) ? parseLimitAlerts((await files.read(LIMIT_ALERTS_PATH))?.data ?? emptyLimitAlerts()).notifications : [];
    const guard = history && parseWalletHistory(history.data).wallets.some(w => w.loanAlerts?.enabled) ? parseWalletGuard((await files.read(WALLET_GUARD_PATH))?.data ?? emptyWalletGuard()).notifications : [];
    const room = history && parseWalletHistory(history.data).wallets.some(w => w.roomAlerts?.some(a => a.enabled)) ? parseRoomNotifications((await files.read(ROOM_NOTIFICATIONS_PATH))?.data ?? emptyRoomNotifications()).notifications : [];
    if (!state || !history) throw Error('Telegram source file unavailable.');
    // A file of alerts appears with its first message.
    const notifications = [...(options?.notifications ?? []), ...limits, ...guard, ...room, ...parseFreeMoneyAlerts(freeMoney?.data ?? emptyFreeMoneyAlerts()).notifications, ...parsePositionNotifications(position?.data ?? emptyPositionNotifications()).notifications];
    if (new Set(notifications.map(n => n.id)).size !== notifications.length) throw Error('Duplicate alert identifiers.');
    return { version: state.version, snapshot: { state: parseTelegramState(state.data), history: parseWalletHistory(history.data), notifications } as TelegramSnapshot };
  }
  return {
    read: async () => (await snapshot()).snapshot,
    update: async change => {
      for (let attempt = 0; attempt < 5; attempt++) {
        const { version, snapshot: current } = await snapshot(), next: TelegramState = parseTelegramState(change(structuredClone(current.state), current));
        if (JSON.stringify(next) === JSON.stringify(current.state)) return next;
        if (await files.write(TELEGRAM_DELIVERIES_PATH, next, version) === 'ok') return next;
      }
      throw Error('Telegram delivery receipts changed repeatedly; a message may already have been sent.');
    },
  };
}
