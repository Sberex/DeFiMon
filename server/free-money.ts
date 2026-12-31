import parameters from '../config/config.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { alertRunMetadata, isAlertRunEvent, type AlertRunEvent } from './alert-run.js';
import { defaultAlertRules, presentRules, watchKey } from '../src/alert-rules.js';
import { marketAlertsSupported } from '../src/alert-support.js';
import { networkNames } from '../src/networks.js';
import { parseWalletHistory, type WalletHistoryFile } from '../src/wallet-history.js';
import type { BorrowRoom, FreeMoneyObservation, FreeMoneyReading, FreeMoneyWatch } from './free-money-reader.js';
import { publishTrackerFiles, type TrackerPublishOptions } from './tracker-files.js';
/**
 * "Free money in your market" (docs/alerts/telegram-alerts.md): what can be borrowed or taken out right now. A message when it is less
 * than your deposit, and when it halved or grew by half since the last message. Free money moves every hour, so everything else is silence.
 * "You can borrow more" is the second alert here: a message at once when a market falls under its target, where borrowing is cheap again.
 */
export const FREE_MONEY_STATE_PATH = 'analysis/free-money-state.json', FREE_MONEY_NOTIFICATIONS_PATH = 'analysis/free-money-notifications.json';
const settings = parameters.alerts, DAY = 86_400_000;
const FELL = 1 - settings.freeMoneyFallPercent / 100, GREW = 1 + settings.freeMoneyRisePercent / 100, WAIT = settings.freeMoneyWaitDays * DAY;
const UNDER = settings.borrowMoreBelowTargetPoints / 100, AGAIN = settings.borrowMoreAgainTimes, OPEN_WAIT = settings.borrowMoreWaitMinutes * 60_000;
/** A change smaller than this part of what the wallet has there is not told, whatever it is in percent. */
const SMALL = 0.1;
/** Less to borrow than this part of your loan is not worth a message. */
const WORTH = 0.01;
/** `opened` and `more` belong to "You can borrow more", the others to "Free money in your market". */
export type FreeMoneyKind = 'short' | 'fell' | 'grew' | 'opened' | 'more';
interface Moment { rawAmount: string; at: string }
export interface FreeMoneyMarket extends FreeMoneyReading {
  checkedAt: string; blockNumber: string;
  /** What later amounts are compared with: the first reading, then the one of the last message. */ base: Moment;
  /** Told that the deposit can't be taken out as a whole, and it still can't. */ short: boolean;
  /** What the last reading showed. It is told when the next one agrees. */ next?: FreeMoneyKind;
  /** When the last message was written, and when the last one about a deposit that can't be taken out. */ toldAt?: string; shortAt?: string;
  /** The last reading at the target or above it, or with nothing to borrow. It is gone once the market opened and that was told. */ full?: Moment;
  /** What could be borrowed at the last message about it, in whole coins, or at the first reading. */ offered?: Moment & { amount: number };
  /** When the last message about a market that opened was written. */ openedAt?: string;
}
export interface FreeMoneyWatchState { watch: FreeMoneyWatch; checkedAt: string; status: FreeMoneyObservation['status'] | 'pending'; message?: string; markets: FreeMoneyMarket[] }
export interface FreeMoneyState { version: 1; lastRunAt: string | null; lastRunEvent?: string; lastScheduledRunAt?: string | null; lastExternalRunAt?: string | null; watches: FreeMoneyWatchState[] }
export interface FreeMoneyAlert { id: string; type: 'free-money'; kind: FreeMoneyKind; address: string; network: FreeMoneyWatch['network']; protocol: string; positionId: string; timestamp: string; text: string }
export interface FreeMoneyAlerts { version: 1; notifications: FreeMoneyAlert[] }
export const emptyFreeMoneyState = (): FreeMoneyState => ({ version: 1, lastRunAt: null, watches: [] }), emptyFreeMoneyAlerts = (): FreeMoneyAlerts => ({ version: 1, notifications: [] });

const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v, raw = (v: unknown): v is string => typeof v === 'string' && /^\d+$/.test(v), contract = (v: unknown) => typeof v === 'string' && /^0x[\da-f]{40}$/i.test(v);
const numberOrNull = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v), KINDS: FreeMoneyKind[] = ['short', 'fell', 'grew', 'opened', 'more'];
const marketKey = (q: FreeMoneyReading) => `${q.market.toLowerCase()}:${q.token.toLowerCase()}`;
const coins = (rawAmount: string, decimals: number) => Number(rawAmount) / 10 ** decimals;
const amount = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0, validRoom = (r: BorrowRoom | null | undefined) => r == null || amount(r.target) && amount(r.use) && amount(r.amount) && typeof r.limited === 'boolean' && numberOrNull(r.apr);
const validMoment = (m: Moment | undefined) => m === undefined || !!m && raw(m.rawAmount) && iso(m.at);
const validReading = (q: FreeMoneyReading) => !!q && typeof q.market === 'string' && q.market.length > 0 && contract(q.marketAddress) && contract(q.token) && typeof q.symbol === 'string' && q.symbol.length > 0 && q.symbol.length <= 128 && Number.isInteger(q.decimals) && q.decimals >= 0 && q.decimals <= 36 && raw(q.rawAmount) && typeof q.label === 'string' && typeof q.note === 'string' && numberOrNull(q.borrowApr ?? null) && ['lent', 'borrowed'].includes(q.side) && numberOrNull(q.own) && validRoom(q.room);
/** The saved scope of a watch, with the checks of the wallet history. */
const validWatch = (w: FreeMoneyWatch, at: string) => { parseWalletHistory({ version: 1, wallets: [{ address: w?.address, lastCheckedAt: at, manualLiquidationPrices: [], alerts: [{ network: w?.network, protocol: w?.protocol, positionId: w?.positionId, updatedAt: w?.ruleUpdatedAt, rules: defaultAlertRules() }] }] }); };
export function parseFreeMoneyState(value: unknown): FreeMoneyState {
  const f = value as FreeMoneyState, seen = new Set<string>();
  if (!f || f.version !== 1 || !(f.lastRunAt === null || iso(f.lastRunAt)) || f.lastScheduledRunAt != null && !iso(f.lastScheduledRunAt) || f.lastRunEvent !== undefined && !isAlertRunEvent(f.lastRunEvent) || f.lastExternalRunAt != null && !iso(f.lastExternalRunAt) || !Array.isArray(f.watches)) throw Error('Invalid free money state; existing file was not replaced.');
  for (const w of f.watches) {
    validWatch(w.watch, w.checkedAt); const key = watchKey(w.watch), markets = new Set<string>();
    if (!iso(w.checkedAt) || !['ok', 'error', 'inactive', 'unsupported', 'pending'].includes(w.status) || !Array.isArray(w.markets) || seen.has(key)) throw Error('Invalid free money watch');
    seen.add(key);
    for (const m of w.markets) {
      if (!validReading(m) || !iso(m.checkedAt) || !raw(m.blockNumber) || !m.base || !raw(m.base.rawAmount) || !iso(m.base.at) || typeof m.short !== 'boolean' || m.next !== undefined && !KINDS.includes(m.next) || m.toldAt !== undefined && !iso(m.toldAt) || m.shortAt !== undefined && !iso(m.shortAt) || m.openedAt !== undefined && !iso(m.openedAt) || !validMoment(m.full) || !validMoment(m.offered) || m.offered !== undefined && !amount(m.offered.amount) || markets.has(marketKey(m))) throw Error('Invalid free money market');
      markets.add(marketKey(m));
    }
  }
  return structuredClone(f);
}
export function parseFreeMoneyAlerts(value: unknown): FreeMoneyAlerts {
  const f = value as FreeMoneyAlerts, ids = new Set<string>();
  if (!f || f.version !== 1 || !Array.isArray(f.notifications) || f.notifications.some(n => !n || !/^[\da-f]{64}$/.test(n.id) || ids.has(n.id) || !ids.add(n.id) || n.type !== 'free-money' || !KINDS.includes(n.kind) || !iso(n.timestamp) || typeof n.text !== 'string')) throw Error('Invalid free money alerts; existing file was not replaced.');
  for (const n of f.notifications) validWatch({ ...n, ruleUpdatedAt: n.timestamp }, n.timestamp);
  return structuredClone(f);
}
export function freeMoneyWatches(history: WalletHistoryFile): FreeMoneyWatch[] {
  return parseWalletHistory(history).wallets.flatMap(w => (w.alerts ?? []).flatMap(a => {
    const { freeMoney: changes, borrowMore } = presentRules(a.rules);
    return !a.rules.rysk && (changes || borrowMore) && marketAlertsSupported(a.network, a.protocol, a.positionId) ? [{ address: w.address, network: a.network, protocol: a.protocol, positionId: a.positionId, ruleUpdatedAt: a.updatedAt, changes, borrowMore }] : [];
  }));
}

const kyiv = (at: string) => new Date(at).toLocaleString('en-GB', { timeZone: 'Europe/Kiev', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const shown = (v: number) => v.toLocaleString('en-US', Math.abs(v) >= 1000 ? { maximumFractionDigits: 0 } : { maximumSignificantDigits: 4 });
const percent = (v: number) => String(Number(v.toFixed(1)));
const TITLE: Record<FreeMoneyKind, string> = { short: 'You can’t take out your whole deposit now', fell: `Free money in your market fell by ${percent(settings.freeMoneyFallPercent)}% or more`, grew: `Free money in your market grew by ${percent(settings.freeMoneyRisePercent)}% or more`, opened: 'You can borrow more now', more: 'Now you can borrow even more' };
/** What the message is good for. */
const MEANING: Record<FreeMoneyReading['side'], Record<FreeMoneyKind, string>> = {
  lent: { short: 'The rest can be taken out when borrowers pay back or others deposit.', fell: 'If more of it is borrowed, you may have to wait to take your deposit out.', grew: 'There is more room to take your deposit out.', opened: '', more: '' },
  borrowed: { opened: 'A larger loan lowers your health factor, so look at it first.', more: 'A larger loan lowers your health factor, so look at it first.', short: '', fell: 'A market with little free money charges more for loans.', grew: 'There is more room to borrow, and the rate may fall.' },
};
/** How far the market is from its target, and what fits in before it is back there. */
const roomText = (r: BorrowRoom, symbol: string, apr: number | null | undefined) => [`Lent out: ${percent(r.use * 100)}% of the market, its target is ${percent(r.target * 100)}%`,
  r.limited ? `You can borrow about ${shown(r.amount)} ${symbol}. The lender’s limits leave no more` : `You can borrow about ${shown(r.amount)} ${symbol} before it is back at the target`,
  apr == null ? '' : `Borrow APR: ${(apr * 100).toFixed(2)}%${r.apr === null || r.limited ? '' : `, about ${(r.apr * 100).toFixed(2)}% once all of that is borrowed`}`];
function alertText(kind: FreeMoneyKind, w: FreeMoneyWatch, protocol: string, m: FreeMoneyMarket, now: FreeMoneyReading, at: string): string {
  const before = (kind === 'opened' ? m.full : kind === 'more' ? m.offered : undefined) ?? m.base, free = coins(now.rawAmount, now.decimals), symbol = now.symbol.replace(/\s+/g, ' ').trim(), label = now.label.replace(/\s+/g, ' ').trim().slice(0, 200);
  return [TITLE[kind], `Wallet: ${w.address}`, `Chain: ${networkNames[w.network]}`, `Market: ${label.toLowerCase().startsWith(protocol.toLowerCase()) ? label : `${protocol} · ${label}`}`,
    ...(kind === 'opened' || kind === 'more' ? roomText(now.room!, symbol, now.borrowApr) : []),
    kind === 'short' ? `Free now: ${shown(free)} of your ${shown(now.own!)} ${symbol}` : `Free now: ${shown(free)} ${symbol}, it was ${shown(coins(before.rawAmount, m.decimals))} on ${kyiv(before.at)}`,
    kind === 'short' || !now.own ? '' : `Your ${now.side === 'lent' ? 'deposit' : 'loan'} here: ${shown(now.own)} ${symbol}`, now.borrowApr == null || kind === 'opened' || kind === 'more' ? '' : `Borrow APR: ${(now.borrowApr * 100).toFixed(2)}%`,
    MEANING[now.side][kind], `Observed: ${kyiv(at)} (Kyiv)`].filter(Boolean).join('\n');
}
type Room = Pick<FreeMoneyMarket, 'full' | 'offered' | 'openedAt'>;
/**
 * "You can borrow more": one reading is enough, because a market can be full again within minutes. It is told when the market falls under its
 * target after it was there, and once more when twice as much can be borrowed. A market that was open from the start is no news.
 */
function advanceRoom(prior: FreeMoneyMarket | undefined, q: FreeMoneyReading, at: string): { room: Room; told?: 'opened' | 'more' } {
  const { full, offered, openedAt } = prior ?? {}, kept: Room = { ...(full ? { full } : {}), ...(offered ? { offered } : {}), ...(openedAt ? { openedAt } : {}) }, r = q.room;
  if (!r || q.side !== 'borrowed') return { room: kept };
  const now: Moment = { rawAmount: q.rawAmount, at }, since = openedAt ? { openedAt } : {};
  if (r.use >= r.target || r.amount <= 0) return { room: { ...since, full: now } };
  if (!full && !offered) return { room: { ...since, offered: { ...now, amount: r.amount } } };
  const worth = r.use <= r.target - UNDER && r.amount >= (q.own ?? 0) * WORTH;
  if (worth && full && (!openedAt || Date.parse(at) - Date.parse(openedAt) >= OPEN_WAIT)) return { room: { offered: { ...now, amount: r.amount }, openedAt: at }, told: 'opened' };
  if (worth && !full && r.amount >= offered!.amount * AGAIN) return { room: { ...since, offered: { ...now, amount: r.amount } }, told: 'more' };
  return { room: kept };
}
/** One reading of one market: its new state, and what to tell. Two readings in a row must agree on a change of the free money. */
export function advanceMarket(prior: FreeMoneyMarket | undefined, q: FreeMoneyReading, at: string, blockNumber: string, tell: Pick<FreeMoneyWatch, 'changes' | 'borrowMore'> = {}): { market: FreeMoneyMarket; told?: FreeMoneyKind } {
  const { room, told } = tell.borrowMore ? advanceRoom(prior, q, at) : { room: {}, told: undefined };
  if (!told) { const next = tell.changes !== false ? advanceChanges(prior, q, at, blockNumber) : { market: { ...q, checkedAt: at, blockNumber, base: prior?.base ?? { rawAmount: q.rawAmount, at }, short: false } }; return { ...next, market: { ...next.market, ...room } }; }
  // This message says how much is free now, so later changes are compared with it.
  return { market: { ...q, checkedAt: at, blockNumber, base: { rawAmount: q.rawAmount, at }, short: false, ...(prior?.toldAt ? { toldAt: prior.toldAt } : {}), ...room }, told };
}
function advanceChanges(prior: FreeMoneyMarket | undefined, q: FreeMoneyReading, at: string, blockNumber: string): { market: FreeMoneyMarket; told?: FreeMoneyKind } {
  const { toldAt, shortAt } = prior ?? {}, base = prior?.base ?? { rawAmount: q.rawAmount, at }, market: FreeMoneyMarket = { ...q, checkedAt: at, blockNumber, base, short: prior?.short ?? false, ...(toldAt ? { toldAt } : {}), ...(shortAt ? { shortAt } : {}) };
  const free = coins(q.rawAmount, q.decimals), before = coins(base.rawAmount, q.decimals), own = q.own ?? 0, short = q.side === 'lent' && own > 0 && free < own * (1 - 1e-6), felt = Math.abs(free - before) >= own * SMALL;
  if (!short) market.short = false;
  const kind = short && !market.short ? 'short' : felt && free < before && free <= before * FELL ? 'fell' : felt && free > before && free >= before * GREW ? 'grew' : undefined;
  if (!kind) return { market };
  market.next = kind;
  // A deposit that is stuck is told at once, also right after a message about a change.
  const [last, wait] = kind === 'short' ? [shortAt, DAY] : [toldAt, WAIT];
  if (prior?.next !== kind || last && Date.parse(at) - Date.parse(last) < wait) return { market };
  delete market.next; return { market: { ...market, base: { rawAmount: q.rawAmount, at }, short, toldAt: at, ...(kind === 'short' ? { shortAt: at } : {}) }, told: kind };
}
export function advanceFreeMoney(history: WalletHistoryFile, previous: FreeMoneyState, previousAlerts: FreeMoneyAlerts, observations: FreeMoneyObservation[], runAt: string, runEvent?: AlertRunEvent, protocolName: (id: string) => string = id => id) {
  if (!iso(runAt)) throw Error('Invalid tracker time');
  const state = parseFreeMoneyState(previous), alerts = parseFreeMoneyAlerts(previousAlerts), enabled = freeMoneyWatches(history), old = new Map(state.watches.map(w => [watchKey(w.watch), w])), incoming = new Map(observations.map(o => [watchKey(o.watch), o]));
  const ids = new Set(alerts.notifications.map(n => n.id)); let added = 0;
  const watches = enabled.map((watch): FreeMoneyWatchState => {
    const key = watchKey(watch), existing = old.get(key), seen = incoming.get(key), prior = existing?.watch.ruleUpdatedAt === watch.ruleUpdatedAt ? existing : undefined;
    if (prior && prior.checkedAt >= runAt) return prior;
    if (!seen || seen.watch.ruleUpdatedAt !== watch.ruleUpdatedAt) return prior ?? { watch, checkedAt: runAt, status: 'pending', markets: [] };
    if (!iso(seen.checkedAt) || !raw(seen.blockNumber) || seen.checkedAt > runAt || seen.readings.some(q => !validReading(q))) throw Error('Invalid free money observation');
    if (seen.status !== 'ok') return { watch, checkedAt: seen.checkedAt, status: seen.status, ...(seen.message ? { message: seen.message } : {}), markets: seen.status === 'inactive' ? [] : prior?.markets ?? [] };
    if (!seen.readings.length) return { watch, checkedAt: seen.checkedAt, status: 'error', message: 'No verified readings; the last ones are kept.', markets: prior?.markets ?? [] };
    const last = new Map((prior?.markets ?? []).map(m => [marketKey(m), m]));
    const markets = seen.readings.map(q => {
      const before = last.get(marketKey(q)), same = before && before.decimals === q.decimals && before.side === q.side ? before : undefined;
      if (same && BigInt(seen.blockNumber) <= BigInt(same.blockNumber)) return same;
      const step = advanceMarket(same, q, seen.checkedAt, seen.blockNumber, watch);
      if (step.told) {
        const id = createHash('sha256').update(JSON.stringify([key, marketKey(q), watch.ruleUpdatedAt, step.told, seen.blockNumber])).digest('hex');
        if (!ids.has(id)) { ids.add(id); added++; alerts.notifications.push({ id, type: 'free-money', kind: step.told, address: watch.address, network: watch.network, protocol: watch.protocol, positionId: watch.positionId, timestamp: seen.checkedAt, text: alertText(step.told, watch, protocolName(watch.protocol), same ?? step.market, q, seen.checkedAt) }); }
      }
      return step.market;
    });
    return { watch, checkedAt: seen.checkedAt, status: 'ok', markets };
  });
  const advance = (enabled.length > 0 || state.watches.length > 0) && (!state.lastRunAt || runAt >= state.lastRunAt);
  return { state: { version: 1 as const, lastRunAt: advance ? runAt : state.lastRunAt, ...alertRunMetadata(state, runAt, runEvent, advance), watches }, notifications: alerts, added };
}
export const publishFreeMoney = (observations: FreeMoneyObservation[], runAt: string, options: TrackerPublishOptions, protocolName?: (id: string) => string) => publishTrackerFiles(runAt, options, { statePath: FREE_MONEY_STATE_PATH, notificationsPath: FREE_MONEY_NOTIFICATIONS_PATH, label: 'free money', transition: (history, state, alerts) => advanceFreeMoney(history, parseFreeMoneyState(state), parseFreeMoneyAlerts(alerts), observations, runAt, options.eventName, protocolName) });
