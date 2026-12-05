import { parseAbi } from "viem";
export const nftAbi = parseAbi([
  "function balanceOf(address) view returns(uint256)",
  "function ownerOf(uint256) view returns(address)",
  "function tokenOfOwnerByIndex(address,uint256) view returns(uint256)",
]);
export const tokenAbi = parseAbi([
  "function symbol() view returns(string)",
  "function decimals() view returns(uint8)",
  "function balanceOf(address) view returns(uint256)",
]);
export const v2Abi = parseAbi([
  "function allPairsLength() view returns(uint256)",
  "function allPairs(uint256) view returns(address)",
  "function factory() view returns(address)",
  "function token0() view returns(address)",
  "function token1() view returns(address)",
  "function getReserves() view returns(uint112,uint112,uint32)",
  "function totalSupply() view returns(uint256)",
  "function balanceOf(address) view returns(uint256)",
  "function getPair(address,address) view returns(address)",
]);
export const v3Abi = parseAbi([
  "function positions(uint256) view returns(uint96 nonce,address operator,address token0,address token1,uint24 fee,int24 tickLower,int24 tickUpper,uint128 liquidity,uint256 feeGrowthInside0LastX128,uint256 feeGrowthInside1LastX128,uint128 tokensOwed0,uint128 tokensOwed1)",
  "function getPool(address,address,uint24) view returns(address)",
  "function slot0() view returns(uint160 sqrtPriceX96,int24 tick,uint16,uint16,uint16,uint8,bool)",
  "function feeGrowthGlobal0X128() view returns(uint256)",
  "function feeGrowthGlobal1X128() view returns(uint256)",
  "function ticks(int24) view returns(uint128,int128,uint256 feeGrowthOutside0X128,uint256 feeGrowthOutside1X128,int56,uint160,uint32,bool)",
]);
export const v4Abi = parseAbi([
  "function getPoolAndPositionInfo(uint256) view returns((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) poolKey,uint256 info)",
  "function getSlot0(bytes32) view returns(uint160 sqrtPriceX96,int24 tick,uint24 protocolFee,uint24 lpFee)",
  "function getPositionInfo(bytes32,address,int24,int24,bytes32) view returns(uint128 liquidity,uint256 feeGrowthInside0LastX128,uint256 feeGrowthInside1LastX128)",
  "function getFeeGrowthInside(bytes32,int24,int24) view returns(uint256,uint256)",
  "function poolManager() view returns(address)",
]);
