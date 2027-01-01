import { createHmac, createPublicKey, hkdfSync, randomBytes, timingSafeEqual, verify } from 'node:crypto';
import express, { Router } from 'express';
import { ipKeyGenerator, rateLimit } from 'express-rate-limit';
import { getAddress, isAddress, isAddressEqual, recoverMessageAddress, type Address, type Hex } from 'viem';
import { createSiweMessage } from 'viem/siwe';
import config from '../config/config.json' with { type: 'json' };
import { SITE } from '../src/site.js';
/**
 * Signing in with a wallet (docs/operations/wallet-sign-in.md): the wallet signs a short text (Sign-In with Ethereum, ERC-4361), and the
 * signature proves the address. No cookie and no database: the challenge and the session are sealed texts that the page keeps. A session
 * works only together with the key of the browser that signed in, which signs every private request (the idea of RFC 9449, DPoP).
 * No address, signature or session is ever written to a log.
 */
const LIMITS = config.signIn, MINUTE = 60_000, DAY = 86_400_000;
export const SIGN_IN_STATEMENT = 'Sign in to DeFiMon to see your private pages. This proves that the wallet is yours. It is not a transaction and costs nothing.';
export const PROOF_HEADER = 'X-DeFiMon-Proof', JOB_HEADER = 'X-DeFiMon-Job';
type Kind = 'challenge' | 'session' | 'report';
interface Challenge { address: Address; chainId: number; nonce: string; at: number; /** The browser's public key. */ key: string; /** The website, such as https://app.sberex.com. */ site: string }
export interface Session { address: Address; /** When the wallet signed, in milliseconds. */ at: number; until: number; key: string }
export class SignInError extends Error { constructor(message: string, readonly status: 400 | 401 | 403 | 503, readonly code: string) { super(message); } }

/** One secret both Render and GitHub Actions have already. Every use gets a key of its own, which does not tell what the secret is. */
export const signInSecret = (env: NodeJS.ProcessEnv = process.env) => env.SIGN_IN_SECRET?.trim() || env.GDRIVE_REFRESH_TOKEN?.trim() || null;
const keyFor = (secret: string, use: string) => Buffer.from(hkdfSync('sha256', secret, 'defimon', use, 32));
/** The key our own jobs send, so that they can read a wallet that is closed to visitors. Null without the secret. */
export const jobKey = (secret = signInSecret()) => secret ? keyFor(secret, 'job').toString('base64url') : null;
export const jobHeaders = (secret = signInSecret()): Record<string, string> => { const key = jobKey(secret); return key ? { [JOB_HEADER]: key } : {}; };
const equal = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** The text the wallet shows. Plain English letters only, so that small screens of hardware wallets can show it. */
export const signInText = (c: Challenge) => createSiweMessage({ address: c.address, chainId: c.chainId, domain: new URL(c.site).host, uri: c.site, version: '1', nonce: c.nonce, issuedAt: new Date(c.at), expirationTime: new Date(c.at + LIMITS.challengeMinutes * MINUTE), statement: SIGN_IN_STATEMENT });
/** What the browser's key signs for each private request. */
export const proofText = (method: string, path: string, at: number, session: string) => `${method.toUpperCase()}\n${path}\n${at}\n${session}`;

/** An uncompressed P-256 point, as Web Crypto exports it. */
function browserKey(text: unknown) {
  if (typeof text !== 'string' || !/^[\w-]{87}$/.test(text)) return null;
  const raw = Buffer.from(text, 'base64url'); if (raw.length !== 65 || raw[0] !== 4) return null;
  try { return createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') } }); } catch { return null; }
}
const LETTERS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** 20 letters and digits. Bytes that would favour the first letters are left out. */
function newNonce() { let text = ''; while (text.length < 20) for (const b of randomBytes(32)) if (b < 248 && text.length < 20) text += LETTERS[b % 62]; return text; }

export type SignIn = ReturnType<typeof createSignIn>;
export function createSignIn(secret: string | null = signInSecret(), now: () => number = Date.now) {
  const seals = secret ? { challenge: keyFor(secret, 'challenge'), session: keyFor(secret, 'session'), report: keyFor(secret, 'report') } : null, job = secret ? Buffer.from(jobKey(secret)!) : null;
  const mac = (kind: Kind, body: string) => createHmac('sha256', seals![kind]).update(body).digest();
  const seal = (kind: Kind, value: object) => { const body = Buffer.from(JSON.stringify(value)).toString('base64url'); return `${body}.${mac(kind, body).toString('base64url')}`; };
  const open = <T>(kind: Kind, text: unknown): T | null => {
    if (!seals || typeof text !== 'string' || text.length > 2_000) return null;
    const [body, sum, more] = text.split('.'); if (!body || !sum || more !== undefined || !equal(Buffer.from(sum, 'base64url'), mac(kind, body))) return null;
    try { return JSON.parse(Buffer.from(body, 'base64url').toString()) as T; } catch { return null; }
  };
  /** Signatures used since the start of the server. A text is good for minutes, so this stays small. */ const used = new Map<string, number>();
  const ready = () => { if (!seals) throw new SignInError('Signing in is not set up on this server. Private parts stay closed.', 503, 'off'); };
  return {
    enabled: !!seals,
    /** Step 1: the text to sign, and the sealed challenge it was made from. */
    challenge(input: { address?: unknown; chainId?: unknown; key?: unknown }, site: string) {
      ready();
      const { address, chainId, key } = input;
      if (typeof address !== 'string' || !isAddress(address, { strict: false }) || /^0x0{40}$/i.test(address) || typeof chainId !== 'number' || !Number.isSafeInteger(chainId) || chainId < 1 || !browserKey(key)) throw new SignInError('The wallet did not say which address to sign in with. Connect it again.', 400, 'wrong');
      const c: Challenge = { address: getAddress(address.toLowerCase()), chainId, nonce: newNonce(), at: now(), key: key as string, site };
      return { message: signInText(c), challenge: seal('challenge', c), now: now() };
    },
    /** Step 2: the text is made again from the sealed challenge, never taken from the page. */
    async session(input: { challenge?: unknown; signature?: unknown; proof?: unknown }, site: string): Promise<{ session: string } & Session> {
      ready();
      const c = open<Challenge>('challenge', input.challenge), { signature } = input, again = 'This sign-in is no longer valid. Start again.';
      if (!c || c.site !== site) throw new SignInError(again, 401, 'wrong');
      if (now() - c.at >= LIMITS.challengeMinutes * MINUTE) throw new SignInError('The text was signed too late. Start again.', 401, 'late');
      if (typeof signature !== 'string' || !/^0x[\da-f]+$/i.test(signature)) throw new SignInError(again, 401, 'wrong');
      if (signature.length !== 132) throw new SignInError('This looks like a contract wallet, such as Safe. It can’t sign in yet.', 401, 'contract');
      const key = browserKey(c.key); if (!key || typeof input.proof !== 'string' || !verify('sha256', Buffer.from(input.challenge as string), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(input.proof, 'base64url'))) throw new SignInError(again, 401, 'wrong');
      let signer: Address; try { signer = await recoverMessageAddress({ message: signInText(c), signature: signature as Hex }); } catch { throw new SignInError(again, 401, 'wrong'); }
      if (!isAddressEqual(signer, c.address)) throw new SignInError('Another account signed. Choose the account in your wallet and start again.', 401, 'other');
      for (const [nonce, until] of used) if (until < now()) used.delete(nonce);
      if (used.has(c.nonce)) throw new SignInError(again, 401, 'used'); used.set(c.nonce, c.at + LIMITS.challengeMinutes * MINUTE);
      const at = now(), s: Session = { address: c.address, at, until: at + LIMITS.sessionDays * DAY, key: c.key };
      return { ...s, session: seal('session', s) };
    },
    /** Who sent this request, or null. A request without a session, or with one that is over or belongs to another browser, is a visitor's. */
    who(req: express.Request): Session | null {
      const token = /^DeFiMon ([\w.-]+)$/.exec(req.get('Authorization') ?? '')?.[1], [at, sum] = (req.get(PROOF_HEADER) ?? '').split('.'), s = token ? open<Session>('session', token) : null;
      if (!token || !s || !at || !sum || s.until <= now() || Math.abs(now() - Number(at)) > LIMITS.requestSeconds * 1000) return null;
      const key = browserKey(s.key);
      try { return key && verify('sha256', Buffer.from(proofText(req.method, req.originalUrl, Number(at), token)), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sum, 'base64url')) ? s : null; } catch { return null; }
    },
    /** A link to the report of /marketoutlook, which a browser opens without a session. It says only until when it works. */
    reportTicket() { ready(); return seal('report', { until: now() + config.marketReport.linkMinutes * MINUTE }); },
    opensReport(ticket: unknown) { const t = open<{ until: number }>('report', ticket); return !!t && t.until > now(); },
    /** One of our own jobs. It may read what a wallet's owner sees, except the answers. */
    isJob: (req: express.Request) => { const given = req.get(JOB_HEADER); return !!job && !!given && equal(Buffer.from(given), job); },
  };
}

const local = (host: string) => /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
/** The website the person is on, when they may sign in there. */
function siteOf(req: express.Request): string {
  const origin = req.get('Origin'), own = `${req.protocol}://${req.get('host')}`;
  if (origin === SITE || (origin === own && local(req.get('host') ?? ''))) return origin;
  throw new SignInError(`You can sign in only on ${new URL(SITE).host}.`, 403, 'site');
}
export const sendSignInError = (res: express.Response, error: unknown) => { const known = error instanceof SignInError ? error : new SignInError('Signing in did not work. Try again in a few minutes.', 503, 'failed'); res.status(known.status).json({ error: known.message, code: known.code, now: Date.now() }); };

/** `signedIn` is told which page the person signed in on, before the answer leaves. */
export function signInRouter(signIn: SignIn, signedIn?: (req: express.Request, address: string, page: unknown) => void): Router {
  const router = Router();
  router.use((_req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });
  // Render stands behind Cloudflare, which names the visitor. Without it the address of the connection counts.
  router.use(rateLimit({ windowMs: MINUTE, limit: LIMITS.triesPerMinute * 2, standardHeaders: true, legacyHeaders: false, keyGenerator: req => ipKeyGenerator(req.get('CF-Connecting-IP') ?? req.ip ?? 'unknown'), message: { error: 'Too many tries. Wait a minute and try again.', code: 'busy' } }));
  router.use(express.json({ limit: '8kb' }));
  router.post('/challenge', (req, res) => { try { res.json(signIn.challenge(req.body ?? {}, siteOf(req))); } catch (error) { sendSignInError(res, error); } });
  router.post('/session', async (req, res) => { try { const { session, address, at, until } = await signIn.session(req.body ?? {}, siteOf(req)); signedIn?.(req, address, req.body?.page); res.json({ session, address, at, until, now: Date.now() }); } catch (error) { sendSignInError(res, error); } });
  return router;
}
