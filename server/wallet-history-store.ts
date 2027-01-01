import { EventEmitter, once } from 'node:events';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePositionAlertInput, type PositionAlertInput } from '../src/alert-rules.js';
import { privateWalletsFromEnv } from './cookbook-store.js';
import { dataFilesFromEnv, type DataFiles } from './data-files.js';
import parameters from '../config/config.json' with { type: 'json' };
import { parseHistoryScheduleInput, type HistoryScheduleInput } from '../src/history-schedule.js';
import { parseRoomAlert, roomKey, type RoomAlertInput } from '../src/room-alerts.js';
import { addWay, type Arrival } from '../src/arrival.js';
import { MARKET_OUTLOOK } from '../src/market-report.js';
import { ownWork, peopleSources } from '../src/usage.js';
import type { CheckEvent } from './usage.js';
import { mergeRyskOpenings, mergeWalletHistory, parseManualPriceInput, parseWalletHistory, walletKey, type CheckSource, type FirstSource, type ManualPriceInput, type SavedWallet, type RyskOpening, type WalletHistoryFile, type WalletHistoryResponse } from '../src/wallet-history.js';
export interface WalletHistoryStore {
  readWallet(address: string): Promise<WalletHistoryResponse>;
  /** Records a wallet check and marks which application it came from. `came`: what that application said about itself. */
  recordCheck(address: string, source: CheckSource, came?: Arrival): Promise<WalletHistoryResponse>;
  /**
   * How the visitor who is about to ask for this wallet reached the website, as the page tells it, or that it is the browser of whoever
   * runs DeFiMon. Kept in memory only, for `NOTE_MS`, and saved with the next check. Saves nothing by itself.
   */
  noteArrival?(address: string, note: ArrivalNote): void;
  /**
   * Saves addresses that reached DeFiMon without a wallet check, such as a resolved name or a market's borrowers.
   * One that is already saved is left as it is, and costs no request to the storage.
   * `from` says what brought them, and `came` what is known about that.
   */
  recordSeen?(addresses: readonly string[], from: FirstSource, came?: Arrival): Promise<void>;
  /** Notes the time of a sign-in with this wallet. An address that is not saved yet is added. */
  recordSignIn?(address: string): Promise<void>;
  savePrices(address: string, input: ManualPriceInput): Promise<WalletHistoryResponse>;
  saveAlerts(address: string, input: PositionAlertInput): Promise<WalletHistoryResponse>;
  /** Saves the "Save wallet history every N hours" preference. Checking the box re-anchors the schedule. */
  saveHistorySchedule(address: string, input: HistoryScheduleInput): Promise<WalletHistoryResponse>;
  /** Turns the alert about crossed limits on or off. */
  saveLimitAlerts(address: string, enabled: boolean): Promise<WalletHistoryResponse>;
  saveLoanAlerts(address: string, enabled: boolean): Promise<WalletHistoryResponse>;
  /** Turns the alert about one coin of a full market on or off, or changes its amount. `symbol` is the coin's name, needed to turn it on. */
  saveRoomAlert(address: string, input: RoomAlertInput, symbol?: string): Promise<WalletHistoryResponse>;
  /** Records a completed snapshot without changing the user's preference. */
  recordHistorySave(address: string, savedAt: string, file: string): Promise<WalletHistoryResponse>;
  /** Records an extra save from a person's Check wallet / Refresh, used to space those saves out. */
  recordManualSave(address: string, savedAt: string): Promise<WalletHistoryResponse>;
  /**
   * "Add one more month" on History: the rebuild reaches back to `historyFrom`. On a wallet without the daily rebuild
   * it also turns the daily rebuild on (the button replaced the checkbox, 21 Dec 2026).
   */
  extendHistory(address: string, historyFrom: string): Promise<WalletHistoryResponse>;
  /** Saved Rysk opening transactions, or null when the wallet's history is off. Reads the server copy only. */
  ryskOpenings?(address: string): Promise<RyskOpening[] | null>;
  /** Every saved wallet with its private fields, for the admin page only. Without PRIVATE_WALLETS. */
  readAll?(): Promise<{ wallets: SavedWallet[]; persistence: WalletHistoryResponse['persistence'] }>;
  /** Saves newly verified Rysk opening transactions, only for wallets with history on. */
  saveRyskOpenings?(address: string, openings: RyskOpening[]): Promise<void>;
}
export type ArrivalNote = { own: true } | { came: Arrival };
/** How long a visit lasts for these notes: a check within it belongs to the same arrival. */
const NOTE_MS = 30 * 60_000, MOST_NOTES = 5_000;
/** Every message goes to one chat, so only a few wallets are watched as a whole, and only some full markets. */
export class TooManyWatched extends Error { constructor(message = `Only ${parameters.alerts.mostWatchedWallets} wallets can be watched as a whole. Switch one off first.`) { super(message); } }
export function createWalletHistoryStore(options: { path?: string; token?: () => string | undefined; repository?: string; branch?: string; fetcher?: typeof fetch; now?: () => number; dataFiles?: DataFiles | null; privateWallets?: () => ReadonlySet<string>; /** Told about each check, for the counts of server/usage.ts. */ onCheck?: (check: CheckEvent) => void; /** How long a check of the website waits for what the page tells about its visitor. None unless given. */ arrivalWaitMs?: number } = {}): WalletHistoryStore {
  // PRIVATE_WALLETS: a check never adds or marks them. What the owner sets on the page (alerts, prices, History) is still saved.
  const hidden = options.privateWallets ?? (() => privateWalletsFromEnv());
  const drive = options.dataFiles !== undefined ? options.dataFiles : options.fetcher ? null : dataFilesFromEnv();
  const path = options.path ?? fileURLToPath(new URL('../analysis/wallet-history.json', import.meta.url));
  // Only an explicitly supplied GitHub transport can use the legacy backend.
  // Production must never reuse the public Cookbook credential for private history.
  const token = (options.fetcher && options.token) || (() => undefined), fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now;
  const repository = options.repository ?? 'Sberex/DeFiMon', branch = options.branch ?? 'main';
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Invalid wallet history repository.');
  const endpoint = `https://api.github.com/repos/${repository}/contents/analysis/wallet-history.json`;
  const headers = () => ({ Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token() ? { Authorization: `Bearer ${token()}` } : {}) });
  let current: WalletHistoryFile | undefined, queue = Promise.resolve(), pending = false, warning: string | undefined, clock = 0;
  type Origin = { from: FirstSource; came?: Arrival };
  const empty = (): WalletHistoryFile => ({ version: 1, wallets: [] });
  async function load() {
    if (current) return;
    try { current = parseWalletHistory(JSON.parse(await readFile(path, 'utf8'))); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') current = empty(); else throw new Error('Wallet history could not be read. Existing records were not replaced.'); }
  }
  async function save(data: WalletHistoryFile) {
    await mkdir(dirname(path), { recursive: true });
    const temp = `${path}.${process.pid}.tmp`;
    await writeFile(temp, `${JSON.stringify(data)}\n`); await rename(temp, path); current = data;
  }
  async function remote(): Promise<{ data: WalletHistoryFile; sha: string | undefined }> {
    if (drive) { const file = await drive.read('analysis/wallet-history.json'); return file ? { data: parseWalletHistory(file.data), sha: file.version } : { data: empty(), sha: undefined }; }
    const response = await fetcher(`${endpoint}?ref=${encodeURIComponent(branch)}`, { headers: headers(), signal: AbortSignal.timeout(8000), cache: 'no-store' });
    if (response.status === 404) return { data: empty(), sha: undefined };
    if (!response.ok) throw new Error('Wallet history read unavailable.');
    const body = await response.json();
    if (typeof body.sha !== 'string') throw new Error('Wallet history version unavailable.');
    let content = body;
    if (body.encoding === 'none') {
      const blob = await fetcher(`https://api.github.com/repos/${repository}/git/blobs/${encodeURIComponent(body.sha)}`, { headers: headers(), signal: AbortSignal.timeout(8000), cache: 'no-store' });
      if (!blob.ok) throw new Error('Wallet history blob unavailable.'); content = await blob.json();
    }
    if (content.encoding !== 'base64' || typeof content.content !== 'string') throw new Error('Wallet history content unavailable.');
    return { data: parseWalletHistory(JSON.parse(Buffer.from(content.content, 'base64').toString('utf8'))), sha: body.sha };
  }
  function serial<T>(run: () => Promise<T>): Promise<T> { const result = queue.then(run); queue = result.then(() => {}, () => {}); return result; }
  function result(address: string): WalletHistoryResponse {
    const remoteOn = !!drive || !!token();
    // Responses are public for any address, so what brought it here and what checked it stay in the private file.
    const { checkedFrom: _from, firstSeen: _first, ways: _ways, signedInAt: _signed, ...wallet } = structuredClone(current!.wallets.find(w => w.address === address)) ?? {} as SavedWallet;
    return { wallet: wallet.address ? wallet : null, persistence: { mode: drive ? 'drive' : remoteOn ? 'github' : 'local', synced: remoteOn && !pending && !warning, message: !remoteOn ? 'Wallet history is saved locally. Google Drive sync is not configured.' : warning ?? (pending ? 'Wallet history is saved locally. Cloud sync will retry on the next check or calculation.' : undefined) } };
  }
  async function update(address: string, change?: (wallet: SavedWallet | undefined) => SavedWallet, unlessSaved: SavedWallet[] = [], first: (address: string) => Origin = () => ({ from: 'other' })) {
    const key = walletKey(address); await load();
    let base: Awaited<ReturnType<typeof remote>> | undefined;
    if (drive || token()) try { base = await remote(); const merged = mergeWalletHistory(base.data, current!); if (JSON.stringify(merged) !== JSON.stringify(base.data)) pending = true; await save(merged); warning = undefined; }
    catch { warning = 'Saved wallet history could not be downloaded from remote storage. Using the server copy.'; }
    if (change) {
      const saved = (address: string) => current!.wallets.find(w => w.address === address);
      const wallets = [change(saved(key)), ...unlessSaved.filter(w => !saved(w.address))]
        // Only a wallet that is new gets the date and the source, so the older ones are not taken for new.
        .map(w => saved(w.address) || hidden().has(w.address) ? w : { ...w, firstSeen: { at: w.lastCheckedAt, ...first(w.address) } });
      await save(mergeWalletHistory(current!, { version: 1, wallets })); pending = true;
    }
    if (!drive && !token() || !pending) return result(key);
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const latest = attempt === 0 && base ? base : await remote();
        const merged = mergeWalletHistory(latest.data, current!);
        if (JSON.stringify(merged) === JSON.stringify(latest.data)) { await save(merged); pending = false; warning = undefined; return result(key); }
        if (drive) {
          if (await drive.write('analysis/wallet-history.json', merged, latest.sha ?? null) === 'conflict') continue;
          await save(merged); pending = false; warning = undefined; return result(key);
        }
        const response = await fetcher(endpoint, { method: 'PUT', headers: { ...headers(), 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000), body: JSON.stringify({ branch, message: 'Update wallet history, collateral prices and alert preferences [skip ci] [skip render]', sha: latest.sha, content: Buffer.from(`${JSON.stringify(merged)}\n`).toString('base64') }) });
        if ([409, 422].includes(response.status)) continue;
        if (!response.ok) throw new Error('Wallet history write unavailable.');
        await save(merged); pending = false; warning = undefined; return result(key);
      } catch { break; }
    }
    warning = 'Wallet history is saved locally. Cloud sync failed and will retry on the next check or calculation.';
    return result(key);
  }
  const notes = new Map<string, { until: number; note: ArrivalNote }>(), noted = new EventEmitter().setMaxListeners(0);
  /** The browser sends what it knows about the visit and the check together, so the check may arrive first. It goes on without the note after a moment. */
  async function awaitNote(address: string) {
    if (!options.arrivalWaitMs || (notes.get(address)?.until ?? 0) > now() || hidden().has(address)) return;
    await once(noted, address, { signal: AbortSignal.timeout(options.arrivalWaitMs) }).catch(() => {});
  }
  /** Who a check is from, with what the page told about that visitor. Only a visitor of the website has such a note. */
  function origin<T extends FirstSource>(address: string, from: T, came?: Arrival): { from: T | 'admin'; came?: Arrival } {
    const told = from === 'web' || from === MARKET_OUTLOOK ? notes.get(address) : undefined, note = told && told.until > now() ? told.note : undefined;
    return note && 'own' in note ? { from: 'admin' } : { from, ...(note?.came ?? came ? { came: note?.came ?? came } : {}) };
  }
  const timestamp = () => { clock = Math.max(now(), clock + 1); return new Date(clock).toISOString(); };
  const roomAlertsOn = () => current!.wallets.reduce((n, w) => n + (w.roomAlerts ?? []).filter(a => a.enabled).length, 0);
  const guarded = () => current!.wallets.filter(w => w.loanAlerts?.enabled).map(w => w.address);
  const saveSwitch = (address: string, name: 'limitAlerts' | 'loanAlerts', enabled: boolean) => serial(() => update(address, old => {
    if (!old) throw new Error('Check this wallet in Wallet overview first.');
    if (name === 'loanAlerts' && enabled && !old.loanAlerts?.enabled && guarded().length >= parameters.alerts.mostWatchedWallets) throw new TooManyWatched();
    return old[name]?.enabled === enabled ? old : { ...old, [name]: { enabled, updatedAt: timestamp() } };
  }));
  return {
    readWallet: address => serial(() => update(address)),
    ryskOpenings: address => serial(async () => {
      await load();
      const w = current!.wallets.find(x => x.address === walletKey(address));
      return w?.historySchedule?.enabled ? structuredClone(w.ryskOpenings ?? []) : null;
    }),
    saveRyskOpenings: (address, openings) => serial(async () => {
      await load();
      const w = current!.wallets.find(x => x.address === walletKey(address));
      if (!w?.historySchedule?.enabled) return;
      const next = mergeRyskOpenings(w.ryskOpenings, openings);
      if (JSON.stringify(next) === JSON.stringify(w.ryskOpenings ?? [])) return;
      await update(address, old => ({ ...old!, ryskOpenings: mergeRyskOpenings(old?.ryskOpenings, openings) }));
    }),
    noteArrival: (address, note) => {
      const key = walletKey(address); if (hidden().has(key)) return;
      if (notes.size >= MOST_NOTES) for (const [a, { until }] of notes) if (until <= now() || notes.size >= MOST_NOTES) notes.delete(a);
      notes.set(key, { until: now() + NOTE_MS, note }); noted.emit(key);
    },
    recordCheck: async (address, source, said) => { if (source === 'web') await awaitNote(walletKey(address)); return serial(async () => {
      if (hidden().has(walletKey(address))) return update(address);
      let check: CheckEvent | undefined;
      const saved = await update(address, old => {
        const at = timestamp(), today = at.slice(0, 10), before = (s: CheckSource) => old?.checkedFrom?.[s]?.slice(0, 10), { from, came } = origin(walletKey(address), source, said);
        check = { source: from, first: before(from) !== today, back: peopleSources.some(s => (before(s) ?? today) < today) };
        // An ENS name or a sign-in saves a new address a moment before the page can tell how its visitor came. What it tells belongs to that first visit.
        const seen = old?.firstSeen, late = seen && !seen.came && Date.parse(at) - Date.parse(seen.at) < NOTE_MS && (from === 'admin' ? ['web', MARKET_OUTLOOK].includes(seen.from) : came && seen.from === from);
        return { ...old, address: walletKey(address), lastCheckedAt: at, ...(late ? { firstSeen: { at: seen.at, from, ...(came ? { came } : {}) } } : {}), checkedFrom: { ...old?.checkedFrom, [from]: at }, ...(came && !ownWork.has(from) ? { ways: addWay(old?.ways, from, came, at) } : {}), manualLiquidationPrices: old?.manualLiquidationPrices ?? [] };
      }, [], () => origin(walletKey(address), source, said));
      if (check) options.onCheck?.(check);
      return saved;
    }); },
    readAll: () => serial(async () => {
      // Reads the storage like any other question. Nobody has this address, so nothing is found for it or saved.
      const { persistence } = await update(`0x${'0'.repeat(39)}1`);
      return { wallets: structuredClone(current!.wallets.filter(w => !hidden().has(w.address))), persistence };
    }),
    recordSeen: async (addresses, from, came) => { if (from === 'web') await Promise.all(addresses.map(a => awaitNote(walletKey(a)))); return serial(async () => {
      await load();
      const saved = new Set(current!.wallets.map(w => w.address));
      const wallets = [...new Set(addresses.map(walletKey))].filter(a => !saved.has(a) && !hidden().has(a)).map(address => ({ address, lastCheckedAt: timestamp(), manualLiquidationPrices: [] }));
      if (!wallets.length) return;
      // The storage may already know them: update() reads it first, and the saved record then wins over the new one.
      const [first, ...rest] = wallets;
      await update(first.address, old => old ?? first, rest, address => origin(address, from, came));
    }); },
    recordSignIn: address => serial(async () => {
      const key = walletKey(address); if (hidden().has(key)) return;
      await update(key, old => { const at = timestamp(); return { address: key, lastCheckedAt: at, manualLiquidationPrices: [], ...old, signedInAt: at }; }, [], () => origin(key, 'web'));
    }),
    saveAlerts: (address, input) => serial(() => {
      const parsed = parsePositionAlertInput(input);
      return update(address, old => {
        const at = timestamp();
        const next: SavedWallet = { address: walletKey(address), lastCheckedAt: old?.lastCheckedAt ?? at, manualLiquidationPrices: [], alerts: [{ ...parsed, updatedAt: at }] };
        return old ? mergeWalletHistory({ version: 1, wallets: [old] }, { version: 1, wallets: [next] }).wallets[0] : next;
      });
    }),
    saveHistorySchedule: (address, input) => serial(() => {
      const parsed = parseHistoryScheduleInput(input);
      return update(address, old => {
        const at = timestamp(), previous = old?.historySchedule;
        const historySchedule = { ...previous, enabled: parsed.enabled, intervalHours: parsed.intervalHours, enabledAt: parsed.enabled && !previous?.enabled ? at : previous?.enabledAt ?? at, updatedAt: at };
        return { address: walletKey(address), lastCheckedAt: old?.lastCheckedAt ?? at, ...(old?.checkedFrom ? { checkedFrom: old.checkedFrom } : {}), manualLiquidationPrices: old?.manualLiquidationPrices ?? [], ...(old?.alerts ? { alerts: old.alerts } : {}), historySchedule, ...(old?.ryskOpenings ? { ryskOpenings: old.ryskOpenings } : {}), ...(old?.limitAlerts ? { limitAlerts: old.limitAlerts } : {}), ...(old?.loanAlerts ? { loanAlerts: old.loanAlerts } : {}) };
      });
    }),
    saveLimitAlerts: (address, enabled) => saveSwitch(address, 'limitAlerts', enabled),
    saveLoanAlerts: (address, enabled) => saveSwitch(address, 'loanAlerts', enabled),
    saveRoomAlert: (address, input, symbol) => serial(() => update(address, old => {
      if (!old) throw new Error('Check this wallet in Wallet overview first.');
      const before = old.roomAlerts?.find(a => roomKey(a) === roomKey(input));
      if (!before && !input.enabled || before && before.enabled === input.enabled && (before.least === input.least || !input.enabled)) return old;
      if (input.enabled && !before?.enabled && roomAlertsOn() >= parameters.alerts.mostRoomAlerts) throw new TooManyWatched(`Only ${parameters.alerts.mostRoomAlerts} of these alerts can be on. Turn one off first.`);
      const next = parseRoomAlert(input.enabled ? { ...input, symbol, updatedAt: timestamp() } : { ...before, enabled: false, updatedAt: timestamp() });
      return { ...old, roomAlerts: [...(old.roomAlerts ?? []).filter(a => a !== before), next] };
    })),
    extendHistory: (address, historyFrom) => serial(() => update(address, old => {
      if (!old) throw new Error('Check this wallet in Wallet overview first.');
      const previous = old.historySchedule, earlier = !previous?.historyFrom || historyFrom < previous.historyFrom ? historyFrom : previous.historyFrom;
      if (previous?.enabled) return { ...old, historySchedule: { ...previous, historyFrom: earlier } };
      const at = timestamp();
      return { ...old, historySchedule: { ...previous, historyFrom: earlier, enabled: true, intervalHours: previous?.intervalHours ?? 24, enabledAt: at, updatedAt: at } };
    })),
    recordHistorySave: (address, savedAt, file) => serial(() => update(address, old => {
      if (!old?.historySchedule) throw new Error('No wallet history schedule is saved for this wallet.');
      const next: SavedWallet = { ...old, historySchedule: { ...old.historySchedule, lastSavedAt: savedAt, lastSavedFile: file } };
      return mergeWalletHistory({ version: 1, wallets: [old] }, { version: 1, wallets: [next] }).wallets[0];
    })),
    recordManualSave: (address, savedAt) => serial(() => update(address, old => {
      if (!old?.historySchedule) throw new Error('No wallet history schedule is saved for this wallet.');
      const next: SavedWallet = { ...old, historySchedule: { ...old.historySchedule, lastManualSavedAt: savedAt } };
      return mergeWalletHistory({ version: 1, wallets: [old] }, { version: 1, wallets: [next] }).wallets[0];
    })),
    savePrices: (address, input) => serial(() => {
      const parsed = parseManualPriceInput(input);
      return update(address, old => {
        const at = timestamp();
        const next: SavedWallet = { address: walletKey(address), lastCheckedAt: old?.lastCheckedAt ?? at, manualLiquidationPrices: [{ ...parsed, updatedAt: at }] };
        return old ? mergeWalletHistory({ version: 1, wallets: [old] }, { version: 1, wallets: [next] }).wallets[0] : next;
      });
    }),
  };
}
