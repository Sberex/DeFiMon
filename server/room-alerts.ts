import parameters from '../config/config.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { watchKey } from '../src/alert-rules.js';
import { isNetworkId, networkNames } from '../src/networks.js';
import { fitsNow, roomAmount, roomPositionId, type RoomAlert, type RoomCoin } from '../src/room-alerts.js';
import { parseWalletHistory, type WalletHistoryFile } from '../src/wallet-history.js';
import { alertRunMetadata, isAlertRunEvent, type AlertRunEvent } from './alert-run.js';
import { roomMarket } from './market-room.js';
import { publishTrackerFiles, type TrackerPublishOptions } from './tracker-files.js';
/**
 * "Room in a full market" (docs/alerts/telegram-alerts.md, alert 8): a message as soon as at least the chosen amount of a coin fits under
 * the cap of a market. One reading is enough, because such room can be gone within hours. Then silence until the market filled up again.
 */
export const ROOM_STATE_PATH = 'analysis/room-alert-state.json', ROOM_NOTIFICATIONS_PATH = 'analysis/room-alert-notifications.json';
const settings = parameters.alerts, WAIT = settings.roomWaitMinutes * 60_000, AGAIN = settings.roomAgainTimes, KEPT = 200;
/** The same words as in the other alert files, so the page reads the state of all of them in one way. */
export interface RoomWatch { address: string; network: RoomAlert['network']; protocol: string; positionId: string; ruleUpdatedAt: string }
export interface RoomChoice extends RoomWatch { alert: RoomAlert }
export interface RoomObservation { watch: RoomChoice; checkedAt: string; blockNumber: string; status: 'ok' | 'error' | 'inactive'; coin?: RoomCoin; priceUsd?: number | null; message?: string }
/** What was told last: how much fitted, null for no cap. Without `told` the market counts as full. */
export interface RoomMemory { told?: { amount: number | null }; toldAt?: string }
export interface RoomWatchState extends RoomMemory { watch: RoomWatch; checkedAt: string; status: RoomObservation['status'] | 'pending'; message?: string; blockNumber?: string; /** The last reading. */ now?: Pick<RoomCoin, 'cap' | 'free' | 'open'> & { at: string } }
export interface RoomState { version: 1; lastRunAt: string | null; lastRunEvent?: string; lastScheduledRunAt?: string | null; lastExternalRunAt?: string | null; watches: RoomWatchState[] }
export interface RoomNotification extends Omit<RoomWatch, 'ruleUpdatedAt'> { id: string; type: 'room'; timestamp: string; text: string }
export interface RoomNotifications { version: 1; notifications: RoomNotification[] }
export const emptyRoomState = (): RoomState => ({ version: 1, lastRunAt: null, watches: [] }), emptyRoomNotifications = (): RoomNotifications => ({ version: 1, notifications: [] });

const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v, maybeIso = (v: unknown) => v == null || iso(v), amount = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v) && v >= 0;
const validScope = (w: Omit<RoomWatch, 'ruleUpdatedAt'>) => !!w && /^0x[0-9a-f]{40}$/.test(w.address) && isNetworkId(w.network) && typeof w.protocol === 'string' && typeof w.positionId === 'string' && w.positionId.startsWith('room:');
const validCoin = (c: Pick<RoomCoin, 'cap' | 'free' | 'open'>) => !!c && amount(c.cap) && amount(c.free) && typeof c.open === 'boolean';
export function parseRoomState(value: unknown): RoomState {
  const f = value as RoomState, seen = new Set<string>();
  if (!f || f.version !== 1 || !maybeIso(f.lastRunAt) || !maybeIso(f.lastScheduledRunAt) || !maybeIso(f.lastExternalRunAt) || f.lastRunEvent !== undefined && !isAlertRunEvent(f.lastRunEvent) || !Array.isArray(f.watches)
    || f.watches.some(w => !w || !validScope(w.watch) || !iso(w.watch.ruleUpdatedAt) || seen.has(watchKey(w.watch)) || !seen.add(watchKey(w.watch)) || !iso(w.checkedAt) || !['ok', 'error', 'inactive', 'pending'].includes(w.status) || w.blockNumber !== undefined && !/^\d+$/.test(w.blockNumber)
      || w.now !== undefined && (!validCoin(w.now) || !iso(w.now.at)) || w.told !== undefined && (!w.told || !amount(w.told.amount)) || !maybeIso(w.toldAt))) throw new Error('Invalid room alert state; existing file was not replaced.');
  return structuredClone(f);
}
export function parseRoomNotifications(value: unknown): RoomNotifications {
  const f = value as RoomNotifications, ids = new Set<string>();
  if (!f || f.version !== 1 || !Array.isArray(f.notifications) || f.notifications.some(n => !validScope(n) || !/^[\da-f]{64}$/.test(n.id) || ids.has(n.id) || !ids.add(n.id) || n.type !== 'room' || !iso(n.timestamp) || typeof n.text !== 'string')) throw new Error('Invalid room alerts; existing file was not replaced.');
  return structuredClone(f);
}
/** Anybody can turn such an alert on for any wallet, so only the first ones are checked. */
export function roomChoices(history: WalletHistoryFile): RoomChoice[] {
  return history.wallets.flatMap(w => (w.roomAlerts ?? []).filter(a => a.enabled).map(alert => ({ address: w.address.toLowerCase(), network: alert.network, protocol: alert.protocol, positionId: roomPositionId(alert), ruleUpdatedAt: alert.updatedAt, alert })))
    .sort((a, b) => a.ruleUpdatedAt.localeCompare(b.ruleUpdatedAt) || watchKey(a).localeCompare(watchKey(b))).slice(0, settings.mostRoomAlerts);
}
/** One reading: what fits now, against the amount that was asked for and what the last message said. */
export function advanceRoomAlert(prior: RoomMemory, fits: number, least: number, at: string): { memory: RoomMemory; told?: 'opened' | 'more' } {
  const { told, toldAt } = prior, waited = !toldAt || Date.parse(at) - Date.parse(toldAt) >= WAIT, now: RoomMemory = { told: { amount: Number.isFinite(fits) ? fits : null }, toldAt: at };
  if (fits < least) return { memory: toldAt ? { toldAt } : {} };
  // Within the hour after a message the market stays "full" here, so it is told later if the room is still there.
  if (!told) return waited ? { memory: now, told: 'opened' } : { memory: prior };
  return waited && told.amount !== null && fits >= told.amount * AGAIN ? { memory: now, told: 'more' } : { memory: prior };
}
const kyiv = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Europe/Kiev', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
function roomText(kind: 'opened' | 'more', { address, alert }: RoomChoice, coin: RoomCoin, before: RoomWatchState['now'], priceUsd: number | null | undefined, at: string): string {
  const market = roomMarket(alert.network, alert.protocol, alert.market), s = coin.symbol, { free, cap } = coin;
  const worth = free !== null && priceUsd ? ` (about $${Math.round(free * priceUsd).toLocaleString('en-US')})` : '';
  return [kind === 'more' ? `Now even more ${s} fits in the market` : `There is room for your ${s} now`, `Wallet: ${address}`, `Chain: ${networkNames[alert.network]}`, `Market: ${market?.name ?? alert.protocol}`,
    free === null ? `You can deposit any amount of ${s}: the market has no cap for it` : `You can deposit up to ${roomAmount(free)} ${s}${worth}`,
    cap === null ? '' : before && before.cap !== null && before.cap !== cap && before.cap > 1 ? `The cap is ${roomAmount(cap)} ${s} now, it was ${roomAmount(before.cap)}` : `The cap of the market is ${roomAmount(cap)} ${s}`,
    before ? before.open ? `At ${kyiv(before.at)} there was room for ${before.free === null ? 'any amount' : roomAmount(before.free)}` : `At ${kyiv(before.at)} the market took no deposits of it` : '',
    'Others can take this room before you. It can be gone within hours.', market?.url ?? '', `Observed: ${kyiv(at)} (Kyiv)`].filter(Boolean).join('\n');
}
export function advanceRoomAlerts(history: WalletHistoryFile, previous: RoomState, previousNotifications: RoomNotifications, observations: RoomObservation[], runAt: string, runEvent?: AlertRunEvent) {
  if (!iso(runAt)) throw new Error('Invalid tracker time');
  const state = parseRoomState(previous), file = parseRoomNotifications(previousNotifications), choices = roomChoices(parseWalletHistory(history)), old = new Map(state.watches.map(w => [watchKey(w.watch), w])), seen = new Map(observations.map(o => [watchKey(o.watch), o]));
  const ids = new Set(file.notifications.map(n => n.id)), added: RoomNotification[] = [];
  const watches = choices.map((choice): RoomWatchState => {
    const { alert, ...watch } = choice, existing = old.get(watchKey(watch)), prior = existing?.watch.ruleUpdatedAt === watch.ruleUpdatedAt ? existing : undefined, o = seen.get(watchKey(watch));
    if (prior && prior.checkedAt >= runAt) return prior;
    if (!o || o.watch.ruleUpdatedAt !== watch.ruleUpdatedAt) return prior ?? { watch, checkedAt: runAt, status: 'pending' };
    const { message: _m, ...kept } = prior ?? { watch };
    if (o.status !== 'ok' || !o.coin || !validCoin(o.coin)) return { ...kept, checkedAt: o.checkedAt, status: o.status === 'ok' ? 'error' : o.status, ...(o.message ? { message: o.message } : {}) };
    // A node that is behind answered with an older block than the last time.
    if (prior?.blockNumber && BigInt(o.blockNumber) < BigInt(prior.blockNumber)) return { ...kept, checkedAt: o.checkedAt, status: 'ok' };
    const { memory, told } = advanceRoomAlert(prior ?? {}, fitsNow(o.coin), alert.least, o.checkedAt);
    if (told) {
      const id = createHash('sha256').update(JSON.stringify([watchKey(watch), watch.ruleUpdatedAt, told, o.blockNumber])).digest('hex'), { ruleUpdatedAt: _r, ...scope } = watch;
      if (!ids.has(id)) { ids.add(id); added.push({ id, type: 'room', ...scope, timestamp: o.checkedAt, text: roomText(told, choice, o.coin, prior?.now, o.priceUsd, o.checkedAt) }); }
    }
    return { watch, checkedAt: o.checkedAt, status: 'ok', blockNumber: o.blockNumber, now: { cap: o.coin.cap, free: o.coin.free, open: o.coin.open, at: o.checkedAt }, ...memory };
  });
  const advance = (choices.length > 0 || state.watches.length > 0) && (!state.lastRunAt || runAt >= state.lastRunAt);
  return { state: { version: 1 as const, lastRunAt: advance ? runAt : state.lastRunAt, ...alertRunMetadata(state, runAt, runEvent, advance), watches }, notifications: { ...file, notifications: added.length ? [...file.notifications, ...added].slice(-KEPT) : file.notifications }, added: added.length };
}
export const publishRoomAlerts = (observations: RoomObservation[], runAt: string, options: TrackerPublishOptions) => publishTrackerFiles(runAt, options, { statePath: ROOM_STATE_PATH, notificationsPath: ROOM_NOTIFICATIONS_PATH, label: 'room in full markets', transition: (history, state, notifications) => advanceRoomAlerts(history, parseRoomState(state), parseRoomNotifications(notifications), observations, runAt, options.eventName) });
