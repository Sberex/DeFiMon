import { promisify } from 'node:util';
import { gzip } from 'node:zlib';
import parameters from '../config/config.json' with { type: 'json' };
/**
 * Questions to blockchain nodes are long and repetitive: a check of all networks sends about 8 MB, and gzip makes it
 * about ten times smaller. Everything the server sends counts against Render's monthly traffic.
 *
 * Only nodes in this list get compressed questions. Checked on 31 December 2026 with a small question; the others
 * (publicnode, arb1.arbitrum.io, api.avax.network, rpc.monad.xyz, mainnet.optimism.io, rpc.hyperlend.finance) refuse
 * them and are asked as before. Alchemy was seen to unpack one, but not yet to answer it (its month was used up), so
 * no node is trusted before its first real answer: until then a failed question is sent again uncompressed.
 */
const LISTED = /(^|\.)(g\.alchemy\.com|drpc\.org|public\.blastapi\.io)$|^(mainnet\.base\.org|rpc\.plasma\.to|rpc\.mainnet\.arc\.io)$/;
const { compressFromBytes, compressAgainMinutes } = parameters.nodes;
const pack = promisify(gzip), proven = new Set<string>(), refusedUntil = new Map<string, number>();
export const resetCompression = () => { proven.clear(); refusedUntil.clear(); };
/** For GET /api/health. Only names from the list above, never a key. */
export const compressionState = () => ({ accepted: [...proven].sort(), refused: [...refusedUntil].filter(([, until]) => until > Date.now()).map(([host]) => host).sort() });
/** The key or the allowance is the trouble, not the form of the question. */
const keyTrouble = (status: number) => status === 401 || status === 402 || status === 429;
const answered = async (response: Response) => response.ok && /"result"\s*:/.test(await response.clone().text());

export async function sendSmall(input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> {
  const body = init?.body, host = typeof body === 'string' && body.length >= compressFromBytes ? new URL(input instanceof Request ? input.url : input).hostname : '';
  if (!LISTED.test(host) || (refusedUntil.get(host) ?? 0) > Date.now()) return fetch(input, init);
  // Compressed in another thread, so that other visitors do not wait.
  const headers = new Headers(init!.headers); headers.set('Content-Encoding', 'gzip');
  const response = await fetch(input, { ...init, headers, body: new Uint8Array(await pack(body as string)) });
  if (keyTrouble(response.status) || proven.has(host) && response.status !== 400 && response.status !== 415) return response;
  if (await answered(response)) { proven.add(host); return response; }
  await response.body?.cancel().catch(() => {});
  const plain = await fetch(input, init);
  // The same question works uncompressed, so compression was the trouble. Otherwise the question itself was.
  if (await answered(plain)) { proven.delete(host); refusedUntil.set(host, Date.now() + compressAgainMinutes * 60_000); }
  return plain;
}
