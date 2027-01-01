import type { Way } from './arrival';
import type { FirstSeen, CheckedFrom, WalletHistoryResponse } from './wallet-history';
import type { UsageDay } from './usage';
/** What the server tells the admin page (docs/website/admin.md, server/admin.ts). */
export interface AdminWallet { address: string; lastCheckedAt: string; firstSeen?: FirstSeen; checkedFrom?: CheckedFrom; /** The ways its visitors came, the latest first. */ ways?: Way[]; /** Daily History rebuild is on. */ history?: true; /** At least one Telegram alert is on. */ alerts?: true; /** The latest known moment at which its owner was signed in. */ signedInAt?: string; /** Its owner chose “Only me”: History and Alerts are closed to others. */ closed?: true }
export interface AdminUsage { at: string; days: { day: string; /** Null: nothing was counted that day. */ counts: UsageDay | null }[]; /** Counts are kept in Google Drive, and the last save worked. */ saved: boolean }
export interface AdminWallets { at: string; wallets: AdminWallet[]; /** Who chose “Only me” could be read. */ choicesRead: boolean; storage: WalletHistoryResponse['persistence'] }
export interface AdminJob { name: string; about: string; url: string; state: 'ok' | 'failed' | 'running' | 'late' | 'unknown'; /** When the last run started. */ at: string | null }
export interface AdminService {
  at: string; startedAt: string; /** The version that runs, as the start of its commit. */ version: string | null; memoryMb: number;
  nodes: 'main' | 'backup' | 'public'; storage: boolean; canSaveSettings: boolean;
  alerts: { lastRunAt: string | null; sent: number; failed: number; lastSentAt: string | null } | null;
  jobs: AdminJob[];
}
export type SettingValue = number | boolean | string | number[] | string[];
export interface SettingChange { path: string[]; value: SettingValue }
export interface AdminSettings {
  /** The file as it is on GitHub, explanations included, and its version there. */ settings: Record<string, unknown>; version: string;
  /** Settings that are saved but that the running server does not have yet. */ waiting: { path: string[]; running: SettingValue | null; saved: SettingValue | null }[];
  log: { at: string; text: string; url: string }[]; canSave: boolean;
}
export interface SettingRow { path: string[]; name: string; about: string; value: SettingValue }
export interface SettingGroup { category: string; group: string; about: string; rows: SettingRow[] }
const isGroup = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** The settings with their explanations, as config.json has them: `// name` stands above `name`, and `// ===== 1. NAME =====` opens a category. */
export function settingGroups(settings: Record<string, unknown>): SettingGroup[] {
  const groups: SettingGroup[] = []; let category = '';
  const rows = (at: Record<string, unknown>, path: string[], about: string): SettingRow[] => Object.entries(at).flatMap(([name, value]): SettingRow[] => {
    if (name.startsWith('//')) return []; const text = typeof at[`// ${name}`] === 'string' ? at[`// ${name}`] as string : '';
    return isGroup(value) ? rows(value, [...path, name], [about, text].filter(Boolean).join(' › ')) : [{ path: [...path, name], name: [...path.slice(1), name].join(' › '), about: about ? `${about}: ${text}` : text, value: value as SettingValue }];
  });
  for (const [name, value] of Object.entries(settings)) {
    const title = /^\/\/ ===== \d+\. (.+) =====$/.exec(name)?.[1]; if (title) { category = title.charAt(0) + title.slice(1).toLowerCase(); continue; }
    if (name.startsWith('//')) continue;
    groups.push({ category, group: name, about: String(settings[`// ${name}`] ?? ''), rows: isGroup(value) ? rows(value, [name], '') : [{ path: [name], name, about: '', value: value as SettingValue }] });
  }
  return groups;
}
export const settingAt = (settings: unknown, path: readonly string[]): unknown => path.reduce<unknown>((at, name) => isGroup(at) && Object.hasOwn(at, name) ? at[name] : undefined, settings);
export const sameSetting = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
export const settingText = (value: unknown): string => value === null || value === undefined ? 'none' : typeof value === 'boolean' ? value ? 'on' : 'off' : Array.isArray(value) ? value.join(', ') : String(value);
/** What a person typed, in the kind of value the setting has. Null when it does not fit. */
export function parseSetting(text: string, like: SettingValue): SettingValue | null {
  const number = (t: string) => /^-?\d+(\.\d+)?$/.test(t.trim()) ? Number(t) : null, t = text.trim();
  if (typeof like === 'number') return number(t); if (typeof like === 'string') return t || null; if (typeof like === 'boolean') return null;
  const parts = t.split(',').map(p => p.trim()).filter(Boolean); if (!parts.length) return null;
  if (typeof like[0] === 'string') return parts; const numbers = parts.map(number); return numbers.every(n => n !== null) ? numbers as number[] : null;
}
