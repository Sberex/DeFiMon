import { networkOrder } from '../../src/networks.js';
import type { NetworkId } from '../../src/types.js';
import { networks } from '../networks.js';
import { alchemyUrl } from './alchemy.js';
/**
 * Where the transaction history engine reads logs on each network. Wallet logs are found with eth_getLogs, so the
 * provider must allow wide block ranges: `maxLogRange` is the largest range it accepts (checked 2026-12-16).
 * Archive reads (balances, exchange rates at past blocks) use `archiveRpc`. Override with <CHAIN>_LOGS_RPC_URL /
 * <CHAIN>_ARCHIVE_RPC_URL.
 */
export interface TxHistoryChain {
  /** Alchemy endpoint when the owner's key is set: wallet transactions are then listed by Alchemy instead of scanned. */
  alchemy: string | null;
  /** A node that knows balances the usual archive node does not have: those before `block`. */
  early?: { block: number; rpc: string };
  network: NetworkId; logsRpc: string; archiveRpc: string; maxLogRange: number; llama: string; nativeSymbol: string; wrappedNative: string; blockTime: number }
const defaults: Record<NetworkId, Omit<TxHistoryChain, 'network' | 'nativeSymbol' | 'wrappedNative' | 'alchemy'>> = {
  bsc: { logsRpc: networks.bsc.defaultRpc!, archiveRpc: networks.bsc.defaultRpc!, maxLogRange: 5000, llama: 'bsc', blockTime: 0.45 },
  arc: { logsRpc: networks.arc.defaultRpc!, archiveRpc: networks.arc.defaultRpc!, maxLogRange: 10000, llama: 'arc', blockTime: 0.5 },
  monad: { logsRpc: networks.monad.defaultRpc!, archiveRpc: networks.monad.defaultRpc!, maxLogRange: 1000, llama: 'monad', blockTime: 0.4 },
  avalanche: { logsRpc: networks.avalanche.defaultRpc!, archiveRpc: networks.avalanche.defaultRpc!, maxLogRange: 100, llama: 'avax', blockTime: 1 },
  hyperevm: { logsRpc: 'https://rpc.hyperliquid.xyz/evm', archiveRpc: networks.hyperevm.defaultRpc!, maxLogRange: 1000, llama: 'hyperliquid', blockTime: 1 },
  // Robinhood Chain makes about 9 blocks a second and its official node reads 30,000 per request.
  robinhood: { logsRpc: 'https://rpc.mainnet.chain.robinhood.com', archiveRpc: networks.robinhood.defaultRpc!, maxLogRange: 30_000, llama: 'robinhood', blockTime: 0.11 },
  // QuickNode's public Polygon node: getLogs up to 10,000 blocks and archive eth_call (checked 2026-12-23).
  polygon: { logsRpc: 'https://rpc-mainnet.matic.quiknode.pro', archiveRpc: 'https://rpc-mainnet.matic.quiknode.pro', maxLogRange: 10_000, llama: 'polygon', blockTime: 1.5 },
  // The official node: getLogs up to 10,000 blocks and archive eth_call, also before the Bedrock upgrade (checked 2026-12-23).
  // Alchemy often answers calls at blocks before that upgrade (105,235,063, in June 2023) with "service unavailable".
  optimism: { logsRpc: networks.optimism.defaultRpc!, archiveRpc: networks.optimism.defaultRpc!, early: { block: 105_235_063, rpc: networks.optimism.defaultRpc! }, maxLogRange: 10_000, llama: 'optimism', blockTime: 2 },
  // rpc.mevblocker.io: getLogs up to 10,000 blocks; eth.drpc.org: archive eth_call (getLogs only 100 blocks free).
  ethereum: { logsRpc: 'https://rpc.mevblocker.io', archiveRpc: 'https://eth.drpc.org', maxLogRange: 10_000, llama: 'ethereum', blockTime: 12 },
  // rpc.plasma.to: getLogs up to 10,000 blocks, archive eth_call.
  plasma: { logsRpc: 'https://rpc.plasma.to', archiveRpc: 'https://rpc.plasma.to', maxLogRange: 10_000, llama: 'plasma', blockTime: 1 },
  // arb1.arbitrum.io: getLogs up to 30,000 blocks; blastapi serves archive eth_call.
  // Arbitrum changed its software (Nitro) at block 22,207,817, on 31 August 2022; most nodes, Alchemy's too, know nothing before it.
  arbitrum: { logsRpc: 'https://arb1.arbitrum.io/rpc', archiveRpc: 'https://arbitrum-one.public.blastapi.io', early: { block: 22_207_817, rpc: 'https://arbitrum-one.public.blastapi.io' }, maxLogRange: 30_000, llama: 'arbitrum', blockTime: 0.25 },
  // Base makes about 5 blocks a second and its public nodes read 2,000 blocks per request: rebuilt only with Alchemy.
  base: { logsRpc: 'https://mainnet.base.org', archiveRpc: 'https://mainnet.base.org', maxLogRange: 2_000, llama: 'base', blockTime: 0.2 },
};
export const txHistoryNetworks = [...networkOrder];
/**
 * Networks the daily job rebuilds: Base needs an indexer or a configured log endpoint. Robinhood Chain is not replayed yet:
 * DefiLlama's past prices of its stock tokens leave out the shares each token stands for. Its latest value is still counted.
 */
export const defaultTxHistoryNetworks = (env: NodeJS.ProcessEnv = process.env) => txHistoryNetworks.filter(n => n !== 'robinhood' && (n !== 'base' || !!env.BASE_LOGS_RPC_URL || alchemyUrl(n, env) !== null));
export function txHistoryChain(network: NetworkId, env: NodeJS.ProcessEnv = process.env): TxHistoryChain {
  const d = defaults[network];
  if (!d) throw new Error(`Transaction history is not set up for ${network} yet.`);
  const upper = network.toUpperCase(), n = networks[network];
  // Ethereum keeps its fast public log scan (it also finds wallet events without a token transfer); Alchemy serves
  // its archive reads. Elsewhere Alchemy lists the wallet's transactions and serves receipts and archive reads.
  const key = alchemyUrl(network, env), alchemy = network === 'ethereum' || env[upper + '_LOGS_RPC_URL'] ? null : key;
  return {
    network, ...d, alchemy,
    logsRpc: env[`${upper}_LOGS_RPC_URL`] || alchemy || d.logsRpc,
    archiveRpc: env[`${upper}_ARCHIVE_RPC_URL`] || key || d.archiveRpc,
    maxLogRange: Number(env[`${upper}_LOGS_MAX_RANGE`]) || d.maxLogRange,
    nativeSymbol: n.nativeSymbol, wrappedNative: n.wrappedNative.toLowerCase(),
  };
}
