import { isAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { publishedList } from '../published-list.js';
import appConfig from '../../config/config.json' with { type: 'json' };

/**
 * List of Uniswap v2 pairs with at least `uniswap.v2MinimumPoolLiquidityUsd` of liquidity, per network.
 * Built once a day by GitHub Actions (scripts/refresh-uniswap-v2-pools.ts), where RPC traffic is free, and
 * read by the API, so a wallet check reads only these pairs' balances instead of every factory pair.
 * Scanning every pair sent ~30 MB of requests per wallet check and used most of the Render plan's bandwidth.
 */
export const V2_POOLS_PATH = 'analysis/uniswap-v2-liquid-pools.json';
export const v2MinimumPoolLiquidityUsd = (appConfig as { uniswap?: { v2MinimumPoolLiquidityUsd?: number } }).uniswap?.v2MinimumPoolLiquidityUsd ?? 1000;
export interface V2PoolList {
  version: 1;
  updatedAt: string;
  minimumLiquidityUsd: number;
  networks: Partial<Record<NetworkId, { factory: Address; block: string; totalPairs: number; pricedPairs: number; pairs: Address[] }>>;
}
export function parseV2PoolList(value: unknown): V2PoolList {
  const v = value as V2PoolList;
  if (!v || v.version !== 1 || typeof v.updatedAt !== 'string' || !Number.isFinite(Date.parse(v.updatedAt)) || typeof v.minimumLiquidityUsd !== 'number' || !v.networks || typeof v.networks !== 'object') throw Error('Invalid Uniswap v2 pool list');
  for (const entry of Object.values(v.networks)) {
    if (!entry || !isAddress(entry.factory, { strict: false }) || !/^\d+$/.test(entry.block) || !Number.isInteger(entry.totalPairs) || !Array.isArray(entry.pairs) || entry.pairs.some(p => !isAddress(p, { strict: false }))) throw Error('Invalid Uniswap v2 pool list');
  }
  return v;
}
/** A list older than this is not used: pools may have gained liquidity since. */
export const V2_POOLS_MAX_AGE_MS = 3 * 24 * 3600_000;
export const createV2PoolListReader = (options: Parameters<typeof publishedList>[1] = {}) => publishedList({ path: V2_POOLS_PATH, parse: parseV2PoolList, maxAgeMs: V2_POOLS_MAX_AGE_MS }, options);
export const readV2PoolList = createV2PoolListReader();
