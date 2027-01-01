import type express from 'express';
import config from '../config/config.json' with { type: 'json' };
import { SIGN_IN_FIRST } from '../src/site.js';
import { privateWalletsFromEnv } from './cookbook-store.js';
import { SignInError, type Session, type SignIn } from './sign-in.js';
/**
 * Who may see what of a wallet (docs/operations/wallet-sign-in.md). Everything stays open until the wallet's signed-in owner chooses
 * "Only me", which closes its History and Alerts. The saved answers are for the signed-in owner always. The choice and the time of
 * "Sign out everywhere" stand in one small private file per wallet, beside its history. When it can't be read, private parts stay closed.
 * A wallet in PRIVATE_WALLETS goes further: once its owner has signed in for the first time, DeFiMon shows nothing about it to anyone else.
 */
export type VisibleTo = 'everyone' | 'owner';
export interface WalletAccess { version: 1; address: string; /** Null until the owner chose. */ visibleTo: VisibleTo | null; /** Sign-ins from before this time are over. */ signedOutAt: string | null; /** A wallet in PRIVATE_WALLETS is locked from this time on, so that its owner is never locked out before a sign-in worked. */ firstSignIn?: string | null; updatedAt: string }
type Change = Partial<Pick<WalletAccess, 'visibleTo' | 'signedOutAt' | 'firstSignIn'>>;
export const accessName = (address: string) => `${address.toLowerCase()}-access.json`, ACCESS_NAME = /^0x[\da-f]{40}-access\.json$/;
export function parseAccess(value: unknown): WalletAccess {
  const v = value as WalletAccess, time = (t: unknown) => typeof t === 'string' && Number.isFinite(Date.parse(t));
  if (!v || v.version !== 1 || typeof v.address !== 'string' || !(v.visibleTo === null || v.visibleTo === 'everyone' || v.visibleTo === 'owner') || !(v.signedOutAt === null || time(v.signedOutAt)) || !(v.firstSignIn === undefined || v.firstSignIn === null || time(v.firstSignIn)) || !time(v.updatedAt)) throw new Error('Not an access file.');
  return v;
}
export const isVisibleTo = (value: unknown): value is VisibleTo => value === 'everyone' || value === 'owner';

/** `page`: open to all. `private`: History and Alerts, which "Only me" closes. `owner`: for the signed-in owner, always. */
export type Level = 'page' | 'private' | 'owner';
/**
 * Every route with a wallet in its path. A route that is missing here is refused (tests/wallet-sign-in.test.ts finds it first).
 */
const WALLET = '/api/wallet-history/:address';
export const ROUTES: Record<string, Level> = {
  'GET /api/portfolio/:address': 'page', 'GET /api/rewards/:address': 'page',
  // Its handler leaves the alert and History settings out for a visitor of a closed wallet.
  [`GET ${WALLET}`]: 'page', [`POST ${WALLET}/liquidation-prices`]: 'page',
  'GET /api/monitor-status/:kind/:address': 'private', [`POST ${WALLET}/alerts`]: 'private', [`POST ${WALLET}/limit-alerts`]: 'private', [`POST ${WALLET}/loan-alerts`]: 'private', [`POST ${WALLET}/room-alerts`]: 'private',
  [`GET ${WALLET}/summary`]: 'private', [`GET ${WALLET}/months`]: 'private', [`GET ${WALLET}/ledger`]: 'private', [`GET ${WALLET}/progress`]: 'private', [`GET ${WALLET}/recent`]: 'private',
  [`POST ${WALLET}/history-schedule`]: 'private', [`POST ${WALLET}/rebuild`]: 'private', [`POST ${WALLET}/extend-history`]: 'private',
  [`GET ${WALLET}/questions`]: 'private', [`POST ${WALLET}/answers`]: 'private', [`GET ${WALLET}/draft`]: 'private', [`POST ${WALLET}/draft`]: 'private',
  [`GET ${WALLET}/answers`]: 'owner', [`POST ${WALLET}/answers/change`]: 'owner',
  'GET /api/market-report/:address': 'owner',
  [`GET ${WALLET}/access`]: 'owner', [`POST ${WALLET}/access`]: 'owner',
};

export interface AccessStore { /** Null when nothing was ever chosen. */ access?(address: string): Promise<WalletAccess | null>; saveAccess?(address: string, change: Change): Promise<WalletAccess>; /** Of every wallet whose owner chose something, by address in small letters. */ allAccess?(): Promise<Map<string, WalletAccess>> }
export type Gate = ReturnType<typeof createGate>;
export function createGate(signIn: SignIn, store: AccessStore | null, now: () => number = Date.now, secretWallets: () => ReadonlySet<string> = privateWalletsFromEnv) {
  const cache = new Map<string, { until: number; value: Promise<WalletAccess | null> }>(), keep = config.signIn.accessCacheSeconds * 1000;
  /** What the owner chose, read at most once a minute. */
  function access(address: string): Promise<WalletAccess | null> {
    const key = address.toLowerCase(), found = cache.get(key); if (found && found.until > now()) return found.value;
    if (!store?.access) return Promise.resolve(null);
    if (cache.size > 500) cache.clear();
    const entry = { until: now() + keep, value: store.access(key) }; cache.set(key, entry);
    entry.value.catch(() => { if (cache.get(key) === entry) cache.delete(key); });
    return entry.value;
  }
  /** Whether the session opens this wallet: it is this wallet's, and nobody signed out everywhere since. */
  const opens = (s: Session | null, address: string, file: WalletAccess | null) => !!s && s.address.toLowerCase() === address.toLowerCase() && !(file?.signedOutAt && s.at <= Date.parse(file.signedOutAt));
  const isSecret = (address: string) => secretWallets().has(address.toLowerCase()), locked = (address: string, file: WalletAccess | null) => !!file?.firstSignIn && isSecret(address);
  async function save(address: string, change: Change) {
    if (!store?.saveAccess) throw new SignInError('This choice can’t be saved on this server.', 503, 'off');
    const file = await store.saveAccess(address.toLowerCase(), change); cache.set(address.toLowerCase(), { until: now() + keep, value: Promise.resolve(file) }); return file;
  }
  const other = (session: Session | null, address: string) => !!session && session.address.toLowerCase() !== address.toLowerCase();
  const unread = () => new SignInError('This wallet could not be read right now. Try again in a few minutes.', 503, 'unknown');
  const unknown = (reads: boolean) => new SignInError(`DeFiMon could not check who may see this page.${reads ? '' : ' Nothing was changed.'} Try again in a few minutes.`, 503, 'unknown');
  return {
    access, save, isSecret,
    /** Whether nobody but the signed-in owner may learn anything about this wallet. Throws when that can't be read. */
    async locked(address: string) { return isSecret(address) && locked(address, await access(address)); },
    /** For a wallet that is named outside the path, such as the one connected on the vault page. */
    async checkSecret(req: express.Request, address: string) {
      if (!isSecret(address)) return; let file: WalletAccess | null; try { file = await access(address); } catch { throw unread(); }
      const session = signIn.who(req); if (locked(address, file) && !opens(session, address, file)) throw new SignInError(SIGN_IN_FIRST, other(session, address) ? 403 : 401, 'sign-in');
    },
    /** The admin page is for the signed-in owner of a wallet in PRIVATE_WALLETS. It says nothing about which wallet that is. Closed when anything can't be checked. */
    async checkAdmin(req: express.Request) {
      if (!signIn.enabled) throw new SignInError('Signing in is not set up on this server. Private parts stay closed.', 503, 'off');
      const session = signIn.who(req); if (!session) throw new SignInError('Sign in to see this page.', 401, 'sign-in');
      if (!isSecret(session.address)) throw new SignInError('This page is not for this wallet.', 403, 'other');
      let file: WalletAccess | null; try { file = await access(session.address); } catch { throw unknown(req.method === 'GET'); }
      if (!opens(session, session.address, file)) throw new SignInError('Sign in to see this page.', 401, 'sign-in');
    },
    /** Whether the wallet's own owner sent this request. */
    async isOwner(req: express.Request, address: string) { const s = signIn.who(req); return !!s && opens(s, address, await access(address)); },
    /** Whether History and Alerts of the wallet are closed to whoever sent this request. Without a request: to everyone who did not sign in. */
    async closed(address: string, req?: express.Request) {
      const file = await access(address); if (file?.visibleTo !== 'owner') return false;
      return !(req && (signIn.isJob(req) || opens(signIn.who(req), address, file)));
    },
    /** Refuses with a SignInError, or lets the request through. Runs before anything is read for the wallet. */
    async check(req: express.Request, address: string, route: string) {
      const level = Object.hasOwn(ROUTES, route) ? ROUTES[route]! : null, secret = isSecret(address); if (level === 'page' && !secret) return;
      const reads = req.method === 'GET' || req.method === 'HEAD'; if (level !== 'owner' && level && reads && signIn.isJob(req)) return;
      let file: WalletAccess | null; try { file = await access(address); } catch { throw level === 'page' ? unread() : unknown(reads); }
      const session = signIn.who(req);
      if (opens(session, address, file)) {
        // The first sign-in locks the wallet. When that can't be saved, the next request tries again.
        if (secret && !file?.firstSignIn) await save(address, { firstSignIn: new Date(now()).toISOString() }).catch(() => console.warn('A private wallet could not be locked yet.'));
        return;
      }
      if (locked(address, file)) throw new SignInError(SIGN_IN_FIRST, other(session, address) ? 403 : 401, 'sign-in');
      if (level === 'page' || (level === 'private' && file?.visibleTo !== 'owner')) return;
      if (level === 'owner' && !signIn.enabled) throw new SignInError('Signing in is not set up on this server. Private parts stay closed.', 503, 'off');
      const status = other(session, address) ? 403 : 401;
      if (level === 'owner') throw new SignInError(status === 403 ? 'You are signed in with another wallet.' : SIGN_IN_FIRST, status, 'sign-in');
      throw new SignInError('The owner of this wallet keeps this page private.', status, 'private');
    },
  };
}
