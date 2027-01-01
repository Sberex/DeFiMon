import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generatePrivateKey, privateKeyToAccount, type PrivateKeyAccount } from 'viem/accounts';
import { parseSiweMessage } from 'viem/siwe';
import config from '../config/config.json' with { type: 'json' };
import { answersName, changeAnswer, myAnswers, parseAnswers, type SavedAnswer, type WalletAnswers } from '../server/address-answers.js';
import { createApp } from '../server/app.js';
import { createSignIn, jobHeaders, proofText, PROOF_HEADER, signInSecret, SIGN_IN_STATEMENT, type Session } from '../server/sign-in.js';
import { accessName, ROUTES } from '../server/wallet-access.js';
import { createWalletMonthsStore } from '../server/wallet-months-store.js';
import { SITE } from '../src/site.js';
import { pickOf, toChange } from '../src/MyAnswers.js';
import { questionsName, type QuestionPayment, type QuestionsFile } from '../src/address-questions.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SIGN_IN_FIRST } from '../src/site.js';
import { WALLET_MONTHS_VERSION, walletMonthsName } from '../src/wallet-months.js';
// Signing in with a wallet (docs/operations/wallet-sign-in.md). Every key here is made for one test and holds nothing.
const SECRET = 'a-secret-only-this-test-knows', MINUTE = 60_000, text = (b: ArrayBuffer) => Buffer.from(b).toString('base64url');
/** What src/sign-in.ts does in a browser. */
async function browser() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']) as CryptoKeyPair;
  const sign = async (words: string) => text(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, Buffer.from(words)));
  return { key: text(await crypto.subtle.exportKey('raw', pair.publicKey) as ArrayBuffer), sign, headers: async (session: string, method: string, path: string, at = Date.now()) => ({ Authorization: `DeFiMon ${session}`, [PROOF_HEADER]: `${at}.${await sign(proofText(method, path, at, session))}` }) };
}
type Browser = Awaited<ReturnType<typeof browser>>;
const person = () => privateKeyToAccount(generatePrivateKey()), refused = (code: string) => expect.objectContaining({ code });
/** One sign-in, in which each part can be replaced by a wrong one. */
async function signedIn(signIn: ReturnType<typeof createSignIn>, owner: PrivateKeyAccount, b: Browser, wrong: { signer?: PrivateKeyAccount; site?: string; message?: (m: string) => string; challenge?: (c: string) => string; prover?: Browser } = {}) {
  const { message, challenge } = signIn.challenge({ address: owner.address, chainId: 1, key: b.key }, SITE), signature = await (wrong.signer ?? owner).signMessage({ message: wrong.message?.(message) ?? message }), given = wrong.challenge?.(challenge) ?? challenge;
  return { message, challenge, signature, session: () => signIn.session({ challenge: given, signature, proof: '' }, wrong.site ?? SITE), proven: async () => signIn.session({ challenge: given, signature, proof: await (wrong.prover ?? b).sign(given) }, wrong.site ?? SITE) };
}

describe('the text and the signature', () => {
  it('says in plain letters what it is for, who signs, where and until when', async () => {
    const owner = person(), { message } = await signedIn(createSignIn(SECRET), owner, await browser()), said = parseSiweMessage(message);
    expect(message.startsWith(`app.sberex.com wants you to sign in with your Ethereum account:\n${owner.address}\n\nSign in to DeFiMon to see your private pages. This proves that the wallet is yours. It is not a transaction and costs nothing.\n`)).toBe(true);
    expect(message).toMatch(/^[\x20-\x7e\n]+$/); expect(said).toMatchObject({ domain: 'app.sberex.com', uri: 'https://app.sberex.com', version: '1', chainId: 1, statement: SIGN_IN_STATEMENT }); expect(said.nonce).toMatch(/^[A-Za-z0-9]{20}$/);
    expect(said.expirationTime!.getTime() - said.issuedAt!.getTime()).toBe(5 * MINUTE);
  });
  it('the owner’s signature opens a session of 7 days', async () => {
    // The clock goes on with every look at it.
    let now = Date.now(); const owner = person(), { proven } = await signedIn(createSignIn(SECRET, () => now++), owner, await browser()), s = await proven();
    expect(s.address).toBe(owner.address); expect(s.until - s.at).toBe(7 * 86_400_000);
  });
  it('refuses another key, another site’s text, a changed challenge, a contract’s signature and another browser', async () => {
    const signIn = createSignIn(SECRET), owner = person(), b = await browser(), turn = async (wrong: Parameters<typeof signedIn>[3]) => (await signedIn(signIn, owner, b, wrong)).proven();
    await expect(turn({ signer: person() })).rejects.toEqual(refused('other')); await expect(turn({ message: m => m.replace('app.sberex.com wants', 'app.sberex.co wants') })).rejects.toEqual(refused('other'));
    await expect(turn({ site: 'http://localhost:3001' })).rejects.toEqual(refused('wrong')); await expect(turn({ prover: await browser() })).rejects.toEqual(refused('wrong'));
    await expect(turn({ challenge: c => { const [body, sum] = c.split('.'), v = JSON.parse(Buffer.from(body!, 'base64url').toString()); return `${Buffer.from(JSON.stringify({ ...v, address: person().address })).toString('base64url')}.${sum}`; } })).rejects.toEqual(refused('wrong'));
    const { challenge } = await signedIn(signIn, owner, b); await expect(signIn.session({ challenge, signature: `0x${'ab'.repeat(200)}`, proof: await b.sign(challenge) }, SITE)).rejects.toEqual(refused('contract'));
    await expect(signIn.session({ challenge, signature: `0x${'00'.repeat(65)}`, proof: await b.sign(challenge) }, SITE)).rejects.toEqual(refused('wrong'));
  });
  it('refuses a text older than 5 minutes, a signature used again, and one for an older text', async () => {
    let now = Date.now(); const signIn = createSignIn(SECRET, () => now), owner = person(), b = await browser(), first = await signedIn(signIn, owner, b); await first.proven();
    await expect(first.proven()).rejects.toEqual(refused('used')); const next = signIn.challenge({ address: owner.address, chainId: 1, key: b.key }, SITE);
    await expect(signIn.session({ challenge: next.challenge, signature: first.signature, proof: await b.sign(next.challenge) }, SITE)).rejects.toEqual(refused('other'));
    const late = await signedIn(signIn, owner, b); now += 5 * MINUTE; await expect(late.proven()).rejects.toEqual(refused('late'));
  });
  it('without the secret nobody can sign in; every use has a key of its own', async () => {
    expect(() => createSignIn(null).challenge({ address: person().address, chainId: 1, key: '' }, SITE)).toThrow(refused('off')); expect(jobHeaders(null)).toEqual({});
    expect(signInSecret({ GDRIVE_REFRESH_TOKEN: ' drive ' })).toBe('drive'); expect(signInSecret({ GDRIVE_REFRESH_TOKEN: 'drive', SIGN_IN_SECRET: 'own' })).toBe('own'); expect(signInSecret({})).toBeNull();
    expect(JSON.stringify(jobHeaders(SECRET))).not.toContain(SECRET); expect(jobHeaders(SECRET)).not.toEqual(jobHeaders('another'));
  });
});

describe('a private request', () => {
  const request = (method: string, path: string, headers: Record<string, string>) => ({ method, originalUrl: path, get: (name: string) => headers[name] }) as never;
  it('counts only with a session, signed by the same browser, for this request and now', async () => {
    let now = Date.now(); const signIn = createSignIn(SECRET, () => now), owner = person(), b = await browser(), made = await signedIn(signIn, owner, b), { session } = await made.proven(), path = '/api/wallet-history/x/answers?a=1';
    const who = async (h: Promise<Record<string, string>>, method = 'GET', to = path) => signIn.who(request(method, to, await h));
    expect((await who(b.headers(session, 'GET', path)))?.address).toBe(owner.address); expect(await who(Promise.resolve({}))).toBeNull(); expect(await who(Promise.resolve({ Authorization: `DeFiMon ${session}` }))).toBeNull();
    expect(await who((await browser()).headers(session, 'GET', path))).toBeNull(); expect(await who(b.headers(session, 'GET', path), 'POST')).toBeNull(); expect(await who(b.headers(session, 'GET', path), 'GET', '/api/other')).toBeNull();
    expect(await who(b.headers(session, 'GET', path, now - 121_000))).toBeNull(); expect(await who(b.headers(session, 'GET', path, now + 121_000))).toBeNull();
    // One kind of sealed text never stands in for the other, and a changed one is worth nothing.
    expect(await who(b.headers(made.challenge, 'GET', path))).toBeNull(); const [body, sum] = session.split('.'), v = JSON.parse(Buffer.from(body!, 'base64url').toString()) as Session;
    const forged = `${Buffer.from(JSON.stringify({ ...v, until: v.until + 1 })).toString('base64url')}.${sum}`; expect(await who(b.headers(forged, 'GET', path))).toBeNull();
    expect(createSignIn('another secret', () => now).who(request('GET', path, await b.headers(session, 'GET', path)))).toBeNull();
    now += 7 * 86_400_000; expect(await who(b.headers(session, 'GET', path, now))).toBeNull();
  });
});

const alice = `0x${'27'.repeat(20)}`, kraken = `0x${'45'.repeat(20)}`;
const payment = (id: string, usd: number, address: string): QuestionPayment => ({ id, time: '2026-10-05T12:00:00.000Z', network: 'ethereum', hash: `0x${id}`, usd, coins: `${usd} USDC`, address });
const answer = (key: string, payments: string[], more: Partial<SavedAnswer> = {}): SavedAnswer => ({ key, direction: 'in', answer: 'person', covers: 'all', payments, question: `who|${key}`, savedAt: '2026-11-02T00:00:00.000Z', ...more });
const file = (address: string, more: Partial<QuestionsFile> = {}): QuestionsFile => ({ version: 1, address, generatedAt: '2026-12-01T00:00:00.000Z', answersAt: '2026-11-02T00:00:00.000Z', now: 1, money: { total: 9_000, notExplained: 700 }, left: [],
  questions: [{ id: 'who|open', key: `address:0x${'61'.repeat(20)}`, kind: 'who', name: null, addresses: [`0x${'61'.repeat(20)}`], usd: 700, parts: [{ direction: 'in', usd: 700, payments: [payment('c1', 700, `0x${'61'.repeat(20)}`)] }] }],
  answered: [{ key: 'exchange:Kraken', direction: 'in', name: 'Kraken', payments: [payment('b1', 5_000, kraken), payment('b2', 300, kraken)] }, { key: `address:${alice}`, direction: 'in', name: null, payments: [payment('a1', 3_000, alice)] }], ...more });
const saved = (address: string): WalletAnswers => ({ version: 1, address, updatedAt: '2026-11-02T00:00:00.000Z', answers: [answer(`address:${kraken}`, ['b1', 'old1'], { answer: 'mine' }), answer(`address:${alice}`, ['a1'], { signedIn: true })] });

describe('the server', () => {
  let server: Server | null = null; const owner = person(), stranger = person(), address = owner.address.toLowerCase(), key = owner.address;
  afterEach(async () => { await new Promise(r => server ? server.close(r) : r(null)); server = null; vi.restoreAllMocks(); vi.unstubAllEnvs(); });
  /** A Drive in memory. */
  function drive(files: Record<string, unknown>, state = { fails: false }) {
    const all = new Map(Object.entries(files).map(([n, v]) => [n, { text: JSON.stringify(v), version: 1 }])), ok = () => { if (state.fails) throw new Error('Drive said no'); }, set = (n: string, text: string) => { all.set(n, { text, version: (all.get(n)?.version ?? 0) + 1 }); };
    return { all, state, read: (n: string) => JSON.parse(all.get(n)?.text ?? 'null'), find: async (n: string) => { ok(); const f = all.get(n); return f ? { id: n, version: String(f.version) } : null; }, download: async (id: string) => { ok(); return all.get(id)!.text; }, upload: async (n: string, t: string) => { ok(); set(n, t); return { id: n }; }, update: async (id: string, t: string) => { ok(); set(id, t); }, remove: async (id: string) => { all.delete(id); } };
  }
  const months = (a: string) => ({ version: WALLET_MONTHS_VERSION, address: a, generatedAt: '2026-12-01T00:00:00.000Z', months: [], columns: [] });
  const everything = () => drive({ [answersName(address)]: saved(address), [questionsName(address)]: file(address), [walletMonthsName(address)]: months(address) });
  const wallet = () => ({ address: key, lastCheckedAt: '2026-12-01T00:00:00.000Z', manualLiquidationPrices: [], limitAlerts: { enabled: true, updatedAt: '2026-12-01T00:00:00.000Z' }, historySchedule: { enabled: true, intervalHours: 24, enabledAt: '2026-10-14T00:00:00.000Z', updatedAt: '2026-10-14T00:00:00.000Z' } });
  async function start(d = everything(), none = undefined) {
    const signedIn: string[] = [], history = { recordSignIn: async (a: string) => { signedIn.push(a); }, readWallet: async () => ({ wallet: wallet(), persistence: { mode: 'drive', synced: true } }), saveLimitAlerts: async () => ({ wallet: wallet(), persistence: { mode: 'drive', synced: true } }) } as never, dispatch = vi.fn(async () => true);
    // Nothing is read from a network: a wallet check that the server lets through ends with 503.
    const load = vi.fn(async () => { throw new Error('not here'); }) as never, resolveName = async (name: string) => ({ name, address: key });
    server = createApp(load, load, none, none, none, history, none, none, none, none, none, none, none, null, null, createWalletMonthsStore(d), none, dispatch as never, none, none, resolveName as never, none, none, createSignIn(SECRET)).listen(0, '127.0.0.1');
    await new Promise(r => server!.once('listening', r)); const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const call = async (path: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) => { const r = await fetch(base + path, { method: init.method ?? 'GET', headers: { ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers }, ...(init.body ? { body: JSON.stringify(init.body) } : {}) }); return { status: r.status, json: await r.json().catch(() => null), headers: r.headers }; };
    async function login(who: PrivateKeyAccount) {
      const b = await browser(), at = await call('/api/auth/challenge', { method: 'POST', headers: { Origin: SITE }, body: { address: who.address, chainId: 1, key: b.key } }), { message, challenge } = at.json;
      const s = await call('/api/auth/session', { method: 'POST', headers: { Origin: SITE }, body: { challenge, signature: await who.signMessage({ message }), proof: await b.sign(challenge) } }); expect(s.status).toBe(200);
      return async (path: string, init: { method?: string; body?: unknown } = {}) => call(path, { ...init, headers: await b.headers(s.json.session, init.method ?? 'GET', path) });
    }
    return { d, base, call, login, signedIn, dispatch, load: load as ReturnType<typeof vi.fn> };
  }
  const at = (part: string) => `/api/wallet-history/${key}/${part}`;

  it('lets people sign in on app.sberex.com only, and allows no cookies', async () => {
    const { call } = await start(), body = { address: key, chainId: 1, key: (await browser()).key };
    const ok = await call('/api/auth/challenge', { method: 'POST', headers: { Origin: SITE }, body }); expect(ok.status).toBe(200); expect(ok.headers.get('set-cookie')).toBeNull(); expect(ok.headers.get('cache-control')).toBe('no-store'); expect(ok.headers.get('access-control-allow-credentials')).toBeNull();
    expect((await call('/api/auth/challenge', { method: 'POST', body })).status).toBe(403); expect((await call('/api/auth/challenge', { method: 'POST', headers: { Origin: 'https://evil.example' }, body })).status).toBe(403);
    const ask = await call('/api/auth/session', { method: 'OPTIONS', headers: { Origin: SITE } }); expect(ask.status).toBe(204); expect(ask.headers.get('access-control-allow-headers')).toBe('Content-Type, Authorization, X-DeFiMon-Proof');
    expect((await call('/api/auth/challenge', { method: 'POST', headers: { Origin: SITE }, body: { address: 'nobody', chainId: 1 } })).status).toBe(400);
  });
  it('notes the time of a sign-in, not one of our own tests, and not one that failed', async () => {
    const { login, call, signedIn } = await start(); await login(owner); expect(signedIn).toEqual([key]);
    const b = await browser(), headers = { Origin: SITE, 'User-Agent': 'Claude-test-script' }, { message, challenge } = (await call('/api/auth/challenge', { method: 'POST', headers, body: { address: stranger.address, chainId: 1, key: b.key } })).json, body = { challenge, signature: await stranger.signMessage({ message }), proof: await b.sign(challenge) };
    expect((await call('/api/auth/session', { method: 'POST', headers: { Origin: SITE }, body: { ...body, signature: await owner.signMessage({ message }) } })).status).toBe(401); expect((await call('/api/auth/session', { method: 'POST', headers, body })).status).toBe(200); expect(signedIn).toEqual([key]);
  });
  it('lists every choice for the admin page, and reads a file again only when it changed', async () => {
    const other = stranger.address.toLowerCase(), one = (a: string, visibleTo: string | null) => ({ version: 1, address: a, visibleTo, signedOutAt: null, updatedAt: '2026-12-31T00:00:00.000Z' }), d = drive({ [accessName(address)]: one(address, 'owner'), [accessName(other)]: one(other, null), [walletMonthsName(address)]: months(address) }), download = vi.fn(d.download);
    const store = createWalletMonthsStore({ ...d, download, listContaining: async () => [...d.all].map(([name, f]) => ({ id: name, name, version: String(f.version) })) }), choices = async () => Object.fromEntries([...await store.allAccess!()].map(([a, f]) => [a, f.visibleTo]));
    expect(await choices()).toEqual({ [address]: 'owner', [other]: null }); expect(await choices()).toEqual({ [address]: 'owner', [other]: null }); expect(download).toHaveBeenCalledTimes(2); await store.saveAccess!(other, { visibleTo: 'owner' }); download.mockClear(); expect(await choices()).toEqual({ [address]: 'owner', [other]: 'owner' }); expect(download).toHaveBeenCalledTimes(1);
    await store.saveAccess!(other, { visibleTo: 'everyone' }); d.state.fails = true; await expect(store.allAccess!()).rejects.toThrow('Drive said no');
  });
  it('counts the tries of one visitor', async () => {
    const { call } = await start(), one = () => call('/api/auth/session', { method: 'POST', headers: { Origin: SITE }, body: { challenge: 'x' } }), first = await Promise.all(Array.from({ length: config.signIn.triesPerMinute * 2 }, one)); expect(first.every(r => r.status === 401)).toBe(true); expect((await one()).status).toBe(429);
  });
  it('shows the saved answers to the signed-in owner only', async () => {
    const { call, login, d } = await start(), mine = await login(owner), other = await login(stranger);
    expect((await call(at('answers'))).status).toBe(401); expect((await other(at('answers'))).status).toBe(403); expect((await call(at('answers'), { headers: jobHeaders(SECRET) })).status).toBe(401);
    const { status, json } = await mine(at('answers')); expect(status).toBe(200); expect(json.answers.map((a: { name: string; key: string; answer: string; signedIn: boolean; unlisted: number }) => [a.name, a.key, a.answer, a.signedIn, a.unlisted])).toEqual([['Kraken', 'exchange:Kraken', 'mine', false, 1], [null, `address:${alice}`, 'person', true, 0]]);
    // Nobody else learns that there are answers, not from the open questions either.
    const open = await call(at('questions')); expect(open.status).toBe(200); expect(JSON.stringify(open.json)).not.toMatch(/Kraken|answered|mine/); d.state.fails = true; expect((await mine(at('answers'))).status).toBe(503);
  });
  it('lets the owner change an answer, once per version, and keeps it for the rebuild', async () => {
    const { login, d, dispatch } = await start(), mine = await login(owner), other = await login(stranger), { json } = await mine(at('answers')), change = { basedOn: json.updatedAt, key: 'exchange:Kraken', direction: 'in', answer: 'new-money', except: [{ payment: 'b2', answer: 'person' }] };
    expect((await other(at('answers/change'), { method: 'POST', body: change })).status).toBe(403); expect((await mine(at('answers/change'), { method: 'POST', body: { ...change, answer: 'gift' } })).status).toBe(400);
    expect(await mine(at('answers/change'), { method: 'POST', body: change })).toMatchObject({ status: 200, json: { saved: true } }); expect((await mine(at('answers/change'), { method: 'POST', body: change })).status).toBe(409); expect(dispatch).not.toHaveBeenCalled();
    expect(parseAnswers(d.read(answersName(address))).answers.map(a => [a.key, a.answer, a.covers, a.payments, a.savedAt, a.signedIn])).toEqual([[`address:${alice}`, 'person', 'all', ['a1'], '2026-11-02T00:00:00.000Z', true], ['exchange:Kraken', 'new-money', 'all', ['b1', 'old1'], '2026-11-02T00:00:00.000Z', true], ['exchange:Kraken', 'person', 'these', ['b2'], '2026-11-02T00:00:00.000Z', true]]);
    expect((await mine(at('answers'))).json.waiting).toBe(true);
  });
  it('marks an answer that the signed-in owner gave', async () => {
    const { call, login, d } = await start(), give = { answers: [{ question: 'who|open', parts: [{ direction: 'in', answer: 'mine' }] }], more: true }, mine = await login(owner);
    expect((await mine(at('answers'), { method: 'POST', body: give })).status).toBe(200); expect(parseAnswers(d.read(answersName(address))).answers.at(-1)).toMatchObject({ answer: 'mine', signedIn: true });
    const again = await call(at('answers'), { method: 'POST', body: give }); expect(again.status).toBe(409);
  });
  it('stays as open as before until the owner chooses “Only me”, and opens again after', async () => {
    const { call, login, d } = await start(), mine = await login(owner), other = await login(stranger), closed = Object.entries(ROUTES).filter(([, level]) => level === 'private').map(([r]) => r.split(' ') as [string, string]);
    const statuses = async (send: typeof call) => Object.fromEntries(await Promise.all(closed.map(async ([method, path]) => [`${method} ${path}`, (await send(path.replace(':address', key).replace(':kind', 'positions'), { method, ...(method === 'POST' ? { body: { enabled: false } } : {}) })).status])));
    expect(Object.values(await statuses(call))).not.toContain(401); expect((await mine(at('access'))).json).toEqual({ visibleTo: null }); expect(d.all.has(accessName(address))).toBe(false);
    expect((await call(at('access'), { method: 'POST', body: { visibleTo: 'owner' } })).status).toBe(401); expect((await other(at('access'), { method: 'POST', body: { visibleTo: 'owner' } })).status).toBe(403); expect((await mine(at('access'), { method: 'POST', body: { visibleTo: 'friends' } })).status).toBe(400);
    expect((await mine(at('access'), { method: 'POST', body: { visibleTo: 'owner' } })).json).toEqual({ visibleTo: 'owner' }); expect(closed.length).toBeGreaterThan(12);
    expect(new Set(Object.values(await statuses(call)))).toEqual(new Set([401])); expect(new Set(Object.values(await statuses(other)))).toEqual(new Set([403])); expect(Object.values(await statuses(mine)).filter(s => s === 401 || s === 403)).toEqual([]);
    expect((await call(at('months'))).json).toMatchObject({ error: 'The owner of this wallet keeps this page private.', code: 'private' });
    // The page itself stays: only alerts and History settings are left out.
    const seen = await call(`/api/wallet-history/${key}`); expect(seen).toMatchObject({ status: 200, json: { closed: true, wallet: { address: key, manualLiquidationPrices: [] } } }); expect(JSON.stringify(seen.json)).not.toMatch(/limitAlerts|historySchedule/); expect((await mine(`/api/wallet-history/${key}`)).json.wallet.limitAlerts.enabled).toBe(true);
    // Our own jobs go on reading, and only reading.
    expect((await call(at('months'), { headers: jobHeaders(SECRET) })).status).toBe(200); expect((await call(at('rebuild'), { method: 'POST', headers: jobHeaders(SECRET) })).status).toBe(401); expect((await call(at('months'), { headers: jobHeaders('guess') })).status).toBe(401);
    await mine(at('access'), { method: 'POST', body: { visibleTo: 'everyone' } }); expect((await call(at('months'))).status).toBe(200);
  });
  it('ends every sign-in with “Sign out everywhere”, and a new one works', async () => {
    const { login } = await start(), first = await login(owner), second = await login(owner); expect((await second(at('answers'))).status).toBe(200);
    expect((await first(at('access'), { method: 'POST', body: { signOutEverywhere: true } })).status).toBe(200); expect((await second(at('answers'))).status).toBe(401); expect((await first(at('answers'))).status).toBe(401);
    await new Promise(r => setTimeout(r, 5)); expect((await (await login(owner))(at('answers'))).status).toBe(200);
  });
  it('shows nothing about a private wallet once its owner has signed in for the first time', async () => {
    vi.stubEnv('PRIVATE_WALLETS', `${person().address},${key}`); vi.stubEnv('DEFIMON_MCP_ENABLED', 'true');
    const { call, login, d, load, base } = await start(), vault = `/api/morpho-vaults/ethereum/0x${'11'.repeat(20)}`;
    const all = async (send: typeof call, levels: string[]) => Promise.all(Object.entries(ROUTES).filter(([, level]) => levels.includes(level)).map(async ([route]) => { const [method, path] = route.split(' ') as [string, string]; const r = await send(path.replace(':address', key).replace(':kind', 'positions'), { method, ...(method === 'POST' ? { body: { enabled: false } } : {}) }); return { route, status: r.status, code: r.json?.code, json: r.json }; }));
    // Nobody is locked out before a sign-in worked: until then the wallet is as open as before.
    expect((await call(`/api/wallet-history/${key}`)).json.wallet.limitAlerts.enabled).toBe(true); expect((await all(call, ['page', 'private'])).filter(r => r.code === 'sign-in')).toEqual([]); expect((await call('/api/ens/alice.eth')).json).toEqual({ name: 'alice.eth', address: key });
    const mine = await login(owner), other = await login(stranger); expect((await call(at('months'))).status).toBe(200);
    expect((await mine(at('access'))).json).toEqual({ visibleTo: null, secret: true }); expect(d.read(accessName(address)).firstSignIn).toMatch(/^20/); load.mockClear();
    for (const [send, status] of [[call, 401], [other, 403]] as const) for (const r of await all(send, ['page', 'private', 'owner'])) expect(r).toMatchObject({ status, code: 'sign-in', json: { error: SIGN_IN_FIRST } });
    expect((await call(`${vault}?account=${key}`)).json.code).toBe('sign-in'); expect((await call(`${vault}/quote`, { method: 'POST', body: { account: address, amount: '1', mode: 'deposit', slippageBps: 10 } })).json.code).toBe('sign-in'); expect(load).not.toHaveBeenCalled();
    // Its name leads nobody but the owner to the address.
    for (const [send, status] of [[call, 401], [other, 403]] as const) { const r = await send('/api/ens/alice.eth'); expect(r).toMatchObject({ status, json: { error: SIGN_IN_FIRST, code: 'sign-in' } }); expect(JSON.stringify(r.json).toLowerCase()).not.toContain(key.slice(2)); }
    expect(await mine('/api/ens/alice.eth')).toMatchObject({ status: 200, json: { name: 'alice.eth', address: key } });
    // The plugins can't sign in, so they say nothing about it, by address or by name.
    const client = new Client({ name: 'test', version: '1' }); await client.connect(new StreamableHTTPClientTransport(new URL(`${base}/mcp`)));
    for (const [name, more] of [['get_portfolio', {}], ['get_rewards', {}], ['get_better_rates', {}], ['try_step', { step: 'borrow', amountUsd: 1 }]] as const) for (const asked of [key, 'alice.eth']) expect(await client.callTool({ name, arguments: { address: asked, ...more } })).toMatchObject({ isError: true, content: [{ text: 'DeFiMon can’t show this wallet here. Sign in with it on app.sberex.com to see it.' }] });
    await client.close(); expect(load).not.toHaveBeenCalled();
    // Nobody learns that the wallet is private.
    for (const send of [call, other]) for (const r of [...await all(send, ['page', 'private', 'owner']), await send('/api/ens/alice.eth')]) expect(JSON.stringify(r.json)).not.toMatch(/private|secret/i);
    // The owner sees everything, and our own jobs go on reading, but never the answers.
    expect((await all(mine, ['page', 'private', 'owner'])).filter(r => r.status === 401 || r.status === 403)).toEqual([]); expect((await mine(`/api/wallet-history/${key}`)).json.wallet.limitAlerts.enabled).toBe(true);
    const job = (path: string, method = 'GET') => call(path, { method, headers: jobHeaders(SECRET) }); expect((await job(`/api/portfolio/${key}?chain=all&initiator=monitor`)).json.code).toBeUndefined(); expect((await job(at('months'))).status).toBe(200); expect((await job(at('answers'))).status).toBe(401); expect((await job(at('rebuild'), 'POST')).status).toBe(401);
    expect((await job('/api/health')).json.jobKey).toBe(true); expect((await call('/api/health', { headers: jobHeaders('another') })).json.jobKey).toBe(false); expect((await call('/api/health')).json).not.toHaveProperty('jobKey');
    // "Everyone" opens History and Alerts of an ordinary wallet. This one stays closed.
    await mine(at('access'), { method: 'POST', body: { visibleTo: 'everyone' } }); expect((await call(at('months'))).json.code).toBe('sign-in');
  });
  it('keeps a private wallet closed when Google Drive does not answer, and all others open', async () => {
    vi.stubEnv('PRIVATE_WALLETS', key); const d = everything(), { call } = await start(d); d.state.fails = true;
    expect(await call(`/api/wallet-history/${key}`)).toMatchObject({ status: 503, json: { code: 'unknown' } }); expect((await call(`/api/wallet-history/${stranger.address}`)).status).toBe(200);
  });
  it('keeps private parts closed when Google Drive does not answer', async () => {
    const d = everything(), { call } = await start(d); d.state.fails = true; const r = await call(at('months')); expect(r).toMatchObject({ status: 503, json: { code: 'unknown' } });
    const page = await call(`/api/wallet-history/${key}`); expect(page.json.closed).toBe('unknown'); expect(JSON.stringify(page.json)).not.toMatch(/limitAlerts|historySchedule/);
  });
  it('writes no address, signature or session to the log', async () => {
    const lines: unknown[] = []; for (const m of ['log', 'warn', 'error', 'info'] as const) vi.spyOn(console, m).mockImplementation((...a) => { lines.push(a); });
    const { login, call } = await start(), mine = await login(owner); await mine(at('answers')); await call(at('answers')); await call('/api/auth/session', { method: 'POST', headers: { Origin: SITE }, body: { challenge: 'x' } }); expect(JSON.stringify(lines).toLowerCase()).not.toContain(address.slice(2)); expect(JSON.stringify(lines)).not.toMatch(/DeFiMon \w|0x[\da-f]{40}/i);
  });
  it('every route with a wallet in its path says who may see it', () => {
    const app = createApp() as unknown as { router: { stack: { route?: { path: string | string[]; methods: Record<string, boolean> } }[] } };
    const routes = app.router.stack.flatMap(l => l.route ? [l.route.path].flat().flatMap(p => Object.keys(l.route!.methods).map(m => `${m.toUpperCase()} ${p}`)) : []).filter(r => r.includes(':address')); expect(routes.length).toBeGreaterThan(20); expect(routes.filter(r => !Object.hasOwn(ROUTES, r))).toEqual([]); expect(Object.keys(ROUTES).filter(r => !routes.includes(r))).toEqual([]);
  });
});

describe('“My answers”', () => {
  const a = `0x${'5c'.repeat(20)}`;
  it('shows what was answered after the last rebuild too, and what only the answers know', () => {
    const f = file(a, { answered: undefined }), s: WalletAnswers = { ...saved(a), updatedAt: '2026-12-02T00:00:00.000Z', answers: [answer(`address:0x${'61'.repeat(20)}`, ['c1'], { answer: 'mine' }), answer('exchange:Kraken', ['b1', 'b2'])] }, got = myAnswers(a, f, s);
    expect(got).toMatchObject({ waiting: true, answers: [{ usd: 700, answer: 'mine', unlisted: 0 }, { name: 'Kraken', usd: 0, payments: [], unlisted: 2 }] }); expect(myAnswers(a, null, null)).toEqual({ address: a, updatedAt: null, waiting: false, answers: [] });
  });
  it('the page starts from the saved answers and sends only what differs', () => {
    const [k] = myAnswers(a, file(a), saved(a)).answers, pick = pickOf(k!); expect(pick).toEqual({ answer: 'mine', except: {} }); expect(toChange(k!, 'then', { answer: 'living', except: { b2: 'mine' } })).toEqual({ basedOn: 'then', key: 'exchange:Kraken', direction: 'in', answer: 'living', except: [{ payment: 'b2', answer: 'mine' }] });
  });
  it('a change keeps answers to payments that are not listed, unless they had the changed one', () => {
    const s: WalletAnswers = { ...saved(a), answers: [answer('exchange:Kraken', ['b1', 'old1'], { answer: 'mine' }), answer('exchange:Kraken', ['old2'], { answer: 'person', covers: 'these' })] }, next = changeAnswer(file(a), s, { basedOn: s.updatedAt, key: 'exchange:Kraken', direction: 'in', answer: 'new-money' }, new Date('2026-12-05T00:00:00Z'));
    expect(next.updatedAt).toBe('2026-12-05T00:00:00.000Z'); expect(next.answers.map(x => [x.answer, x.covers, [...x.payments].sort()])).toEqual([['new-money', 'all', ['b1', 'b2', 'old1']], ['person', 'these', ['old2']]]);
    for (const wrong of [{ key: 'exchange:Binance' }, { direction: 'out' }, { except: [{ payment: 'c1', answer: 'mine' }] }, { more: 1 }]) expect(() => changeAnswer(file(a), s, { basedOn: s.updatedAt, key: 'exchange:Kraken', direction: 'in', answer: 'mine', ...wrong }, new Date())).toThrow('does not fit');
  });
});
