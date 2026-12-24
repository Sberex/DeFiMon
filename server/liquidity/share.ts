import { parseAbi } from 'viem';
import type { PoolPosition } from '../../src/pools.js';
import type { PoolModel } from './profit.js';
import { reader, whole } from './reads.js';
import { v2Abi } from '../uniswap/abis.js';
const ask = reader(v2Abi);
/**
 * Two coins in equal worth, x·y = k (Uniswap v2 and its copies). The fees stay in the pool: √(x·y) for one LP token grows
 * only with them, never with the price.
 */
export function v2Model(position: PoolPosition, pair: string, units: bigint): PoolModel {
  return {
    position,
    reads: [ask(pair, 'getReserves'), ask(pair, 'totalSupply')],
    parse: rows => {
      const [reserves, supply] = rows as [readonly bigint[] | null, bigint | null];
      if (!reserves || !supply || !reserves[0] || !reserves[1]) return null;
      return { amounts: [0, 1].map(i => whole(BigInt(reserves[i]) * units / supply, position.tokens[i].decimals)), index: Math.sqrt(Number(reserves[0]) * Number(reserves[1])) / Number(supply) };
    },
  };
}

const solidly = parseAbi(['function getReserves() view returns(uint256,uint256,uint256)', 'function totalSupply() view returns(uint256)', 'function index0() view returns(uint256)', 'function index1() view returns(uint256)', 'function claimable0(address) view returns(uint256)', 'function claimable1(address) view returns(uint256)', 'function supplyIndex0(address) view returns(uint256)', 'function supplyIndex1(address) view returns(uint256)']);
const askSolidly = reader(solidly), E18 = 10n ** 18n;
/**
 * Aero Basic, Aerodrome and Velodrome: the pool puts its fees beside the balances and counts them for one LP token (`index0`,
 * `index1`). A staked share leaves them to the voters. That holds for pools of equal worth and for stable ones.
 */
export function solidlyModel(position: PoolPosition, pool: string, units: bigint, staked: boolean): PoolModel {
  return {
    position,
    reads: [askSolidly(pool, 'getReserves'), askSolidly(pool, 'totalSupply'), askSolidly(pool, 'index0'), askSolidly(pool, 'index1')],
    parse: rows => {
      const [reserves, supply, a, b] = rows as [readonly bigint[] | null, bigint | null, bigint | null, bigint | null];
      if (!reserves || !supply || a === null || b === null) return null;
      return { amounts: [0, 1].map(i => whole(reserves[i] * units / supply, position.tokens[i].decimals)), counters: staked ? [0n, 0n] : [a, b] };
    },
    counter: { units: staked ? 0n : units, scale: E18 },
  };
}
/** What the pool has already written down for an owner: the fees up to a counter, and that counter. */
export const solidlyFeeReads = (pool: string, wallet: string) => (['claimable0', 'claimable1', 'supplyIndex0', 'supplyIndex1'] as const).map(f => askSolidly(pool, f, [wallet]));
export const solidlyFees = (rows: unknown[], units: bigint, counters: bigint[], decimals: number[]): number[] | null => { const [a, b, x, y] = rows as (bigint | null)[]; return a === null || b === null || x === null || y === null ? null : [a + units * (counters[0] - x) / E18, b + units * (counters[1] - y) / E18].map((v, i) => whole(v, decimals[i])); };
