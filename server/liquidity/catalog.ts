import parameters from '../../config/config.json' with { type: 'json' };
import type { NetworkId } from '../../src/types.js';
import { publishedList } from '../published-list.js';
/**
 * The pools of every exchange that a wallet check looks at, with the places where their shares can be staked. Built once a day
 * by GitHub Actions (scripts/refresh-pool-catalog.ts) from pools of at least `liquidityPools.minimumPoolUsd`.
 */
export const POOL_CATALOG_PATH = 'analysis/pool-catalog.json';
/** Where shares can be staked, by the way the place counts rewards. */
export const stakeKinds = ['curve-gauge', 'convex', 'stakedao-v1', 'stakedao-v2', 'pancake-farm', 'aero-gauge', 'solidly-gauge', 'balancer-gauge'] as const;
export type StakeKind = typeof stakeKinds[number];
export const shareKinds = ['curve', 'pair', 'solidly', 'fluid', 'balancer'] as const;
export type ShareKind = typeof shareKinds[number];
export interface CatalogShare {
  /** `curve`: any number of coins, read as Curve's pools. `pair`: two coins in equal worth, read as Uniswap v2's. `solidly`: two coins, with the fees beside the pool (Aero Basic). `fluid`: a token whose coins are lent as well as traded. `balancer`: any number of coins, kept in one common vault. */
  kind: ShareKind;
  /** Exchange as in public/protocol-logos, and the name people see. */
  exchange: string; name: string;
  pool: string;
  /** The LP token, where the pool itself is not one. */
  lp?: string;
  /** In the pool's own order; the zero address is the coin of the network. Names and decimals are in `coins` of the network. */
  coins: string[];
  /** Curve's first pools number their coins with another type. */
  signed?: true;
  /** Lent coins (cDAI, yDAI): interest and trading fees come as one. */
  mixed?: true;
  /** One of the coins is the LP token of this pool, which is opened as well. */
  base?: { pool: string; lp: string; coins: string[]; signed?: true };
  /** The number of the pool in Balancer’s second vault. The third knows a pool by its address. */
  id?: string;
  /** Swap fee in millionths, where it is one number. */
  fee?: number;
  stakes?: [StakeKind, string][];
}
/** A pool of bins: its address, both coins, the step between two prices in 1/100 of a percent, and how many bins had something inside. */
export type BinPool = [string, string, string, number, number];
export interface CatalogNetwork {
  coins: Record<string, [string, number]>; shares: CatalogShare[];
  /** Pools that live inside one common contract, so what they hold can't be read as a balance (PancakeSwap Infinity), by exchange. */
  ranges?: Record<string, string[]>;
  /** Gauges that take position NFTs, by exchange and kind of pool as in config/protocols (`aero:slipstream`). Only they know whose NFT it is. */
  gauges?: Record<string, string[]>;
  /** Pools of bins (Liquidity Book), by exchange and kind of pool as in config/protocols (`lfj:bins-v2.2`). */
  bins?: Record<string, BinPool[]>;
}
export interface PoolCatalog { version: 1; updatedAt: string; minimumPoolUsd: number; networks: Partial<Record<NetworkId, CatalogNetwork>> }
const address = (v: unknown): v is string => typeof v === 'string' && /^0x[\da-f]{40}$/.test(v);
export function parsePoolCatalog(value: unknown): PoolCatalog {
  const v = value as PoolCatalog, bad = () => new Error('Invalid pool catalog');
  if (!v || v.version !== 1 || typeof v.updatedAt !== 'string' || !Number.isFinite(Date.parse(v.updatedAt)) || typeof v.minimumPoolUsd !== 'number' || !v.networks || typeof v.networks !== 'object') throw bad();
  for (const network of Object.values(v.networks)) {
    if (!network || !network.coins || !Array.isArray(network.shares)) throw bad();
    for (const [a, coin] of Object.entries(network.coins)) if (!address(a) || !Array.isArray(coin) || typeof coin[0] !== 'string' || !Number.isInteger(coin[1]) || coin[1] < 0 || coin[1] > 36) throw bad();
    if (network.ranges && !Object.values(network.ranges).every(ids => Array.isArray(ids) && ids.every(id => /^0x[\da-f]{64}$/.test(id)))) throw bad();
    if (network.gauges && !Object.values(network.gauges).every(list => Array.isArray(list) && list.every(address) && new Set(list).size === list.length)) throw bad();
    const known = (list: unknown) => Array.isArray(list) && list.length > 0 && list.every(c => address(c) && !!network.coins[c]);
    if (network.bins && !Object.values(network.bins).every(list => Array.isArray(list) && new Set(list.map(b => b[0])).size === list.length && list.every(b => Array.isArray(b) && address(b[0]) && known([b[1], b[2]]) && b.slice(3).every(n => Number.isInteger(n) && (n as number) > 0) && b.length === 5))) throw bad();
    for (const s of network.shares) if (!shareKinds.includes(s.kind) || typeof s.exchange !== 'string' || typeof s.name !== 'string' || !address(s.pool) || s.lp !== undefined && !address(s.lp) || s.id !== undefined && !/^0x[\da-f]{64}$/.test(s.id) || !known(s.coins) || s.base && (!address(s.base.pool) || !address(s.base.lp) || !known(s.base.coins) || !s.coins.includes(s.base.lp)) || s.stakes?.some(([kind, at]) => !stakeKinds.includes(kind) || !address(at))) throw bad();
    // A place that is listed twice would count the same money twice.
    const places = network.shares.flatMap(s => [s.lp ?? s.pool, ...(s.stakes ?? []).map(([, at]) => at)]); if (new Set(places).size !== places.length) throw bad();
  }
  return v;
}
export const createPoolCatalogReader = (options: Parameters<typeof publishedList>[1] = {}) => publishedList({ path: POOL_CATALOG_PATH, parse: parsePoolCatalog, maxAgeMs: parameters.liquidityPools.listOldestDays * 86_400_000 }, options);
export const readPoolCatalog = createPoolCatalogReader();
