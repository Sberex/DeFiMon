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
