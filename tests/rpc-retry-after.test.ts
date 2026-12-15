import { afterEach, expect, it, vi } from 'vitest';
import { capRetryAfter, MAX_RETRY_AFTER_SECONDS, resetRpcThrottle } from '../server/rpc';

afterEach(() => { vi.unstubAllGlobals(); resetRpcThrottle(); });
const serve = (headers: Record<string, string>, status = 429) => vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"rate limited"}', { status, headers })));

it('caps a public RPC Retry-After of an hour so a throttled read fails quickly', async () => {
  serve({ 'Retry-After': '3600', 'X-Other': 'kept' });
  const response = await capRetryAfter('https://rpc.example');
  expect(response.status).toBe(429);
  expect(response.headers.get('Retry-After')).toBe('2');
  expect(response.headers.get('X-Other')).toBe('kept');
  expect(await response.text()).toContain('rate limited');
});

it('caps HTTP-date Retry-After values and leaves short or missing values alone', async () => {
  serve({ 'Retry-After': new Date(Date.now() + 600_000).toUTCString() });
  expect((await capRetryAfter('https://rpc.example')).headers.get('Retry-After')).toBe('2');
  serve({ 'Retry-After': '30' });
  expect((await capRetryAfter('https://rpc.example')).headers.get('Retry-After')).toBe(String(MAX_RETRY_AFTER_SECONDS));
  serve({ 'Retry-After': '1' });
  expect((await capRetryAfter('https://rpc.example')).headers.get('Retry-After')).toBe('1');
  serve({}, 200);
  const ok = await capRetryAfter('https://rpc.example');
  expect(ok.status).toBe(200); expect(ok.headers.get('Retry-After')).toBeNull();
});

it('fails fast for a short cool-down once a provider keeps blocking, then tries it again', async () => {
  resetRpcThrottle(); vi.useFakeTimers({ toFake: ['Date'] });
  try {
    serve({ 'Retry-After': '3600' });
    for (let i = 0; i < 3; i++) await capRetryAfter('https://blocked.example');
    const upstream = vi.mocked(fetch); upstream.mockClear();
    const blocked = await capRetryAfter('https://blocked.example');
    expect(blocked.status).toBe(429); expect(blocked.headers.get('Retry-After')).toBe('0');
    expect(upstream).not.toHaveBeenCalled();
    serve({}, 200);
    expect((await capRetryAfter('https://other.example')).status).toBe(200);
    vi.setSystemTime(Date.now() + 21_000);
    expect((await capRetryAfter('https://blocked.example')).status).toBe(200);
  } finally { vi.useRealTimers(); resetRpcThrottle(); }
});

it('treats moderate pacing waits as pacing, never as a blocked provider', async () => {
  serve({ 'Retry-After': '30' });
  for (let i = 0; i < 5; i++) await capRetryAfter('https://paced.example');
  const upstream = vi.mocked(fetch); upstream.mockClear();
  await capRetryAfter('https://paced.example');
  expect(upstream).toHaveBeenCalledTimes(1);
});
