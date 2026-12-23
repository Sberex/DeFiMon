import { createHash, randomUUID } from 'node:crypto';
import express, { Router } from 'express';

/**
 * Anonymous sign-in for clients whose directory listing says "OAuth" (Claude's connector listing does).
 * There are no accounts: every request is approved and the token grants nothing, because /mcp answers
 * without one. Nothing is stored and /mcp never reads the token, so clients without sign-in are unaffected.
 * Never use these tokens to protect anything.
 */
const issuer = 'https://mcp.sberex.com';
const resource = `${issuer}/mcp`;
const codeLifetimeMs = 5 * 60000;
const tokenLifetimeSeconds = 365 * 86400;
const claudeCallbacks = new Set(['https://claude.ai/api/mcp/auth_callback', 'https://claude.com/api/mcp/auth_callback']);

/** Only Claude's callback and local clients: any other address would make /authorize an open redirect. */
function allowedRedirect(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (claudeCallbacks.has(value)) return true;
  try {
    const url = new URL(value);
    return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) &&
      url.pathname === '/callback' && !url.username && !url.password;
  } catch { return false; }
}

type Code = { challenge: string; redirectUri: string; clientId: string; expiresAt: number };
const encodeCode = (code: Code) => Buffer.from(JSON.stringify(code)).toString('base64url');
function decodeCode(value: unknown): Code | null {
  if (typeof value !== 'string') return null;
  try {
    const code = JSON.parse(Buffer.from(value, 'base64url').toString()) as Code | null;
    return code && typeof code === 'object' ? code : null;
  } catch { return null; }
}

export function anonymousOAuthRouter() {
  const router = Router();
  router.use((req, res, next) => {
    // Other hosts of this app (the public site, Render's own address) do not offer sign-in.
    if (req.hostname.toLowerCase() !== 'mcp.sberex.com') return void next('router');
    res.set('Cache-Control', 'no-store');
    next();
  });
  router.get(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp'], (_req, res) =>
    void res.json({ resource, resource_name: 'DeFiMon', authorization_servers: [issuer], bearer_methods_supported: ['header'] }));
  router.get('/.well-known/oauth-authorization-server', (_req, res) => void res.json({
    issuer,
    authorization_endpoint: `${issuer}/authorize`,
    token_endpoint: `${issuer}/token`,
    registration_endpoint: `${issuer}/register`,
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    token_endpoint_auth_methods_supported: ['none'],
    code_challenge_methods_supported: ['S256'],
  }));
  router.post('/register', express.json({ limit: '20kb' }), (req, res) => {
    const redirectUris: unknown = req.body?.redirect_uris;
    if (!Array.isArray(redirectUris) || !redirectUris.length || !redirectUris.every(allowedRedirect))
      return void res.status(400).json({ error: 'invalid_redirect_uri' });
    res.status(201).json({
      client_id: randomUUID(),
      client_id_issued_at: Math.floor(Date.now() / 1000),
      ...(typeof req.body.client_name === 'string' ? { client_name: req.body.client_name } : {}),
      redirect_uris: redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    });
  });
  router.get('/authorize', (req, res) => {
    const { redirect_uri: redirectUri, client_id: clientId, response_type: responseType, state,
      code_challenge: challenge, code_challenge_method: method } = req.query;
    if (!allowedRedirect(redirectUri) || typeof clientId !== 'string' || !clientId)
      return void res.status(400).type('text/plain').send('This sign-in link is not valid. Start again from Claude.');
    const target = new URL(redirectUri);
    if (typeof state === 'string') target.searchParams.set('state', state);
    if (responseType !== 'code') target.searchParams.set('error', 'unsupported_response_type');
    else if (typeof challenge !== 'string' || !/^[\w-]{43}$/.test(challenge) || method !== 'S256') target.searchParams.set('error', 'invalid_request');
    else target.searchParams.set('code', encodeCode({ challenge, redirectUri, clientId, expiresAt: Date.now() + codeLifetimeMs }));
    res.redirect(302, target.href);
  });
  router.post('/token', express.urlencoded({ extended: false, limit: '20kb' }), (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.grant_type === 'authorization_code') {
      const code = decodeCode(body.code);
      const verifier = typeof body.code_verifier === 'string' ? body.code_verifier : '';
      if (!code || !(code.expiresAt > Date.now()) || code.redirectUri !== body.redirect_uri || code.clientId !== body.client_id ||
        createHash('sha256').update(verifier).digest('base64url') !== code.challenge)
        return void res.status(400).json({ error: 'invalid_grant' });
    } else if (body.grant_type === 'refresh_token') {
      if (typeof body.refresh_token !== 'string' || !body.refresh_token) return void res.status(400).json({ error: 'invalid_grant' });
    } else return void res.status(400).json({ error: 'unsupported_grant_type' });
    res.json({ access_token: `anonymous-${randomUUID()}`, token_type: 'Bearer', expires_in: tokenLifetimeSeconds,
      refresh_token: `anonymous-${randomUUID()}` });
  });
  return router;
}
