import type { NetworkId } from '../../src/types.js';
import { networks } from '../networks.js';
/**
 * Where the transaction history engine reads logs on each network. Wallet logs are found with eth_getLogs, so the
 * provider must allow wide block ranges: `maxLogRange` is the largest range it accepts (checked 2026-12-16).
 * Archive reads (balances, exchange rates at past blocks) use `archiveRpc`. Override with <CHAIN>_LOGS_RPC_URL /
 * <CHAIN>_ARCHIVE_RPC_URL.
 */
export interface TxHistoryChain { network: NetworkId; logsRpc: string; archiveRpc: string; maxLogRange: number; llama: string; nativeSymbol: string; wrappedNative: string; blockTime: number }
const defaults: Partial<Record<NetworkId, Omit<TxHistoryChain, 'network' | 'nativeSymbol' | 'wrappedNative'>>> = {
  // rpc.mevblocker.io: getLogs up to 10,000 blocks; eth.drpc.org: archive eth_call (getLogs only 100 blocks free).
  ethereum: { logsRpc: 'https://rpc.mevblocker.io', archiveRpc: 'https://eth.drpc.org', maxLogRange: 10_000, llama: 'ethereum', blockTime: 12 },
  // rpc.plasma.to: getLogs up to 10,000 blocks, archive eth_call.
  plasma: { logsRpc: 'https://rpc.plasma.to', archiveRpc: 'https://rpc.plasma.to', maxLogRange: 10_000, llama: 'plasma', blockTime: 1 },
  // arb1.arbitrum.io: getLogs up to 30,000 blocks; blastapi serves archive eth_call.
  arbitrum: { logsRpc: 'https://arb1.arbitrum.io/rpc', archiveRpc: 'https://arbitrum-one.public.blastapi.io', maxLogRange: 30_000, llama: 'arbitrum', blockTime: 0.25 },
  base: { logsRpc: 'https://mainnet.base.org', archiveRpc: 'https://mainnet.base.org', maxLogRange: 2_000, llama: 'base', blockTime: 2 },
};
export const txHistoryNetworks = Object.keys(defaults) as NetworkId[];
export function txHistoryChain(network: NetworkId, env: NodeJS.ProcessEnv = process.env): TxHistoryChain {
  const d = defaults[network];
  if (!d) throw new Error(`Transaction history is not set up for ${network} yet.`);
  const upper = network.toUpperCase(), n = networks[network];
  return {
    network, ...d,
    logsRpc: env[`${upper}_LOGS_RPC_URL`] || d.logsRpc,
    archiveRpc: env[`${upper}_ARCHIVE_RPC_URL`] || d.archiveRpc,
    maxLogRange: Number(env[`${upper}_LOGS_MAX_RANGE`]) || d.maxLogRange,
    nativeSymbol: n.nativeSymbol, wrappedNative: n.wrappedNative.toLowerCase(),
  };
}
