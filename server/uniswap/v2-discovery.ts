import { isAddress, type Address, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { ChainClient } from '../rpc.js';
import { leanMulticall, type LeanCall } from '../lean-multicall.js';
import { uniswapDeployments } from './deployments.js';

// Selectors of allPairsLength(), allPairs(uint256) and balanceOf(address).
const ALL_PAIRS_LENGTH = '0x574f2ba3', ALL_PAIRS = '0x1e3dd18b', BALANCE_OF = '0x70a08231';
const arg = (value: bigint | Address) => BigInt(value).toString(16).padStart(64, '0');
type Row = { status: 'success'; result: bigint | Address } | { status: 'failure' };

export interface V2FactoryDiscovery {
  pairs: Address[];
  complete: boolean;
  total: number | null;
  checked: number;
  message?: string;
}
type Catalog = { pairs: Address[]; block: bigint; hash: Hex };
/** Index-independent fallback for bounded factories. Cache only canonical pair
 * references; every wallet balance is read again at the requested block. */
export function createV2FactoryDiscovery(maxPairs = 50000) {
  const catalogs = new Map<NetworkId, Catalog>();
  return async (client: ChainClient, wallet: Address, block: bigint, network: NetworkId): Promise<V2FactoryDiscovery> => {
    const result: V2FactoryDiscovery = { pairs: [], complete: false, total: null, checked: 0 };
    const factory = uniswapDeployments[network]?.factory;
    if (!factory) return result;
    // Calls per eth_call match the previous viem batches (32 KB / 8 KB of call data at 36 bytes per call),
    // so providers see no more requests than before.
    const read = async (calls: LeanCall[], decode: (word: string) => bigint | Address): Promise<Row[]> => {
      const call = async (items: LeanCall[], perRequest: number): Promise<Row[]> => (await leanMulticall(client, items, block, perRequest)).map(r => {
        if (!r.success || r.data.length < 66) return { status: 'failure' };
        return { status: 'success', result: decode(r.data.slice(2, 66)) };
      });
      let rows: Row[], retried = false;
      try { rows = await call(calls, 900); }
      catch { retried = true; rows = await call(calls, 225); }
      if (rows.length !== calls.length) throw Error('Incomplete factory scan');
      const missing = rows.flatMap((r, i) => r.status === 'success' ? [] : [i]);
      if (missing.length && !retried) {
        try {
          const recovered = await call(missing.map(i => calls[i]), 225);
          if (recovered.length === missing.length) recovered.forEach((r, i) => { if (r.status === 'success') rows[missing[i]] = r; });
        } catch { /* Keep every successful observation; unresolved reads stay unknown. */ }
      }
      return rows;
    };
    const uint = (word: string) => BigInt(`0x${word}`);
    const address = (word: string): Address | bigint => /^0{24}/.test(word) ? `0x${word.slice(24)}` : -1n;
    const batches = async (count: number, run: (start: number, end: number) => Promise<void>) => {
      let next = 0;
      const workers = await Promise.allSettled(Array.from({ length: Math.min(2, Math.ceil(count / 4000)) }, async () => {
        while (next < count) { const start = next; next += 4000; await run(start, Math.min(start + 4000, count)); }
      }));
      const failed = workers.find(w => w.status === 'rejected');
      if (failed?.status === 'rejected') throw failed.reason;
    };
    try {
      const counts = await read([{ target: factory, data: ALL_PAIRS_LENGTH }], uint);
      const count = counts[0];
      if (count.status !== 'success' || typeof count.result !== 'bigint' || count.result < 0n) throw Error('Unknown pair count');
      if (count.result > BigInt(maxPairs)) {
        result.message = 'The ownership index is unavailable and this factory exceeds the bounded on-chain scan limit. Additional v2 holdings are unknown.';
        return result;
      }
      result.total = Number(count.result);
      let pairs: Address[] = [];
      const previous = catalogs.get(network);
      if (previous && previous.block <= block && previous.pairs.length <= result.total) {
        try {
          // Append-only addresses may be reused only while their observation
          // block remains canonical. A reorg invalidates the cached prefix.
          if ((await client.getBlock({ blockNumber: previous.block })).hash === previous.hash) pairs = [...previous.pairs];
        } catch { /* Rebuild the catalog if its canonical anchor cannot be checked. */ }
      }
      const offset = pairs.length;
      pairs.length = result.total;
      await batches(result.total - offset, async (start, end) => {
        const rows = await read(Array.from({ length: end - start }, (_, i) => ({ target: factory, data: `${ALL_PAIRS}${arg(BigInt(offset + start + i))}` as Hex })), address);
        rows.forEach((row, i) => {
          if (row.status !== 'success' || typeof row.result !== 'string' || !isAddress(row.result, { strict: false }) || /^0x0{40}$/i.test(row.result)) throw Error('Unverified factory pair');
          pairs[offset + start + i] = row.result.toLowerCase() as Address;
        });
      });
      if (new Set(pairs.map(p => p.toLowerCase())).size !== result.total) throw Error('Duplicate factory pair');
      try {
        const anchor = await client.getBlock({ blockNumber: block });
        if (anchor.hash && /^0x[\da-f]{64}$/i.test(anchor.hash)) catalogs.set(network, { pairs, block, hash: anchor.hash });
      } catch { /* Caching is optional; it cannot make current balances unknown. */ }
      await batches(pairs.length, async (start, end) => {
        const rows = await read(pairs.slice(start, end).map(target => ({ target, data: `${BALANCE_OF}${arg(wallet)}` as Hex })), uint);
        rows.forEach((row, i) => {
          if (row.status !== 'success' || typeof row.result !== 'bigint' || row.result < 0n) return;
          result.checked++;
          if (row.result > 0n) result.pairs.push(pairs[start + i]);
        });
      });
      result.complete = result.checked === result.total;
      if (!result.complete) result.message = 'Some canonical Uniswap v2 LP balances remain unreadable after retry. Additional v2 holdings are unknown.';
    } catch {
      result.message = 'The ownership index is unavailable and the canonical Uniswap v2 factory scan could not be completed through this chain’s RPC. Additional v2 holdings are unknown.';
    }
    return result;
  };
}
export const discoverV2FromFactory = createV2FactoryDiscovery();
