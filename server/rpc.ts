import { createPublicClient, defineChain, http } from 'viem';
import { arbitrum, mainnet, plasma, base, bsc, monad, avalanche } from 'viem/chains';
import type { RateNetworkId } from '../src/types.js';
import { networks } from './networks.js';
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
export function makeClient(
  network: RateNetworkId = 'ethereum',
  overrideUrl?: string,
  signal?: AbortSignal,
  options: { retryCount?: number; multicallBatchSize?: number } = {},
) {
  const config = network === 'avalanche' ? { rpcVariable: 'AVALANCHE_RPC_URL', defaultRpc: 'https://api.avax.network/ext/bc/C/rpc', name: 'Avalanche' } : networks[network];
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
  const transport = http(url, {
    timeout: 15_000,
    retryCount: options.retryCount ?? 2,
    ...(signal ? { fetchOptions: { signal } } : {}),
  });
  const limitedTransport: typeof transport = parameters => {
    const inner = transport(parameters);
    const request: typeof inner.request = (args, requestOptions) =>
      withRpcSlot(url, () => inner.request(args, requestOptions), requestOptions?.signal ?? signal);
    return { ...inner, request };
  };
  return createPublicClient({
    chain: { ethereum: mainnet, plasma, arbitrum, base, bsc, arc: arcChain, monad, avalanche }[network],
    transport: limitedTransport,
    batch: { multicall: options.multicallBatchSize ? { batchSize: options.multicallBatchSize } : true },
  });
}
export type ChainClient = ReturnType<typeof makeClient>;
