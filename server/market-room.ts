import { parseAbi, zeroAddress, type Address } from 'viem';
import { networkNames, networkOrder } from '../src/networks.js';
import type { RoomCoin, RoomMarket } from '../src/room-alerts.js';
import type { NetworkId } from '../src/types.js';
import { aaveV4SpokeAbi } from './abis/aave-v4.js';
import { allLent, ctokenMarkets, readCTokens } from './ctokens.js';
import { aaveV4Deployment } from './deployments/aave-v4.js';
import { aavePools } from './deployments/aave-pools.js';
import { ctokenLender, ctokenLenders } from './deployments/ctoken-lenders.js';
import { aavePage, compoundPage } from './lender-pages.js';
import { tokenMetadata } from './market-liquidity.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';
import { aaveRoom, roomLeft, v4Room, type Room } from './supply-room.js';
/**
 * Every coin of one market with its cap and what still fits, for the alert "Room in a full market" and its form. Lenders are covered whose
 * list of coins can be read from the market itself: Compound, Aave v3 and its copies, Aave v4, and the lenders with Compound v2's code.
 */
/** They have no caps (read on 1 January 2027), so nothing can be waited for there. */
const WITHOUT_CAPS = new Set(['benqi', 'compound-v2', 'flux']);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const listed: RoomMarket[] = networkOrder.flatMap((network): RoomMarket[] => [
  ...(networks[network].aaveProvider === zeroAddress ? [] : [{ network, protocol: 'aave-v3', market: networks[network].aaveProvider, name: 'Aave v3', url: aavePage(network) }]),
  ...aavePools.filter(p => p.network === network).map(p => ({ network, protocol: p.protocol, market: p.provider, name: p.name, url: p.protocol === 'aave-v3' ? 'https://app.aave.com/?marketName=proto_horizon_v3' : p.protocol === 'spark' ? 'https://app.spark.finance/borrow' : 'https://app.hyperlend.finance/markets' })),
  ...aaveV4Deployment(network).spokes.map(s => ({ network, protocol: 'aave-v4', market: s.address, name: `Aave v4 · ${s.label}`, url: 'https://app.aave.com/' })),
  ...networks[network].compoundMarkets.map(m => ({ network, protocol: 'compound', market: m.address, name: `Compound · ${m.label}`, url: compoundPage(network, m.address) })),
  ...ctokenLenders.filter(l => l.network === network && !WITHOUT_CAPS.has(l.protocol)).map(l => ({ network, protocol: l.protocol, market: l.comptroller, name: `${l.name} · ${l.title}`, url: l.url })),
]);
export const roomMarkets: readonly RoomMarket[] = listed.map(m => ({ ...m, market: m.market.toLowerCase() }));
export const roomMarket = (network: string, protocol: string, market: string) => roomMarkets.find(m => m.network === network && m.protocol === protocol && same(m.market, market));
/** `Compound · USDC market on Ethereum`. */
export const roomMarketName = (m: RoomMarket) => `${m.name} on ${networkNames[m.network]}`;

export interface RoomReading { coins: RoomCoin[]; /** Some coins are missing, because they could not be read. */ complete: boolean }
/** `room` undefined means no cap. Lenders close a coin for new deposits with a cap of one coin, or of its smallest part. */
function row(reserve: string, token: string, symbol: string, takes: boolean, room: Exclude<Room, null>): RoomCoin {
  const open = takes && !(room?.cap !== undefined && room.cap <= 1 && room.free === 0);
  return { reserve: reserve.toLowerCase(), token: token.toLowerCase(), symbol: symbol.replace(/\s+/g, ' ').trim().slice(0, 128) || 'Unknown coin', cap: room?.cap ?? null, free: !open ? 0 : room ? room.free : null, open };
}

const comet = parseAbi([
  'function numAssets() view returns (uint8)', 'function isSupplyPaused() view returns (bool)', 'function totalsCollateral(address) view returns (uint128 totalSupplyAsset,uint128 reserved)', 'function symbol() view returns (string)',
  'function getAssetInfo(uint8) view returns ((uint8 offset,address asset,address priceFeed,uint64 scale,uint64 borrowCollateralFactor,uint64 liquidateCollateralFactor,uint64 liquidationFactor,uint128 supplyCap))',
]);
async function compound(client: ChainClient, market: Address, blockNumber: bigint): Promise<RoomReading> {
  const [count, paused] = await client.multicall({ contracts: [{ address: market, abi: comet, functionName: 'numAssets' }, { address: market, abi: comet, functionName: 'isSupplyPaused' }], blockNumber, allowFailure: false });
  const assets = await client.multicall({ contracts: Array.from({ length: count }, (_, i) => ({ address: market, abi: comet, functionName: 'getAssetInfo' as const, args: [i] as const })), blockNumber, allowFailure: false, batchSize: 0 });
  const used = await client.multicall({ contracts: assets.map(a => ({ address: market, abi: comet, functionName: 'totalsCollateral' as const, args: [a.asset] as const })), blockNumber, allowFailure: false, batchSize: 0 });
  const symbols = await client.multicall({ contracts: assets.map(a => ({ address: a.asset, abi: comet, functionName: 'symbol' as const })), blockNumber, allowFailure: true, batchSize: 0 });
  // Here a cap of 0 closes the coin.
  return { complete: true, coins: assets.map((a, i) => row(a.asset, a.asset, symbols[i]!.status === 'success' ? String(symbols[i]!.result) : '', !paused && a.supplyCap > 0n, roomLeft(a.supplyCap, used[i]![0], String(a.scale).length - 1))) };
}
const aave = parseAbi([
  'function getPoolDataProvider() view returns (address)', 'function getPool() view returns (address)', 'function getAllReservesTokens() view returns ((string symbol,address tokenAddress)[])', 'function getConfiguration(address) view returns ((uint256 data))',
  'function getReserveData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40)',
]);
async function aaveV3(client: ChainClient, provider: Address, blockNumber: bigint): Promise<RoomReading> {
  const [data, pool] = await client.multicall({ contracts: [{ address: provider, abi: aave, functionName: 'getPoolDataProvider' }, { address: provider, abi: aave, functionName: 'getPool' }], blockNumber, allowFailure: false });
  const reserves = await client.readContract({ address: data, abi: aave, functionName: 'getAllReservesTokens', blockNumber }), token = (r: typeof reserves[number]) => [r.tokenAddress] as const;
  const [settings, states] = await Promise.all([
    client.multicall({ contracts: reserves.map(r => ({ address: pool, abi: aave, functionName: 'getConfiguration' as const, args: token(r) })), blockNumber, allowFailure: false, batchSize: 0 }),
    client.multicall({ contracts: reserves.map(r => ({ address: data, abi: aave, functionName: 'getReserveData' as const, args: token(r) })), blockNumber, allowFailure: false, batchSize: 0 }),
  ]);
  return { complete: true, coins: reserves.map((r, i) => {
    // Bit 56: the coin is active, 57: frozen, 60: paused. Bits 48 to 55 hold its decimals.
    const bits = settings[i]!.data, bit = (n: bigint) => (bits >> n & 1n) === 1n, state = states[i]!;
    return row(r.tokenAddress, r.tokenAddress, r.symbol, bit(56n) && !bit(57n) && !bit(60n), aaveRoom(bits, state[2], state[1], state[9], Number(bits >> 48n & 0xffn))!);
  }) };
}
async function aaveV4(client: ChainClient, spoke: Address, blockNumber: bigint): Promise<RoomReading> {
  const count = Number(await client.readContract({ address: spoke, abi: aaveV4SpokeAbi, functionName: 'getReserveCount', blockNumber }));
  if (count > 1000) throw new Error('Unexpected number of coins');
  const reserves = await Promise.all(Array.from({ length: count }, (_, i) => client.readContract({ address: spoke, abi: aaveV4SpokeAbi, functionName: 'getReserve', args: [BigInt(i)], blockNumber })));
  const coins = await Promise.all(reserves.map(async r => {
    const [room, { symbol }] = await Promise.all([v4Room(client, r.hub, BigInt(r.assetId), spoke, r.decimals, blockNumber), tokenMetadata(client, r.underlying, blockNumber)]);
    // A Spoke that its hub stopped reads as a cap with no room. Bits 0 and 1: the coin is paused or frozen.
    return room === null ? null : row(`${r.hub}/${r.assetId}`, r.underlying, symbol, (r.flags & 3) === 0 && room?.cap !== 0, room);
  }));
  return { complete: !coins.includes(null), coins: coins.filter(c => c !== null) };
}
async function ctokens(client: ChainClient, protocol: string, network: NetworkId, blockNumber: bigint): Promise<RoomReading> {
  const lender = ctokenLender(protocol, network)!, skipped: Address[] = [], all = [...await ctokenMarkets(client, lender, blockNumber)], { markets } = await readCTokens(client, lender, all, blockNumber, undefined, skipped);
  return { complete: !skipped.length, coins: markets.map(m => row(m.market, m.token, m.symbol, m.open.supply && m.caps.supply !== 0n, m.caps.supply === null ? undefined : roomLeft(m.caps.supply, allLent(m), m.decimals))) };
}
/** Fails as a whole when the market can't be read, so a coin that is missing from a complete answer is not in the market any more. */
export async function readRoom(client: ChainClient, { network, protocol, market }: RoomMarket, block: bigint): Promise<RoomReading> {
  const at = market as Address;
  return protocol === 'compound' ? compound(client, at, block) : protocol === 'aave-v4' ? aaveV4(client, at, block) : ctokenLender(protocol, network) ? ctokens(client, protocol, network, block) : aaveV3(client, at, block);
}
