import { readFile } from 'node:fs/promises';
/**
 * A list that GitHub Actions builds once a day and commits to `analysis/`. The server takes the copy on the main branch and
 * falls back to the one it was deployed with. A list older than `maxAgeMs` is not used: the world has changed since.
 */
export function publishedList<T extends { updatedAt: string }>(list: { path: string; parse: (value: unknown) => T; maxAgeMs: number }, options: { fetcher?: typeof fetch; now?: () => number; localPath?: string } = {}) {
  const fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now, localPath = options.localPath ?? new URL(`../${list.path}`, import.meta.url), url = `https://raw.githubusercontent.com/Sberex/DeFiMon/main/${list.path}`;
  let cached: { list: T | null; until: number } | undefined, pending: Promise<T | null> | undefined;
  const fresh = (value: T) => now() - Date.parse(value.updatedAt) <= list.maxAgeMs ? value : null;
  return async (): Promise<T | null> => {
    if (cached && cached.until > now()) return cached.list;
    pending ??= (async () => {
      let found: T | null = null;
      try {
        const response = await fetcher(url, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
        if (response.ok) found = fresh(list.parse(await response.json()));
      } catch { /* Use the copy deployed with the server. */ }
      if (!found) { try { found = fresh(list.parse(JSON.parse(await readFile(localPath, 'utf8')))); } catch { found = null; } }
      // Downloads are inbound (free on Render); refresh every 6 hours, or retry in 10 minutes after a failure.
      cached = { list: found, until: now() + (found ? 6 * 3600_000 : 600_000) };
      return found;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}
