import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import config from '../config/config.json' with { type: 'json' };
import { createApp } from '../server/app.js';
import { createDriveClient } from '../server/google-drive.js';
import { createSignIn, proofText, PROOF_HEADER } from '../server/sign-in.js';
import { MARKET_OUTLOOK, MARKET_REPORT } from '../src/market-report.js';
import { offerIsOn, offerWasSeen, rememberOffer } from '../src/report-offer.js';
import { SITE } from '../src/site.js';
// /marketoutlook (docs/website/market-outlook.md): the report goes only to a wallet that signed in, and its address is kept with this source.
const SECRET = 'a-secret-only-this-test-knows', PDF = Buffer.from('%PDF-1.4 test'), text = (b: ArrayBuffer) => Buffer.from(b).toString('base64url');
let server: Server | null = null, now = Date.now();
afterEach(async () => { await new Promise(r => server ? server.close(r) : r(null)); server = null; now = Date.now(); vi.restoreAllMocks(); });
async function start(read: () => Promise<Buffer> = async () => PDF) {
  const order: [string, string, string][] = [], none = undefined, owner = privateKeyToAccount(generatePrivateKey()), stranger = privateKeyToAccount(generatePrivateKey());
  const history = { recordCheck: async (a: string, from: string) => { order.push(['check', a, from]); }, recordSeen: async ([a]: string[], from: string) => { order.push(['seen', a!, from]); } } as never;
  server = createApp(none, none, none, none, none, history, none, none, none, none, none, none, none, null, null, none, none, none, none, none, none, none, none, createSignIn(SECRET, () => now), none, read).listen(0, '127.0.0.1');
  await new Promise(r => server!.once('listening', r)); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  async function login(page?: string, agent = 'a browser') {
    const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair, sign = async (w: string) => text(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(w)));
    const post = async (path: string, body: unknown) => (await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: SITE, 'User-Agent': agent }, body: JSON.stringify(body) })).json();
    const { message, challenge } = await post('/api/auth/challenge', { address: owner.address, chainId: 1, key: text(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer) });
    const { session } = await post('/api/auth/session', { challenge, signature: await owner.signMessage({ message }), proof: await sign(challenge), page });
    return async (path: string) => fetch(base + path, { headers: { Origin: SITE, 'User-Agent': agent, Authorization: `DeFiMon ${session}`, [PROOF_HEADER]: `${now}.${await sign(proofText('GET', path, now, session))}` } });
  }
  return { base, order, owner, stranger, login, path: `/api/market-report/${owner.address}` };
}

it('gives the signed-in owner a link that works for an hour and names no wallet', async () => {
  const { base, login, owner, path } = await start(), mine = await login(MARKET_OUTLOOK), link = (await (await mine(path)).json()).path as string;
  expect(Buffer.from(link.split('/').at(-1)!.split('.')[0]!, 'base64url').toString()).toBe(JSON.stringify({ until: now + config.marketReport.linkMinutes * 60_000 })); expect(link.toLowerCase()).not.toContain(owner.address.slice(2).toLowerCase());
  const file = await fetch(base + link); expect(file.status).toBe(200); expect(file.headers.get('content-type')).toBe('application/pdf'); expect(file.headers.get('content-disposition')).toBe(`attachment; filename=${MARKET_REPORT.file}`); expect(Buffer.from(await file.arrayBuffer())).toEqual(PDF);
  expect((await fetch(`${base}${link}x`)).status).toBe(401); now += config.marketReport.linkMinutes * 60_000; expect((await fetch(base + link)).status).toBe(401);
});
it('gives nothing without a sign-in, or for another wallet', async () => {
  const { base, login, stranger, path, order } = await start(), mine = await login();
  expect((await fetch(base + path)).status).toBe(401); expect((await mine(`/api/market-report/${stranger.address}`)).status).toBe(403); expect(order.filter(([, , from]) => from === MARKET_OUTLOOK)).toEqual([]);
});
it('marks the wallet before any other request about it, and only for this page', async () => {
  const { login, order, owner, path } = await start(); await (await login())(`/api/wallet-history/${owner.address}/access`); await vi.waitFor(() => expect(order).toEqual([['seen', owner.address, 'web']])); order.length = 0;
  const mine = await login(MARKET_OUTLOOK); expect(order).toEqual([['check', owner.address, MARKET_OUTLOOK]]); order.length = 0;
  await mine(path); expect(order[0]).toEqual(['check', owner.address, MARKET_OUTLOOK]); order.length = 0;
  await login(MARKET_OUTLOOK, 'Claude-test-script'); expect(order).toEqual([['check', owner.address, 'claude-test-script']]);
});
it('says so when the report can’t be read, and limits the downloads of one visitor', async () => {
  let fails = true; const { base, login, path } = await start(async () => { if (fails) throw new Error('Drive said no'); return PDF; }), mine = await login(); vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  const no = await mine(path); expect(no.status).toBe(503); expect((await no.json()).error).toBe('The report can’t be downloaded right now. Try again in a few minutes.');
  fails = false; const link = (await (await mine(path)).json()).path, statuses = []; for (let i = 0; i <= config.marketReport.downloadsPerHour; i++) statuses.push((await fetch(base + link)).status);
  expect(statuses).toEqual([...Array(config.marketReport.downloadsPerHour).fill(200), 429]);
});
it('saves a PDF in Google Drive as a PDF', async () => {
  const bodies: string[] = [], fetcher = (async (url: string, init: RequestInit) => { if (init.body instanceof Blob) bodies.push(await init.body.text()); return Response.json(String(url).includes('oauth2') ? { access_token: 't' } : { id: 'x', files: [{ id: 'folder' }] }); }) as typeof fetch;
  await createDriveClient({ clientId: 'a', clientSecret: 'b', refreshToken: 'c' }, fetcher, 'DeFiMon reports').uploadBytes('r.pdf', PDF, {}, 'application/pdf');
  expect(bodies[0]).toContain('"mimeType":"application/pdf"'); expect(bodies[0]).toContain('Content-Type: application/pdf\r\n\r\n%PDF-'); expect(bodies[0]).not.toContain('gzip');
});
it('offers the report from the first moment of 1 January to the last of 15 January 2027, once', () => {
  const days = { popupFirstDay: 20270101, popupLastDay: 20270115 }, on = (at: string) => offerIsOn(Date.parse(at), days);
  expect(['2026-12-31T23:59:59Z', '2027-01-01T00:00:00Z', '2027-01-15T23:59:59Z', '2027-01-16T00:00:00Z'].map(on)).toEqual([false, true, true, false]);
  const kept = new Map<string, string>(), storage = () => ({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v); } }), refused = () => { throw new Error('no storage'); };
  expect(offerWasSeen(storage)).toBe(false); rememberOffer(storage); expect(offerWasSeen(storage)).toBe(true); expect(offerWasSeen(refused)).toBe(true); expect(() => rememberOffer(refused)).not.toThrow();
});
