import { readFile } from 'node:fs/promises';
import { isAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import appConfig from '../../config/config.json' with { type: 'json' };

/**
 * List of Uniswap v2 pairs with at least `uniswap.v2MinimumPoolLiquidityUsd` of liquidity, per network.
 * Built once a day by GitHub Actions (scripts/refresh-uniswap-v2-pools.ts), where RPC traffic is free, and
 * read by the API, so a wallet check reads only these pairs' balances instead of every factory pair.
 * Scanning every pair sent ~30 MB of requests per wallet check and used most of the Render plan's bandwidth.
 */
export const V2_POOLS_PATH = 'analysis/uniswap-v2-liquid-pools.json';
export const V2_POOLS_URL = `https://raw.githubusercontent.com/Sberex/DeFiMon/main/${V2_POOLS_PATH}`;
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
export function createV2PoolListReader(options: { fetcher?: typeof fetch; now?: () => number; localPath?: string } = {}) {
  const fetcher = options.fetcher ?? fetch, now = options.now ?? Date.now;
  const localPath = options.localPath ?? new URL(`../../${V2_POOLS_PATH}`, import.meta.url);
  let cached: { list: V2PoolList | null; until: number } | undefined, pending: Promise<V2PoolList | null> | undefined;
  const fresh = (list: V2PoolList | null) => list && now() - Date.parse(list.updatedAt) <= V2_POOLS_MAX_AGE_MS ? list : null;
  return async (): Promise<V2PoolList | null> => {
    if (cached && cached.until > now()) return cached.list;
    pending ??= (async () => {
      let list: V2PoolList | null = null;
      try {
        const response = await fetcher(V2_POOLS_URL, { signal: AbortSignal.timeout(15000), cache: 'no-store' });
        if (response.ok) list = fresh(parseV2PoolList(await response.json()));
      } catch { /* Use the copy deployed with the server. */ }
      if (!list) { try { list = fresh(parseV2PoolList(JSON.parse(await readFile(localPath, 'utf8')))); } catch { list = null; } }
      // Downloads are inbound (free on Render); refresh every 6 hours, or retry in 10 minutes after a failure.
      cached = { list, until: now() + (list ? 6 * 3600_000 : 600_000) };
      return list;
    })().finally(() => { pending = undefined; });
    return pending;
  };
}
export const readV2PoolList = createV2PoolListReader();
