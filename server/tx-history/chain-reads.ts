import { decodeFunctionResult, encodeFunctionData, hexToString, parseAbi, type Abi } from 'viem';
import type { Rpc } from './rpc.js';
import type { TokenInfo } from './types.js';
import { aaveV4SpokeAbi } from '../abis/aave-v4.js';
import { morphoCoreAbi } from '../abis/morpho.js';
const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function name() view returns (string)']);
const erc20Bytes = parseAbi(['function symbol() view returns (bytes32)']);
const probes = parseAbi([
  'function UNDERLYING_ASSET_ADDRESS() view returns (address)', 'function POOL() view returns (address)', 'function baseToken() view returns (address)', 'function asset() view returns (address)',
  'function convertToAssets(uint256 shares) view returns (uint256)', 'function convertToShares(uint256 assets) view returns (uint256)',
  'function getUtilization() view returns (uint64)', 'function getSupplyRate(uint256 utilization) view returns (uint64)', 'function getBorrowRate(uint256 utilization) view returns (uint64)',
  'function latestAnswer() view returns (int256)', 'function getPool() view returns (address)', 'function stEthPerToken() view returns (uint256)',
  'function EVC() view returns (address)', 'function eVault() view returns (address)', 'function interestFee() view returns (uint16)',
]);
export type Block = number | 'latest';
/** Read-only contract calls for the history engine; results that never change are cached per contract. */
export function createChainReads(rpc: Rpc) {
  const cache = new Map<string, Promise<unknown>>();
  async function call<T>(abi: Abi, address: string, functionName: string, args: readonly unknown[] = [], block: Block = 'latest'): Promise<T | null> {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    try {
      const out = await rpc.call<string>('eth_call', [{ to: address, data }, block === 'latest' ? 'latest' : `0x${block.toString(16)}`]);
      if (!out || out === '0x') return null;
      return decodeFunctionResult({ abi, functionName, data: out as `0x${string}` } as never) as T;
    } catch (error) {
      if (/revert|invalid opcode|execution|out of gas|not a contract/i.test((error as Error).message)) return null;
      throw error;
    }
  }
  const once = <T>(key: string, load: () => Promise<T>) => { if (!cache.has(key)) cache.set(key, load()); return cache.get(key) as Promise<T>; };
  return {
    call,
    token: (address: string): Promise<TokenInfo> => once(`t:${address}`, async () => {
      const [symbol, decimals, name] = await Promise.all([
        call<string>(erc20, address, 'symbol').catch(() => null).then(async s => s ?? (await call<`0x${string}`>(erc20Bytes, address, 'symbol').catch(() => null).then(b => b ? hexToString(b, { size: 32 }).replace(/\0/g, '') : null))),
        call<number>(erc20, address, 'decimals').catch(() => null), call<string>(erc20, address, 'name').catch(() => null)]);
      return { address, symbol: symbol ?? address.slice(0, 8), decimals: decimals ?? 18, ...(name ? { name } : {}) };
    }),
    /** Aave v3 aToken / debt token: its underlying reserve, or null when the token is not an Aave receipt. */
    aaveUnderlying: (address: string) => once(`aave:${address}`, () => call<string>(probes, address, 'UNDERLYING_ASSET_ADDRESS').then(a => a?.toLowerCase() ?? null)),
    aavePool: (address: string) => once(`pool:${address}`, () => call<string>(probes, address, 'POOL').then(a => a?.toLowerCase() ?? null)),
    providerPool: (provider: string) => once(`provider:${provider}`, () => call<string>(probes, provider, 'getPool').then(a => a?.toLowerCase() ?? null)),
    /** Compound v3 Comet: its base token, or null. */
    cometBase: (address: string) => once(`comet:${address}`, () => call<string>(probes, address, 'baseToken').then(a => a?.toLowerCase() ?? null)),
    erc4626Asset: (address: string) => once(`4626:${address}`, () => call<string>(probes, address, 'asset').then(a => a?.toLowerCase() ?? null)),
    /** Euler v2 EVault: its underlying asset and interest fee (share of interest kept by the vault, 1e4 = 100%), or null when not an EVault. */
    eulerVault: (address: string) => once(`euler:${address}`, async () => {
      const evc = await call<string>(probes, address, 'EVC'); if (!evc) return null;
      const [asset, fee] = await Promise.all([call<string>(probes, address, 'asset'), call<number>(probes, address, 'interestFee')]);
      return asset ? { asset: asset.toLowerCase(), fee: fee === null ? 0 : Number(fee) / 1e4 } : null;
    }),
    /** Euler v2 debt token (DToken): the vault it belongs to, or null. */
    eulerDebtVault: (address: string) => once(`edebt:${address}`, () => call<string>(probes, address, 'eVault').then(a => a?.toLowerCase() ?? null)),
    morphoMarket: (core: string, id: string) => once(`morpho:${core}:${id}`, async () => {
      const m = await call<{ loanToken: string; collateralToken: string }>(morphoCoreAbi as Abi, core, 'idToMarketParams', [id]);
      return m ? { loan: m.loanToken.toLowerCase(), collateral: m.collateralToken.toLowerCase() } : null;
    }),
    aaveV4Reserve: (spoke: string, reserveId: bigint) => once(`v4:${spoke}:${reserveId}`, async () => {
      const r = await call<{ underlying: string; hub: string; assetId: number; decimals: number }>(aaveV4SpokeAbi as Abi, spoke, 'getReserve', [reserveId]);
      return r ? { underlying: r.underlying.toLowerCase(), hub: r.hub.toLowerCase(), assetId: Number(r.assetId), decimals: Number(r.decimals) } : null;
    }),
    /** Compound v3 supply and borrow APR at a block (per-second rates × 365 days). */
    cometRates: async (comet: string, block: Block) => {
      const u = await call<bigint>(probes, comet, 'getUtilization', [], block);
      if (u === null) return null;
      const [s, b] = await Promise.all([call<bigint>(probes, comet, 'getSupplyRate', [u], block), call<bigint>(probes, comet, 'getBorrowRate', [u], block)]);
      return s === null || b === null ? null : { supply: Number(s) * 31_536_000 / 1e18, borrow: Number(b) * 31_536_000 / 1e18 };
    },
    convertToAssets: (vault: string, shares: bigint, block: Block) => call<bigint>(probes, vault, 'convertToAssets', [shares], block),
    convertToShares: (vault: string, assets: bigint, block: Block) => call<bigint>(probes, vault, 'convertToShares', [assets], block),
    latestAnswer: (feed: string, block: Block) => call<bigint>(probes, feed, 'latestAnswer', [], block),
    stEthPerToken: (wsteth: string, block: Block) => call<bigint>(probes, wsteth, 'stEthPerToken', [], block),
    balance: async (address: string, block: Block) => BigInt(await rpc.call<string>('eth_getBalance', [address, block === 'latest' ? 'latest' : `0x${block.toString(16)}`])),
  };
}
export type ChainReads = ReturnType<typeof createChainReads>;
