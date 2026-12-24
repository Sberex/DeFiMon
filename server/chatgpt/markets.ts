import parameters from '../../config/config.json' with { type: 'json' };
import { marketSearch } from '../../src/app-config.js';
import { expandDiscoveryModes, withLoan, type DiscoveryAsset, type DiscoveryMarket, type DiscoveryQuery, type DiscoveryResult } from '../../src/market-discovery.js';
import { loanWarnings } from '../../src/loan-rate.js';
import { leveragedMarkets } from '../../src/leveraged-strategies.js';
import { networkNames, networkOrder } from '../../src/networks.js';
import { activePendlePtAssets, type PendlePtStrategyAsset } from '../../src/pendle-strategy-assets.js';
import { tokenSafety, type PharosGrades } from '../../src/pharos-safety.js';
import type { NetworkId } from '../../src/types.js';
import type { DiscoveryScope } from '../market-discovery.js';
import { networks } from '../networks.js';
import { configuredTokenRegistry } from '../token-registry.js';
import { Told } from './answers.js';
import { percent, short } from './positions.js';
/** "Where to lend or borrow" for the plugins: Market discovery with one coin to lend, or one coin to borrow against another. */

export interface MarketQuery { supply: string; borrow?: string; amountUsd?: number; network?: NetworkId; limit?: number }
export interface MarketReaders {
  search: (query: DiscoveryQuery, scope: DiscoveryScope) => Promise<DiscoveryResult>;
  pendleAssets?: () => Promise<PendlePtStrategyAsset[]>;
  safetyGrades?: () => Promise<PharosGrades>;
}

const onOurNetworks = (id: string) => networkOrder.some(n => configuredTokenRegistry[id].addresses[n]);
const plain = (id: string) => id.split('#')[0].toLowerCase();
/** People say ETH for WETH, BNB for WBNB and so on: the lenders take the wrapped coin. */
const wrapped = new Map(networkOrder.flatMap(n => { const contract = networks[n].wrappedNative.toLowerCase(), id = Object.keys(configuredTokenRegistry).find(id => configuredTokenRegistry[id].addresses[n] === contract); return id ? [[networks[n].nativeSymbol.toLowerCase(), id] as const] : []; }));
const listed = (ids: string[]) => ids.slice(0, 8).join(', ');

/** The coin a person means, as its id in config/token-matches.json or as an active Pendle PT. Never a guess between two coins. */
export function findCoin(asked: string, pendle: PendlePtStrategyAsset[] = []): string {
  const text = asked.trim(), wanted = text.toLowerCase(), ids = Object.keys(configuredTokenRegistry).filter(onOurNetworks);
  if (/^0x[\da-f]{40}$/.test(wanted)) {
    const id = ids.find(id => networkOrder.some(n => configuredTokenRegistry[id].addresses[n] === wanted)) ?? pendle.find(p => p.address === wanted)?.id;
    if (id) return id;
    throw new Told('DeFiMon doesn’t know a coin with this contract address.');
  }
  if (wrapped.has(wanted)) return wrapped.get(wanted)!;
  if (ids.includes(text)) return text;
  const same = ids.filter(id => id.toLowerCase() === wanted), found = same.length ? same : ids.filter(id => plain(id) === wanted);
  if (found.length === 1) return found[0];
  if (found.length) throw new Told(`Several coins are called ${text.slice(0, 64)}: ${listed(found)}. Ask which one is meant, or use its contract address.`);
  const parts = pendle.filter(p => p.symbol.toLowerCase() === wanted), like = parts.length ? parts : pendle.filter(p => /^pt[- ]/.test(wanted) && p.symbol.toLowerCase().startsWith(wanted));
  if (like.length === 1) return like[0].id;
  if (like.length) throw new Told(`Several Pendle coins fit ${text.slice(0, 64)}: ${listed(like.map(p => `${p.symbol} on ${networkNames[p.network]} (${p.address})`))}. Ask which one is meant, or use its contract address.`);
  const near = wanted.length > 1 ? ids.filter(id => id.toLowerCase().includes(wanted)).sort((a, b) => a.length - b.length || a.localeCompare(b)) : [];
  throw new Told(`DeFiMon doesn’t know a coin called ${text.slice(0, 64)}.${near.length ? ` Similar names: ${listed(near)}.` : ''} A contract address works too.`);
}

const marketKey = (m: DiscoveryMarket) => [m.protocol, m.network, m.market, (m.route ?? '').replace(/:?aave-emode-\d+$/, ''), m.supplyAsset.address, m.borrowAsset?.address].join(':').toLowerCase();
/** Aave shows one market once for every borrowing mode. The one that lets a loan grow the furthest stands for it. */
function onePerMarket(markets: DiscoveryMarket[]): DiscoveryMarket[] {
  const best = new Map<string, DiscoveryMarket>();
  for (const m of expandDiscoveryModes(markets)) { const key = marketKey(m), other = best.get(key); if (!other || (m.lltv ?? 0) > (other.lltv ?? 0)) best.set(key, m); }
  return [...best.values()];
}
/** Too little to take out or to borrow, or a vault that is nearly empty. Unknown sizes stay in the list and show null. */
const tooSmall = (m: DiscoveryMarket, amountUsd: number) => m.liquidityUsd !== null && m.liquidityUsd < Math.max(marketSearch.minimumAvailableUsd, amountUsd) || typeof m.vaultUsd === 'number' && m.vaultUsd < marketSearch.minimumVaultUsd;
const extraCoins = (list: DiscoveryAsset[] | undefined, own: DiscoveryAsset | null) => (list ?? []).filter(a => a.address.toLowerCase() !== own?.address.toLowerCase()).map(a => a.name.slice(0, 48));
const MOST_NAMED = parameters.plugins.mostLendersNamed;

export async function findMarkets({ supply, borrow, amountUsd = 0, network, limit = 8 }: MarketQuery, readers: MarketReaders) {
  const pendle = activePendlePtAssets(await readers.pendleAssets?.().catch(() => []) ?? []), from = findCoin(supply, pendle), to = borrow === undefined ? null : findCoin(borrow);
  if (from === to) throw new Told('The coin you put in and the coin you borrow are the same. Choose two different coins, or leave out borrow to see where to lend.');
  const name = (id: string) => pendle.find(p => p.id === id)?.symbol ?? id, scope: DiscoveryScope = { ...(network ? { networks: [network] } : {}), ...(to === null ? { depositsOnly: true } : {}) };
  const [result, grades] = await Promise.all([readers.search({ supply: from, borrow: to }, scope), readers.safetyGrades?.().catch(() => null) ?? null]);
  const all = onePerMarket(result.markets.filter(m => to === null ? !m.borrowAsset : m.borrowAsset)), usable = withLoan(all.filter(m => !tooSmall(m, amountUsd)), amountUsd);
  /** With an amount, the rate that counts is the one with that loan in it, and null where it is not known. */
  const cost = (m: DiscoveryMarket) => m.loan ? m.loan.cost?.after ?? null : m.borrowApr;
  const last = (n: number | null) => n ?? -Infinity;
  usable.sort(to === null ? (a, b) => last(b.totalSupplyApr) - last(a.totalSupplyApr) : (a, b) => (cost(a) ?? Infinity) - (cost(b) ?? Infinity) || (a.borrowApr ?? Infinity) - (b.borrowApr ?? Infinity) || last(b.liquidityUsd) - last(a.liquidityUsd));
  const loops = new Map(to === null ? [] : leveragedMarkets(usable.filter(m => cost(m) !== null), pendle).map(m => [marketKey(m), m] as const));
  const gaps = [...new Set(result.coverage.filter(c => c.status === 'error' || c.status === 'partial').map(c => `${c.protocol} · ${networkNames[c.network]}`))];
  // A grade belongs to the coin, whatever network it is on.
  const grade = (coin: DiscoveryAsset | null | undefined, on: NetworkId | undefined) => coin && on ? tokenSafety(networkNames[on], coin.address, grades)?.grade ?? null : null;
  return {
    question: to === null ? `Where to lend ${name(from)}` : `Where to borrow ${name(to)} against ${name(from)}`, networks: network ? networkNames[network] : 'all networks DeFiMon reads', checkedAt: result.checkedAt,
    coins: { supply: { name: name(from), safetyGrade: grade(all[0]?.supplyAsset, all[0]?.network) }, ...(to === null ? {} : { borrow: { name: name(to), safetyGrade: grade(all[0]?.borrowAsset, all[0]?.network) } }) },
    matches: usable.length, leftOutAsTooSmall: all.length - usable.length,
    markets: usable.slice(0, limit).map(m => {
      const loop = loops.get(marketKey(m)), needs = [...extraCoins(m.requiredSupplyAssets, m.supplyAsset), ...extraCoins(m.requiredBorrowAssets, m.borrowAsset)], ends = m.merklPrograms?.map(p => p.endAt).sort()[0];
      return {
        network: networkNames[m.network], protocol: m.protocol, market: m.label.slice(0, 100), link: m.url,
        supplyAprPercent: percent(m.totalSupplyApr), ...(m.supplyAsset.intrinsicApr ? { ofWhichTheCoinItselfGrowsPercent: percent(m.supplyAsset.intrinsicApr) } : {}),
        ...(m.borrowAsset ? { borrowAprPercent: percent(cost(m)), ...(m.loan ? { borrowAprBeforeLoanPercent: percent(m.loan.cost?.now ?? m.borrowApr), ...(m.loan.cost?.later != null ? { borrowAprLater: { days: m.loan.cost.days, percent: percent(m.loan.cost.later) } } : {}), ...(loanWarnings(m.loan.cost).length ? { overLimits: loanWarnings(m.loan.cost) } : {}) } : {}), availableToBorrowUsd: short(m.liquidityUsd), mostToBorrowPercent: percent(m.collateralLtv ?? null), liquidationLimitPercent: percent(m.lltv) } : { availableToTakeOutUsd: short(m.liquidityUsd), ...(m.vaultUsd === undefined ? {} : { vaultHoldsUsd: short(m.vaultUsd) }) }),
        ...(m.merklSupplyApr || m.merklBorrowApr ? { ofWhichRewards: { onSupplyAprPercent: percent(m.merklSupplyApr ?? 0), offBorrowAprPercent: percent(m.merklBorrowApr ?? 0), firstEndsAt: ends ?? null } } : {}),
        ...(m.borrowingMode?.id ? { needsBorrowingMode: m.borrowingMode.label.slice(0, 60) } : {}), ...(needs.length ? { alsoNeedsCoins: needs } : {}),
        ...(m.supplyAsset.pendlePt ? { coinMaturesAt: m.supplyAsset.pendlePt.expiry } : {}),
        ...(loop ? { loop: { aprPercent: percent(loop.modelledApr!), healthFactor: short(loop.modelledHealthFactor), borrowedPercentOfCollateral: percent(loop.modelledDebtRatio!) } } : {}),
      };
    }),
    notFullySearched: gaps.slice(0, MOST_NAMED), moreNotFullySearched: Math.max(0, gaps.length - MOST_NAMED),
    note: `Rates are of this moment and can change within hours. ${to === null ? 'Sorted by the highest rate, which is not the lowest risk. On Morpho and Euler only the largest vaults that take the coin are compared. availableToTakeOutUsd is what lenders can take back now; where it is null, DeFiMon doesn’t know, so say that this has to be checked first.' : `Sorted by the lowest cost of the loan. ${amountUsd ? 'borrowAprPercent is the rate with this loan taken there, because a loan raises the rate of its market; borrowAprBeforeLoanPercent is the rate now. Where borrowAprPercent is null, it is not known: say so and never give the rate now as the cost. borrowAprLater is where a moving rate goes if nothing else changes. overLimits names the limits for one lending pool that the loan would cross: say them, and never call such a market the best.' : 'borrowAprPercent is the rate now. A loan raises it, so ask for the amount and pass it as amountUsd to get the rate with the loan.'}`} Fees, swaps and access limits are not included.${loops.size ? ' loop is a model: the borrowed coin is swapped and added again until the loan stands just above its limit, so a very small fall in the price of the collateral leads to a forced sale.' : ''}`,
  };
}
