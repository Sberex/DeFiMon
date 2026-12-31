import parameters from '../config/config.json' with { type: 'json' };
import { createHash } from 'node:crypto';
import { alertRunMetadata, isAlertRunEvent, type AlertRunEvent } from './alert-run.js';
import { parseWalletHistory, type WalletHistoryFile } from '../src/wallet-history.js';
import { defaultAlertRules, presentRules, watchKey } from '../src/alert-rules.js';
import { annualizedNplApr, borrowApr as assetBorrowApr, positionMonthlyInterest, supplyApr as assetSupplyApr } from '../src/monthly-interest.js';
import { networkNames } from '../src/networks.js';
import { riskLevelBands } from '../src/app-config.js';
import { dateRisk, daysLeft } from '../src/fixed-term.js';
import { limitsOf, pledged, raisedText, REACT_DAYS, urgentBelow } from '../src/risk-outlook.js';
import { debtLimitText } from '../src/treasury-loan.js';
import type { NetworkId, Portfolio, Position } from '../src/types.js';
import { guardedWallets } from './wallet-guard.js';
/**
 * Position alerts: "A forced sale is near" and "A loan costs more than it earns" (docs/alerts/telegram-alerts.md).
 * A forced sale is near when the loan is High risk by its own limits (config.json `riskLevels`), and urgent when `alerts.urgentPartPercent`
 * of the way from there to the sale is gone. Loans of the same kind were told an hour before in 91% of real sales, against 36% at 1.01 (docs/alerts/alerts.md). The monitor reads the same wallet check the website shows
 * (balances, protocol rates, intrinsic yield and matched Merkl rewards) and evaluates each saved rule.
 * An alert is sent when a condition becomes true (also on the first reading), not again while it stays
 * true, and re-arms once a successful reading shows it is false. Unknown values never count as true or false.
 * What a loan earns is judged by its average over a day, because a rate that jumps for an hour asks for nothing.
 */
type SaleCondition = 'health-factor-below' | 'forced-sale-close';
export type PositionCondition = SaleCondition | 'apr-below';
export const POSITION_CONDITIONS: PositionCondition[] = ['forced-sale-close', 'health-factor-below', 'apr-below'];
/** Told until 31 December 2026. The messages stay in the file. */
const OLD_TYPE = 'position-borrow-apr-above-supply-apr';
/** A loan close to its limit crosses it again and again. The same message waits this long. */
const REPEAT_MS: Partial<Record<PositionCondition, number>> = { 'health-factor-below': parameters.alerts.sameWarningDays * 86_400_000, 'forced-sale-close': parameters.alerts.urgentRepeatDays * 86_400_000 };
/** The part of the way to a forced sale that is left when the urgent message is sent. */
const HOUR = 3_600_000, DAY = 24 * HOUR;
/** An average of a day needs readings in at least this many of its hours. The rest may be a gap in the rewards. */
const HOURS_READ = 8;
const urgentPart = 1 - parameters.alerts.urgentPartPercent / 100;
const isSale = (c: PositionCondition): c is SaleCondition => c === 'health-factor-below' || c === 'forced-sale-close';
export interface PositionWatch {
  address: string; network: NetworkId; protocol: string; positionId: string; ruleUpdatedAt: string;
  healthFactorBelow: boolean; /** "A loan costs more than it earns", null when it is off. */ positionAprBelowPercent: number | null;
  /** Found in a wallet that is watched as a whole, without a rule of its own. */ auto?: true;
}
/** Decimal rates (0.0312 = 3.12%); null when unknown. borrowApr is null without debt. */
export interface PositionMetrics {
  label: string; marketAddress: string | null; suppliedUsd: number | null; debtUsd: number | null; netValueUsd: number | null; monthlyNplUsd: number | null;
  supplyApr: number | null; borrowApr: number | null; healthFactor: number | null; positionApr: number | null;
  /** Whether a forced sale is near; null when the inputs could not be verified. */
  conditions: Record<SaleCondition, boolean | null>;
  /** True when a Merkl reward rate was applied to this position. Older saved results have no value. */
  merklApplied?: boolean;
  /** What a forced-sale message says. Not there without a loan. */
  sale?: SaleFacts;
}
export interface SaleFacts {
  /** The sale can start now: the health factor is 1 or below, or the last day has passed. */ now: boolean;
  /** The label is Lower risk, so the next crossing is told again without a wait. */ lower: boolean;
  /** The health factors under which this loan is High risk, urgent and not at Lower risk. Null where no health factor closes the loan. */ limits: { high: number; urgent: number; lowerFrom: number } | null;
  /** How far the collateral can still fall against the loan. */ fallPercent: number | null;
  /** To be back at Lower risk: pay back this much, or add this much of the same collateral. Null when neither would do. */ repayUsd: number | null; addUsd: number | null;
  /** Why the label is stricter than the health factor alone, or what closes a loan that no price closes. */ why: string | null;
}
/** What a position earned in one hour: the average of its readings, in dollars a month, and its net value. */
export interface EarnedHour { hour: string; monthlyUsd: number; netValueUsd: number; readings: number }
/** The last 24 hours, as a rate for a year and in dollars a day. */
export interface DayAverage { apr: number; usdPerDay: number }
export interface PositionObservation { watch: PositionWatch; checkedAt: string; blockNumber: string | null; status: 'ok' | 'error' | 'inactive'; metrics?: PositionMetrics; message?: string }
export interface PositionWatchState { watch: PositionWatch; checkedAt: string; status: PositionObservation['status'] | 'pending'; message?: string; metrics?: PositionMetrics; active: Record<PositionCondition, boolean | null>;
  /** First unconfirmed reading where a condition was true; it alerts only if the next successful reading agrees. */
  candidates?: Partial<Record<PositionCondition, string>>;
  /** Last reading in which a Merkl reward rate applied to this position. */
  merklSeenAt?: string;
  /** What it earned in each of the last hours. */ earned?: EarnedHour[];
  /** When a message about a forced sale was last written, so that a loan close to its limit does not send one each day. */
  toldAt?: Partial<Record<PositionCondition, string>> }
export interface PositionAlertState { version: 1; lastRunAt: string | null; lastRunEvent?: string; lastScheduledRunAt?: string | null; lastExternalRunAt?: string | null; watches: PositionWatchState[] }
export interface PositionNotification {
  id: string; type: `position-${PositionCondition}` | typeof OLD_TYPE; address: string; network: NetworkId; protocol: string; positionId: string;
  marketLabel: string; marketAddress: string | null; thresholdPercent: number | null; healthFactorThreshold: number | null;
  supplyApr: number | null; borrowApr: number | null; healthFactor: number | null; positionApr: number | null;
  suppliedUsd: number | null; debtUsd: number | null; netValueUsd: number | null; monthlyNplUsd: number | null;
  previousCheckedAt: string | null; timestamp: string; blockNumber: string | null; sale?: SaleFacts; /** Of the last 24 hours. Older messages have none. */ average?: DayAverage;
}
export interface PositionNotifications { version: 1; notifications: PositionNotification[] }
/** A Merkl rate that disappears is treated as a lookup gap (APR rules unknown) for this long before it counts as ended. */
export const MERKL_GAP_GRACE_MS = parameters.alerts.merklGapMinutes * 60_000;
export const emptyPositionAlertState = (): PositionAlertState => ({ version: 1, lastRunAt: null, watches: [] });
export const emptyPositionNotifications = (): PositionNotifications => ({ version: 1, notifications: [] });
const unknownConditions = (): Record<PositionCondition, boolean | null> => ({ 'health-factor-below': null, 'forced-sale-close': null, 'apr-below': null });
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const nullableNumber = (v: unknown) => v === null || finite(v);
const block = (v: unknown) => v === null || typeof v === 'string' && /^\d+$/.test(v);
export const positionConditionEnabled = (w: Pick<PositionWatch, 'healthFactorBelow' | 'positionAprBelowPercent'>, c: PositionCondition) =>
  isSale(c) ? w.healthFactorBelow : w.positionAprBelowPercent !== null;
const sameRules = (a: PositionWatch, b: PositionWatch) => a.ruleUpdatedAt === b.ruleUpdatedAt;
/** The hours of the last day, with this reading in its hour. */
function addReading(earned: EarnedHour[] = [], at: string, m: PositionMetrics, known: boolean): EarnedHour[] {
  const now = Date.parse(at), hour = new Date(Math.floor(now / HOUR) * HOUR).toISOString(), kept = earned.filter(e => Date.parse(e.hour) > now - DAY - HOUR && Date.parse(e.hour) <= now);
  if (!known || m.positionApr === null || m.monthlyNplUsd === null || m.netValueUsd === null) return kept;
  const old = kept.find(e => e.hour === hour), n = old?.readings ?? 0, middle = (before: number | undefined, value: number) => ((before ?? 0) * n + value) / (n + 1);
  return [...kept.filter(e => e.hour !== hour), { hour, monthlyUsd: middle(old?.monthlyUsd, m.monthlyNplUsd), netValueUsd: middle(old?.netValueUsd, m.netValueUsd), readings: n + 1 }];
}
/** Null until the position was watched for a day, and while too many of its hours are unknown. */
export function dayAverage(earned: EarnedHour[], at: string): DayAverage | null {
  const now = Date.parse(at); if (earned.length < HOURS_READ || !earned.some(e => Date.parse(e.hour) <= now - DAY + HOUR)) return null;
  const middle = (of: (e: EarnedHour) => number) => earned.reduce((s, e) => s + of(e), 0) / earned.length, monthly = middle(e => e.monthlyUsd), apr = annualizedNplApr(monthly, middle(e => e.netValueUsd));
  return apr === null ? null : { apr, usdPerDay: monthly * 12 / 365 };
}

/** Positions with rules of their own and, in wallets that are watched as a whole, every loan in `loans` (server/wallet-guard.ts). */
export function enabledPositionWatches(history: WalletHistoryFile, loans: PositionWatch[] = []): PositionWatch[] {
  const parsed = parseWalletHistory(history), watched = new Map(guardedWallets(parsed).map(w => [w.address, w.since]));
  const own = parsed.wallets.flatMap(w => (w.alerts ?? []).filter(a => !a.rules.rysk).flatMap((a): PositionWatch[] => {
    const rules = presentRules(a.rules), healthFactorBelow = rules.forcedSale || watched.has(w.address);
    return healthFactorBelow || rules.costsBelowPercent !== null ? [{ address: w.address, network: a.network, protocol: a.protocol, positionId: a.positionId, ruleUpdatedAt: a.updatedAt, healthFactorBelow, positionAprBelowPercent: rules.costsBelowPercent }] : [];
  })), known = new Set(own.map(watchKey));
  for (const w of loans) { const since = watched.get(w.address), key = watchKey(w); if (w.auto && since && !known.has(key)) { known.add(key); own.push({ ...w, ruleUpdatedAt: since }); } }
  return own;
}

const above0 = (n: number) => finite(n) && n > 0 ? n : null;
type SaleConditions = Pick<PositionMetrics['conditions'], 'health-factor-below' | 'forced-sale-close'>;
/** Whether a forced sale is near or close: true or false where the label or the health factor says so, null where nothing is known. And what the message says about it. */
function forcedSale(p: Position): { sale: SaleFacts; conditions: SaleConditions } {
  const hf = p.healthFactor, now = p.risk === 'liquidatable', date = dateRisk(p.term);
  // A loan within one coin such as BNB waits for past prices. Without them only the closest limits are certain.
  const waiting = !!p.pegFamily && !p.riskBands, { highBelow, watchBelow } = waiting ? riskLevelBands.peggedCoins : limitsOf(p), urgent = urgentBelow(highBelow);
  const byPrice = finite(hf) && hf > 1 && !p.debtLimit, back = byPrice && hf < watchBelow && !date, held = p.assets.reduce((sum, a) => sum + pledged(a) * (a.priceUsd ?? NaN), 0);
  const sale: SaleFacts = { now, lower: p.risk === 'lower', limits: p.debtLimit ? null : { high: highBelow, urgent, lowerFrom: watchBelow }, fallPercent: byPrice ? (1 - 1 / hf) * 100 : null,
    repayUsd: back ? above0((p.debtUsd ?? NaN) * (1 - hf / watchBelow)) : null, addUsd: back ? above0(held * (watchBelow / hf - 1)) : null, why: debtLimitText(p) ?? raisedText(p) };
  if (p.risk === 'unknown') return { sale, conditions: { 'health-factor-below': null, 'forced-sale-close': null } };
  const lastDays = date === 'high' && daysLeft(p.term!) < urgentPart * REACT_DAYS;
  return { sale, conditions: { 'health-factor-below': now || date === 'high' || (waiting ? finite(hf) && hf < highBelow || null : p.risk === 'high'), 'forced-sale-close': now || lastDays || finite(hf) && hf < urgent } };
}

/** USD-weighted average of per-asset APRs, exactly as the position table rates them. */
function weightedApr(rows: { amount: number; price: number | null; apr: number | null }[]): number | null {
  const active = rows.filter(r => r.amount > 0);
  if (!active.length) return null;
  let value = 0, weighted = 0;
  for (const r of active) {
    if (!finite(r.price) || r.price < 0 || !finite(r.apr)) return null;
    value += r.amount * r.price; weighted += r.amount * r.price * r.apr;
  }
  return value > 0 && finite(weighted / value) ? weighted / value : null;
}

/**
 * Evaluate one saved position in a single-network wallet check (with Merkl APR already applied when available).
 * `ratesComplete: false` (Merkl reward rates unavailable) leaves both APR rules unknown, so a missing reward is
 * never reported as a lower supply APR or a higher borrow APR.
 */
export function evaluatePosition(portfolio: Portfolio, watch: PositionWatch, checkedAt: string, ratesComplete = true): PositionObservation {
  const base = { watch, checkedAt, blockNumber: typeof portfolio.blockNumber === 'string' && /^\d+$/.test(portfolio.blockNumber) ? portfolio.blockNumber : null };
  const network = portfolio.networks?.find(n => n.chain === networkNames[watch.network]);
  if (network?.status === 'error') return { ...base, status: 'error', message: `${networkNames[watch.network]} could not be checked.` };
  // Raw positions, not the overview list: a position that turns into Bad debt must still raise its alerts.
  const protocol = portfolio.protocols.find(p => p.id === watch.protocol && (!p.chain || p.chain === networkNames[watch.network]));
  if (!protocol || !['ok', 'partial'].includes(protocol.status)) return { ...base, status: 'error', message: 'The protocol could not be checked; the last result is kept.' };
  const position = protocol.positions.find(p => p.id.toLowerCase() === watch.positionId.toLowerCase());
  const holds = position?.assets.some(a => finite(a.supplied) && a.supplied > 0 || finite(a.borrowed) && a.borrowed > 0);
  if (!position || !holds) {
    const complete = protocol.status === 'ok' && protocol.balanceDiscoveryComplete !== false || protocol.balanceDiscoveryComplete === true;
    if (complete && (!position || position.suppliedUsd === 0 && position.debtUsd === 0)) return { ...base, status: 'inactive', message: 'Position is no longer active.' };
    return { ...base, status: 'error', message: 'Position balances could not be read; the last result is kept.' };
  }
  const supplyApr = weightedApr(position.assets.map(a => ({ amount: a.supplied, price: a.priceUsd, apr: assetSupplyApr(a.supplyRate, a.intrinsicSupplyRate, a.merklSupplyRate) })));
  const borrowing = position.assets.some(a => a.borrowed > 0);
  const borrowApr = borrowing ? weightedApr(position.assets.map(a => ({ amount: a.borrowed, price: a.priceUsd, apr: assetBorrowApr(a.borrowRate, a.merklBorrowRate) }))) : null;
  const netValueUsd = finite(position.suppliedUsd) && finite(position.debtUsd) ? position.suppliedUsd - position.debtUsd : null;
  const monthlyNplUsd = positionMonthlyInterest(position).nplUsd;
  const positionApr = annualizedNplApr(monthlyNplUsd, netValueUsd);
  const debtFree = position.debtUsd === 0 && !borrowing;
  const healthFactor = finite(position.healthFactor) ? position.healthFactor : null;
  const near = debtFree ? null : forcedSale(position);
  const conditions = near?.conditions ?? { 'health-factor-below': false, 'forced-sale-close': false };
  return { ...base, status: 'ok', metrics: { label: position.label, marketAddress: position.marketAddress ?? null, suppliedUsd: position.suppliedUsd, debtUsd: position.debtUsd, netValueUsd, monthlyNplUsd, supplyApr: ratesComplete ? supplyApr : null, borrowApr: ratesComplete ? borrowApr : null, healthFactor, positionApr: ratesComplete ? positionApr : null, conditions, merklApplied: position.assets.some(a => !!a.merklSupplyRate || !!a.merklBorrowRate), ...(near ? { sale: near.sale } : {}) } };
}

function validWatch(w: PositionWatch, checkedAt: string) {
  if (!w || typeof w.healthFactorBelow !== 'boolean' || !(w.positionAprBelowPercent === null || finite(w.positionAprBelowPercent)) || w.auto !== undefined && w.auto !== true) throw Error('Invalid position alert watch');
  parseWalletHistory({ version: 1, wallets: [{ address: w.address, lastCheckedAt: checkedAt, manualLiquidationPrices: [], alerts: [{ network: w.network, protocol: w.protocol, positionId: w.positionId, updatedAt: w.ruleUpdatedAt, rules: defaultAlertRules() }] }] });
}
function validConditions(c: Partial<Record<PositionCondition, boolean | null>>) { return c && POSITION_CONDITIONS.every(k => c[k] == null || typeof c[k] === 'boolean'); }
const validHour = (e: EarnedHour) => !!e && iso(e.hour) && finite(e.monthlyUsd) && finite(e.netValueUsd) && Number.isInteger(e.readings) && e.readings > 0, validAverage = (a: DayAverage | undefined) => a === undefined || !!a && finite(a.apr) && finite(a.usdPerDay);
/** The older rule about rates is not watched any more. */
const OLD_CONDITION = 'borrow-apr-above-supply-apr', known = (k: string) => k === OLD_CONDITION || POSITION_CONDITIONS.includes(k as PositionCondition);
const validSale = (s: SaleFacts | undefined) => s === undefined || !!s && typeof s.now === 'boolean' && typeof s.lower === 'boolean' && (s.limits === null || !!s.limits && [s.limits.high, s.limits.urgent, s.limits.lowerFrom].every(finite)) && [s.fallPercent, s.repayUsd, s.addUsd].every(nullableNumber) && (s.why === null || typeof s.why === 'string');
/** Without a loan, or with one at Lower risk. */
const safe = (m?: PositionMetrics) => !!m && (!m.sale || m.sale.lower);
function validMetrics(m: PositionMetrics) {
  return m && typeof m.label === 'string' && (m.marketAddress === null || typeof m.marketAddress === 'string') && ['suppliedUsd', 'debtUsd', 'netValueUsd', 'monthlyNplUsd', 'supplyApr', 'borrowApr', 'healthFactor', 'positionApr'].every(k => nullableNumber(m[k as keyof PositionMetrics])) && validConditions(m.conditions) && (m.merklApplied === undefined || typeof m.merklApplied === 'boolean') && validSale(m.sale);
}
export function parsePositionAlertState(value: unknown): PositionAlertState {
  const f = value as PositionAlertState;
  if (!f || f.version !== 1 || !(f.lastRunAt === null || iso(f.lastRunAt)) || f.lastScheduledRunAt != null && !iso(f.lastScheduledRunAt) || f.lastRunEvent !== undefined && !isAlertRunEvent(f.lastRunEvent) || f.lastExternalRunAt != null && !iso(f.lastExternalRunAt) || !Array.isArray(f.watches)) throw Error('Invalid position alert state; existing data retained.');
  const seen = new Set<string>();
  for (const w of f.watches) {
    validWatch(w.watch, w.checkedAt);
    if (!iso(w.checkedAt) || !['ok', 'error', 'inactive', 'pending'].includes(w.status) || !validConditions(w.active) || w.candidates !== undefined && (typeof w.candidates !== 'object' || Object.entries(w.candidates).some(([k, v]) => !known(k) || !iso(v))) || w.merklSeenAt !== undefined && !iso(w.merklSeenAt) || w.toldAt !== undefined && (typeof w.toldAt !== 'object' || Object.entries(w.toldAt).some(([k, v]) => !known(k) || !iso(v))) || w.earned !== undefined && !(Array.isArray(w.earned) && w.earned.every(validHour)) || w.metrics !== undefined && !validMetrics(w.metrics) || seen.has(watchKey(w.watch))) throw Error('Invalid position alert watch state');
    seen.add(watchKey(w.watch));
  }
  const file = structuredClone(f);
  // Saved before the urgent message existed, or with the older rule about rates.
  const present = <T,>(of: Partial<Record<PositionCondition, T>>) => Object.fromEntries(Object.entries(of).filter(([k]) => k !== OLD_CONDITION)) as Partial<Record<PositionCondition, T>>;
  for (const w of file.watches) { w.active = { ...unknownConditions(), ...present(w.active) }; if (w.candidates) w.candidates = present(w.candidates); if (w.toldAt) w.toldAt = present(w.toldAt); }
  return file;
}
export function parsePositionNotifications(value: unknown): PositionNotifications {
  const f = value as PositionNotifications;
  if (!f || f.version !== 1 || !Array.isArray(f.notifications)) throw Error('Invalid position alert notifications');
  const ids = new Set<string>();
  for (const n of f.notifications) {
    if (!n || !/^[\da-f]{64}$/.test(n.id) || ids.has(n.id) || n.type !== OLD_TYPE && !POSITION_CONDITIONS.some(c => n.type === `position-${c}`) || typeof n.marketLabel !== 'string' || !(n.marketAddress === null || typeof n.marketAddress === 'string') || !iso(n.timestamp) || !(n.previousCheckedAt === null || iso(n.previousCheckedAt)) || !block(n.blockNumber) || !validSale(n.sale) || !validAverage(n.average)
      || !['thresholdPercent', 'healthFactorThreshold', 'supplyApr', 'borrowApr', 'healthFactor', 'positionApr', 'suppliedUsd', 'debtUsd', 'netValueUsd', 'monthlyNplUsd'].every(k => nullableNumber(n[k as keyof PositionNotification]))) throw Error('Invalid position alert notification');
    validWatch({ ...n, ruleUpdatedAt: n.timestamp, healthFactorBelow: false, positionAprBelowPercent: null }, n.timestamp); ids.add(n.id);
  }
  return structuredClone(f);
}

export function advancePositionAlerts(history: WalletHistoryFile, previous: PositionAlertState, previousNotifications: PositionNotifications, observations: PositionObservation[], runAt: string, runEvent?: AlertRunEvent) {
  if (!iso(runAt)) throw Error('Invalid tracker time');
  const state = parsePositionAlertState(previous), notifications = parsePositionNotifications(previousNotifications);
  const enabled = enabledPositionWatches(history, [...state.watches.map(w => w.watch), ...observations.map(o => o.watch)]), old = new Map(state.watches.map(w => [watchKey(w.watch), w])), incoming = new Map(observations.map(o => [watchKey(o.watch), o]));
  const ids = new Set(notifications.notifications.map(n => n.id)); let added = 0;
  const watches = enabled.map((watch): PositionWatchState => {
    const existing = old.get(watchKey(watch)), observation = incoming.get(watchKey(watch));
    // Editing a rule starts fresh, so a condition that is already true is reported again for the new rule.
    const prior = existing && sameRules(existing.watch, watch) ? existing : undefined;
    if (prior && prior.checkedAt >= runAt) return prior;
    if (!observation || !sameRules(observation.watch, watch)) return prior ?? { watch, checkedAt: runAt, status: 'pending', active: unknownConditions() };
    if (!iso(observation.checkedAt) || observation.checkedAt > runAt || !['ok', 'error', 'inactive'].includes(observation.status) || observation.status === 'ok' && !validMetrics(observation.metrics!)) throw Error('Invalid position observation');
    if (prior && observation.checkedAt <= prior.checkedAt) return prior;
    if (observation.status === 'inactive') return { watch, checkedAt: observation.checkedAt, status: 'inactive', message: observation.message, active: unknownConditions() };
    // Another percent is another question, but what the position earned stays known.
    if (prior && prior.watch.positionAprBelowPercent !== watch.positionAprBelowPercent) { prior.active['apr-below'] = null; delete prior.candidates?.['apr-below']; }
    const past = existing?.earned, kept = { ...(past?.length ? { earned: past } : {}), ...(prior?.candidates && Object.keys(prior.candidates).length ? { candidates: prior.candidates } : {}), ...(prior?.merklSeenAt ? { merklSeenAt: prior.merklSeenAt } : {}), ...(prior?.toldAt ? { toldAt: prior.toldAt } : {}) };
    if (observation.status !== 'ok') return { watch, checkedAt: observation.checkedAt, status: 'error', message: observation.message ?? 'Position could not be checked.', ...(prior?.metrics ? { metrics: prior.metrics } : {}), active: prior?.active ?? unknownConditions(), ...kept };
    const m = observation.metrics!, active = { ...(prior?.active ?? unknownConditions()) }, candidates: Partial<Record<PositionCondition, string>> = { ...(prior?.candidates ?? {}) };
    // Two readings in a row at Lower risk end the wait, as two readings in a row start a message.
    const toldAt: Partial<Record<PositionCondition, string>> = safe(m) && safe(prior?.metrics) ? {} : { ...(prior?.toldAt ?? {}) };
    // A Merkl reward rate that applied recently but is missing now is usually a short Merkl lookup gap (one check
    // without the campaign). Until it has been missing for MERKL_GAP_GRACE_MS, such a reading does not count.
    const merklSeenAt = m.merklApplied ? observation.checkedAt : prior?.merklSeenAt;
    const merklGap = !m.merklApplied && !!merklSeenAt && Date.parse(observation.checkedAt) - Date.parse(merklSeenAt) < MERKL_GAP_GRACE_MS;
    const earned = watch.positionAprBelowPercent === null ? [] : addReading(past, observation.checkedAt, m, !merklGap), average = dayAverage(earned, observation.checkedAt);
    const conditions: Record<PositionCondition, boolean | null> = { ...m.conditions, 'apr-below': average === null || watch.positionAprBelowPercent === null ? null : average.apr * 100 < watch.positionAprBelowPercent };
    for (const condition of POSITION_CONDITIONS) {
      const now = positionConditionEnabled(watch, condition) ? conditions[condition] : false;
      if (now === null) continue; // Unknown keeps the last verified result.
      if (!now) { delete candidates[condition]; active[condition] = false; continue; }
      if (active[condition] === true) continue;
      // Two successful readings in a row must agree before an alert is sent, so one odd reading cannot raise a false alert.
      if (!candidates[condition]) { candidates[condition] = observation.checkedAt; continue; }
      delete candidates[condition];
      const told = toldAt[condition], wait = REPEAT_MS[condition];
      if (!(wait && told && Date.parse(observation.checkedAt) - Date.parse(told) < wait)) {
        if (wait) toldAt[condition] = observation.checkedAt;
        // The urgent message says it all, so the first one is not sent beside it.
        if (condition === 'forced-sale-close') toldAt['health-factor-below'] = observation.checkedAt;
        const id = createHash('sha256').update(JSON.stringify([watchKey(watch), condition, watch.ruleUpdatedAt, watch.positionAprBelowPercent, prior?.checkedAt ?? null, observation.checkedAt])).digest('hex');
        if (!ids.has(id)) {
          ids.add(id); added++;
          notifications.notifications.push({ id, type: `position-${condition}`, address: watch.address, network: watch.network, protocol: watch.protocol, positionId: watch.positionId, marketLabel: m.label, marketAddress: m.marketAddress, thresholdPercent: condition === 'apr-below' ? watch.positionAprBelowPercent : null, healthFactorThreshold: condition === 'health-factor-below' ? m.sale?.limits?.high ?? null : condition === 'forced-sale-close' ? m.sale?.limits?.urgent ?? null : null, supplyApr: m.supplyApr, borrowApr: m.borrowApr, healthFactor: m.healthFactor, positionApr: m.positionApr, suppliedUsd: m.suppliedUsd, debtUsd: m.debtUsd, netValueUsd: m.netValueUsd, monthlyNplUsd: m.monthlyNplUsd, previousCheckedAt: prior?.checkedAt ?? null, timestamp: observation.checkedAt, blockNumber: observation.blockNumber, ...(isSale(condition) && m.sale ? { sale: m.sale } : {}), ...(condition === 'apr-below' && average ? { average } : {}) });
        }
      }
      active[condition] = true;
    }
    return { watch, checkedAt: observation.checkedAt, status: 'ok', metrics: m, active, ...(earned.length ? { earned } : {}), ...(Object.keys(candidates).length ? { candidates } : {}), ...(merklSeenAt ? { merklSeenAt } : {}), ...(Object.keys(toldAt).length ? { toldAt } : {}) };
    // A loan without a rule of its own is forgotten when it is closed.
  }).filter(w => !(w.watch.auto && w.status === 'inactive'));
  const advance = (enabled.length || state.watches.length) && (!state.lastRunAt || runAt >= state.lastRunAt);
  return { state: { version: 1 as const, lastRunAt: advance ? runAt : state.lastRunAt, ...alertRunMetadata(state, runAt, runEvent, Boolean(advance)), watches }, notifications, added };
}
