import { useEffect, useSyncExternalStore } from 'react';
import parameters from '../config/config.json' with { type: 'json' };
import { apiUrl } from './api';
import type { VaultWalletProvider } from './vault-wallet';
/**
 * Signing in with a wallet, on the page's side (docs/operations/wallet-sign-in.md). The wallet signs a short text once. What the server
 * gives for it works only together with a key that this browser made and does not let any code copy, so it is useless anywhere else.
 * Both stay in this browser (IndexedDB) for 7 days at most; where that is not allowed, until the tab is closed.
 */
interface Kept { address: string; session: string; until: number }
/** `skew`: how far the server's clock is ahead of this device's. */
interface Vault { key: CryptoKeyPair | null; wallets: Kept[]; skew: number }
export type VisibleTo = 'everyone' | 'owner';
export interface SignInState { /** What this browser kept was read. */ ready: boolean; wallets: { address: string; until: number }[]; /** Who can see History and Alerts of a signed-in wallet; null when its owner never chose. */ visibleTo: Record<string, VisibleTo | null>; /** Wallets that were closed with "Only me" when their owner signed out here. */ closed: string[]; /** Signed-in wallets that DeFiMon shows to nobody else, also after signing out here. */ secret: string[] }
const DATABASE = 'defimon-sign-in', STORE = 'kept', EMPTY: Vault = { key: null, wallets: [], skew: 0 };
let vault: Vault = EMPTY, state: SignInState = { ready: false, wallets: [], visibleTo: {}, closed: [], secret: [] };
const listeners = new Set<() => void>();
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
function show(visibleTo = state.visibleTo, closed = state.closed) { state = { ...state, closed, ready: true, wallets: vault.wallets.map(({ address, until }) => ({ address, until })), visibleTo }; for (const tell of listeners) tell(); }

function database(): Promise<IDBDatabase | null> {
  return new Promise(resolve => { try { const open = indexedDB.open(DATABASE, 1); open.onupgradeneeded = () => open.result.createObjectStore(STORE); open.onsuccess = () => resolve(open.result); open.onerror = open.onblocked = () => resolve(null); } catch { resolve(null); } });
}
async function readKept(): Promise<Vault> {
  const db = await database(); if (!db) return EMPTY;
  try { return await new Promise<Vault>(resolve => { const get = db.transaction(STORE).objectStore(STORE).get('vault'); get.onsuccess = () => resolve(get.result as Vault ?? EMPTY); get.onerror = () => resolve(EMPTY); }); } catch { return EMPTY; } finally { db.close(); }
}
/** Best effort: a private window may refuse, and the sign-in then ends with the tab. */
async function keep() {
  const db = await database(); if (!db) return;
  try { await new Promise<void>(resolve => { const t = db.transaction(STORE, 'readwrite'); if (vault.wallets.length) t.objectStore(STORE).put(vault, 'vault'); else t.objectStore(STORE).clear(); t.oncomplete = t.onerror = t.onabort = () => resolve(); }); } catch { /* Kept in this tab only. */ } finally { db.close(); }
}
let loading: Promise<void> | null = null;
const loaded = () => loading ??= readKept().then(v => { vault = { ...v, wallets: v.wallets.filter(w => w.until > Date.now() + v.skew) }; show(); });

const text = (bytes: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sign = async (key: CryptoKeyPair, words: string) => text(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key.privateKey, new TextEncoder().encode(words)));
/** The session, and this browser's signature under the request it is for. The words are those of `proofText` on the server. */
async function proof(kept: Kept, method: string, url: string): Promise<Record<string, string>> {
  const { pathname, search } = new URL(url, window.location.origin), at = Date.now() + vault.skew;
  return { Authorization: `DeFiMon ${kept.session}`, 'X-DeFiMon-Proof': `${at}.${await sign(vault.key!, `${method}\n${pathname}${search}\n${at}\n${kept.session}`)}` };
}
/** A request about one wallet: signed when its owner is signed in here, and like any visitor's otherwise. */
export async function walletFetch(address: string, path: string, init: RequestInit = {}): Promise<Response> {
  if (typeof window !== 'undefined') await loaded();
  const url = apiUrl(path), kept = vault.key && vault.wallets.find(w => same(w.address, address)); if (!kept) return fetch(url, init);
  const send = async () => fetch(url, { ...init, headers: { ...init.headers as Record<string, string>, ...await proof(kept, init.method ?? 'GET', url) } });
  const response = await send(); if (response.status !== 401) return response;
  // The clock of this device may have been set anew. Otherwise the sign-in is over, for example after "Sign out everywhere".
  const now = (await response.clone().json().catch(() => null) as { now?: number } | null)?.now, skew = typeof now === 'number' ? now - Date.now() : vault.skew;
  if (Math.abs(skew - vault.skew) > 30_000) { vault = { ...vault, skew }; const second = await send(); if (second.status !== 401) { void keep(); return second; } }
  await signOut(address); return response;
}
/** Looks up a wallet name. The server tells the address of a private wallet to its owner only, so that question is asked again for each wallet signed in here. */
export async function nameFetch(name: string, init: RequestInit = {}): Promise<Response> {
  const path = `/api/ens/${encodeURIComponent(name)}`, response = await fetch(apiUrl(path), init); if (response.status !== 401) return response;
  await loaded(); for (const { address } of [...vault.wallets]) { const own = await walletFetch(address, path, init); if (own.status !== 401 && own.status !== 403) return own; }
  return response;
}
/** Forgets the wallet in this browser. Without a wallet the key goes too. */
export async function signOut(address: string) {
  const wallets = vault.wallets.filter(w => !same(w.address, address)); vault = { ...vault, wallets, ...(wallets.length ? {} : { key: null }) };
  const { [address.toLowerCase()]: before, ...others } = state.visibleTo; show(others, before === 'owner' ? [...state.closed, address.toLowerCase()] : state.closed); await keep();
}
interface Access { visibleTo: VisibleTo | null; secret: boolean }
const chosen = (address: string, { visibleTo, secret }: Access) => { if (secret && !state.secret.includes(address.toLowerCase())) state = { ...state, secret: [...state.secret, address.toLowerCase()] }; show({ ...state.visibleTo, [address.toLowerCase()]: visibleTo }, state.closed.filter(a => a !== address.toLowerCase())); };
async function access(address: string, change?: { visibleTo: VisibleTo } | { signOutEverywhere: true }): Promise<Access> {
  const r = await walletFetch(address, `/api/wallet-history/${address}/access`, change ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(change) } : { cache: 'no-store' }), body = await r.json().catch(() => ({})) as { visibleTo?: VisibleTo | null; secret?: boolean; error?: string };
  if (!r.ok) throw new Error(body.error ?? 'DeFiMon could not be reached. Try again.');
  return { visibleTo: body.visibleTo ?? null, secret: body.secret === true };
}
export const choose = async (address: string, visibleTo: VisibleTo) => { chosen(address, await access(address, { visibleTo })); };
export async function signOutEverywhere(address: string) { await access(address, { signOutEverywhere: true }); await signOut(address); }

const NOTHING = 'You are not signed in. Nothing was changed.';
const shortAddress = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
async function post<T>(path: string, body: unknown): Promise<T> {
  let r: Response; try { r = await fetch(apiUrl(path), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error(`DeFiMon could not be reached. ${NOTHING}`); }
  const json = await r.json().catch(() => ({})) as T & { error?: string }; if (!r.ok) throw new Error(json.error ?? `Signing in did not work. ${NOTHING}`); return json;
}
/** Connects the wallet, lets it sign the server's text, and keeps the sign-in. Without `address` any account of the wallet may sign in. Returns the wallet that signed in, or null when the person gave up. `page` names the page it happened on, where the server wants to know. */
export async function signIn(provider: VaultWalletProvider, name: string, address: string | null, stillWanted: () => boolean, page?: string): Promise<string | null> {
  await loaded();
  if (!globalThis.crypto?.subtle) throw new Error('This browser can’t keep a sign-in safely. Try another one.');
  const wallet = async <T>(args: { method: string; params?: unknown[] }): Promise<T> => {
    try { return await provider.request(args) as T; }
    catch (e) { const code = (e as { code?: number })?.code; throw new Error(code === 4001 ? NOTHING : code === -32002 ? `${name} is already waiting for your answer. Open it to go on.` : `${name} did not answer as expected. ${NOTHING}`); }
  };
  const accounts = await wallet<string[]>({ method: 'eth_requestAccounts' }), account = address ? accounts?.find(a => same(a, address)) : accounts?.[0];
  if (!account) throw new Error(address && accounts?.[0] ? `${name} is on ${shortAddress(accounts[0])}. This page is about ${shortAddress(address)}. Choose that account in ${name} and try again.` : `${name} gave no account. ${NOTHING}`);
  const chainId = Number(await wallet<string>({ method: 'eth_chainId' }));
  if (vault.wallets.length >= parameters.signIn.walletsAtOnce && !vault.wallets.some(w => same(w.address, account))) throw new Error(`This browser is signed in with ${parameters.signIn.walletsAtOnce} wallets already. Sign out of one of them first.`);
  const key = vault.key ?? await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign', 'verify']);
  const { message, challenge } = await post<{ message: string; challenge: string }>('/api/auth/challenge', { address: account, chainId, key: text(await crypto.subtle.exportKey('raw', key.publicKey)) });
  if (!stillWanted()) return null;
  const signature = await wallet<string>({ method: 'personal_sign', params: [`0x${[...new TextEncoder().encode(message)].map(b => b.toString(16).padStart(2, '0')).join('')}`, account] });
  if (!stillWanted()) return null;
  const got = await post<{ session: string; address: string; until: number; now: number }>('/api/auth/session', { challenge, signature, proof: await sign(key, challenge), ...(page ? { page } : {}) });
  vault = { key, skew: got.now - Date.now(), wallets: [...vault.wallets.filter(w => !same(w.address, account)), { address: got.address, session: got.session, until: got.until }] };
  show(); await keep(); await access(got.address).then(v => chosen(got.address, v)).catch(() => undefined); return got.address;
}

const subscribe = (tell: () => void) => { listeners.add(tell); return () => { listeners.delete(tell); }; };
const current = () => state;
/** Two parts of the page ask at the same time, and one request answers both. */ const asked = new Set<string>();
/** Whether the owner of this wallet is signed in here, and who can see the wallet's private pages. Asks the server once for each wallet. */
export function useOwner(address: string | null) {
  const s = useSyncExternalStore(subscribe, current, current), wallet = address ? s.wallets.find(w => same(w.address, address)) : undefined, visibleTo = address ? s.visibleTo[address.toLowerCase()] : undefined, signedIn = !!wallet;
  useEffect(() => { void loaded(); }, []);
  useEffect(() => { if (address && signedIn && visibleTo === undefined && !asked.has(address)) { asked.add(address); void access(address).then(v => chosen(address, v)).catch(() => undefined).finally(() => asked.delete(address)); } }, [address, signedIn, visibleTo]);
  return { ready: s.ready, signedIn, visibleTo, secret: !!address && s.secret.includes(address.toLowerCase()), closed: !!address && !signedIn && s.closed.includes(address.toLowerCase()), others: s.wallets.filter(w => !address || !same(w.address, address)).map(w => w.address) };
}
