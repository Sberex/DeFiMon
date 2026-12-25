import { formatUnits, parseAbi, type Address } from 'viem';
import type { SupplyRoom } from '../src/supply-cap.js';
import { remaining } from './market-liquidity.js';
import type { ChainClient } from './rpc.js';
/** How much more of a coin each lender accepts. Undefined where the lender set no cap, null where the cap could not be read. */
export type Room = SupplyRoom | null | undefined;
const coins = (raw: bigint, decimals: number) => Number(formatUnits(raw, decimals));
export const roomLeft = (cap: bigint, used: bigint, decimals: number): SupplyRoom => ({ free: coins(remaining(cap, used), decimals), cap: coins(cap, decimals) });
/** What a vault itself says it still accepts. Vaults without a cap answer with an impossibly high number. */
export const depositRoom = (accepts: bigint, decimals: number): Room => accepts >= 1n << 127n ? undefined : { free: coins(accepts, decimals) };
/** Left out of a row where there is no cap. */
export const withRoom = (room: Room) => room === undefined ? {} : { supplyRoom: room };

/** Aave v3 and its relatives: bits 116 to 151 of the reserve's settings hold the cap in whole coins, 0 for none. What the pool owes its treasury counts too. */
export function aaveRoom(bits: bigint, supplied: bigint, treasuryScaled: bigint, index: bigint, decimals: number): Room {
  const cap = (bits >> 116n) & ((1n << 36n) - 1n);
  return cap === 0n ? undefined : roomLeft(cap * 10n ** BigInt(decimals), supplied + treasuryScaled * index / 10n ** 27n, decimals);
}
const cometAbi = parseAbi(['function totalsCollateral(address) view returns (uint128 totalSupplyAsset,uint128 reserved)']);
export async function compoundRoom(client: ChainClient, market: Address, { asset, scale, supplyCap }: { asset: Address; scale: bigint; supplyCap: bigint }, blockNumber: bigint): Promise<Room> {
  try {
    const [used] = await client.readContract({ address: market, abi: cometAbi, functionName: 'totalsCollateral', args: [asset], blockNumber });
    return roomLeft(supplyCap, used, String(scale).length - 1);
  } catch { return null; }
}
const hubAbi = parseAbi([
 'function getSpoke(uint256,address) view returns ((uint120 drawnShares,uint120 premiumShares,int200 premiumOffsetRay,uint120 addedShares,uint40 addCap,uint40 drawCap,uint24 riskPremiumThreshold,bool active,bool halted,uint200 deficitRay))',
 'function getSpokeAddedAssets(uint256,address) view returns (uint256)',
]);
/** Aave v4: each market of a hub has its own cap, in whole coins. The highest number means none. */
export async function v4Room(client: ChainClient, hub: Address, assetId: bigint, spoke: Address, decimals: number, blockNumber: bigint): Promise<Room> {
  try {
    const [config, used] = await Promise.all([
      client.readContract({ address: hub, abi: hubAbi, functionName: 'getSpoke', args: [assetId, spoke], blockNumber }),
      client.readContract({ address: hub, abi: hubAbi, functionName: 'getSpokeAddedAssets', args: [assetId, spoke], blockNumber }),
    ]);
    const cap = BigInt(config.addCap);
    if (!config.active || config.halted) return { free: 0, cap: Number(cap) };
    return cap === (1n << 40n) - 1n ? undefined : roomLeft(cap * 10n ** BigInt(decimals), used, decimals);
  } catch { return null; }
}
