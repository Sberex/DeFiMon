import { portfolioNetwork } from './networks';
import type { Asset, NetworkId } from './types';
import type { LeftOutMarket, LendingFacts } from './lending-quality';
import { rateWith, type MarketReward, type OtherReward, type RewardSide } from './merkl-programmes';
import { healthAfterPart, loanThatFits, type MovingLoan, type SupplyRoom } from './supply-cap';
export interface ComparisonTarget { id: string; network: NetworkId; supplied: string; borrowed?: string; supplyBasket?: string[]; borrowBasket?: string[]; /** Leaves the other networks out. Only the server sets this; the API doesn't accept it. */ ownNetworkOnly?: boolean; /** Coins of a deposit that could move: the rate of a place to lend is worked out with them in it. */ deposit?: number }
export interface MarketLiquidity { amount: number; symbol: string; token: string; note: string; rawAmount?: string; decimals?: number }
/** What a place to lend pays once your deposit is in it. A deposit makes the pool emptier, which lowers its rate. */
export interface AfterDeposit {
  /** Null when the lender's rate model is not known. It is never assumed to equal today's rate. */
  apr: number | null;
  /** How much of the pool is lent out. Only for a place with one pool. */
  use?: { now: number; after: number };
  /** A vault: the deposit is divided over its markets as the vault divides its money now. */
  spread?: true;
  /** The lender sets the rate itself, so a deposit doesn't change it. */
  fixed?: true;
}
export interface MarketAlternative {
  /** The most that can be borrowed against the collateral, where it is lower than `lltv`. */
  collateralLtv?: number;
  requiredTokens?: {supplied:string[]; borrowed:string[]}; marketTokens?: {supplied:string; borrowed?:string}; targetId: string; protocol: string; network: NetworkId; market: string; route?: string; label: string;
  collateralVault?: { address: string; label: string; url: string };
  /** All that a vault holds, in the smallest unit of its coin. Read only when the largest vaults were asked for. */
  vaultAssets?: string;
  borrowApy?: number | null; liquidity?: MarketLiquidity | null;
  /** How the borrow rate rises with the loan (src/loan-rate.ts). Null when it could not be read: the rate after a loan is then unknown. */
  loanRate?: LoanRateModel | null;
  /** Room under the lender's cap for the supplied coin. Left out where there is no cap, null when it could not be read. */
  supplyRoom?: SupplyRoom | null;
  /** The part of everything lent in this pool that its own books call lost. Only read where the lender keeps such a count. */
  poolLoss?: number;
  /** What stands behind money lent there. Read by the server for isolated markets and vaults, and not sent to the page. */
  lending?: LendingFacts;
  /** The coins behind the loans of a place to lend, by name. */
  backedBy?: string[];
  /** What to know before lending there: collateral that only its issuer buys back. */
  cautions?: string[];
  /** Only for places to lend, when the search was told how much would move. */
  afterDeposit?: AfterDeposit;
  /** The average of the last 30 days before rewards: what lenders earned there, or what borrowers paid when it is a loan. Null when it is not known. */
  monthApr?: number | null;
  /** What Merkl pays here on top of `supplyApr` and off `borrowApr` (src/merkl-programmes.ts). Those two stay the lender's own rates in a search for suggestions. */
  merklSupplyApr?: number; merklBorrowApr?: number; merklPrograms?: MarketReward[];
  /** Rewards that don't count in the rate: for certain wallets only, or of a kind DeFiMon can't judge. */
  otherRewards?: OtherReward[];
  supplyApr: number; borrowApr: number | null; lltv: number | null; block: string; url: string; note: string;
}
export interface TokenDiscoveryReport {
  network: NetworkId; token: string; label?: string;
  status: 'manual' | 'found' | 'not-found' | 'unavailable' | 'conflict';
  matches: Partial<Record<NetworkId, string>>;
  sources: { provider: 'CoinGecko' | 'CoinMarketCap'; assetId: string; url: string }[];
  warnings: string[];
}
export interface MarketSearch { tokenDiscovery?: TokenDiscoveryReport[]; targetIds?: string[]; checkedAt: string; alternatives: MarketAlternative[]; /** Places to lend where the money could be lost, with the reasons. They are never suggested. */ leftOut?: LeftOutMarket[]; coverage: { protocol: string; network: NetworkId; status: 'ok' | 'partial' | 'error' | 'unsupported'; message?: string }[] }

/**
 * What a better market today means for a whole loan or deposit: it stays better, your own money makes it no better, it has too little to
 * lend, the supply cap leaves room for a part only (`capped`), or for nothing worth moving (`full`). `worse`: the loan is cheaper there,
 * but its collateral would earn so much less that the position as a whole earns less.
 */
export type LoanFit = 'whole' | 'dearer' | 'short' | 'capped' | 'full' | 'worse';
export const groupByFit = <T extends { fit: LoanFit }>(alternatives: T[]) => ({
  visible: alternatives.filter(a => a.fit === 'whole'), dearer: alternatives.filter(a => a.fit === 'dearer'), insufficient: alternatives.filter(a => a.fit === 'short'),
  capped: alternatives.filter(a => a.fit === 'capped'), full: alternatives.filter(a => a.fit === 'full'), worse: alternatives.filter(a => a.fit === 'worse'),
});
/** Coins that can be borrowed at the market snapshot. Null when that is not known, which is never taken for zero. */
export const availableToBorrow = ({ liquidity }: Pick<MarketAlternative, 'liquidity'>) => liquidity && Number.isFinite(liquidity.amount) && liquidity.amount >= 0 ? liquidity.amount : null;

import { marketSearch } from './app-config';
import type { RecommendationPosition } from './recommendations';
import { cheaperPart, fluidPool, loanCost, v4Pool, type LoanCost, type LoanRateModel } from './loan-rate';
import { supplyApr, borrowApr } from './monthly-interest';
export const comparisonId = (position: RecommendationPosition, row: number) => `${position.key}:${row}`;
export function comparisonTargets(positions: RecommendationPosition[]): ComparisonTarget[] {
  return positions.flatMap(position => position.rows.flatMap((row, index) => {
    if (!row.supplied || !/^0x[0-9a-f]{40}$/i.test(row.supplied.address) || (row.borrowed && !/^0x[0-9a-f]{40}$/i.test(row.borrowed.address))) return [];
    return [{ id: comparisonId(position, index), network: portfolioNetwork(position.chain), supplied: row.supplied.address, supplyBasket: [...new Set(position.rows.flatMap(r => r.supplied ? [r.supplied.address] : []))], borrowBasket: [...new Set(position.rows.flatMap(r => r.borrowed ? [r.borrowed.address] : []))], ...(row.borrowed ? { borrowed: row.borrowed.address } : row.supplied.supplied > 0 && Number.isFinite(row.supplied.supplied) ? { deposit: Number(row.supplied.supplied.toPrecision(6)) } : {}) } as ComparisonTarget];
  }));
}
/** The pools that lend this loan now, with their coins. Moving it inside one of them doesn't change what that pool lends. */
function heldPools(position: RecommendationPosition, borrowed: Asset): Map<string, number> {
  const network = portfolioNetwork(position.chain);
  if (position.protocolId === 'fluid') return new Map([[fluidPool(network, borrowed.address), borrowed.borrowed]]);
  return new Map((borrowed.v4Reserves ?? []).filter(r => r.borrowed > 0).map(r => [v4Pool(network, r.hub, r.assetId), r.borrowed]));
}
export interface BetterAlternative extends MarketAlternative {
  /** The rate that was compared: with the loan or the deposit in it, or today's where that rate is not known. */
  comparedApr: number; difference: number;
  /** What Merkl pays there once your own money is in it. It is already in `comparedApr`. */
  rewards: { supply: number; borrow: number };
  /** Loans: dollars a year that the whole position earns more there, from the loan and its collateral together. Null when a price or a rate is not known; only the loan's rate is compared then. */
  yearlyGainUsd: number | null;
  /** Loans: how much more the collateral earns there, as a rate. Its own growth is the same everywhere and left out. Null when not known. */
  collateralDifference: number | null;
  fit: LoanFit;
  /** Only for loans. Where a supply cap leaves room for a part, it is the cost of that part. */
  cost: LoanCost | null;
  /** Set where the supply cap leaves room for a part only: the coins of the loan (or deposit) to move, and the collateral that goes with them. */
  part?: { amount: number; collateral: number; /** Health factors of the part there, and of the loan that stays. Null when not known. */ health: { there: number | null; rest: number | null } };
  /** The part of the loan, in coins, up to which this market stays cheaper. Null when not known. */
  cheaperUpTo: number | null;
}
/** A part that is worth less than this is not worth the move. Without a price only nothing at all is too little. */
const tooSmall = (amount: number, asset: Asset) => amount <= 0 || asset.priceUsd !== null && amount * asset.priceUsd < marketSearch.minimumPartialMoveUsd;
/** The room under the cap, or undefined when no coins have to be added there: no cap, or the collateral stands in that very place already. */
function roomFor(position: RecommendationPosition, supplied: Asset, candidate: MarketAlternative): SupplyRoom | null | undefined {
  if (candidate.supplyRoom === undefined || candidate.borrowApr === null || candidate.network !== portfolioNetwork(position.chain)) return candidate.supplyRoom;
  const place = candidate.route?.split(':')[0], heldInV4 = candidate.market.toLowerCase() === position.market?.toLowerCase() && supplied.v4Reserves?.some(r => r.supplied >= supplied.supplied * (1 - 1e-6) && `${r.hub}/${r.assetId}`.toLowerCase() === place);
  return heldInV4 || candidate.collateralVault && position.receipts?.includes(candidate.collateralVault.address.toLowerCase()) ? undefined : candidate.supplyRoom;
}
const lendingRate = (row: RecommendationPosition['rows'][number]) => supplyApr(row.supplied?.supplyRate, row.supplied?.intrinsicSupplyRate, row.supplied?.merklSupplyRate);
/** What the coins earn at the lender itself, with rewards. Their own growth (staking, savings, Pendle) is the same everywhere. */
export const lenderPays = (a: Asset): number | null => {
  const own = a.supplyRate?.pendlePt ? 0 : a.supplyRate?.apr, reward = a.merklSupplyRate ? a.merklSupplyRate.apr : 0;
  return own === undefined || own === null || !Number.isFinite(own) || reward === null || !Number.isFinite(reward) ? null : own + reward;
};
/** What Merkl pays on one side of a market once `addedUsd` more is there. A reward that needs a low health factor counts only when the position would have it. */
export const rewardRate = (market: Pick<MarketAlternative, 'merklPrograms'>, side: RewardSide, addedUsd = 0, health: number | null = null) => (market.merklPrograms ?? [])
  .filter(r => r.side === side && (r.maximumHealthFactor === undefined || health !== null && health <= r.maximumHealthFactor))
  .reduce((sum, r) => sum + (r.dailyUsd === undefined || r.sharedUsd === undefined ? r.apr : rateWith({ apr: r.apr, dailyUsd: r.dailyUsd, sharedUsd: r.sharedUsd, steady: !!r.steady }, addedUsd) ?? 0), 0);
/** Places to lend with a better rate that are not suggested, because the deposit could be lost there. */
export function leftOutMarkets(position: RecommendationPosition, index: number, search: MarketSearch | null): LeftOutMarket[] {
  const row = position.rows[index], baseline = row.borrowed ? null : lendingRate(row);
  if (baseline === null) return [];
  return (search?.leftOut ?? []).filter(m => m.targetId === comparisonId(position, index) && m.market.toLowerCase() !== position.market?.toLowerCase() && m.supplyApr + (row.supplied?.intrinsicSupplyRate?.apr ?? 0) > baseline + 1e-10);
}
const usdOf = (amount: number, price: number | null) => price !== null && Number.isFinite(price) && price > 0 ? amount * price : null;
/** Orders suggestions by what they bring: dollars a year for a loan with its collateral, the rate for a deposit or where dollars are not known. */
export const betterOf = (a: BetterAlternative, b: BetterAlternative) => a.yearlyGainUsd !== null && b.yearlyGainUsd !== null ? b.yearlyGainUsd - a.yearlyGainUsd : b.difference - a.difference;
/**
 * Markets that are better today, with rewards of Merkl on both sides. A loan is judged together with its collateral, because a cheaper loan
 * can cost more in lost interest or rewards. `fit` says whether it stays better once the whole loan is taken, or the whole deposit made, there.
 */
export function betterAlternatives(position: RecommendationPosition, index: number, search: MarketSearch | null): BetterAlternative[] {
  const row = position.rows[index];
  const baseline = row.borrowed ? borrowApr(row.borrowed.borrowRate, row.borrowed.merklBorrowRate) : lendingRate(row);
  if (baseline === null || (row.supplied?.intrinsicSupplyRate && row.supplied.intrinsicSupplyRate.apr === null && !row.borrowed)) return [];
  const seen = new Set<string>(), loan = row.borrowed, held = loan ? heldPools(position, loan) : undefined;
  return (search?.alternatives ?? []).flatMap((candidate): BetterAlternative[] => {
    if (candidate.targetId !== comparisonId(position, index)) return [];
    const heldRoutes = row.supplied?.v4Reserves ? new Set(row.supplied.v4Reserves.filter(s => s.supplied > 0).flatMap(s => row.borrowed ? (row.borrowed.v4Reserves ?? []).filter(b => b.borrowed > 0).map(b => `${s.hub.toLowerCase()}/${s.assetId}:${b.hub.toLowerCase()}/${b.assetId}`) : [`${s.hub.toLowerCase()}/${s.assetId}`])) : null;
    const sameCurrentRoute = !candidate.route || !heldRoutes || heldRoutes.has(candidate.route);
    const sameMarket = position.market ? position.market.toLowerCase() === candidate.market.toLowerCase() : candidate.protocol === position.protocol && position.protocolId === 'aave-v3';
    if (sameCurrentRoute && sameMarket && candidate.network === portfolioNetwork(position.chain)) return [];
    const growth = row.supplied?.intrinsicSupplyRate?.apr ?? 0, own = row.borrowed ? candidate.borrowApr : candidate.supplyApr + growth;
    if (own === null || !Number.isFinite(own)) return [];
    const key = `${candidate.protocol}:${candidate.network}:${candidate.market.toLowerCase()}:${candidate.route ?? ''}`;
    if (seen.has(key)) return [];
    if (!loan) {
      if (!(own + rewardRate(candidate, 'supply') > baseline + 1e-10)) return [];
      seen.add(key);
      const deposit = row.supplied!, room = candidate.supplyRoom, part = room && room.free < deposit.supplied ? { amount: room.free, collateral: 0, health: { there: null, rest: null } } : undefined;
      const reward = rewardRate(candidate, 'supply', (part?.amount ?? deposit.supplied) * (deposit.priceUsd ?? 0)), after = candidate.afterDeposit?.apr ?? null, compared = (after === null ? candidate.supplyApr : after) + growth + reward;
      const fit: LoanFit = part && tooSmall(part.amount, deposit) ? 'full' : compared <= baseline + 1e-10 ? 'dearer' : part ? 'capped' : 'whole';
      return [{ ...candidate, rewards: { supply: reward, borrow: 0 }, yearlyGainUsd: null, collateralDifference: null, comparedApr: compared, difference: compared - baseline, fit, cost: null, cheaperUpTo: null, ...(part ? { part } : {}) }];
    }
    const collateral = row.supplied!, supplied = collateral.collateralSupplied ?? collateral.supplied, room = roomFor(position, collateral, candidate);
    const moving: MovingLoan = { borrowed: loan.borrowed, supplied, borrowedPrice: loan.priceUsd, suppliedPrice: collateral.priceUsd, healthFactor: position.healthFactor ?? null, debtUsd: position.debtUsd ?? null, countedNow: collateral.liquidationThreshold };
    const fits = room ? loanThatFits(moving, room, candidate.lltv, candidate.collateralLtv) : loan.borrowed;
    const limited = fits < loan.borrowed * (1 - 1e-9), available = availableToBorrow(candidate), most = Math.min(fits, available ?? Infinity);
    // Of a loan that is limited by the cap only the part that fits is taken there.
    const amount = limited ? most : loan.borrowed, cost = loanCost(candidate, amount, held);
    const part = limited ? { amount, collateral: fits > 0 ? room!.free * amount / fits : 0 } : undefined;
    const health = part && !room!.paired ? healthAfterPart(moving, part, candidate.lltv) : { there: null, rest: null };
    // With several loans in one position, each takes its share of the collateral along.
    const loanUsd = usdOf(amount, loan.priceUsd), wholeUsd = usdOf(loan.borrowed, loan.priceUsd), share = wholeUsd && position.debtUsd && position.debtUsd > wholeUsd ? wholeUsd / position.debtUsd : 1;
    const heldUsd = usdOf(part ? part.collateral : supplied * share, collateral.priceUsd), there = health.there ?? (heldUsd !== null && loanUsd && candidate.lltv !== null ? heldUsd * candidate.lltv / loanUsd : null);
    const paysNow = lenderPays(collateral), known = heldUsd !== null && loanUsd !== null && paysNow !== null;
    const rewards = { supply: rewardRate(candidate, 'supply', heldUsd ?? 0, there), borrow: rewardRate(candidate, 'borrow', loanUsd ?? 0, there) };
    const apr = own - rewardRate(candidate, 'borrow', 0, there), compared = (cost?.after ?? own) - rewards.borrow;
    const more = paysNow === null ? null : candidate.supplyApr + rewards.supply - paysNow;
    // Today's rates, for the whole loan: also where no room is left for any of it.
    const allUsd = usdOf(supplied * share, collateral.priceUsd);
    const gainToday = known && wholeUsd && allUsd !== null ? allUsd * (candidate.supplyApr + rewardRate(candidate, 'supply', 0, there) - paysNow) + wholeUsd * (baseline - apr) : null;
    const gain = known ? heldUsd * more! + loanUsd * (baseline - compared) : null;
    const cheaper = apr < baseline - 1e-10, betterToday = gainToday === null ? cheaper : gainToday > wholeUsd! * 1e-10;
    if (!betterToday && !cheaper) return [];
    seen.add(key);
    // The rate of the lender up to which the whole position still earns more.
    const limit = baseline + rewards.borrow + (known && loanUsd > 0 ? heldUsd * more! / loanUsd : 0);
    const cheaperUpTo = cost?.samePool ? Math.min(loan.borrowed, most) : cheaperPart(own, candidate.loanRate, limit, Math.min(loan.borrowed, most));
    const fit: LoanFit = !betterToday ? 'worse' : limited && tooSmall(fits, loan) ? 'full' : available !== null && available < Math.min(loan.borrowed, fits) ? 'short' : (gain === null ? compared >= baseline - 1e-10 : gain <= loanUsd! * 1e-10) ? 'dearer' : limited ? 'capped' : 'whole';
    return [{ ...candidate, supplyRoom: room, rewards, yearlyGainUsd: gain, collateralDifference: more, comparedApr: compared, difference: baseline - compared, fit, cost, cheaperUpTo, ...(part ? { part: { ...part, health } } : {}) }];
  }).sort((a, b) => {
    if (row.borrowed) {
      const byLiquidity = (availableToBorrow(b) ?? -1) - (availableToBorrow(a) ?? -1);
      if (byLiquidity !== 0) return byLiquidity;
      return a.comparedApr - b.comparedApr;
    }
    // Places whose rate with the deposit is not known stand below the ones that are known.
    return Number(b.afterDeposit?.apr != null) - Number(a.afterDeposit?.apr != null) || b.comparedApr - a.comparedApr;
  });
}
