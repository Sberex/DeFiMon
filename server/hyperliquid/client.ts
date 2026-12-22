import { withRpcSlot } from '../rpc-limit.js';
/** Hyperliquid's public read-only API. It answers with the current state only; a past block cannot be asked for. */
export const HYPERLIQUID_API = 'https://api.hyperliquid.xyz/info';
export type InfoRequest = { type: string; [field: string]: unknown };
export type Info = <T>(request: InfoRequest) => Promise<T>;
const RETRY_MS = 1_500, TIMEOUT_MS = 15_000;
export function createInfo(fetcher: typeof fetch = fetch, retryMs = RETRY_MS): Info {
  const once = async (body: string) => {
    const response = await fetcher(HYPERLIQUID_API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) throw new Error(`Hyperliquid answered ${response.status}`);
    return await response.json();
  };
  return request => { const body = JSON.stringify(request); return withRpcSlot(HYPERLIQUID_API, () => once(body).catch(async () => { await new Promise(r => setTimeout(r, retryMs)); return once(body); })); };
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
