import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { auth, type OAuthClientProvider } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import type { OAuthClientInformationMixed, OAuthTokens } from '@modelcontextprotocol/sdk/shared/auth.js';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createApp } from '../server/app.js';

const callback = 'https://claude.ai/api/mcp/auth_callback';
let http: ReturnType<ReturnType<typeof createApp>['listen']>;
let base: string;
/** Sends requests for the public host to the local server, as Render's proxy does. */
const viaProxy = (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(input instanceof Request ? input.url : input);
  const headers = new Headers(init.headers);
  headers.set('X-Forwarded-Host', url.host);
  headers.set('X-Forwarded-Proto', 'https');
  return fetch(base + url.pathname + url.search, { ...init, headers, redirect: 'manual' });
};

beforeEach(async () => {
  vi.stubEnv('DEFIMON_MCP_ENABLED', 'true');
  http = createApp().listen(0, '127.0.0.1');
  vi.unstubAllEnvs();
  await once(http, 'listening');
  base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
});
afterEach(async () => { http.closeAllConnections(); http.close(); await once(http, 'close'); });

it('connects an OAuth client without an account, and clients without a token still work', async () => {
  let client: OAuthClientInformationMixed | undefined, tokens: OAuthTokens | undefined, verifier = '', redirect: URL | undefined;
  const provider: OAuthClientProvider = {
    redirectUrl: callback,
    clientMetadata: { client_name: 'Claude', redirect_uris: [callback] },
    state: () => 'state-1',
    clientInformation: () => client, saveClientInformation: value => { client = value; },
    tokens: () => tokens, saveTokens: value => { tokens = value; },
    codeVerifier: () => verifier, saveCodeVerifier: value => { verifier = value; },
    redirectToAuthorization: url => { redirect = url; },
  };
  const serverUrl = 'https://mcp.sberex.com/mcp';
  expect(await auth(provider, { serverUrl, fetchFn: viaProxy })).toBe('REDIRECT');
  const approved = await viaProxy(redirect!);
  expect(approved.status).toBe(302);
  const back = new URL(approved.headers.get('location')!);
  expect(back.origin + back.pathname).toBe(callback);
  expect(back.searchParams.get('state')).toBe('state-1');
  expect(await auth(provider, { serverUrl, authorizationCode: back.searchParams.get('code')!, fetchFn: viaProxy })).toBe('AUTHORIZED');
  const issued = tokens!.access_token;
  expect(await auth(provider, { serverUrl, fetchFn: viaProxy })).toBe('AUTHORIZED');
  expect(tokens!.access_token).not.toBe(issued);
  for (const authProvider of [provider, undefined]) {
    const mcp = new Client({ name: 'test', version: '1' });
    try {
      await mcp.connect(new StreamableHTTPClientTransport(new URL(serverUrl), { authProvider, fetch: viaProxy }));
      expect((await mcp.listTools()).tools).toHaveLength(7);
    } finally { await mcp.close(); }
  }
});

it('never redirects to an unknown address and checks the code', async () => {
  const site = 'https://mcp.sberex.com';
  const challenge = 'a'.repeat(43);
  const authorize = (redirectUri: string, extra = {}) => viaProxy(`${site}/authorize?` + new URLSearchParams({
    response_type: 'code', client_id: 'c', redirect_uri: redirectUri, code_challenge: challenge, code_challenge_method: 'S256', ...extra }));
  for (const bad of ['https://example.org/callback', 'https://claude.ai.example.org/api/mcp/auth_callback', `${callback}?next=x`,
    'http://localhost@example.org/callback', 'http://user@localhost/callback', 'javascript:alert(1)', '']) {
    const response = await authorize(bad);
    expect([bad, response.status, response.headers.get('location')]).toEqual([bad, 400, null]);
    expect((await viaProxy(`${site}/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ redirect_uris: [bad] }) })).status).toBe(400);
  }
  const local = await authorize('http://localhost:3118/callback');
  expect(local.headers.get('location')).toMatch(/^http:\/\/localhost:3118\/callback\?code=/);
  expect((await authorize(callback, { code_challenge_method: 'plain' })).headers.get('location')).toContain('error=invalid_request');
  const code = new URL(local.headers.get('location')!).searchParams.get('code')!;
  for (const body of [
    { grant_type: 'authorization_code', code, client_id: 'c', redirect_uri: 'http://localhost:3118/callback', code_verifier: 'wrong' },
    { grant_type: 'authorization_code', code: 'bnVsbA', client_id: 'c', redirect_uri: callback, code_verifier: 'x' },
    { grant_type: 'password' },
  ]) expect((await viaProxy(`${site}/token`, { method: 'POST', body: new URLSearchParams(body as Record<string, string>) })).status).toBe(400);
});
