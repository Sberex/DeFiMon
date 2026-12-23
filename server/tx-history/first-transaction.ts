import type { NetworkId } from '../../src/types.js';
import { alchemyUrl } from './alchemy.js';
import { defaultTxHistoryNetworks } from './chains.js';
import { createRpc } from './rpc.js';
/**
 * When a wallet's oldest transaction on the replayed networks was made (seconds), from Alchemy's index: the oldest one it
 * sent and the oldest one it received on each network. Null when the index knows none. A network that does not answer
 * fails the whole question, so that a history never starts too late without anyone noticing.
 */
export async function firstTransactionTime(wallet: string, options: { networks?: NetworkId[]; fetcher?: typeof fetch; env?: NodeJS.ProcessEnv } = {}): Promise<number | null> {
  const env = options.env ?? process.env, asked = (options.networks ?? defaultTxHistoryNetworks(env)).flatMap(network => { const url = alchemyUrl(network, env); return url ? [{ network, rpc: createRpc(url, { fetcher: options.fetcher, retries: 3 }) }] : []; });
  if (!asked.length) throw new Error('No transaction index is set up on this server.');
  const oldest = await Promise.all(asked.flatMap(({ network, rpc }) => (['fromAddress', 'toAddress'] as const).map(async direction => {
    const { transfers } = await rpc.call<{ transfers: { metadata?: { blockTimestamp?: string } }[] }>('alchemy_getAssetTransfers', [{
      fromBlock: '0x0', toBlock: 'latest', [direction]: wallet, category: ['external', 'erc20', ...(network === 'ethereum' ? ['internal'] : [])],
      order: 'asc', withMetadata: true, excludeZeroValue: true, maxCount: '0x1',
    }]);
    const time = Date.parse(transfers[0]?.metadata?.blockTimestamp ?? ''); return Number.isFinite(time) ? time / 1000 : Infinity;
  })));
  const first = Math.min(...oldest); return Number.isFinite(first) ? first : null;
}
