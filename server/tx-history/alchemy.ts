import type { NetworkId } from '../../src/types.js';
import { backupKey } from '../nodes.js';
import type { Rpc } from './rpc.js';
import type { RawLog } from './types.js';
/**
 * Alchemy (owner's key: BASE_ALCHEMY_URL, ALCHEMY_API_KEY, or an Alchemy URL in BASE_RPC_URL): one key serves every network, only the
 * host changes. Used where public nodes cannot search months of blocks (Base makes about 5 blocks a second).
 */
const hosts: Partial<Record<NetworkId, string>> = { ethereum: 'eth-mainnet', arbitrum: 'arb-mainnet', base: 'base-mainnet', bsc: 'bnb-mainnet', avalanche: 'avax-mainnet', monad: 'monad-mainnet', hyperevm: 'hyperliquid-mainnet', arc: 'arc-mainnet', robinhood: 'robinhood-mainnet', polygon: 'polygon-mainnet', optimism: 'opt-mainnet' };
export function alchemyKey(env: NodeJS.ProcessEnv = process.env): string | null {
  if (env.ALCHEMY_API_KEY) return env.ALCHEMY_API_KEY.trim();
  // The key may also sit in an RPC URL the server already uses for Base (Render keeps it as BASE_RPC_URL).
  const url = [env.BASE_ALCHEMY_URL, env.BASE_RPC_URL].map(v => v?.trim()).find(v => v && (v === env.BASE_ALCHEMY_URL?.trim() || /\.alchemy\.com\//.test(v))); if (!url) return backupKey(env);
  const key = url.replace(/\/+$/, '').split('/').pop();
  return key && /^[A-Za-z0-9_-]{8,}$/.test(key) ? key : null;
}
export function alchemyUrl(network: NetworkId, env: NodeJS.ProcessEnv = process.env): string | null {
  const key = alchemyKey(env), host = hosts[network];
  return key && host ? `https://${host}.g.alchemy.com/v2/${key}` : null;
}
/** Hyperliquid's exchange (HyperCore) through the same key: Alchemy's node answers the questions listed in server/hyperliquid/client.ts. */
export function alchemyHyperliquid(env: NodeJS.ProcessEnv = process.env): string | null {
  const key = alchemyKey(env);
  return key ? `https://hyperliquid-mainnet.g.alchemy.com/v2/${key}/info` : null;
}
type Transfer = { hash: string; blockNum: string; rawContract?: { value?: string | null } };
/**
 * Every transaction in [fromBlock, toBlock] that moved a token, NFT or the native coin to or from the wallet
 * (alchemy_getAssetTransfers, both directions, all pages). Returned as one stand-in log per transaction, so the
 * rest of the engine (receipts, scan state) works unchanged: the receipt then gives every real log. `only` limits the
 * list to some kinds of transfer, such as `external` and `internal` for native coin that leaves no log; `amounts` then
 * gets what each transaction moved, in whole coins (out is negative).
 */
export async function alchemyWalletTransactions(rpc: Rpc, network: NetworkId, wallet: string, fromBlock: number, toBlock: number, only?: string[], amounts?: Map<string, number>): Promise<RawLog[]> {
  const base = ['external', 'erc20', 'erc721', 'erc1155'];
  const categories = only ?? (network === 'ethereum' ? [...base, 'internal'] : base);
  const seen = new Map<string, number>();
  for (const direction of ['fromAddress', 'toAddress'] as const) {
    let pageKey: string | undefined;
    do {
      const result = await rpc.call<{ transfers: Transfer[]; pageKey?: string }>('alchemy_getAssetTransfers', [{
        fromBlock: `0x${fromBlock.toString(16)}`, toBlock: `0x${toBlock.toString(16)}`, [direction]: wallet, category: categories,
        withMetadata: false, excludeZeroValue: false, maxCount: '0x3e8', ...(pageKey ? { pageKey } : {}),
      }]);
      for (const t of result.transfers) {
        const hash = t.hash.toLowerCase(); seen.set(hash, parseInt(t.blockNum, 16));
        if (amounts && t.rawContract?.value) amounts.set(hash, (amounts.get(hash) ?? 0) + (direction === 'toAddress' ? 1 : -1) * Number(BigInt(t.rawContract.value)) / 1e18);
      }
      pageKey = result.pageKey;
    } while (pageKey);
  }
  return [...seen].sort((a, b) => a[1] - b[1]).map(([hash, block]) => ({ address: '', topics: [], data: '0x', logIndex: '0x0', transactionHash: hash, blockNumber: `0x${block.toString(16)}` }));
}
