import parameters from '../config/config.json' with { type: 'json' };
// Share the budget across clients so concurrent protocol readers cannot flood
// the same provider. Queueing happens before the HTTP timeout starts.
const providers = new Map<string, { active: number; queue: (() => void)[] }>();
export async function withRpcSlot<T>(url: string, run: () => Promise<T>, signal?: AbortSignal): Promise<T> {
  signal?.throwIfAborted();
  let state = providers.get(url);
  if (!state) { state = { active: 0, queue: [] }; providers.set(url, state); }
  const current = state;
  if (current.active >= parameters.nodes.requestsAtOnce) {
    await new Promise<void>((resolve, reject) => {
      const start = () => { signal?.removeEventListener('abort', abort); resolve(); };
      const abort = () => {
        const index = current.queue.indexOf(start);
        if (index >= 0) current.queue.splice(index, 1);
        reject(signal!.reason);
      };
      current.queue.push(start);
      signal?.addEventListener('abort', abort, { once: true });
    });
  } else current.active++;
  try { signal?.throwIfAborted(); return await run(); }
  finally {
    const next = current.queue.shift();
    if (next) next(); // Transfer this slot directly to the next request.
    else { current.active--; if (!current.active) providers.delete(url); }
  }
}
