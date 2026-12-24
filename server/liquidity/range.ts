import { parseAbi } from 'viem';
import type { PoolPosition } from '../../src/pools.js';
import { insideGrowth, liquidityAmounts } from '../uniswap/math.js';
import type { CountedReading, PoolModel } from './profit.js';
import { reader, whole, type Read } from './reads.js';
/**
 * Concentrated liquidity. The same mathematics runs Uniswap v3 and v4, PancakeSwap v3 and Infinity, Aero Slipstream and
 * the Algebra exchanges; only the way to ask for the price and the fee counters differs.
 */
export const Q128 = 1n << 128n;
type Row = readonly bigint[] & readonly number[];
// The first two answers for the price are the same everywhere; what follows differs between the exchanges and is not read.
const uniswap = parseAbi(['function slot0() view returns(uint160,int24)', 'function feeGrowthGlobal0X128() view returns(uint256)', 'function feeGrowthGlobal1X128() view returns(uint256)', 'function ticks(int24) view returns(uint128,int128,uint256,uint256)']);
const ticksStaked = parseAbi(['function ticks(int24) view returns(uint128,int128,int128,uint256,uint256)']);
const algebra = parseAbi(['function globalState() view returns(uint160,int24)', 'function totalFeeGrowth0Token() view returns(uint256)', 'function totalFeeGrowth1Token() view returns(uint256)', 'function ticks(int24) view returns(uint128,int128,uint256,uint256)']);
const ticksLinked = parseAbi(['function ticks(int24) view returns(uint256,int128,int24,int24,uint256,uint256)']);
/** How a pool is asked: the price, both fee counters, the bounds of a range, and the place of the counters in a bound. */
const ask = reader(uniswap), askAlgebra = reader(algebra), names = ['slot0', 'feeGrowthGlobal0X128', 'feeGrowthGlobal1X128'], algebraNames = ['globalState', 'totalFeeGrowth0Token', 'totalFeeGrowth1Token'];
const layouts = {
  v3: { ask, names, ticks: ask, at: 2 },
  /** Aero's pools count the staked part of the liquidity in between. */
  slipstream: { ask, names, ticks: reader(ticksStaked), at: 3 },
  algebra: { ask: askAlgebra, names: algebraNames, ticks: askAlgebra, at: 2 },
  /** The later Algebra pools name the bounds before and after each one. */
  integral: { ask: askAlgebra, names: algebraNames, ticks: reader(ticksLinked), at: 4 },
};
export type Layout = keyof typeof layouts;
const view = parseAbi([
  'function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)',
  'function getFeeGrowthInside(bytes32,int24,int24) view returns(uint256,uint256)',
  'function getFeeGrowthGlobals(bytes32) view returns(uint256,uint256)',
  'function getTickLiquidity(bytes32,int24) view returns(uint128,int128)',
]);
const cl = parseAbi([
  'function getSlot0(bytes32) view returns(uint160,int24,uint24,uint24)',
  'function getFeeGrowthGlobals(bytes32) view returns(uint256,uint256)',
  'function getPoolTickInfo(bytes32,int24) view returns(uint128,int128,uint256,uint256)',
]);
const askCl = reader(cl), askView = reader(view);
const amountsAt = (position: PoolPosition, liquidity: bigint, sqrt: bigint, lower: number, upper: number) => liquidityAmounts(liquidity, sqrt, lower, upper).map((v, i) => whole(v, position.tokens[i].decimals));
/** `layout`: how the pool is asked, Uniswap's way if left out. `idle`: the fees of this position go to somebody else while it is staked. `extra` reads the reward counters. */
export interface RangeOptions { layout?: Layout; idle?: boolean; extra?: { reads: Read[]; earned: (rows: unknown[], tick: number) => (bigint | null)[] }; rewards?: PoolModel['rewards'] }
export function v3Model(position: PoolPosition, pool: string, liquidity: bigint, lower: number, upper: number, options: RangeOptions = {}): PoolModel {
  const { ask, names, ticks, at } = layouts[options.layout ?? 'v3'];
  return {
    position,
    reads: [...names.map(f => ask(pool, f)), ticks(pool, 'ticks', [lower]), ticks(pool, 'ticks', [upper]), ...options.extra?.reads ?? []],
    parse: rows => {
      const [slot0, g0, g1, low, up] = rows as [Row | null, bigint | null, bigint | null, Row | null, Row | null];
      // A range nobody uses has no counters: they start when the first owner comes.
      if (!slot0 || !slot0[0] || g0 === null || g1 === null || !low || !up || BigInt(low[0]) === 0n || BigInt(up[0]) === 0n) return null;
      const tick = Number(slot0[1]), growth = [g0, g1].map((g, i) => insideGrowth(g, BigInt(low[at + i]), BigInt(up[at + i]), tick, lower, upper));
      return { amounts: amountsAt(position, liquidity, BigInt(slot0[0]), lower, upper), tick, ...(options.idle ? { counters: [0n, 0n] } : { counters: growth, bounds: [g0, g1] }), ...(options.extra ? { earned: options.extra.earned(rows.slice(5), tick) } : {}) };
    },
    counter: { units: options.idle ? 0n : liquidity, scale: Q128 },
    ...(options.rewards ? { rewards: options.rewards } : {}),
  };
}
const slipstream = parseAbi(['function getRewardGrowthInside(int24,int24,uint256) view returns(uint256)', 'function stakedLiquidity() view returns(uint128)', 'function rewardRate() view returns(uint256)', 'function rewardReserve() view returns(uint256)', 'function lastUpdated() view returns(uint256)', 'function getCurrentBlockTimestamp() view returns(uint256)', 'function projectedCumulativeRewardShare(address) view returns(uint256)', 'function lastCumulativeRewardShare() view returns(uint256)']);
const askAero = reader(slipstream), MULTICALL = '0xcA11bde05977b3631167028862bE2a173976CA11';
/**
 * What a staked position in a Slipstream pool earns: the pool's own counter inside the range, and what ran up since somebody last
 * touched the pool (CLGauge.sol, `earned`). `voter`: Aero's new gauges are told by it; the older pools stream by themselves.
 */
export function gaugeReads(pool: string, gauge: string, lower: number, upper: number, voter?: string): NonNullable<RangeOptions['extra']> {
  const n = (v: unknown) => typeof v === 'bigint' ? v : null;
  return {
    reads: [askAero(pool, 'getRewardGrowthInside', [lower, upper, 0n]), askAero(pool, 'stakedLiquidity'), ...(voter ? [askAero(voter, 'projectedCumulativeRewardShare', [gauge]), askAero(gauge, 'lastCumulativeRewardShare')] : [askAero(pool, 'rewardRate'), askAero(pool, 'rewardReserve'), askAero(pool, 'lastUpdated'), askAero(MULTICALL, 'getCurrentBlockTimestamp')])],
    earned: (rows, tick) => {
      const [inside, staked, a, b, last, now] = rows.map(n); if (inside === null || staked === null || a === null || b === null) return [null];
      if (!staked || tick < lower || tick >= upper) return [inside];
      if (!voter && (last === null || now === null)) return [null];
      const ran = voter ? a > b ? a - b : 0n : now! > last! ? a * (now! - last!) > b ? b : a * (now! - last!) : 0n;
      return [inside + ran * Q128 / staked];
    },
  };
}
/** Uniswap v4: one contract holds all pools and a second one answers for them. */
export function v4Model(position: PoolPosition, stateView: string, pool: string, liquidity: bigint, lower: number, upper: number): PoolModel {
  return {
    position,
    reads: [askView(stateView, 'getSlot0', [pool]), askView(stateView, 'getFeeGrowthInside', [pool, lower, upper]), askView(stateView, 'getFeeGrowthGlobals', [pool]), askView(stateView, 'getTickLiquidity', [pool, lower]), askView(stateView, 'getTickLiquidity', [pool, upper])],
    parse: rows => {
      const [slot0, inside, global, low, up] = rows as (Row | null)[];
      if (!slot0 || !slot0[0] || !inside || !global || !low || !up || BigInt(low[0]) === 0n || BigInt(up[0]) === 0n) return null;
      return { amounts: amountsAt(position, liquidity, BigInt(slot0[0]), lower, upper), counters: [BigInt(inside[0]), BigInt(inside[1])], bounds: [BigInt(global[0]), BigInt(global[1])] } satisfies CountedReading;
    },
    counter: { units: liquidity, scale: Q128 },
  };
}
/** PancakeSwap Infinity: like v4, but the pool manager answers itself, with the counters of single ticks. */
export function clModel(position: PoolPosition, manager: string, pool: string, liquidity: bigint, lower: number, upper: number): PoolModel {
  return {
    position,
    reads: [askCl(manager, 'getSlot0', [pool]), askCl(manager, 'getFeeGrowthGlobals', [pool]), askCl(manager, 'getPoolTickInfo', [pool, lower]), askCl(manager, 'getPoolTickInfo', [pool, upper])],
    parse: rows => {
      const [slot0, global, low, up] = rows as (Row | null)[];
      if (!slot0 || !slot0[0] || !global || !low || !up || BigInt(low[0]) === 0n || BigInt(up[0]) === 0n) return null;
      const tick = Number(slot0[1]), bounds = [BigInt(global[0]), BigInt(global[1])];
      return { amounts: amountsAt(position, liquidity, BigInt(slot0[0]), lower, upper), tick, counters: bounds.map((g, i) => insideGrowth(g, BigInt(low[2 + i]), BigInt(up[2 + i]), tick, lower, upper)), bounds };
    },
    counter: { units: liquidity, scale: Q128 },
  };
}
