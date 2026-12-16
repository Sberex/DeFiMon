/**
 * Picks the DeFiMon API server for scheduled jobs. The env value may list several origins, comma-separated
 * (preferred first). Each is asked for /api/health in order; the first that answers is used, so a suspended or
 * unreachable Render service is skipped automatically.
 */
/** Preferred server first; the original service is the fallback. Override with the job's *_API_BASE_URL. */
export const DEFAULT_API_ORIGINS = 'https://defimon-api-2.onrender.com,https://defimon-api.onrender.com';

export function apiOrigins(value: string | undefined, fallback: string) {
  const list = (value?.trim() ? value : fallback).split(',').map(part => part.trim()).filter(Boolean).map(part => {
    const url = new URL(part);
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) throw new Error('Use a public HTTPS DeFiMon API origin');
    return url.origin;
  });
  return [...new Set(list)];
}

export async function pickApiOrigin(value: string | undefined, fallback: string, fetcher: typeof fetch = fetch, timeoutMs = 120000) {
  const origins = apiOrigins(value, fallback);
  if (origins.length < 2) return new URL(origins[0]);
  for (const origin of origins) {
    try {
      // Free Render services can take about a minute to wake up, so allow a long first answer.
      const response = await fetcher(`${origin}/api/health`, { signal: AbortSignal.timeout(timeoutMs), cache: 'no-store' });
      if (response.ok) return new URL(origin);
      console.warn(`DeFiMon API ${origin} answered ${response.status}; trying the next server.`);
    } catch {
      console.warn(`DeFiMon API ${origin} did not answer; trying the next server.`);
    }
  }
  throw new Error(`No DeFiMon API server answered: ${origins.join(', ')}`);
}
