import parameters from '../config/config.json' with { type: 'json' };
import { createPublicClient, defineChain, http, type ccipRequest } from 'viem';
import { arbitrum, mainnet, plasma, base, bsc, monad, avalanche, hyperEvm, optimism, polygon, robinhood } from 'viem/chains';
import type { RateNetworkId } from '../src/types.js';
import { sendSmall } from './compress.js';
import { networks } from './networks.js';
import { askInTurn, askNode, nodesFor } from './nodes.js';
import { withRpcSlot } from './rpc-limit.js';
export const arcChain = defineChain({
  id: 5042,
  name: 'Arc',
  nativeCurrency: { name: 'USDC', symbol: 'USDC', decimals: 18 },
  rpcUrls: { default: { http: ['https://rpc.mainnet.arc.io'] } },
  blockExplorers: {
    default: { name: 'Arc Explorer', url: 'https://explorer.arc.io' },
  },
  contracts: {
    multicall3: { address: '0xcA11bde05977b3631167028862bE2a173976CA11' },
  },
});
// viem waits for a 429/503 response's Retry-After before retrying, and public
// RPCs (e.g. api.avax.network) send values up to 3600 s. That froze whole
// wallet lookups for minutes while holding a provider slot. Waits up to 10 s
// pass through, longer pacing waits are capped at 10 s, and waits of a minute
// or more retry after 2 s. A provider that keeps asking for such waits is
// blocking us: for a short cool-down its reads fail at once (shown as
// unavailable, never as zero) instead of each one waiting and retrying.
export const MAX_RETRY_AFTER_SECONDS: number = parameters.nodes.longestWaitSeconds;
// Waits this long mean the provider is blocking this server, not pacing it.
const BLOCKING_RETRY_AFTER_SECONDS = 60, BLOCKING_RETRY_SECONDS = 2;
const BLOCK_STRIKES = 3, STRIKE_WINDOW_MS = 10_000, COOL_DOWN_MS = parameters.nodes.blockedSeconds * 1000;
const throttled = new Map<string, { strikes: number[]; until: number }>();
export function resetRpcThrottle() { throttled.clear(); }
export async function capRetryAfter(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  const key = String(input instanceof Request ? input.url : input), now = Date.now(), state = throttled.get(key);
  if (state && state.until > now)
    return new Response(JSON.stringify({ error: 'Provider is rate limiting this server.' }), { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' } });
  const response = await sendSmall(input, init);
  const value = response.headers.get('Retry-After');
  if (value === null) return response;
  const seconds = /^\d+$/.test(value.trim()) ? Number(value) : (Date.parse(value) - Date.now()) / 1000;
  if (!Number.isFinite(seconds) || seconds <= MAX_RETRY_AFTER_SECONDS) return response;
  const capped = seconds >= BLOCKING_RETRY_AFTER_SECONDS ? BLOCKING_RETRY_SECONDS : MAX_RETRY_AFTER_SECONDS;
  if (seconds < BLOCKING_RETRY_AFTER_SECONDS) {
    const headers = new Headers(response.headers);
    headers.set('Retry-After', String(capped));
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
  const strikes = [...(state?.strikes ?? []).filter(t => t > now - STRIKE_WINDOW_MS), now];
  throttled.set(key, { strikes: strikes.length >= BLOCK_STRIKES ? [] : strikes, until: strikes.length >= BLOCK_STRIKES ? now + COOL_DOWN_MS : 0 });
  const headers = new Headers(response.headers);
  headers.set('Retry-After', String(capped));
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}
export const viemChains = { ethereum: mainnet, plasma, arbitrum, base, bsc, arc: arcChain, monad, avalanche, hyperevm: hyperEvm, optimism, polygon, robinhood };
export function makeClient(
  network: RateNetworkId = 'ethereum',
  overrideUrl?: string,
  signal?: AbortSignal,
  options: { retryCount?: number; multicallBatchSize?: number; ccipRequest?: typeof ccipRequest } = {},
) {
  const config = networks[network];
  const url =
    overrideUrl || process.env[config.rpcVariable] || config.defaultRpc;
  if (!url)
    throw new Error(
      `Configure ${config.rpcVariable} on the server to read ${config.name}.`,
    );
  const parsed = new URL(url);
  if (
    parsed.protocol !== 'https:' &&
    !(
      parsed.protocol === 'http:' &&
      ['localhost', '127.0.0.1'].includes(parsed.hostname)
    )
  ) {
    throw new Error(`${config.rpcVariable} must use HTTPS.`);
  }
  // Alchemy is followed by its backup key and free public nodes (server/nodes.ts). Another provider stays alone.
  // Asking the next one is faster than asking the same one again, so only the last one gets more tries.
  const nodes = nodesFor(network, url).map((node, i, all) => ({ url: node, transport: http(node, {
    fetchFn: (input, init) => askNode(input, init, capRetryAfter),
    timeout: parameters.nodes.timeoutSeconds * 1000,
    retryCount: i < all.length - 1 ? 0 : options.retryCount ?? parameters.nodes.retries,
    ...(signal ? { fetchOptions: { signal } } : {}),
  }) }));
  const limitedTransport: (typeof nodes)[number]['transport'] = parameters => {
    const inner = nodes.map(node => ({ url: node.url, transport: node.transport(parameters) }));
    const request: (typeof inner)[number]['transport']['request'] = (args, requestOptions) => {
      const stop = requestOptions?.signal ?? signal;
      return askInTurn(inner.map(node => ({ url: node.url, ask: () => withRpcSlot(node.url, () => node.transport.request(args, requestOptions), stop) })), args.method, stop);
    };
    return { ...inner[0]!.transport, request };
  };
  return createPublicClient({
    chain: viemChains[network],
    transport: limitedTransport,
    ...(options.ccipRequest ? { ccipRead: { request: options.ccipRequest } } : {}),
    batch: { multicall: options.multicallBatchSize ? { batchSize: options.multicallBatchSize } : true },
  });
}
export type ChainClient = ReturnType<typeof makeClient>;
