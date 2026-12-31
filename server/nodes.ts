import parameters from '../config/config.json' with { type: 'json' };
import { nodeSettings } from '../src/app-config.js';
import type { NetworkId } from '../src/types.js';
import { sendSmall } from './compress.js';
/**
 * Who is asked for blockchain data, in this order (owner's rule, 24 December 2026): the configured Alchemy key, the backup
 * Alchemy key (BACKUP_RPC), then free public nodes. The next one is asked only when the one before can't answer.
 *
 * Public nodes, checked on 24 December 2026: each reads the newest block, answers 800 calls at once, and either reads a
 * block of 30 days ago rightly or refuses it. A node that answers old blocks with today's state (Hyperliquid's own
 * node) must never be in this list: History and 30-day results would be wrong without an error.
 */
export const publicNodes: Record<NetworkId, string[]> = {
  ethereum: ['https://eth.drpc.org', 'https://ethereum-rpc.publicnode.com', 'https://eth-mainnet.public.blastapi.io'],
  arbitrum: ['https://arb1.arbitrum.io/rpc', 'https://arbitrum-one.public.blastapi.io', 'https://arbitrum-one-rpc.publicnode.com'],
  base: ['https://mainnet.base.org', 'https://base-rpc.publicnode.com', 'https://base-mainnet.public.blastapi.io'],
  bsc: ['https://bsc-rpc.publicnode.com', 'https://bsc-mainnet.public.blastapi.io'],
  avalanche: ['https://api.avax.network/ext/bc/C/rpc', 'https://avalanche-c-chain-rpc.publicnode.com', 'https://avalanche.drpc.org'],
  plasma: ['https://rpc.plasma.to'],
  monad: ['https://rpc.monad.xyz', 'https://rpc1.monad.xyz'],
  arc: ['https://rpc.mainnet.arc.io', 'https://arc.drpc.org'],
  hyperevm: ['https://hyperliquid.drpc.org', 'https://rpc.hyperlend.finance/archive'],
  robinhood: ['https://robinhood.drpc.org', 'https://rpc.mainnet.chain.robinhood.com'],
  polygon: ['https://polygon.drpc.org', 'https://rpc-mainnet.matic.quiknode.pro'],
  optimism: ['https://mainnet.optimism.io', 'https://optimism.drpc.org'],
};
/** The path of an Alchemy address holds the key: /v2/KEY, /v2/KEY/info or /nft/v3/KEY/getNFTsForOwner. */
const KEY_PATH = /^((?:\/nft)?\/v\d+\/)([A-Za-z0-9_-]{8,})(?=\/|$)/;
const keyOf = (url: string): string | null => {
  try { const u = new URL(url); return u.hostname.endsWith('.alchemy.com') ? KEY_PATH.exec(u.pathname)?.[2] ?? null : null; } catch { return null; }
};
/** BACKUP_RPC holds a key, or a whole Alchemy address that ends with one. */
export const backupKey = (env: NodeJS.ProcessEnv = process.env): string | null => {
  const key = env.BACKUP_RPC?.trim().replace(/\/+$/, '').split('/').pop();
  return key && /^[A-Za-z0-9_-]{8,}$/.test(key) ? key : null;
};
/** An Alchemy address, then the same address with the backup key. Any other address stays alone. */
export function withBackup(url: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const main = keyOf(url), backup = backupKey(env);
  if (!main || !backup || main === backup) return [url];
  const other = new URL(url); other.pathname = other.pathname.replace(KEY_PATH, `$1${backup}`);
  return [url, other.toString()];
}
/** Whoever sets up another provider of their own does not want wallet addresses to go anywhere else, so it stays alone. */
export function nodesFor(network: NetworkId, url: string): string[] {
  const free = publicNodes[network];
  return keyOf(url) || free.includes(url) ? [...withBackup(url), ...free.filter(node => node !== url)] : [url];
}

const MINUTE = 60_000, resting = new Map<string, number>(), failures = new Map<string, number>();
export const resetNodes = () => { resting.clear(); failures.clear(); };
/** A used-up or closed key fails on every network, other trouble belongs to one address. */
const account = (url: string) => `key:${keyOf(url)}`;
const rest = (what: string, minutes: number) => { resting.set(what, Date.now() + minutes * MINUTE); };
const restsUntil = (url: string) => Math.max(resting.get(url) ?? 0, resting.get(account(url)) ?? 0);
export const rests = (url: string) => restsUntil(url) > Date.now();
/** The Alchemy address that works now, main key first. Undefined when both keys rest. Another address comes back as it is. */
export const alchemyNow = (url: string | undefined): string | undefined => url && keyOf(url) ? withBackup(url).find(u => !rests(u)) : url;
/** Whose turn it is for an Alchemy address, for GET /api/health. It never holds a key. */
export const nodeInUse = (url: string | undefined): 'main' | 'backup' | 'public' => {
  const turn = url && keyOf(url) ? withBackup(url).findIndex(u => !rests(u)) : -1;
  return turn === 0 ? 'main' : turn === 1 ? 'backup' : 'public';
};
/** Neither viem nor createRpc asks again after 402, so a used-up key costs one quick request every ten minutes. */
const refused = () => new Response(JSON.stringify({ error: 'This Alchemy key can not be used now.' }), { status: 402, headers: { 'Content-Type': 'application/json' } });
type Fetch = typeof fetch;
/** Fetch that notices when Alchemy closes a key: its month is used up, or it is not valid (for this network). */
export async function askNode(input: Parameters<Fetch>[0], init?: RequestInit, fetcher: Fetch = sendSmall): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  if (!keyOf(url)) return fetcher(input, init);
  if (rests(url)) return refused();
  const response = await fetcher(input, init);
  // "Exceeded its compute units per second" is also a 429, but it passes in a second (askInTurn).
  if (response.status === 401 || response.status === 429 && /monthly capacity/i.test(await response.clone().text())) { rest(account(url), nodeSettings.alchemyAgainMinutes); return refused(); }
  if (response.status === 403) { rest(url, nodeSettings.alchemyAgainMinutes); return refused(); }
  return response;
}
/** The same for questions that only Alchemy answers: the main key, then the backup key. */
export const alchemyFetch: Fetch = async (input, init) => {
  const url = String(input instanceof Request ? input.url : input), turns = withBackup(url);
  for (const turn of turns.slice(0, -1)) { const response = await askNode(turn, init); if (response.status !== 402) return response; }
  return askNode(turns.at(-1)!, init);
};

function* causes(error: unknown) { for (let e = error as { cause?: unknown } | undefined, i = 0; e && i < 8; e = e.cause as typeof e, i++) yield e as { name?: string; code?: unknown; status?: unknown; message?: string; details?: string }; }
/** The contract itself refused. Another node says the same. */
const isAnswer = (error: unknown) => [...causes(error)].some(e => e.code === 3 || /execution reverted/i.test(`${e.details ?? ''} ${e.message ?? ''}`));
const isSilent = (error: unknown) => [...causes(error)].some(e => e.name === 'TimeoutError');
const isUnreachable = (error: unknown) => [...causes(error)].some(e => e.name === 'HttpRequestError' && (e.status === undefined || Number(e.status) >= 500));
/** Too many questions in this second. Waiting for the same node held up whole wallet checks, so the next one is asked. */
const isBusy = (error: unknown) => [...causes(error)].some(e => e.status === 429 || e.code === 429 || e.code === -32005);
const BUSY_MINUTES = parameters.nodes.busySeconds / 60, FAILURES = parameters.nodes.failuresBeforeRest;
/** The block was named by another node, or by another machine of the same one, and has not arrived here yet. */
const isNotYet = (error: unknown) => [...causes(error)].some(e => /header not found|block not found|unsupported block number|block requested not found/i.test(`${e.details ?? ''} ${e.message ?? ''}`));
const NOT_YET_MS = 1_500;
export interface Node<T> { url: string; ask: () => Promise<T> }
export async function askInTurn<T>(nodes: Node<T>[], method: string, signal?: AbortSignal | null): Promise<T> {
  if (nodes.length === 1) return nodes[0]!.ask();
  // Only Alchemy knows its own methods. Their callers have another way, or say that they don't know.
  const able = method.startsWith('alchemy_') ? nodes.filter(n => keyOf(n.url)) : nodes, awake = able.filter(n => !rests(n.url));
  // When all of them rest, the one that is ready first is asked first.
  const turns = awake.length ? awake : able.length ? [...able].sort((a, b) => restsUntil(a.url) - restsUntil(b.url)) : nodes.slice(-1);
  for (let round = 0; ; round++) {
    let last: unknown, notYet = false;
    for (const node of turns) {
      try { const answer = await node.ask(); failures.delete(node.url); return answer; }
      catch (error) {
        if (signal?.aborted || isAnswer(error)) throw error;
        if (isBusy(error)) rest(node.url, BUSY_MINUTES);
        else if (isSilent(error)) rest(node.url, nodeSettings.unreachableMinutes);
        else if (isUnreachable(error)) {
          const count = (failures.get(node.url) ?? 0) + 1; failures.set(node.url, count % FAILURES);
          if (count === FAILURES) rest(node.url, nodeSettings.unreachableMinutes);
        }
        last = error; notYet ||= isNotYet(error);
      }
    }
    if (!notYet || round) throw last;
    await new Promise(resolve => setTimeout(resolve, NOT_YET_MS));
  }
}
