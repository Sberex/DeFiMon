/**
 * Scheduled wallet history saves ("Save wallet history every N hours" in Alerts).
 *
 * Schedule: one save when the box is checked, then one at the next full hour (UTC hour boundary,
 * which is also the full hour in Kyiv), then every N hours after that full hour. For example,
 * checked at 08:23 with N = 3: saves at 08:23, 09:00, 12:00, 15:00… One last save happens when
 * the box is unchecked. Missed slots (delayed or skipped scheduler runs) are not replayed: a run
 * saves at most once, for the latest slot that is due.
 */
export interface HistorySchedule {
  enabled: boolean;
  intervalHours: number;
  /** When the box was last checked: anchors the schedule. */
  enabledAt: string;
  /** When the preference was last changed by the user (merge order). */
  updatedAt: string;
  /** Latest successful snapshot, written by the server or the scheduler. */
  lastSavedAt?: string;
  lastSavedFile?: string;
  /** Latest extra save from a person's Check wallet / Refresh (`reason: manual`). Kept apart from `lastSavedAt` so it never skips a scheduled slot. */
  lastManualSavedAt?: string;
}
export interface HistoryScheduleInput { enabled: boolean; intervalHours: number }
/** `manual`: an extra save when a person checks or refreshes a wallet that has scheduled saves on. */
export type WalletSnapshotReason = 'enabled' | 'scheduled' | 'disabled' | 'manual';
export const HISTORY_SNAPSHOT_DIRECTORY = 'analysis/wallet-history';
const HOUR = 3_600_000;
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const validInterval = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 1;
export function parseHistoryScheduleInput(value: unknown): HistoryScheduleInput {
  const fail = () => { throw new Error('Enter a whole number of hours, 1 or more.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const v = value as Record<string, unknown>;
  if (!Object.keys(v).every(k => k === 'enabled' || k === 'intervalHours') || typeof v.enabled !== 'boolean' || !validInterval(v.intervalHours)) return fail();
  return { enabled: v.enabled, intervalHours: v.intervalHours };
}
const snapshotFile = /^(analysis\/wallet-history\/|google-drive:)0x[0-9a-f]{40}-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.json$/;
export function parseHistorySchedule(value: unknown): HistorySchedule {
  const fail = () => { throw new Error('Wallet history schedule is invalid.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const v = value as Record<string, unknown>;
  if (!Object.keys(v).every(k => ['enabled', 'intervalHours', 'enabledAt', 'updatedAt', 'lastSavedAt', 'lastSavedFile', 'lastManualSavedAt'].includes(k))) return fail();
  if (typeof v.enabled !== 'boolean' || !validInterval(v.intervalHours) || !iso(v.enabledAt) || !iso(v.updatedAt)) return fail();
  if (v.lastSavedAt !== undefined && !iso(v.lastSavedAt)) return fail();
  if (v.lastSavedFile !== undefined && (typeof v.lastSavedFile !== 'string' || !snapshotFile.test(v.lastSavedFile))) return fail();
  if (v.lastManualSavedAt !== undefined && !iso(v.lastManualSavedAt)) return fail();
  return { enabled: v.enabled, intervalHours: v.intervalHours, enabledAt: v.enabledAt, updatedAt: v.updatedAt, ...(v.lastSavedAt ? { lastSavedAt: v.lastSavedAt, ...(v.lastSavedFile ? { lastSavedFile: v.lastSavedFile as string } : {}) } : {}), ...(v.lastManualSavedAt ? { lastManualSavedAt: v.lastManualSavedAt } : {}) };
}
/** The newer user preference wins; the latest save is kept independently, so scheduler writes never undo a user change. */
export function mergeHistorySchedule(a: HistorySchedule | undefined, b: HistorySchedule | undefined): HistorySchedule | undefined {
  if (!a || !b) return a ?? b;
  const preference = b.updatedAt >= a.updatedAt ? b : a;
  const saved = (b.lastSavedAt ?? '') >= (a.lastSavedAt ?? '') ? b : a;
  const manual = (b.lastManualSavedAt ?? '') >= (a.lastManualSavedAt ?? '') ? b : a;
  return { enabled: preference.enabled, intervalHours: preference.intervalHours, enabledAt: preference.enabledAt, updatedAt: preference.updatedAt, ...(saved.lastSavedAt ? { lastSavedAt: saved.lastSavedAt, ...(saved.lastSavedFile ? { lastSavedFile: saved.lastSavedFile } : {}) } : {}), ...(manual.lastManualSavedAt ? { lastManualSavedAt: manual.lastManualSavedAt } : {}) };
}
/**
 * Extra saves from a person's Check wallet / Refresh are kept at most once per `minimumIntervalMinutes`
 * (config/config.json `walletHistory.manualSaveMinimumIntervalMinutes`), counted from the last manual save.
 */
export function manualSaveAllowed(lastManualSavedAt: string | undefined, now: number, minimumIntervalMinutes: number): boolean {
  if (!lastManualSavedAt) return true;
  const last = Date.parse(lastManualSavedAt);
  return !Number.isFinite(last) || now - last >= minimumIntervalMinutes * 60_000;
}
/** The first automatic save: the next full hour after the box was checked. */
export function firstScheduledSave(enabledAt: string): number { return Math.floor(Date.parse(enabledAt) / HOUR) * HOUR + HOUR; }
/** The latest slot that has started at `now`, or null before the first slot or when disabled. */
export function latestScheduledSlot(schedule: HistorySchedule, now: number): number | null {
  if (!schedule.enabled) return null;
  const first = firstScheduledSave(schedule.enabledAt), step = schedule.intervalHours * HOUR;
  if (now < first) return null;
  return first + Math.floor((now - first) / step) * step;
}
/** Due when the latest slot has started and no save happened at or after it. */
export function dueScheduledSlot(schedule: HistorySchedule, now: number): number | null {
  const slot = latestScheduledSlot(schedule, now);
  if (slot === null) return null;
  return schedule.lastSavedAt && Date.parse(schedule.lastSavedAt) >= slot ? null : slot;
}
/** The next slot strictly after `now`. */
export function nextScheduledSave(schedule: HistorySchedule, now: number): number | null {
  if (!schedule.enabled) return null;
  const first = firstScheduledSave(schedule.enabledAt);
  if (now < first) return first;
  const slot = latestScheduledSlot(schedule, now)!;
  return slot + schedule.intervalHours * HOUR;
}
/** `analysis/wallet-history/<address>-<UTC time>.json`; colons and dots are replaced so the name works on every file system. */
export function snapshotPath(address: string, savedAt: string): string {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address) || !iso(savedAt)) throw new Error('Invalid wallet snapshot name.');
  return `${HISTORY_SNAPSHOT_DIRECTORY}/${address.toLowerCase()}-${savedAt.replace(/[:.]/g, '-')}.json`;
}
