import type { Address, Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { ChainClient } from '../rpc.js';
import { leanMulticall, type LeanCall } from '../lean-multicall.js';
import { uniswapDeployments } from './deployments.js';
import { readV2PoolList, type V2PoolList } from './v2-liquid-pools.js';

// Selector of balanceOf(address).
const BALANCE_OF = '0x70a08231';
const arg = (value: bigint | Address) => BigInt(value).toString(16).padStart(64, '0');
type Row = { status: 'success'; result: bigint } | { status: 'failure' };

export interface V2FactoryDiscovery {
  pairs: Address[];
  complete: boolean;
  total: number | null;
  checked: number;
  message?: string;
  /** Set when the daily liquid-pool list was used: pairs below the minimum liquidity are not scanned. */
  listed?: { minimumLiquidityUsd: number; factoryPairs: number; updatedAt: string };
}
/**
 * Index-independent fallback: reads the wallet's balance in every listed Uniswap v2 pair with at least
 * `uniswap.v2MinimumPoolLiquidityUsd` (default $1,000) of liquidity, at the requested block. The list is built
 * daily by GitHub Actions (see v2-liquid-pools.ts); smaller pools are not scanned, which keeps each wallet check
 * from sending ~30 MB of requests through the API's bandwidth. Without a current list nothing is scanned.
 */
export function createV2FactoryDiscovery(options: { list?: () => Promise<V2PoolList | null> } = {}) {
  const list = options.list ?? readV2PoolList;
  return async (client: ChainClient, wallet: Address, block: bigint, network: NetworkId): Promise<V2FactoryDiscovery> => {
    const result: V2FactoryDiscovery = { pairs: [], complete: false, total: null, checked: 0 };
    const factory = uniswapDeployments[network]?.factory;
    if (!factory) return result;
    const read = async (calls: LeanCall[]): Promise<Row[]> => {
      const call = async (items: LeanCall[], perRequest: number): Promise<Row[]> => (await leanMulticall(client, items, block, perRequest)).map(r => {
        if (!r.success || r.data.length < 66) return { status: 'failure' };
        return { status: 'success', result: BigInt(`0x${r.data.slice(2, 66)}`) };
      });
      let rows: Row[], retried = false;
      try { rows = await call(calls, 900); }
      catch { retried = true; rows = await call(calls, 225); }
      if (rows.length !== calls.length) throw Error('Incomplete pair scan');
      const missing = rows.flatMap((r, i) => r.status === 'success' ? [] : [i]);
      if (missing.length && !retried) {
        try {
          const recovered = await call(missing.map(i => calls[i]), 225);
          if (recovered.length === missing.length) recovered.forEach((r, i) => { if (r.status === 'success') rows[missing[i]] = r; });
        } catch { /* Keep every successful observation; unresolved reads stay unknown. */ }
      }
      return rows;
    };
    try {
      const pools = await list().catch(() => null), entry = pools?.networks[network];
      if (!pools || !entry || entry.factory.toLowerCase() !== factory.toLowerCase()) {
        result.message = 'The ownership index is unavailable and the daily list of liquid Uniswap v2 pools is not available for this network. Additional v2 holdings are unknown.';
        return result;
      }
      const pairs = [...new Set(entry.pairs.map(p => p.toLowerCase() as Address))];
      result.total = pairs.length; result.listed = { minimumLiquidityUsd: pools.minimumLiquidityUsd, factoryPairs: entry.totalPairs, updatedAt: pools.updatedAt };
      for (let start = 0; start < pairs.length; start += 4000) {
        const slice = pairs.slice(start, start + 4000);
        const rows = await read(slice.map(target => ({ target, data: `${BALANCE_OF}${arg(wallet)}` as Hex })));
        rows.forEach((row, i) => {
          if (row.status !== 'success' || typeof row.result !== 'bigint' || row.result < 0n) return;
          result.checked++;
          if (row.result > 0n) result.pairs.push(slice[i]);
        });
      }
      result.complete = result.checked === result.total;
      if (!result.complete) result.message = 'Some Uniswap v2 LP balances remain unreadable after retry. Additional v2 holdings are unknown.';
    } catch {
      result.message = 'The ownership index is unavailable and the Uniswap v2 pool scan could not be completed through this chain’s RPC. Additional v2 holdings are unknown.';
    }
    return result;
  };
}
export const discoverV2FromFactory = createV2FactoryDiscovery();
