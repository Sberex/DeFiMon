import { parseAbi, type Address } from 'viem';
import type { ComparisonTarget, MarketAlternative } from '../src/market-comparison.js';
import { curveTerms, marketTerms } from './deposit-rate.js';
import type { NetworkId } from '../src/types.js';
import { lendingLimits, marketSearch } from '../src/app-config.js';
import { onAaveV3 } from '../src/aave-lenders.js';
import { poolLossDanger } from '../src/pool-loss.js';
import type { ChainClient } from './rpc.js';
import { networks } from './networks.js';
import { correspondingTokens, normalizeMarketToken, type TokenMatches } from './market-tokens.js';
import { aaveLiquidity, compoundLiquidity } from './market-liquidity.js';
import { aaveLoanRate, compoundLoanRate, compoundSupplyRate } from './loan-rate-models.js';
import { asksDeposit, rateFacts, type FoundMarket } from './rate-facts.js';
import { perSecondApr, rayApr } from './rates.js';
import { aaveRoom, compoundRoom, withRoom } from './supply-room.js';
export type Target = ComparisonTarget & { /** Of the vaults that lend one coin, only the largest: anyone can open one, and a rate takes many requests. On Morpho only vaults that Morpho lists, without direct lending to one market. */ largestOnly?: boolean; supplies: string[]; borrows: string[]; allSupplies: string[]; allBorrows: string[]; discovery?: boolean; anySupply?: boolean; anyBorrow?: boolean; marketTokens?: {supplied:string; borrowed?:string} };
export const matchesSupply = (t: Target, address: string) => !!t.anySupply || t.supplies.includes(address.toLowerCase());
export const matchesBorrow = (t: Target, address: string) => !!t.anyBorrow || t.borrows.includes(address.toLowerCase());
export const marketPair = (t: Target, supplied: string, borrowed?: string): Target => ({...t,marketTokens:{supplied:supplied.toLowerCase(),...(borrowed?{borrowed:borrowed.toLowerCase()}:{})}});
export type Reader = (client: ChainClient, network: NetworkId, block: bigint, targets: Target[], warn: (message: string) => void) => Promise<FoundMarket[]>;
export function expandTargets(targets: ComparisonTarget[], network: NetworkId, matches?: TokenMatches): Target[] {
  return targets.filter(t => !t.ownNetworkOnly || t.network === network).map(t => ({ ...t, supplies: correspondingTokens(t.supplied, t.network, network, matches), borrows: t.borrowed ? correspondingTokens(t.borrowed, t.network, network, matches) : [], allSupplies: (t.supplyBasket ?? [t.supplied]).flatMap(a => correspondingTokens(a, t.network, network, matches)), allBorrows: (t.borrowBasket ?? (t.borrowed ? [t.borrowed] : [])).flatMap(a => correspondingTokens(a, t.network, network, matches)) })).filter(t => t.supplies.length && (!t.borrowed || t.borrows.length));
}
export function option(target: Target, protocol: string, network: NetworkId, block: bigint, market: string, label: string, supplyApr: number, borrowApr: number | null, lltv: number | null, note = ''): MarketAlternative {
  const url = protocol === 'Morpho' ? `https://app.morpho.org/${network}/market/${market}` : protocol === 'Fluid' ? 'https://fluid.io/' : protocol === 'Compound' ? 'https://app.compound.finance/' : protocol === 'Euler' ? 'https://app.euler.finance/' : protocol === 'Spark' ? 'https://app.spark.finance/borrow' : protocol === 'HyperLend' ? 'https://app.hyperlend.finance/markets' : 'https://app.aave.com/';
  return { targetId: target.id, protocol, network, block: String(block), market, label, supplyApr, borrowApr, lltv, url, note, ...(target.discovery || target.marketTokens ? {marketTokens:target.marketTokens ?? {supplied:target.supplies[0],...(target.borrowed?{borrowed:target.borrows[0]}:{})}} : {}) };
}
export async function limited<T, R>(items: T[], run: (item: T) => Promise<R>, warn: (message: string) => void, atOnce = 4): Promise<R[]> {
  const results: R[] = []; let next = 0; const deadline = Date.now() + 45000;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => { while (next < items.length) { if (Date.now() > deadline) { warn('Search time limit reached; some markets were not checked.'); break; } const item = items[next++]; try { results.push(await run(item)); } catch { warn('Some markets could not be checked.'); } } }));
  return results;
}
const vaultAbi = parseAbi(['function totalAssets() view returns (uint256)']);
/** The vaults that hold the most of one coin. The coin is the same, so the raw amounts compare without a price. */
export async function largestVaults(client: ChainClient, block: bigint, vaults: Address[], most = marketSearch.largestVaults): Promise<Map<Address, bigint>> {
  if (!vaults.length) return new Map();
  const rows = await client.multicall({ contracts: vaults.map(address => ({ address, abi: vaultAbi, functionName: 'totalAssets' as const })), blockNumber: block, allowFailure: true, batchSize: 8192 });
  return new Map(rows.flatMap((row, i) => row.status === 'success' && typeof row.result === 'bigint' && row.result > 0n ? [[vaults[i], row.result] as const] : []).sort((a, b) => a[1] < b[1] ? 1 : -1).slice(0, most));
}
const providerAbi = parseAbi(['function getPoolDataProvider() view returns (address)', 'function getPool() view returns (address)']);
const aaveAbi = parseAbi([
 'function getAllReservesTokens() view returns ((string symbol,address tokenAddress)[])',
 'function getReserveData(address) view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint40)',
 'function getReserveConfigurationData(address) view returns (uint256,uint256,uint256,uint256,uint256,bool,bool,bool,bool,bool)',
 'function getPaused(address) view returns (bool)',
 'function getDebtCeiling(address) view returns (uint256)',
 'function getSiloedBorrowing(address) view returns (bool)',
]);
const poolAbi = parseAbi(['function getConfiguration(address) view returns ((uint256 data))', 'function getReserveDeficit(address) view returns (uint256)']);
type PoolLossRead = Pick<MarketAlternative, 'poolLoss'>;
const lossShare = (lost: bigint, all: bigint): PoolLossRead => lost > 0n && all > 0n ? { poolLoss: Math.min(1, Number(lost) / Number(all)) } : {};
/** A loan is not left out for it, because its collateral is worth more than the debt. It is said beside the loan. */
const lossNote = ({ poolLoss }: PoolLossRead) => { const danger = poolLossDanger(poolLoss, lendingLimits.uncoveredPercent); return danger ? ` The coin you supply would be lent out there. ${danger}` : ''; };
export function createAaveMarketReader(providerFor: (network: NetworkId) => Address, name = 'Aave v3', virtualLiquidity = true, label = 'Main market'): Reader {
 return async (client, network, block, targets, warn) => {
  const [data, pool] = await Promise.all(['getPoolDataProvider', 'getPool'].map(functionName => client.readContract({ address: providerFor(network), abi: providerAbi, functionName: functionName as 'getPool' | 'getPoolDataProvider', blockNumber: block })));
  const reserves = await client.readContract({ address: data, abi: aaveAbi, functionName: 'getAllReservesTokens', blockNumber: block });
  const wanted = new Set(targets.flatMap(t => [...t.supplies, ...t.borrows]));
  const rows = await limited(reserves.filter(r => targets.some(t=>t.anySupply||t.anyBorrow) || wanted.has(r.tokenAddress.toLowerCase())), async r => {
    const [config, rates, flags] = await Promise.all([
      client.readContract({ address: data, abi: aaveAbi, functionName: 'getReserveConfigurationData', args: [r.tokenAddress], blockNumber: block }),
      client.readContract({ address: data, abi: aaveAbi, functionName: 'getReserveData', args: [r.tokenAddress], blockNumber: block }),
      client.readContract({ address: pool, abi: poolAbi, functionName: 'getConfiguration', args: [r.tokenAddress], blockNumber: block }),
    ]);
    const token = r.tokenAddress.toLowerCase(), borrows = targets.some(t => matchesBorrow(t, token)), lends = !borrows && targets.some(t => !t.borrowed && matchesSupply(t, token));
    // What a lender can take back doesn't depend on the borrow cap (bits 80 to 115).
    const debt = rates[3] + rates[4], [liquidity, loanRate, loss] = await Promise.all([
      borrows || lends ? aaveLiquidity(client, data, pool, r.tokenAddress, lends ? flags.data & ~(((1n << 36n) - 1n) << 80n) : flags.data, Number(config[0]), debt, block, virtualLiquidity) : null,
      borrows || asksDeposit(targets, t => matchesSupply(t, token)) ? aaveLoanRate(client, network, { data, pool, token: r.tokenAddress, decimals: Number(config[0]), ownCount: virtualLiquidity }, debt, rayApr(rates[6]), block) : null,
      // SparkLend's older version keeps no count of its losses.
      virtualLiquidity && targets.some(t => matchesSupply(t, token)) ? client.readContract({ address: pool, abi: poolAbi, functionName: 'getReserveDeficit', args: [r.tokenAddress], blockNumber: block }).then(lost => lossShare(lost, rates[2])) : {},
    ]);
    return { address: r.tokenAddress.toLowerCase(), config, rates, bits: flags.data, liquidity, loanRate, loss, room: aaveRoom(flags.data, rates[2], rates[1], rates[9], Number(config[0])), /** The amount is what lenders can take out, not what the borrow cap leaves. */ lends };
  }, warn);
  return targets.flatMap(t => rows.filter(s => matchesSupply(t, s.address) && s.config[8] && !s.config[9] && (s.bits & (1n << 60n)) === 0n).flatMap(s => {
    if (!t.borrowed) return [{...option(marketPair(t,s.address), name, network, block, pool, label, rayApr(s.rates[5]), null, null),...s.loss,...(t.discovery||s.lends?{liquidity:s.liquidity}:{}),...(t.discovery?{}:withRoom(s.room)),...rateFacts(t,{kind:'aave-lent',pool,token:s.address as Address},marketTerms(s.loanRate))}];
    if ((!s.config[5] || s.config[2] === 0n) && !(t.discovery && onAaveV3(name))) return [];
    return rows.filter(b => matchesBorrow(t, b.address) && b.config[6] && b.config[8] && !b.config[9] && (b.bits & (1n << 60n)) === 0n && ((((s.bits >> 212n) & ((1n << 40n) - 1n)) === 0n) || (b.bits & (1n << 61n)) !== 0n)).map(b => ({ ...option(marketPair(t,s.address,b.address), name, network, block, pool, label, rayApr(s.rates[5]), rayApr(b.rates[6]), Number(s.config[2]) / 10000, 'Variable borrowing APR; standard collateral configuration. eMode and access rules must be checked before moving a loan.' + lossNote(s.loss)), liquidity: b.liquidity, loanRate: b.loanRate, collateralLtv: Number(s.config[1]) / 10000, ...(t.discovery ? {} : withRoom(s.room)), ...rateFacts(t, { kind: 'aave', pool, token: b.address as Address }) }));
  }));
 };
}
export const readAaveMarkets = createAaveMarketReader(network => networks[network].aaveProvider);
const comet = parseAbi([
 'function baseToken() view returns (address)', 'function getUtilization() view returns (uint256)',
 'function getSupplyRate(uint256) view returns (uint64)', 'function getBorrowRate(uint256) view returns (uint64)',
 'function isSupplyPaused() view returns (bool)', 'function getReserves() view returns (int256)', 'function totalSupply() view returns (uint256)', 'function isWithdrawPaused() view returns (bool)',
 'function numAssets() view returns (uint8)',
 'function getAssetInfo(uint8) view returns ((uint8 offset,address asset,address priceFeed,uint64 scale,uint64 borrowCollateralFactor,uint64 liquidateCollateralFactor,uint64 liquidationFactor,uint128 supplyCap))',
]);
export const readCompoundMarkets: Reader = async (client, network, block, targets, warn) => {
  const rows = await limited(networks[network].compoundMarkets, async market => {
    const [base, utilization, count] = await Promise.all([
      client.readContract({ address: market.address, abi: comet, functionName: 'baseToken', blockNumber: block }),
      client.readContract({ address: market.address, abi: comet, functionName: 'getUtilization', blockNumber: block }),
      client.readContract({ address: market.address, abi: comet, functionName: 'numAssets', blockNumber: block }),
    ]);
    const [supply, borrow, collateral, supplyPaused, borrowPaused] = await Promise.all([
      client.readContract({ address: market.address, abi: comet, functionName: 'getSupplyRate', args: [utilization], blockNumber: block }),
      client.readContract({ address: market.address, abi: comet, functionName: 'getBorrowRate', args: [utilization], blockNumber: block }),
      Promise.all(Array.from({ length: count }, (_, i) => client.readContract({ address: market.address, abi: comet, functionName: 'getAssetInfo', args: [i], blockNumber: block }))),
      client.readContract({ address: market.address, abi: comet, functionName: 'isSupplyPaused', blockNumber: block }),
      client.readContract({ address: market.address, abi: comet, functionName: 'isWithdrawPaused', blockNumber: block }),
    ]);
    const lent = targets.some(t => t.borrowed && matchesBorrow(t, base.toLowerCase()));
    const lends = targets.some(t => !t.borrowed && matchesSupply(t, base.toLowerCase()));
    const pledged = collateral.filter(c => targets.some(t => t.borrowed && !t.discovery && matchesBorrow(t, base.toLowerCase()) && matchesSupply(t, c.asset.toLowerCase())));
    const [rooms, liquidity, loanRate, lentRate, loss] = await Promise.all([Promise.all(pledged.map(async c => [c.asset, await compoundRoom(client, market.address, c, block)] as const)).then(found => new Map(found)), lent || lends ? compoundLiquidity(client, market.address, base, block) : null, lent ? compoundLoanRate(client, network, market.address, perSecondApr(borrow), block) : null, asksDeposit(targets, t => matchesSupply(t, base.toLowerCase())) ? compoundSupplyRate(client, network, market.address, perSecondApr(supply), block) : null,
      // Reserves below zero are what the market is short of.
      lends ? Promise.all((['getReserves', 'totalSupply'] as const).map(functionName => client.readContract({ address: market.address, abi: comet, functionName, blockNumber: block }))).then(([reserves, all]) => lossShare(-reserves!, all!)) : {}]);
    return targets.flatMap(t => {
      if (supplyPaused || (t.borrowed && borrowPaused)) return [];
      if (!t.borrowed) return matchesSupply(t, base.toLowerCase()) ? [{...option(marketPair(t,base), 'Compound', network, block, market.address, market.label, perSecondApr(supply), null, null),...loss,liquidity,...rateFacts(t,{kind:'comet-lent',market:market.address},curveTerms(lentRate))}] : [];
      if (!matchesBorrow(t, base.toLowerCase())) return [];
      return collateral.filter(c => matchesSupply(t, c.asset.toLowerCase()) && c.borrowCollateralFactor > 0n && c.supplyCap > 0n).map(c => ({ ...option(marketPair(t,c.asset,base), 'Compound', network, block, market.address, market.label, 0, perSecondApr(borrow), Number(c.liquidateCollateralFactor) / 1e18, 'Collateral earns no protocol lending interest. Rates exclude COMP incentives; available liquidity may limit entry.'), liquidity, loanRate, ...(t.discovery ? {} : { collateralLtv: Number(c.borrowCollateralFactor) / 1e18, ...withRoom(rooms.get(c.asset)) }), ...rateFacts(t, { kind: 'comet', market: market.address }) }));
    });
  }, warn);
  return rows.flat();
};
export { normalizeMarketToken };
