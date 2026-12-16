import { describe, expect, it, vi } from 'vitest';
import { API_ORIGIN_STORAGE_KEY, createApiFailover } from '../src/api-failover';
import { publicApiBases } from '../src/api';
import { apiOrigins, pickApiOrigin } from '../scripts/api-origin';

const A = 'https://defimon-api-2.onrender.com', B = 'https://defimon-api.onrender.com';
const memory = (initial: Record<string, string> = {}) => { const data = { ...initial }; return { data, getItem: (k: string) => data[k] ?? null, setItem: (k: string, v: string) => { data[k] = v; } }; };
const ok = () => new Response('{}', { status: 200 });
const suspended = () => new Response('Service Suspended', { status: 503 });

describe('site API failover', () => {
  it('reads a comma-separated server list', () => {
    expect(publicApiBases(` ${A}/, ${B} ,${A}`)).toEqual([A, B]);
    expect(publicApiBases('')).toEqual([]);
    expect(() => publicApiBases(`${A},http://example.com`)).toThrow();
  });

  it('switches to the second server when the first does not answer, and stays there', async () => {
    const seen: string[] = [];
    const fetcher = vi.fn(async (url: RequestInfo | URL) => { seen.push(String(url)); if (String(url).startsWith(A)) throw new TypeError('NetworkError when attempting to fetch resource.'); return ok(); }) as unknown as typeof fetch;
    const storage = memory();
    const f = createApiFailover([A, B], fetcher, storage);
    const body = JSON.stringify({ targets: [] });
    expect((await f.fetch(`${A}/api/recommendations?x=1`, { method: 'POST', body })).status).toBe(200);
    expect(seen).toEqual([`${A}/api/recommendations?x=1`, `${B}/api/recommendations?x=1`]);
    expect(f.current()).toBe(B);
    expect(storage.data[API_ORIGIN_STORAGE_KEY]).toBe(B);
    // A URL built for the old server goes straight to the working one.
    seen.length = 0;
    await f.fetch(`${A}/api/health`);
    expect(seen).toEqual([`${B}/api/health`]);
  });

  it('switches back to the first server when the second fails', async () => {
    const down = new Set([B]);
    const fetcher = vi.fn(async (url: RequestInfo | URL) => down.has(new URL(String(url)).origin) ? suspended() : ok()) as unknown as typeof fetch;
    const f = createApiFailover([A, B], fetcher, memory({ [API_ORIGIN_STORAGE_KEY]: B }));
    expect(f.current()).toBe(B);
    expect((await f.fetch(`${B}/api/rewards/0x1`)).status).toBe(200);
    expect(f.current()).toBe(A);
  });

  it('returns the last answer when every server is down and leaves other sites alone', async () => {
    const fetcher = vi.fn(async () => suspended()) as unknown as typeof fetch;
    const f = createApiFailover([A, B], fetcher, null);
    expect((await f.fetch(`${A}/api/health`)).status).toBe(503);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(f.current()).toBe(A);
    await f.fetch('https://raw.githubusercontent.com/Sberex/DeFiMon/main/analysis/cookbook.json');
    expect(fetcher).toHaveBeenLastCalledWith('https://raw.githubusercontent.com/Sberex/DeFiMon/main/analysis/cookbook.json', undefined);
  });

  it('does not retry a request the page cancelled', async () => {
    const controller = new AbortController(); controller.abort();
    const fetcher = vi.fn(async () => { throw new DOMException('aborted', 'AbortError'); }) as unknown as typeof fetch;
    const f = createApiFailover([A, B], fetcher, null);
    await expect(f.fetch(`${A}/api/health`, { signal: controller.signal })).rejects.toThrow('aborted');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('passes ordinary API errors through without switching', async () => {
    const fetcher = vi.fn(async () => new Response('bad', { status: 400 })) as unknown as typeof fetch;
    const f = createApiFailover([A, B], fetcher, null);
    expect((await f.fetch(`${A}/api/portfolio/x`)).status).toBe(400);
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});

describe('scheduled job API choice', () => {
  it('uses the first server that answers its health check', async () => {
    const fetcher = vi.fn(async (url: RequestInfo | URL) => String(url).startsWith(A) ? suspended() : ok()) as unknown as typeof fetch;
    expect((await pickApiOrigin(`${A},${B}`, '', fetcher)).origin).toBe(B);
    const healthy = vi.fn(async () => ok()) as unknown as typeof fetch;
    expect((await pickApiOrigin(`${A},${B}`, '', healthy)).origin).toBe(A);
  });

  it('fails clearly when no server answers, and keeps single-server setups unchanged', async () => {
    const fetcher = vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch;
    await expect(pickApiOrigin(`${A},${B}`, '', fetcher)).rejects.toThrow('No DeFiMon API server answered');
    expect((await pickApiOrigin('', A, fetcher)).origin).toBe(A);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(() => apiOrigins('http://example.com', A)).toThrow('HTTPS');
  });
});
