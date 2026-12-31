import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { compressionState, resetCompression, sendSmall } from '../server/compress.js';
const long = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: ['0'.repeat(5000)] }), good = '{"jsonrpc":"2.0","id":1,"result":"0x1"}';
const alchemy = 'https://eth-mainnet.g.alchemy.com/v2/testkey123';
let sent: { packed: boolean; text: string }[];
/** `reply` says what the node answers to a compressed (true) or a full-size question. */
const node = (reply: (packed: boolean) => Response) => vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
  const packed = new Headers(init.headers).get('content-encoding') === 'gzip';
  sent.push({ packed, text: packed ? gunzipSync(init.body as Uint8Array).toString() : String(init.body) });
  return reply(packed);
}));
const ask = (url = alchemy, body = long) => sendSmall(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
beforeEach(() => { sent = []; resetCompression(); });
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('compresses a long question and keeps its content', async () => {
  node(() => new Response(good));
  expect(await (await ask()).text()).toBe(good);
  expect(sent).toEqual([{ packed: true, text: long }]);
  expect(compressionState()).toEqual({ accepted: ['eth-mainnet.g.alchemy.com'], refused: [] });
});
it('leaves short questions and unlisted nodes as they are', async () => {
  node(() => new Response(good));
  await ask(alchemy, '{"id":1}'); await ask('https://arb1.arbitrum.io/rpc'); await ask('https://ethereum-rpc.publicnode.com'); await ask('https://drpc.org.example.com');
  expect(sent.map(s => s.packed)).toEqual([false, false, false, false]);
});
it.each([
  ['HTTP 400', () => new Response('bad', { status: 400 })],
  ['HTTP 500', () => new Response('bad', { status: 500 })],
  ['a parse error with HTTP 200', () => new Response('{"id":null,"error":{"code":-32700,"message":"parse error"}}')],
])('sends the question again uncompressed after %s, then full size for an hour', async (_name, refusal) => {
  vi.useFakeTimers({ toFake: ['Date'] });
  node(packed => packed ? refusal() : new Response(good));
  expect(await (await ask()).text()).toBe(good); await ask();
  expect(sent.map(s => s.packed)).toEqual([true, false, false]);
  expect(compressionState().refused).toEqual(['eth-mainnet.g.alchemy.com']);
  vi.setSystemTime(Date.now() + 61 * 60_000); await ask();
  expect(sent[3]!.packed).toBe(true);
});
it('falls back too when a node that accepted compression stops doing so', async () => {
  let accepts = true; node(packed => packed && !accepts ? new Response('', { status: 415 }) : new Response(good));
  await ask(); accepts = false;
  expect(await (await ask()).text()).toBe(good);
  expect(compressionState()).toEqual({ accepted: [], refused: ['eth-mainnet.g.alchemy.com'] });
});
it('does not blame compression for a used-up key or a contract that refuses', async () => {
  node(() => new Response('Monthly capacity limit exceeded', { status: 429 }));
  expect((await ask()).status).toBe(429); expect(sent).toHaveLength(1);
  node(() => new Response('{"id":1,"error":{"code":3,"message":"execution reverted"}}'));
  expect(await (await ask()).text()).toContain('reverted');
  expect(compressionState()).toEqual({ accepted: [], refused: [] });
});
