import { isNetworkId } from './networks';
import type { NetworkId, Position } from './types';
import { liquidationScenario } from './liquidation';
import { alertScopeKey, parsePositionAlertInput, type PositionAlerts } from './alert-rules';
import { mergeWays, parseArrival, type Arrival, type Way } from './arrival';
import { mergeRoomAlerts, parseRoomAlert, type RoomAlert } from './room-alerts';
import { mergeHistorySchedule, parseHistorySchedule, type HistorySchedule } from './history-schedule';
export interface ManualLiquidationPrices {
  network: NetworkId; protocol: string; positionId: string; updatedAt: string;
  pricesUsd: Record<string, number>;
}
export type ManualPriceInput = Omit<ManualLiquidationPrices, 'updatedAt'>;
/**
 * A verified Rysk opening transaction (premium payment), saved for wallets with history on so later
 * checks read this one receipt instead of searching event logs. On-chain facts only; re-verified on read.
 */
export interface RyskOpening {
  positionId: string; tx: string; block: string; opened: number;
  /** The transaction that settled the option, once it was verified. */
  settlementTx?: string;
  /** Chainlink USD prices at opening, when they were verified. */
  entry?: { block: string; capitalUsd: number; premiumUsd: number };
}
/** "Tell me when a limit is crossed or a position weakens": checked with the daily History rebuild. */
/** Also the shape of "Watch all loans and coins of this wallet", checked every five minutes. */
export interface LimitAlertPreference { enabled: boolean; /** When it was last changed. */ updatedAt: string }
/** Where a wallet check came from. `claude-test-script`, `chatgpt-test-script`: our own scripts and tests, by the assistant that ran them. `marketoutlook`: the owner signed in on /marketoutlook to get the report. `admin`: the browser of whoever runs DeFiMon, known by /admin. `other`: callers that do not identify themselves. */
export const checkSources = ['web', 'marketoutlook', 'claude', 'chatgpt', 'admin', 'claude-test-script', 'chatgpt-test-script', 'other'] as const;
export type CheckSource = typeof checkSources[number];
/** Latest check time per application. Private: kept in the saved file, never returned by the API. */
export type CheckedFrom = Partial<Record<CheckSource, string>>;
/** What first brought a wallet here: one of the applications, or `borrowers`, a market's list of borrowers. */
export const firstSources = [...checkSources, 'borrowers'] as const;
export type FirstSource = typeof firstSources[number];
/** Never changes once saved. Wallets saved before 29 Dec 2026 have none. Private, like CheckedFrom. */
export interface FirstSeen { at: string; from: FirstSource; /** How that visitor reached DeFiMon, when it is known. */ came?: Arrival }
export interface SavedWallet { address: string; lastCheckedAt: string; firstSeen?: FirstSeen; checkedFrom?: CheckedFrom; /** The ways people came who checked it, the latest first. Private, like CheckedFrom. */ ways?: Way[]; /** The latest sign-in with this wallet. Private, like CheckedFrom. */ signedInAt?: string; manualLiquidationPrices: ManualLiquidationPrices[]; alerts?: PositionAlerts[]; historySchedule?: HistorySchedule; ryskOpenings?: RyskOpening[]; limitAlerts?: LimitAlertPreference; loanAlerts?: LimitAlertPreference; /** Markets that are full, and the coins they are waited for with. */ roomAlerts?: RoomAlert[] }
export interface WalletHistoryFile { version: 1; wallets: SavedWallet[] }
export interface WalletHistoryResponse {
  wallet: SavedWallet | null;
  /** The owner chose "Only me" and this is what a visitor gets, or the choice could not be read right now. */ closed?: true | 'unknown';
  persistence: { mode: 'drive' | 'github' | 'local'; synced: boolean; message?: string };
}
/** What a visitor gets when the wallet's owner chose "Only me", or when that is not known: no alerts and no History settings. */
export function forVisitor(saved: WalletHistoryResponse, closed: true | 'unknown' = true): WalletHistoryResponse {
  if (!saved.wallet) return { ...saved, closed }; const { alerts: _a, limitAlerts: _l, loanAlerts: _o, roomAlerts: _r, historySchedule: _h, ...wallet } = saved.wallet; return { ...saved, wallet, closed };
}
const validAddress = (v: unknown): v is string => typeof v === 'string' && /^0x[0-9a-f]{40}$/i.test(v) && !/^0x0{40}$/i.test(v);
const iso = (v: unknown): v is string => typeof v === 'string' && Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
const only = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
export function walletKey(value: unknown): string {
  if (!validAddress(value)) throw new Error('Invalid wallet address.');
  return value.toLowerCase();
}
export const manualPriceKey = (v: Pick<ManualLiquidationPrices, 'network' | 'protocol' | 'positionId'>) => JSON.stringify([v.network, v.protocol, v.positionId.toLowerCase()]);
export function parseRyskOpening(value: unknown): RyskOpening {
  const fail = () => { throw new Error('Invalid Rysk opening record.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const v = value as Record<string, unknown>, e = v.entry as Record<string, unknown> | undefined;
  const usd = (n: unknown) => typeof n === 'number' && Number.isFinite(n) && n > 0;
  if (!only(v, ['positionId', 'tx', 'block', 'opened', 'entry', 'settlementTx']) || v.settlementTx !== undefined && (typeof v.settlementTx !== 'string' || !/^0x[0-9a-f]{64}$/i.test(v.settlementTx)) || typeof v.positionId !== 'string' || !/^(ethereum|hyperevm):0x[0-9a-f]{40}:\d{1,20}:0x[0-9a-f]{40}$/.test(v.positionId)
    || typeof v.tx !== 'string' || !/^0x[0-9a-f]{64}$/i.test(v.tx) || typeof v.block !== 'string' || !/^\d{1,20}$/.test(v.block) || !Number.isSafeInteger(v.opened) || (v.opened as number) <= 0
    || e !== undefined && (!e || typeof e !== 'object' || Array.isArray(e) || !only(e, ['block', 'capitalUsd', 'premiumUsd']) || typeof e.block !== 'string' || !/^\d{1,20}$/.test(e.block) || !usd(e.capitalUsd) || !usd(e.premiumUsd))) return fail();
  return { positionId: v.positionId, tx: v.tx.toLowerCase(), block: v.block, opened: v.opened as number, ...(v.settlementTx ? { settlementTx: (v.settlementTx as string).toLowerCase() } : {}), ...(e ? { entry: { block: e.block as string, capitalUsd: e.capitalUsd as number, premiumUsd: e.premiumUsd as number } } : {}) };
}
export function mergeRyskOpenings(a: RyskOpening[] = [], b: RyskOpening[] = []) {
  const rows = new Map(a.map(o => [o.positionId, o]));
  for (const o of b) { const old = rows.get(o.positionId); rows.set(o.positionId, old?.tx === o.tx ? { ...old, ...o, ...old } : !old || !old.entry && o.entry ? o : old); }
  return [...rows.values()].sort((x, y) => x.positionId.localeCompare(y.positionId));
}
export function parseManualPriceInput(value: unknown): ManualPriceInput {
  const fail = () => { throw new Error('Provide a valid network, protocol, position ID and collateral contract prices in USD (zero or greater).'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const v = value as Record<string, unknown>;
  if (!only(v, ['network', 'protocol', 'positionId', 'pricesUsd']) || !isNetworkId(v.network) || typeof v.protocol !== 'string' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(v.protocol) || typeof v.positionId !== 'string' || !v.positionId.trim() || v.positionId.length > 512 || /[\x00-\x1f]/.test(v.positionId) || !v.pricesUsd || typeof v.pricesUsd !== 'object' || Array.isArray(v.pricesUsd)) return fail();
  const entries = Object.entries(v.pricesUsd);
  if (!entries.length || entries.length > 64) return fail();
  const pricesUsd: Record<string, number> = {};
  for (const [address, price] of entries) {
    if (!validAddress(address) || typeof price !== 'number' || !Number.isFinite(price) || price < 0 || Object.hasOwn(pricesUsd, address.toLowerCase())) return fail();
    pricesUsd[address.toLowerCase()] = price;
  }
  return { network: v.network, protocol: v.protocol, positionId: v.positionId, pricesUsd };
}
function parseCheckedFrom(value: unknown): CheckedFrom {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !only(value as Record<string, unknown>, [...checkSources]) || !Object.values(value).every(iso)) throw new Error('Invalid wallet check sources.');
  return mergeCheckedFrom({}, value);
}
function mergeCheckedFrom(a: CheckedFrom = {}, b: CheckedFrom = {}): CheckedFrom {
  const merged: CheckedFrom = {};
  for (const source of checkSources) {
    const latest = [a[source], b[source]].filter(at => at !== undefined).sort().at(-1);
    if (latest) merged[source] = latest;
  }
  return merged;
}
function parseFirstSeen(value: unknown): FirstSeen {
  const v = value as FirstSeen | null;
  if (!v || typeof v !== 'object' || Array.isArray(v) || !only({ ...v }, ['at', 'from', 'came']) || !iso(v.at) || !firstSources.includes(v.from)) throw new Error('Invalid first wallet source.');
  return { at: v.at, from: v.from, ...(v.came === undefined ? {} : { came: parseArrival(v.came) }) };
}
function parseWay(value: unknown): Way {
  const v = value as Way | null;
  if (!v || typeof v !== 'object' || Array.isArray(v) || !only({ ...v }, ['from', 'came', 'first', 'last', 'days']) || !(checkSources as readonly string[]).includes(v.from) || !iso(v.first) || !iso(v.last) || !Number.isSafeInteger(v.days) || v.days < 1) throw new Error('Invalid way of arrival.');
  return { from: v.from, came: parseArrival(v.came), first: v.first, last: v.last, days: v.days };
}
/** The same first visit is written again when more about it became known a moment later (server/wallet-history-store.ts). */
const known = (f: FirstSeen) => (f.from === 'admin' ? 2 : 0) + (f.came ? 1 : 0);
/** The earliest one. A record without it that was checked earlier shows the wallet is not new: a server that could not read the storage took it for new. */
function mergeFirstSeen(a: SavedWallet, b: SavedWallet): FirstSeen | undefined {
  const first = [a.firstSeen, b.firstSeen].filter(f => f !== undefined).sort((x, y) => x.at.localeCompare(y.at) || known(y) - known(x))[0];
  return first && [a, b].some(w => !w.firstSeen && w.lastCheckedAt < first.at) ? undefined : first;
}
function mergeWallet(a: SavedWallet, b: SavedWallet): SavedWallet {
  const rows = new Map(a.manualLiquidationPrices.map(p => [manualPriceKey(p), p]));
  for (const p of b.manualLiquidationPrices) {
    const old = rows.get(manualPriceKey(p));
    if (!old || p.updatedAt >= old.updatedAt) rows.set(manualPriceKey(p), p);
  }
  const alerts = new Map((a.alerts ?? []).map(p => [alertScopeKey(p), p]));
  for (const p of b.alerts ?? []) {
    const old = alerts.get(alertScopeKey(p));
    if (!old || p.updatedAt >= old.updatedAt) alerts.set(alertScopeKey(p), p);
  }
  const firstSeen = mergeFirstSeen(a, b), signedInAt = [a.signedInAt, b.signedInAt].filter(at => at !== undefined).sort().at(-1);
  const latest = (x?: LimitAlertPreference, y?: LimitAlertPreference) => [x, y].filter(p => p !== undefined).sort((p, q) => p.updatedAt.localeCompare(q.updatedAt)).at(-1), limitAlerts = latest(a.limitAlerts, b.limitAlerts), loanAlerts = latest(a.loanAlerts, b.loanAlerts);
  return { address: walletKey(a.address), lastCheckedAt: a.lastCheckedAt > b.lastCheckedAt ? a.lastCheckedAt : b.lastCheckedAt, ...(firstSeen ? { firstSeen } : {}), ...(a.checkedFrom || b.checkedFrom ? { checkedFrom: mergeCheckedFrom(a.checkedFrom, b.checkedFrom) } : {}), ...(a.ways || b.ways ? { ways: mergeWays(a.ways, b.ways) } : {}), ...(signedInAt ? { signedInAt } : {}), manualLiquidationPrices: [...rows.values()].sort((a, b) => manualPriceKey(a).localeCompare(manualPriceKey(b))), ...(a.alerts || b.alerts ? { alerts: [...alerts.values()].sort((a, b) => alertScopeKey(a).localeCompare(alertScopeKey(b))) } : {}), ...(a.historySchedule || b.historySchedule ? { historySchedule: mergeHistorySchedule(a.historySchedule, b.historySchedule) } : {}), ...(a.ryskOpenings || b.ryskOpenings ? { ryskOpenings: mergeRyskOpenings(a.ryskOpenings, b.ryskOpenings) } : {}), ...(limitAlerts ? { limitAlerts } : {}), ...(loanAlerts ? { loanAlerts } : {}), ...(a.roomAlerts || b.roomAlerts ? { roomAlerts: mergeRoomAlerts(a.roomAlerts, b.roomAlerts) } : {}) };
}
export function mergeWalletHistory(a: WalletHistoryFile, b: WalletHistoryFile): WalletHistoryFile {
  const wallets = new Map<string, SavedWallet>();
  for (const w of [...a.wallets, ...b.wallets]) {
    const key = walletKey(w.address), old = wallets.get(key);
    wallets.set(key, mergeWallet(old ?? { address: key, lastCheckedAt: w.lastCheckedAt, manualLiquidationPrices: [] }, w));
  }
  return { version: 1, wallets: [...wallets.values()].sort((a, b) => a.address.localeCompare(b.address)) };
}
export function parseWalletHistory(value: unknown): WalletHistoryFile {
  const fail = () => { throw new Error('Wallet history JSON is invalid. Existing records were not replaced.'); };
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const v = value as Record<string, unknown>;
  if (!only(v, ['version', 'wallets']) || v.version !== 1 || !Array.isArray(v.wallets)) return fail();
  const wallets = v.wallets.map(w => {
    if (!w || typeof w !== 'object' || Array.isArray(w) || !only(w, ['address', 'lastCheckedAt', 'firstSeen', 'checkedFrom', 'ways', 'signedInAt', 'manualLiquidationPrices', 'alerts', 'historySchedule', 'ryskOpenings', 'limitAlerts', 'loanAlerts', 'roomAlerts']) || w.roomAlerts !== undefined && !Array.isArray(w.roomAlerts) || w.ways !== undefined && !Array.isArray(w.ways) || w.signedInAt !== undefined && !iso(w.signedInAt) || w.ryskOpenings !== undefined && (!Array.isArray(w.ryskOpenings) || w.ryskOpenings.length > 500) || !validAddress(w.address) || !iso(w.lastCheckedAt) || !Array.isArray(w.manualLiquidationPrices) || w.alerts !== undefined && !Array.isArray(w.alerts)) return fail();
    const manualLiquidationPrices = w.manualLiquidationPrices.map((p: any) => {
      if (!p || typeof p !== 'object' || !iso(p.updatedAt)) return fail();
      const { updatedAt, ...input } = p;
      return { ...parseManualPriceInput(input), updatedAt };
    });
    const alerts = w.alerts?.map((p: any) => {
      if (!p || typeof p !== 'object' || !iso(p.updatedAt)) return fail();
      const { updatedAt, ...input } = p;
      return { ...parsePositionAlertInput(input), updatedAt };
    });
    const historySchedule = w.historySchedule === undefined ? undefined : parseHistorySchedule(w.historySchedule);
    const ryskOpenings = w.ryskOpenings === undefined ? undefined : mergeRyskOpenings([], w.ryskOpenings.map(parseRyskOpening));
    const preference = (p: any): LimitAlertPreference | undefined => p === undefined ? undefined : !p || typeof p !== 'object' || !only(p, ['enabled', 'updatedAt']) || typeof p.enabled !== 'boolean' || !iso(p.updatedAt) ? fail() : { enabled: p.enabled, updatedAt: p.updatedAt };
    const limitAlerts = preference(w.limitAlerts), loanAlerts = preference(w.loanAlerts);
    return { address: walletKey(w.address), lastCheckedAt: w.lastCheckedAt, ...(w.firstSeen === undefined ? {} : { firstSeen: parseFirstSeen(w.firstSeen) }), ...(w.checkedFrom === undefined ? {} : { checkedFrom: parseCheckedFrom(w.checkedFrom) }), ...(w.ways === undefined ? {} : { ways: w.ways.map(parseWay) }), ...(w.signedInAt === undefined ? {} : { signedInAt: w.signedInAt }), manualLiquidationPrices, ...(alerts ? { alerts } : {}), ...(historySchedule ? { historySchedule } : {}), ...(ryskOpenings ? { ryskOpenings } : {}), ...(limitAlerts ? { limitAlerts } : {}), ...(loanAlerts ? { loanAlerts } : {}), ...(w.roomAlerts ? { roomAlerts: w.roomAlerts.map(parseRoomAlert) } : {}) };
  });
  return mergeWalletHistory({ version: 1, wallets: [] }, { version: 1, wallets });
}
function decimalInput(value: number): string {
  const text = String(value);
  if (!/[eE]/.test(text)) return text;
  const [mantissa, exponent] = text.toLowerCase().split('e');
  const digits = mantissa.replace('.', ''), point = (mantissa.includes('.') ? mantissa.indexOf('.') : mantissa.length) + Number(exponent);
  if (point <= 0) return `0.${'0'.repeat(-point)}${digits}`;
  if (point >= digits.length) return digits + '0'.repeat(point - digits.length);
  return `${digits.slice(0, point)}.${digits.slice(point)}`;
}
export function savedManualPrices(wallet: SavedWallet | null | undefined, network: NetworkId, protocol: string, position: Position) {
  const saved = wallet?.manualLiquidationPrices.find(p => manualPriceKey(p) === manualPriceKey({ network, protocol, positionId: position.id }));
  const prices: Record<string, string> = {};
  for (const asset of liquidationScenario(position).others) {
    const value = saved?.pricesUsd[asset.address.toLowerCase()];
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) prices[asset.address] = decimalInput(value);
  }
  return { prices, updatedAt: Object.keys(prices).length ? saved?.updatedAt : undefined };
}
