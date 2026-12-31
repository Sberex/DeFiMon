import { decodeFunctionResult, encodeFunctionData, formatUnits, parseAbi, type Address } from 'viem';
import type { ChainClient } from '../rpc.js';
import type { Asset, Position, ProtocolResult, NetworkId } from '../../src/types.js';
import { perSecondApr, rate, unavailableRate } from '../rates.js';
import { readCompoundRewards } from '../lender-rewards.js';
import { networks } from '../networks.js';
import { liquidationPrices, riskLevel } from '../risk.js';
import { weightedPenalty } from '../../src/forced-sale.js';
// Official deployments: compound-finance/comet/deployments/*/*/roots.json (server/networks.ts).
type Market = { address: Address; label: string; ownUnit?: boolean };
const abi = parseAbi([
  'function getUtilization() view returns (uint256)',
  'function getSupplyRate(uint256 utilization) view returns (uint64)',
  'function getBorrowRate(uint256 utilization) view returns (uint64)',
  'function accrueAccount(address account)',
  'function balanceOf(address account) view returns (uint256)',
  'function borrowBalanceOf(address account) view returns (uint256)',
  'function collateralBalanceOf(address account, address asset) view returns (uint128)',
  'function baseToken() view returns (address)',
  'function baseTokenPriceFeed() view returns (address)',
  'function numAssets() view returns (uint8)',
  'function getPrice(address priceFeed) view returns (uint256)',
  'function getAssetInfo(uint8 i) view returns ((uint8 offset, address asset, address priceFeed, uint64 scale, uint64 borrowCollateralFactor, uint64 liquidateCollateralFactor, uint64 liquidationFactor, uint128 supplyCap))',
]);
const erc20 = parseAbi(['function decimals() view returns (uint8)', 'function symbol() view returns (string)']);
const multiAbi = parseAbi(['function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[] returnData)']);
const multicall = '0xcA11bde05977b3631167028862bE2a173976CA11';
const n = (value: bigint, decimals: number) => Number(formatUnits(value, decimals));
async function readMarket(client: ChainClient, wallet: Address, blockNumber: bigint, market: Market, wrappedNative: Address): Promise<Position | null> {
  const address = market.address;
  // One eth_call simulates accrual before reading both balances; no transaction or wallet signature.
  const calls = (['accrueAccount', 'balanceOf', 'borrowBalanceOf'] as const).map(functionName => ({ target: address, allowFailure: false, callData: encodeFunctionData({ abi, functionName, args: [wallet] }) }));
  const result = await client.call({ to: multicall, data: encodeFunctionData({ abi: multiAbi, functionName: 'aggregate3', args: [calls] }), blockNumber });
  if (!result.data) throw new Error('Missing simulated balances');
  const decoded = decodeFunctionResult({ abi: multiAbi, functionName: 'aggregate3', data: result.data });
  const supply = decodeFunctionResult({ abi, functionName: 'balanceOf', data: decoded[1].returnData });
  const borrow = decodeFunctionResult({ abi, functionName: 'borrowBalanceOf', data: decoded[2].returnData });
  const [base, feed, count] = await Promise.all([
    client.readContract({ address, abi, functionName: 'baseToken', blockNumber }),
    client.readContract({ address, abi, functionName: 'baseTokenPriceFeed', blockNumber }),
    client.readContract({ address, abi, functionName: 'numAssets', blockNumber }),
  ]);
  const [symbol, decimals, price] = await Promise.all([
    client.readContract({ address: base, abi: erc20, functionName: 'symbol', blockNumber }),
    client.readContract({ address: base, abi: erc20, functionName: 'decimals', blockNumber }),
    client.readContract({ address, abi, functionName: 'getPrice', args: [feed], blockNumber }),
  ]);
  if (price === 0n) throw new Error('Zero oracle price');
  // Some markets count in their own coin: its price is about 1 there, and the prices of its collateral are in that coin too.
  const ownUnit = market.ownUnit || base.toLowerCase() === wrappedNative.toLowerCase() && price === 10n ** 8n, inUnit = (raw: bigint) => ownUnit ? Number(raw) / Number(price) : n(raw, 8);
  let supplyRate = unavailableRate(); let borrowRate = unavailableRate();
  try {
    const rateCalls = [
      { target: address, allowFailure: false, callData: encodeFunctionData({ abi, functionName: 'accrueAccount', args: [wallet] }) },
      { target: address, allowFailure: false, callData: encodeFunctionData({ abi, functionName: 'getUtilization' }) },
    ];
    const response = await client.call({ to: multicall, data: encodeFunctionData({ abi: multiAbi, functionName: 'aggregate3', args: [rateCalls] }), blockNumber });
    if (!response.data) throw new Error('Missing rate state');
    const state = decodeFunctionResult({ abi: multiAbi, functionName: 'aggregate3', data: response.data });
    if (state.length !== 2 || state.some(s => !s.success)) throw new Error('Rate simulation failed');
    const utilization = decodeFunctionResult({ abi, functionName: 'getUtilization', data: state[1].returnData });
    const [supplyRaw, borrowRaw] = await Promise.all([
      client.readContract({ address, abi, functionName: 'getSupplyRate', args: [utilization], blockNumber }),
      client.readContract({ address, abi, functionName: 'getBorrowRate', args: [utilization], blockNumber }),
    ]);
    supplyRate = rate(perSecondApr(supplyRaw), 'Current Compound base-token supply APR at accrued utilization; excludes COMP rewards.');
    borrowRate = rate(perSecondApr(borrowRaw), 'Current Compound borrowing APR at accrued utilization; excludes COMP rewards.');
  } catch { /* Rates unavailable; preserve account balances. */ }
  const baseAsset: Asset = { supplyRate, borrowRate, symbol, address: base, supplied: n(supply, decimals), borrowed: n(borrow, decimals), priceUsd: inUnit(price), collateral: false, liquidationThreshold: null, liquidationPriceUsd: null };
  /** Compound takes all collateral and pays back its value times this factor, less the debt. */
  const kept: { usd: number; penalty: number | null }[] = [];
  const collateral = await Promise.all(Array.from({ length: count }, async (_, i) => {
    const info = await client.readContract({ address, abi, functionName: 'getAssetInfo', args: [i], blockNumber });
    const balance = await client.readContract({ address, abi, functionName: 'collateralBalanceOf', args: [wallet, info.asset], blockNumber });
    if (balance === 0n) return null;
    const [assetSymbol, assetPrice] = await Promise.all([
      client.readContract({ address: info.asset, abi: erc20, functionName: 'symbol', blockNumber }),
      client.readContract({ address, abi, functionName: 'getPrice', args: [info.priceFeed], blockNumber }),
    ]);
    if (assetPrice === 0n) throw new Error('Zero oracle price');
    kept.push({ usd: Number(balance) / Number(info.scale) * inUnit(assetPrice), penalty: typeof info.liquidationFactor === 'bigint' && info.liquidationFactor <= 10n ** 18n ? 1 - n(info.liquidationFactor, 18) : null });
    return { supplyRate: rate(0, 'Compound v3 collateral is not lent out and earns no protocol supply interest. Excludes intrinsic token yield and incentives.'), symbol: assetSymbol, address: info.asset, supplied: Number(balance) / Number(info.scale), borrowed: 0, priceUsd: inUnit(assetPrice), collateral: true, liquidationThreshold: n(info.liquidateCollateralFactor, 18), liquidationPriceUsd: null } satisfies Asset;
  }));
  const assets = [baseAsset, ...collateral.filter((a): a is NonNullable<typeof a> => a !== null)].filter(a => a.supplied > 0 || a.borrowed > 0);
  if (!assets.length) return null;
  const suppliedUsd = assets.reduce((sum, a) => sum + a.supplied * a.priceUsd!, 0);
  const debtUsd = baseAsset.borrowed * baseAsset.priceUsd!;
  const weighted = assets.reduce((sum, a) => sum + a.supplied * a.priceUsd! * (a.liquidationThreshold ?? 0), 0);
  const health = debtUsd > 0 ? weighted / debtUsd : null;
  const priceUnit = ownUnit ? { priceUnit: base } : {};
  const penalty = debtUsd > 0 ? weightedPenalty(kept) : undefined;
  return { ...priceUnit, ...(penalty === undefined ? {} : { forcedSale: { penalty, closes: 'collateral' as const } }), marketAddress: address, id: address, label: market.label, suppliedUsd, debtUsd, healthFactor: health, risk: riskLevel(debtUsd, health), assets: liquidationPrices(assets, debtUsd, weighted), notes: ['Borrowing interest is simulated to the selected block without sending a transaction.', 'Liquidation prices use Compound’s liquidation collateral factors, not its borrowing limits. Each estimate holds other prices fixed.'] };
}
export async function readCompound(client: ChainClient, wallet: Address, blockNumber: bigint, network: NetworkId = 'ethereum'): Promise<ProtocolResult> {
  const deployment = networks[network];
  const markets = deployment.compoundMarkets;
  if (!markets.length) throw new Error('Compound is not supported on this network.');
  const [results, rewards] = await Promise.all([Promise.allSettled(markets.map(m => readMarket(client, wallet, blockNumber, m, deployment.wrappedNative))), readCompoundRewards(client, wallet, blockNumber, network, markets.map(m => m.address))]);
  if (results.every(r => r.status === 'rejected')) throw new Error('Compound markets unavailable');
  const incomplete = results.some(r => r.status === 'rejected');
  const positions: (Position | null)[] = results.map((result, i) => result.status === 'fulfilled' ? result.value : {
    id: markets[i].address, label: `${markets[i].label} · unavailable`, suppliedUsd: null, debtUsd: null,
    healthFactor: null, risk: 'unknown', assets: [], notes: ['This market could not be checked. Its balances and risk are unknown.'],
  });
  return { id: 'compound', name: 'Compound', status: incomplete ? 'partial' : 'ok', balanceDiscoveryComplete: !incomplete, message: incomplete ? 'Some Compound markets could not be checked. Their balances and risk are unknown; other markets are retained.' : undefined, coverage: `${deployment.name} Compound v3: ${markets.map(m => m.label.replace(' market', '')).join(', ')} markets. Excludes v2 and other deployments.`, positions: positions.filter((p): p is Position => p !== null), rewards };
}
