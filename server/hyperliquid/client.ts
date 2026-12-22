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
const WAITS_MS = [1_000, 2_000, 4_000, 8_000, 12_000], TIMEOUT_MS = 12_000, KEEP_TRYING_MS = 30_000;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
export function createInfo(fetcher: typeof fetch = fetch, waits: readonly number[] = WAITS_MS): Info {
  // After "too many requests" every other request waits as well. Asking on only prolongs the refusal.
  let quietUntil = 0;
  const once = async (body: string) => {
    const response = await fetcher(HYPERLIQUID_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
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
        const wait = waits[attempt];
        if (error instanceof Refused || wait === undefined || Date.now() + wait - started > KEEP_TRYING_MS) throw error;
        if (error instanceof HyperliquidBusy) quietUntil = Math.max(quietUntil, Date.now() + wait);
        else await pause(wait);
      }
    }
  };
  return request => withRpcSlot(HYPERLIQUID_API, () => keepAsking(JSON.stringify(request)));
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
