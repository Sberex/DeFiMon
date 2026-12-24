import { createPublicClient, encodeAbiParameters, http, keccak256, parseAbiParameters, toHex, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { alchemyFetch } from '../nodes.js';
import { tokenAbi, v3Abi, v4Abi } from '../uniswap/abis.js';
import { uniswapDeployments, v3Deployments } from '../uniswap/deployments.js';
import { accruedFees, insideGrowth, liquidityAmounts, unpackTicks } from '../uniswap/math.js';

/** PoolManager event topics (Uniswap v4 core). */
export const V4_MODIFY_LIQUIDITY = '0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec';
export const V4_SWAP = '0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f';
/** NonfungiblePositionManager (Uniswap v3) events: IncreaseLiquidity, DecreaseLiquidity, Collect; and the v3 pool Swap. */
export const V3_POSITION_EVENTS = new Set(['0x3067048beee31b25b2f1681f88dac838c8bba36af25bfb2b7cf7473a5847e35f', '0x26f6a048ee9138f2c0ce266f322cb99228e8d619ae2bff30c67f8dcf9d2377b4', '0x40d0efd1a53d60ecbf40971b9daf7dc90178c3aadc7aab1765632738fa8b8f01']);
export const V3_SWAP = '0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67';
const NATIVE = '0x0000000000000000000000000000000000000000';

/** The network's Uniswap v4 PositionManager and PoolManager (lower-case), or null where v4 is not deployed. */
export function uniswapV4Contracts(network: NetworkId): { positionManager: string; poolManager: string } | null {
  const d = uniswapDeployments[network];
  return d ? { positionManager: d.v4Manager.toLowerCase(), poolManager: d.poolManager.toLowerCase() } : null;
}

/**
 * Token amounts of a Uniswap v4 liquidity position (PositionManager NFT) at a past block: the liquidity's tokens at that
 * block's pool price plus the fees it had earned but not yet collected, the same way Wallet overview values it. A position
 * that does not exist at that block (not minted yet, or burned) holds nothing: an empty map. Token addresses lower-case;
 * the native coin (address 0) is returned as `wrappedNative`. Null when the read fails (the replay keeps its own figure).
 */
export async function uniswapV4At(archiveUrl: string, network: NetworkId, tokenId: bigint, block: number, wrappedNative: string): Promise<Map<string, number> | null> {
  const d = uniswapDeployments[network];
  if (!d) return null;
  const client = createPublicClient({ transport: http(archiveUrl, { retryCount: 3, timeout: 30_000, fetchFn: alchemyFetch }) });
  const blockNumber = BigInt(block);
  try {
    const [key, info] = await client.readContract({ address: d.v4Manager, abi: v4Abi, functionName: 'getPoolAndPositionInfo', args: [tokenId], blockNumber });
    const out = new Map<string, number>();
    if (info === 0n || /^0x0{40}$/i.test(key.currency1)) return out;
    const [lower, upper] = unpackTicks(info);
    const pool = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [key.currency0, key.currency1, key.fee, key.tickSpacing, key.hooks]));
    const [slot, state, growth] = await Promise.all([
      client.readContract({ address: d.stateView, abi: v4Abi, functionName: 'getSlot0', args: [pool], blockNumber }),
      client.readContract({ address: d.stateView, abi: v4Abi, functionName: 'getPositionInfo', args: [pool, d.v4Manager, lower, upper, toHex(tokenId, { size: 32 })], blockNumber }),
      client.readContract({ address: d.stateView, abi: v4Abi, functionName: 'getFeeGrowthInside', args: [pool, lower, upper], blockNumber }),
    ]);
    const liquidity = state[0];
    if (liquidity === 0n) return out;
    const amounts = liquidityAmounts(liquidity, slot[0], lower, upper);
    const fees = [accruedFees(liquidity, growth[0], state[1]), accruedFees(liquidity, growth[1], state[2])];
    const currencies = [key.currency0, key.currency1] as Address[];
    for (let i = 0; i < 2; i++) {
      const raw = amounts[i]! + fees[i]!;
      if (raw === 0n) continue;
      const token = currencies[i]!.toLowerCase();
      const decimals = token === NATIVE ? 18 : Number(await client.readContract({ address: currencies[i]!, abi: tokenAbi, functionName: 'decimals', blockNumber }));
      const k = token === NATIVE ? wrappedNative : token;
      out.set(k, (out.get(k) ?? 0) + Number(raw) / 10 ** decimals);
    }
    return out;
  } catch { return null; }
}

/**
 * Token amounts of a Uniswap v3 liquidity position (NonfungiblePositionManager NFT) at a past block: liquidity at the pool
 * price plus fees owed and earned but not collected. Empty when the position does not exist then; null when the read fails.
 */
export async function uniswapV3At(archiveUrl: string, network: NetworkId, tokenId: bigint, block: number): Promise<Map<string, number> | null> {
  const d = v3Deployments[network];
  if (!d) return null;
  const client = createPublicClient({ transport: http(archiveUrl, { retryCount: 3, timeout: 30_000, fetchFn: alchemyFetch }) });
  const blockNumber = BigInt(block), out = new Map<string, number>();
  let p: readonly [bigint, Address, Address, Address, number, number, number, bigint, bigint, bigint, bigint, bigint];
  try { p = await client.readContract({ address: d.v3Manager, abi: v3Abi, functionName: 'positions', args: [tokenId], blockNumber }); }
  catch (e) { return /invalid token id|reverted/i.test(String(e)) ? out : null; }
  try {
    const [, , token0, token1, fee, lower, upper, liquidity, last0, last1, owed0, owed1] = p;
    if (liquidity === 0n && owed0 === 0n && owed1 === 0n) return out;
    const pool = await client.readContract({ address: d.v3Factory, abi: v3Abi, functionName: 'getPool', args: [token0, token1, fee], blockNumber });
    const slot = await client.readContract({ address: pool, abi: v3Abi, functionName: 'slot0', blockNumber });
    const amounts = liquidity > 0n ? liquidityAmounts(liquidity, slot[0], lower, upper) : [0n, 0n];
    let fees = [owed0, owed1];
    if (liquidity > 0n) {
      const [g0, g1, l, u] = await Promise.all([
        client.readContract({ address: pool, abi: v3Abi, functionName: 'feeGrowthGlobal0X128', blockNumber }),
        client.readContract({ address: pool, abi: v3Abi, functionName: 'feeGrowthGlobal1X128', blockNumber }),
        client.readContract({ address: pool, abi: v3Abi, functionName: 'ticks', args: [lower], blockNumber }),
        client.readContract({ address: pool, abi: v3Abi, functionName: 'ticks', args: [upper], blockNumber }),
      ]);
      fees = [accruedFees(liquidity, insideGrowth(g0, l[2], u[2], slot[1], lower, upper), last0, owed0), accruedFees(liquidity, insideGrowth(g1, l[3], u[3], slot[1], lower, upper), last1, owed1)];
    }
    const tokens = [token0, token1];
    for (let i = 0; i < 2; i++) {
      const raw = amounts[i]! + fees[i]!;
      if (raw === 0n) continue;
      const decimals = Number(await client.readContract({ address: tokens[i]!, abi: tokenAbi, functionName: 'decimals', blockNumber }));
      out.set(tokens[i]!.toLowerCase(), Number(raw) / 10 ** decimals);
    }
    return out;
  } catch { return null; }
}
