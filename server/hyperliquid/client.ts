import parameters from '../../config/config.json' with { type: 'json' };
import { withRpcSlot } from '../rpc-limit.js';
/** Hyperliquid's public read-only API. It answers with the current state only; a past block cannot be asked for. */
export const HYPERLIQUID_API = 'https://api.hyperliquid.xyz/info';
export type InfoRequest = { type: string; [field: string]: unknown };
export type Info = <T>(request: InfoRequest) => Promise<T>;
/** Hyperliquid said "too many requests". Its limit is per internet address, and the live server shares its address with other sites. */
export class HyperliquidBusy extends Error {}
/** Hyperliquid did not accept the question itself, so asking again gives the same answer. */
class Refused extends Error {}
/** How long to wait before each new try, and the time after which no new try starts. */
const WAITS_MS = [1_000, 2_000, 4_000, 8_000, 12_000], TIMEOUT_MS = parameters.hyperliquid.timeoutSeconds * 1000, KEEP_TRYING_MS = parameters.hyperliquid.keepTryingSeconds * 1000;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
export interface InfoOptions { waits?: readonly number[]; url?: string; /** After a question was refused on every try, the others are not asked at all for this long. */ closedMs?: number }
export function createInfo(fetcher: typeof fetch = fetch, { waits = WAITS_MS, url = HYPERLIQUID_API, closedMs = 10_000 }: InfoOptions = {}): Info {
  // After "too many requests" every other request waits as well. Asking on only prolongs the refusal.
  let quietUntil = 0, closedUntil = 0;
  const once = async (body: string) => {
    if (closedUntil > Date.now()) throw new HyperliquidBusy('Hyperliquid is not asked for a moment');
    const response = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (response.ok) return await response.json();
    const message = `Hyperliquid answered ${response.status}`;
    throw response.status === 429 ? new HyperliquidBusy(message) : response.status < 500 && response.status !== 408 ? new Refused(message) : new Error(message);
  };
  const keepAsking = async (body: string) => {
    const started = Date.now();
    for (let attempt = 0; ; attempt++) {
      const quiet = quietUntil - Date.now();
      if (quiet > 0) await pause(quiet);
      try { return await once(body); }
      catch (error) {
        const wait = waits[attempt], busy = error instanceof HyperliquidBusy, closed = closedUntil > Date.now();
        if (error instanceof Refused || closed || wait === undefined || Date.now() + wait - started > KEEP_TRYING_MS) {
          if (busy && !closed) closedUntil = Date.now() + closedMs;
          throw error;
        }
        if (busy) quietUntil = Math.max(quietUntil, Date.now() + wait);
        else await pause(wait);
      }
    }
  };
  return request => withRpcSlot(url, () => keepAsking(JSON.stringify(request)));
}
/**
 * What a Hyperliquid node answers itself, so a data provider can be asked as well. Everything a wallet holds is in here.
 * Only Hyperliquid's own service knows an account's total, vault details, funding rates and all coin prices at once.
 */
const NODE_TYPES = new Set(['userRole', 'subAccounts', 'userAbstraction', 'spotClearinghouseState', 'clearinghouseState', 'userVaultEquities', 'borrowLendUserState', 'delegatorSummary', 'allBorrowLendReserveStates', 'perpDexs', 'allPerpMetas', 'perpCategories', 'spotMeta']);
export const nodeAnswers = (request: InfoRequest) => NODE_TYPES.has(request.type);
/** A node that has fallen behind still answers. An answer older than this is not used. */
const OLDEST_MS = parameters.hyperliquid.oldestAnswerSeconds * 1000;
/** The same questions, asked at a data provider's node. Its limit belongs to the owner's key, not to the server's address. */
export function createNodeInfo(url: string, fetcher: typeof fetch = fetch, now: () => number = Date.now): Info {
  // Its limit counts by the second, so short waits are enough.
  const ask = createInfo(fetcher, { url, waits: [500, 1_000, 2_000, 3_000, 4_000], closedMs: 1_000 });
  return async <T>(request: InfoRequest) => {
    const answer = await ask<T>(request), time = (answer as { time?: unknown } | null)?.time;
    if (typeof time === 'number' && now() - time > OLDEST_MS) throw new Error('The Hyperliquid node is behind');
    return answer;
  };
}
/** Keeps an answer that is the same for every wallet. A failed read is not kept. */
export function remember<T>(ms: number, read: () => Promise<T>, now: () => number = Date.now): () => Promise<T> {
  let saved: { until: number; value: Promise<T> } | null = null;
  return () => {
    if (saved && saved.until > now()) return saved.value;
    const entry = { until: now() + ms, value: read() }; saved = entry;
    entry.value.catch(() => { if (saved === entry) saved = null; });
    return entry.value;
  };
}
