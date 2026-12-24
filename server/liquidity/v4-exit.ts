import parameters from '../../config/config.json' with { type: 'json' };
import { encodeAbiParameters, encodeFunctionData, parseAbi, type Address } from 'viem';
import { hookClass, type PoolPosition } from '../../src/pools.js';
import type { ChainClient } from '../rpc.js';
import { applyExit, rehearse } from './exit.js';
const abi = parseAbi(['function modifyLiquidities(bytes,uint256) payable']);
/** The position managers of Uniswap v4 and PancakeSwap Infinity take the same steps: take all liquidity out (1), then hand both coins to the owner (17). */
export const leaveV4 = (id: bigint, liquidity: bigint, coins: [string, string], owner: Address) => encodeFunctionData({ abi, functionName: 'modifyLiquidities', args: [
  encodeAbiParameters([{ type: 'bytes' }, { type: 'bytes[]' }], ['0x0111', [
    encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }, { type: 'uint128' }, { type: 'uint128' }, { type: 'bytes' }], [id, liquidity, 0n, 0n, '0x']),
    encodeAbiParameters([{ type: 'address' }, { type: 'address' }, { type: 'address' }], [coins[0] as Address, coins[1] as Address, owner]),
  ]]), 99_999_999_999n] });
/** At most this many rehearsals in one wallet check of a network, the largest positions first. */
const MOST = parameters.liquidityPools.mostTestWithdrawals;
export async function rehearseHooked(client: ChainClient, owner: Address, block: bigint, manager: Address, positions: PoolPosition[]): Promise<PoolPosition[]> {
  const hooked = positions.filter(p => (p.hookClass ?? hookClass(p.hooks)) !== 'none').sort((a, b) => (b.netValueUsd ?? 0) - (a.netValueUsd ?? 0));
  hooked.slice(MOST).forEach(p => applyExit(p, null));
  await Promise.all(hooked.slice(0, MOST).map(async p => {
    const coins = [p.tokens[0].address, p.tokens[1].address] as [string, string];
    applyExit(p, await rehearse(client, owner, block, coins, [{ target: manager, data: leaveV4(BigInt(p.tokenId!), BigInt(p.liquidity), coins, owner) }], p.hooks));
  }));
  return hooked;
}
