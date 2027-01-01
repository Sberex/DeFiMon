import { presentRules, type PositionAlerts } from './alert-rules';
import { roomPositionId } from './room-alerts';
import type { SavedWallet } from './wallet-history';
interface MonitorState {
  version: 1; lastRunAt: string | null; lastRunEvent?: string; lastScheduledRunAt?: string | null; lastExternalRunAt?: string | null;
  watches: { watch: { address: string; network: string; protocol: string; positionId: string; ruleUpdatedAt: string }; checkedAt: string; status: string }[];
}
const date = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v));
/** The parts of the 5-minute check: what a position owes and earns, the free money of its market, and the room in full markets. */
export type MonitorKind = 'positions' | 'free-money' | 'room';
const NAMES: Record<MonitorKind, string> = { positions: 'position', 'free-money': 'free money', room: 'full market' };
const watchedBy = (kind: MonitorKind, saved: PositionAlerts) => { const r = presentRules(saved.rules); return !saved.rules.rysk && (kind === 'free-money' ? r.freeMoney || r.borrowMore : r.forcedSale || r.costsBelowPercent !== null); };
export const monitoredAlerts = (wallet: SavedWallet, kind: MonitorKind): Pick<PositionAlerts, 'network' | 'protocol' | 'positionId' | 'updatedAt'>[] => kind === 'room'
  ? (wallet.roomAlerts ?? []).filter(a => a.enabled).map(a => ({ network: a.network, protocol: a.protocol, positionId: roomPositionId(a), updatedAt: a.updatedAt })) : (wallet.alerts ?? []).filter(a => watchedBy(kind, a));
export function monitorStatus(value: unknown, wallet: SavedWallet, now = Date.now(), kind: MonitorKind = 'positions') {
  const name = NAMES[kind], what = kind === 'room' ? 'markets' : 'enabled positions', label = name[0].toUpperCase() + name.slice(1), rules = monitoredAlerts(wallet, kind);
  if (!rules.length) return { warning: false, text: `No ${name} alerts are enabled for this wallet.`, lastRunAt: null, lastScheduledRunAt: null, lastExternalRunAt: null };
  const s = value as MonitorState;
  if (!s || s.version !== 1 || !(s.lastRunAt === null || date(s.lastRunAt)) || !(s.lastScheduledRunAt == null || date(s.lastScheduledRunAt)) || !(s.lastExternalRunAt == null || date(s.lastExternalRunAt)) || !Array.isArray(s.watches) || s.watches.some(w => !w?.watch || typeof w.watch.address !== 'string' || typeof w.watch.positionId !== 'string' || !date(w.checkedAt))) return { warning: true, text: `${label} monitoring status could not be verified.`, lastRunAt: null, lastScheduledRunAt: null, lastExternalRunAt: null };
  const common = { lastRunAt: s.lastRunAt, lastScheduledRunAt: s.lastScheduledRunAt ?? null, lastExternalRunAt: s.lastExternalRunAt ?? null };
  const automaticAt = [s.lastScheduledRunAt, s.lastExternalRunAt].filter((v): v is string => !!v).sort((a,b) => Date.parse(b) - Date.parse(a))[0];
  if (!automaticAt) return { ...common, warning: true, text: `Scheduled ${name} monitoring is not confirmed: no scheduled run has been recorded and no external trigger has been recorded. A successful manual check does not confirm the schedule is running.` };
  if (now - Date.parse(automaticAt) > 15 * 60000) return { ...common, warning: true, text: `Scheduled ${name} monitoring is overdue: no GitHub cron or external-triggered check has been recorded in the last 15 minutes.` };
  const matched = rules.map(rule => s.watches.find(w => w.watch.address.toLowerCase() === wallet.address.toLowerCase() && w.watch.network === rule.network && w.watch.protocol === rule.protocol && w.watch.positionId.toLowerCase() === rule.positionId.toLowerCase() && w.watch.ruleUpdatedAt === rule.updatedAt));
  if (matched.some(w => !w || now - Date.parse(w.checkedAt) > 15 * 60000)) return { ...common, warning: true, text: `One or more enabled ${name} alerts are waiting for a recent check with their current preferences.` };
  if (matched.some(w => w?.status !== 'ok')) return { ...common, warning: true, text: `One or more enabled ${name} alerts could not be verified or are inactive.` };
  return { ...common, warning: false, text: automaticAt === s.lastExternalRunAt ? `Recent externally triggered ${name} checks are recorded for your ${what}.` : `Recent scheduled ${name} checks are confirmed for your ${what}.` };
}
/** The part of a monitor state file one wallet may see: run times and that wallet's own watches only. */
export function walletMonitorState(value: unknown, address: string): unknown {
  const s = value as Partial<MonitorState> | null;
  if (!s || typeof s !== 'object' || !Array.isArray(s.watches)) return { version: s?.version ?? null, lastRunAt: s?.lastRunAt ?? null, watches: [] };
  const own = address.toLowerCase();
  return {
    version: s.version, lastRunAt: s.lastRunAt ?? null, lastScheduledRunAt: s.lastScheduledRunAt ?? null, lastExternalRunAt: s.lastExternalRunAt ?? null,
    watches: s.watches.filter(w => typeof w?.watch?.address === 'string' && w.watch.address.toLowerCase() === own)
      .map(w => ({ watch: { address: w.watch.address, network: w.watch.network, protocol: w.watch.protocol, positionId: w.watch.positionId, ruleUpdatedAt: w.watch.ruleUpdatedAt }, checkedAt: w.checkedAt, status: w.status })),
  };
}
