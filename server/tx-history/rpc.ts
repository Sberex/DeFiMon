/** Small JSON-RPC client for history scans: bounded concurrency, retries with backoff, range errors surfaced. */
export class RpcError extends Error { constructor(message: string, readonly code?: number) { super(message); } }
export function createRpc(url: string, options: { concurrency?: number; retries?: number; fetcher?: typeof fetch; timeoutMs?: number } = {}) {
  const fetcher = options.fetcher ?? fetch, retries = options.retries ?? 8, limit = options.concurrency ?? 4, timeout = options.timeoutMs ?? 30_000;
  let active = 0; const queue: (() => void)[] = []; let id = 0;
  const acquire = () => new Promise<void>(resolve => { if (active < limit) { active++; resolve(); } else queue.push(() => { active++; resolve(); }); });
  const release = () => { active--; queue.shift()?.(); };
  async function call<T>(method: string, params: unknown[]): Promise<T> {
    await acquire();
    try {
      for (let attempt = 0; ; attempt++) {
        try {
          const response = await fetcher(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: AbortSignal.timeout(timeout) });
          if (response.status === 429 || response.status >= 500) throw new RpcError(`HTTP ${response.status}`, response.status);
          const body = await response.json() as { result?: T; error?: { code: number; message: string } };
          if (body.error) {
            // A contract's own refusal stays the same however often it is asked, whatever words it uses ("migrate").
            const retryable = /rate|limit exceeded|timeout|busy|try again/i.test(body.error.message) && !/range|block range|exceeds|revert/i.test(body.error.message);
            if (retryable && attempt < retries) throw new RpcError(body.error.message, body.error.code);
            throw Object.assign(new RpcError(body.error.message, body.error.code), { final: true });
          }
          return body.result as T;
        } catch (error) {
          if ((error as { final?: boolean }).final || attempt >= retries) throw error;
          await new Promise(r => setTimeout(r, Math.min(30_000, 500 * 2 ** attempt)));
        }
      }
    } finally { release(); }
  }
  return { call, url };
}
export type Rpc = ReturnType<typeof createRpc>;
