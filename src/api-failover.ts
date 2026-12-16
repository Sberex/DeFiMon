/**
 * Automatic switching between DeFiMon API servers (for example two Render services).
 * Requests go to the server that last worked. When it does not answer (network error, which is also what a
 * suspended Render service looks like to the browser, or HTTP 502/503/504), the same request is sent to the next
 * server, and that server becomes the active one until it fails in turn.
 */
export const API_ORIGIN_STORAGE_KEY = 'defimon-api-origin';
const unavailableStatuses = new Set([502, 503, 504]);

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem'>;

export function createApiFailover(origins: string[], fetcher: typeof fetch, storage?: Storage | null) {
  const list = [...new Set(origins.filter(Boolean))];
  let active = 0;
  try {
    const saved = storage?.getItem(API_ORIGIN_STORAGE_KEY);
    if (saved && list.includes(saved)) active = list.indexOf(saved);
  } catch { /* Storage can be blocked; fall back to the first server. */ }

  const remember = (index: number) => {
    active = index;
    try { storage?.setItem(API_ORIGIN_STORAGE_KEY, list[index]); } catch { /* Best effort. */ }
  };
  /** The configured server a URL belongs to, or -1 for any other address. */
  const originIndex = (url: string) => {
    try { return list.indexOf(new URL(url).origin); } catch { return -1; }
  };

  async function failoverFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const own = list.length > 1 ? originIndex(url) : -1;
    if (own < 0) return fetcher(input, init);
    const original = new URL(url);
    const path = original.pathname + original.search + original.hash;
    const request = input instanceof Request ? input : null;
    const start = active;
    let lastError: unknown, lastResponse: Response | undefined;
    for (let step = 0; step < list.length; step++) {
      const index = (start + step) % list.length;
      const target = list[index] + path;
      try {
        const response = request ? await fetcher(new Request(target, request.clone()), init) : await fetcher(target, init);
        if (unavailableStatuses.has(response.status)) { lastResponse = response; continue; }
        if (index !== active) remember(index);
        return response;
      } catch (error) {
        // The page cancelled the request (navigation, newer search, own timeout): do not retry elsewhere.
        if (init?.signal?.aborted || request?.signal.aborted || (error instanceof DOMException && (error.name === 'AbortError' || error.name === 'TimeoutError'))) throw error;
        lastError = error;
      }
    }
    if (lastResponse) return lastResponse;
    throw lastError;
  }

  return { origins: list, current: () => list[active] ?? '', fetch: failoverFetch };
}
