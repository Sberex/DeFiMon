import parameters from '../config/config.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import type { Crossing } from '../src/limits.js';
/**
 * "Tell me when a limit is crossed or a position weakens" (DeFiMon Manifest, step 8). The daily History rebuild checks the
 * wallet and writes one message for everything that is newly over its limit; the alert monitor sends it to Telegram.
 */
export const LIMIT_ALERTS_PATH = 'limit-alerts.json';
export interface LimitAlert { id: string; type: 'limit'; address: string; timestamp: string; text: string }
export interface LimitWatch { address: string; /** When the alert was turned on: a new start tells everything that is over again. */ since: string; /** Each crossing told, and the last check that still found it. */ seen: Record<string, string> }
export interface LimitAlertFile { version: 1; watches: LimitWatch[]; notifications: LimitAlert[] }
export const emptyLimitAlerts = (): LimitAlertFile => ({ version: 1, watches: [], notifications: [] });
/** A limit crossed again within this time is the same crossing. A value close to its limit would otherwise send a message every other day. */
const SAME_CROSSING_MS = parameters.alerts.sameWarningDays * 86_400_000, MOST_LISTED = parameters.alerts.mostWarningsInMessage, KEPT = 200;
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v, address = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]{40}$/.test(v);
export function parseLimitAlerts(value: unknown): LimitAlertFile {
  const f = value as LimitAlertFile, ids = new Set<string>();
  if (!f || f.version !== 1 || !Array.isArray(f.watches) || !Array.isArray(f.notifications)
    || f.watches.some(w => !w || !address(w.address) || !iso(w.since) || !w.seen || typeof w.seen !== 'object' || Object.values(w.seen).some(at => !iso(at)))
    || f.notifications.some(n => !n || !/^[\da-f]{64}$/.test(n.id) || ids.has(n.id) || !ids.add(n.id) || n.type !== 'limit' || !address(n.address) || !iso(n.timestamp) || typeof n.text !== 'string')) throw new Error('Invalid limit alerts; existing records retained.');
  return structuredClone(f);
}
/** Adds one check of one wallet. A message is written only for what was not told before. */
export function advanceLimitAlerts(file: LimitAlertFile, wallet: { address: string; since: string }, found: Crossing[], at: string): { file: LimitAlertFile; told: number } {
  const next = parseLimitAlerts(file), old = next.watches.find(w => w.address === wallet.address), before = old?.since === wallet.since ? old.seen : {};
  const kept = Object.fromEntries(Object.entries(before).filter(([, last]) => Date.parse(at) - Date.parse(last) < SAME_CROSSING_MS)), fresh = found.filter(c => !kept[c.id]);
  const seen = { ...kept, ...Object.fromEntries(found.map(c => [c.id, at])) };
  next.watches = [...next.watches.filter(w => w.address !== wallet.address), { address: wallet.address, since: wallet.since, seen }];
  if (fresh.length) {
    const time = new Date(at).toLocaleString('en-GB', { timeZone: 'Europe/Kiev', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    const text = [`DeFiMon · ${fresh.length === 1 ? 'One new warning' : `${fresh.length} new warnings`}`, `Wallet: ${wallet.address}`, ...fresh.slice(0, MOST_LISTED).map(c => `• ${c.text}`), ...(fresh.length > MOST_LISTED ? [`• and ${fresh.length - MOST_LISTED} more`] : []), `Checked: ${time} (Kyiv)`].join('\n');
    next.notifications.push({ id: createHash('sha256').update(JSON.stringify([wallet.address, wallet.since, at, fresh.map(c => c.id)])).digest('hex'), type: 'limit', address: wallet.address, timestamp: at, text });
    next.notifications = next.notifications.slice(-KEPT);
  }
  return { file: next, told: fresh.length };
}
