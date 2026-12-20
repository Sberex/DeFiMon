import { createPriceOracleReader } from '../price-oracles.js';
import { configuredTokenRegistry } from '../token-registry.js';
import { makeClient, type ChainClient } from '../rpc.js';
import type { RyskNetwork } from '../../src/rysk.js';

// Keep execution prices isolated from current market quotes. Only share an Ethereum
// feed when the exact deployed token belongs to the same configured asset group.
const equivalents = new Map<string, string>();
for (const t of Object.values(configuredTokenRegistry)) {
  if (t.addresses.hyperevm && t.addresses.ethereum && t.priceOracles?.some((o) => o.network === 'ethereum'))
    equivalents.set(t.addresses.hyperevm.toLowerCase(), t.addresses.ethereum);
}
export function entryPriceReader(network: RyskNetwork, client: ChainClient, signal: AbortSignal) {
  let ethereum: ChainClient | undefined;
  let latest: ReturnType<ChainClient['getBlock']> | undefined;
  async function atOrBefore(at: number, eth: ChainClient) {
    let block = await (latest ??= eth.getBlock());
    for (let i = 0; i < 5; i++) {
      signal.throwIfAborted();
      if (block.number === null) throw Error();
      const delta = at - Number(block.timestamp);
      if (delta >= 0 && delta < 12) return block.number;
      block = await eth.getBlock({ blockNumber: block.number + BigInt(Math.floor(delta / 12)) });
    }
    throw Error('No reliable reference block');
  }
  return async (asset: string, quote: string, at: number, opening: bigint) => {
    const addresses = [asset, quote].map((a) => (network === 'ethereum' ? a : equivalents.get(a.toLowerCase())));
    const [collateral, premium] = addresses;
    if (!collateral || !premium) return;
    const eth =
      network === 'ethereum'
        ? client
        : (ethereum ??= makeClient('ethereum', undefined, signal, { retryCount: 0 }));
    const blockNumber = network === 'ethereum' ? opening : await atOrBefore(at, eth);
    const historical = createPriceOracleReader({ now: () => at * 1000 });
    const quotes = await historical.read('ethereum', [collateral, premium], { client: eth, blockNumber });
    const price = (address: string) => {
      const q = quotes.get(address.toLowerCase());
      return q?.source.network === 'ethereum' &&
        q.source.blockNumber === String(blockNumber) &&
        q.source.updatedAt &&
        Date.parse(q.source.updatedAt) <= at * 1000
        ? q.priceUsd
        : null;
    };
    return { capital: price(collateral), usd: price(premium), block: String(blockNumber) };
  };
}
