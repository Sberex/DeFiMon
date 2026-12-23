import { decodeFunctionResult, encodeFunctionData, hexToString, parseAbi, type Abi } from 'viem';
import type { Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { Rpc } from './rpc.js';
import { vaultCall, vaultCoins } from './rysk-options.js';
import { SUSD_KEY } from './synthetix.js';
import type { TokenInfo } from './types.js';
import { ILK_REGISTRY, VAT_ADDRESS, makerAbi } from './maker-vaults.js';
import { MULTICALL3, decodeAggregate3, encodeAggregate3, type LeanResult } from '../lean-multicall.js';
import { aaveV4SpokeAbi } from '../abis/aave-v4.js';
import { morphoCoreAbi } from '../abis/morpho.js';
const erc20 = parseAbi(['function symbol() view returns (string)', 'function decimals() view returns (uint8)', 'function name() view returns (string)']);
const erc20Bytes = parseAbi(['function symbol() view returns (bytes32)']);
const probes = parseAbi([
  'function UNDERLYING_ASSET_ADDRESS() view returns (address)', 'function POOL() view returns (address)', 'function baseToken() view returns (address)', 'function asset() view returns (address)',
  'function convertToAssets(uint256 shares) view returns (uint256)', 'function convertToShares(uint256 assets) view returns (uint256)',
  'function getUtilization() view returns (uint64)', 'function getSupplyRate(uint256 utilization) view returns (uint64)', 'function getBorrowRate(uint256 utilization) view returns (uint64)',
  'function latestAnswer() view returns (int256)', 'function latestRoundData() view returns (uint80, int256, uint256, uint256, uint80)',
  'function balanceOf(address) view returns (uint256)', 'function previewRedeem(uint256) view returns (uint256)', 'function toAssetAmount(uint256, bool) view returns (uint256)', 'function getPool() view returns (address)', 'function stEthPerToken() view returns (uint256)',
  'function collateral_token() view returns (address)', 'function borrowed_token() view returns (address)', 'function factory() view returns (address)', 'function stablecoin() view returns (address)',
  'function collateralContract() view returns (address)',
  // Synthetix v2, asked at the SNX coin.
  'function debtBalanceOf(address, bytes32) view returns (uint256)',
  'function getSharePrice() view returns (uint256)', 'function getThreshold() view returns (uint256)', 'function entryPoint() view returns (address)', 'function getEntryPoint() view returns (address)',
  'function EVC() view returns (address)', 'function eVault() view returns (address)', 'function interestFee() view returns (uint16)',
]);
export type Block = number | 'latest';
/** The contract itself refused or does not know the call, as against a node that did not answer. */
export const isContractFault = (error: unknown) => /revert|opcode|invalid jump|evm error|execution|out of gas|stack|write protection|not a contract/i.test((error as Error).message);
/** Read-only contract calls for the history engine; results that never change are cached per contract. */
export function createChainReads(rpc: Rpc) {
  const cache = new Map<string, Promise<unknown>>();
  async function call<T>(abi: Abi, address: string, functionName: string, args: readonly unknown[] = [], block: Block = 'latest'): Promise<T | null> {
    const data = encodeFunctionData({ abi, functionName, args } as never);
    let out: string;
    try { out = await rpc.call<string>('eth_call', [{ to: address, data }, block === 'latest' ? 'latest' : `0x${block.toString(16)}`]); }
    catch (error) {
      if (isContractFault(error)) return null;
      throw error;
    }
    if (!out || out === '0x') return null;
    // A contract can have a function of that name that answers something else (old tokens do): then it is not the kind asked about.
    try { return decodeFunctionResult({ abi, functionName, data: out as `0x${string}` } as never) as T; } catch { return null; }
  }
  const once = <T>(key: string, load: () => Promise<T>) => { if (!cache.has(key)) cache.set(key, load()); return cache.get(key) as Promise<T>; };
  /** Decodes a text answer; some old tokens return bytes32. */
  const text = (data: `0x${string}`): string | null => {
    try { return decodeFunctionResult({ abi: erc20, functionName: 'symbol', data }); } catch { /* bytes32, or nothing */ }
    try { return data.length === 66 ? hexToString(data, { size: 32 }).replace(/\0/g, '') : null; } catch { return null; }
  };
  return {
    call,
    /** Reads symbol, decimals and name of many contracts together, so that `token` answers from the cache. */
    primeTokens: async (addresses: string[]) => {
      const missing = [...new Set(addresses)].filter(a => !cache.has(`t:${a}`)), fields = ['symbol', 'decimals', 'name'] as const;
      for (let i = 0; i < missing.length; i += 60) {
        const part = missing.slice(i, i + 60), calls = part.flatMap(target => fields.map(functionName => ({ target: target as `0x${string}`, data: encodeFunctionData({ abi: erc20, functionName }) })));
        let results: LeanResult[];
        try { results = decodeAggregate3(await rpc.call<`0x${string}`>('eth_call', [{ to: MULTICALL3, data: encodeAggregate3(calls) }, 'latest']), calls.length); } catch { return; /* each token is then read on its own */ }
        for (const [n, address] of part.entries()) {
          const [symbol, decimals, name] = fields.map((_, f) => { const r = results[n * 3 + f]!; return r.success && r.data !== '0x' ? r.data : null; });
          const label = name ? text(name) : null;
          cache.set(`t:${address}`, Promise.resolve({ address, symbol: (symbol && text(symbol)) || address.slice(0, 8), decimals: decimals ? Number(BigInt(decimals.slice(0, 66))) : 18, ...(label ? { name: label } : {}) } satisfies TokenInfo));
        }
      }
    },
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
    /** Compound v3 Comet: its base token, or null. Other tokens have a `baseToken` too (USDai): only a Comet also has a utilization. */
    cometBase: (address: string) => once(`comet:${address}`, async () => {
      const base = await call<string>(probes, address, 'baseToken');
      return base && await call<bigint>(probes, address, 'getUtilization') !== null ? base.toLowerCase() : null;
    }),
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
    /** Curve loan controller: the coin pledged and the coin owed, or null. The first crvUSD controllers name the coin owed only through their factory. */
    curveLoan: (controller: string) => once(`curve:${controller}`, async () => {
      const collateral = await call<string>(probes, controller, 'collateral_token'); if (!collateral) return null;
      let borrowed = await call<string>(probes, controller, 'borrowed_token');
      if (!borrowed) { const factory = await call<string>(probes, controller, 'factory'); borrowed = factory && await call<string>(probes, factory, 'stablecoin'); }
      return borrowed ? { collateral: collateral.toLowerCase(), borrowed: borrowed.toLowerCase() } : null;
    }),
    /** A Fraxlend pair: the coin it lends and the coin pledged for it, or null when the contract is not one. */
    fraxlendPair: (pair: string) => once(`fraxlend:${pair}`, async () => {
      const collateral = await call<string>(probes, pair, 'collateralContract'), asset = collateral && await call<string>(probes, pair, 'asset');
      return collateral && asset ? { collateral: collateral.toLowerCase(), asset: asset.toLowerCase() } : null;
    }),
    /** The coin pledged in a kind of MakerDAO vault. */
    makerCoin: (ilk: string) => once(`ilk:${ilk}`, () => call<string>(makerAbi as Abi, ILK_REGISTRY, 'gem', [ilk]).then(a => a?.toLowerCase() ?? null)),
    /** What a kind of MakerDAO loan is multiplied by to give DAI, at a block. */
    makerRate: async (ilk: string, block: Block) => (await call<readonly bigint[]>(makerAbi as Abi, VAT_ADDRESS, 'ilks', [ilk], block))?.[1] ?? null,
    /** What a wallet owes Synthetix in sUSD, at a block. */
    synthetixDebt: (snx: string, wallet: string, block: Block) => call<bigint>(probes as Abi, snx, 'debtBalanceOf', [wallet, SUSD_KEY], block),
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
    /** A Chainlink-style feed's answer. Some feeds (reUSD's) answer only the newer `latestRoundData`. */
    latestAnswer: async (feed: string, block: Block) => await call<bigint>(probes, feed, 'latestAnswer', [], block)
      ?? (await call<readonly [bigint, bigint, bigint, bigint, bigint]>(probes, feed, 'latestRoundData', [], block))?.[1] ?? null,
    /** Raw underlying amount behind `shares` of a share token, by the read its description or the contract itself offers. */
    shareAssets: (token: string, read: string, shares: bigint, block: Block) => read === 'getSharePrice()' ? call<bigint>(probes, token, 'getSharePrice', [], block).then(p => p === null ? null : p * shares / 10n ** 18n) : read === 'toAssetAmount(uint256,bool)' ? call<bigint>(probes, token, 'toAssetAmount', [shares, false], block)
      : call<bigint>(probes, token, read === 'previewRedeem(uint256)' ? 'previewRedeem' : 'convertToAssets', [shares], block),
    stEthPerToken: (wsteth: string, block: Block) => call<bigint>(probes, wsteth, 'stEthPerToken', [], block),
    tokenBalance: (token: string, holder: string, block: Block) => call<bigint>(probes, token, 'balanceOf', [holder], block),
    /**
     * True for a contract, false for an address that people control: one without code, one that only lends itself a
     * wallet's code (EIP-7702), a Safe, or a smart account (ERC-4337), which exchanges use too. Null when it could not be read.
     */
    isContract: (address: string): Promise<boolean | null> => once(`code:${address}`, async () => {
      try {
        const code = await rpc.call<string>('eth_getCode', [address, 'latest']);
        if (code === '0x' || code.toLowerCase().startsWith('0xef0100')) return false;
        return (await Promise.all((['getThreshold', 'entryPoint', 'getEntryPoint'] as const).map(read => call(probes, address, read)))).every(answer => answer === null);
      } catch { return null; }
    }),
    /** What a transaction asked for, in full (the saved transactions keep only the function). Null when it could not be read. */
    callData: (hash: string) => rpc.call<{ input: string } | null>('eth_getTransactionByHash', [hash]).then(t => t?.input ?? null).catch(() => null),
    /** The coins a Rysk vault keeps, raw amounts by token. */
    optionVault: async (network: NetworkId, owner: string, vault: string, block: Block) => {
      const c = vaultCall(network, owner, vault); if (!c) return null;
      return rpc.call<Hex>('eth_call', [{ to: c.target, data: c.data }, block === 'latest' ? 'latest' : `0x${block.toString(16)}`]).then(data => vaultCoins({ success: true, data }), () => null);
    },
    balance: async (address: string, block: Block) => BigInt(await rpc.call<string>('eth_getBalance', [address, block === 'latest' ? 'latest' : `0x${block.toString(16)}`])),
  };
}
export type ChainReads = ReturnType<typeof createChainReads>;
