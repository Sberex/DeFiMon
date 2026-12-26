import parameters from '../../config/config.json' with { type: 'json' };
import { positionMonthApr } from '../../src/month-figure.js';
import { configuredAssetGroup, cookbookPositions, type CookbookFile } from '../../src/cookbook.js';
import { riskNames } from '../../src/components/institutional/position-rows.js';
import { almostNoOwnMoney, borrowApr, positionApr, positionMonthlyInterest, supplyApr } from '../../src/monthly-interest.js';
import { failedDeposit } from '../../src/covered-part.js';
import { daysLeft, hasEnded, termText } from '../../src/fixed-term.js';
import { debtLimitText } from '../../src/treasury-loan.js';
import { poolLossText } from '../../src/pool-loss.js';
import { networkNames, portfolioNetwork } from '../../src/networks.js';
import { marketHealthText } from '../../src/market-health.js';
import { tradingTotal } from '../../src/pool-trading.js';
import { limitsOf, raisedText } from '../../src/risk-outlook.js';
import { roomOf } from '../../src/simple-view.js';
import type { Asset, NetworkId, Position } from '../../src/types.js';
import { ctokenProtocols } from '../deployments/ctoken-lenders.js';
import { networks } from '../networks.js';
import { applyPeggedRisk } from '../risk.js';

/** Eight digits hold any price or amount here and keep a list of 30 positions short. Unknown stays null. */
export const short = (n: number | null | undefined) => typeof n === 'number' && Number.isFinite(n) ? Number(n.toPrecision(8)) : null;
/** A rate below a millionth of a percent is shown as 0. */
export const percent = (share: number | null) => short(share === null ? null : Number((share * 100).toFixed(6)) + 0);
const worth = (amount: number, price: number | null) => short(price === null ? null : amount * price);

export function positionDetails(pos: Position) {
  const applicable = Number.isFinite(pos.healthFactor) && pos.risk !== 'no-debt' && pos.risk !== 'unknown';
  const riskBands = applicable && !pos.debtLimit ? pos.riskBands ?? 'standard' : null;
  const monthly = positionMonthlyInterest(pos), net = pos.suppliedUsd === null || pos.debtUsd === null ? null : pos.suppliedUsd - pos.debtUsd;
  const identity = (asset: Asset) => ({ symbol: asset.symbol.slice(0, 48), address: asset.address });
  return {
    netValueUsd: short(net), aprPercent: percent(positionApr(pos, monthly.nplUsd)), ...(almostNoOwnMoney(pos) ? { aprNote: 'Almost no own money is in this position, so a yearly rate says nothing.' } : {}),
    // The same balances at the average rates of the last 30 days, before rewards. Null when a rate is not known.
    apr30DayPercent: percent(positionMonthApr(pos)),
    monthlyEarnedUsd: short(monthly.earnedUsd), monthlyPaidUsd: short(monthly.paidUsd), monthlyNplUsd: short(monthly.nplUsd),
    healthFactor: pos.healthFactor, risk: pos.risk, riskLabel: riskNames[pos.risk],
    riskBands, pegFamily: riskBands === 'pegged' ? pos.pegFamily ?? null : null,
    riskThresholds: riskBands ? { liquidatableAtOrBelow: 1, highBelow: short(limitsOf(pos).highBelow), watchBelow: short(limitsOf(pos).watchBelow) } : null,
    // At the market's price instead of the lender's own. The label goes by the lender's.
    ...(pos.marketHealth ? { healthFactorAtMarketPrice: short(pos.marketHealth.healthFactor), ...(marketHealthText(pos) ? { marketPriceNote: marketHealthText(pos) } : {}) } : {}),
    ...tradingFields(pos), ...termFields(pos), ...(pos.debtLimit ? { closedByDebtLimit: { limit: short(pos.debtLimit.coins), owed: short(pos.debtLimit.owed), coin: pos.debtLimit.symbol, note: debtLimitText(pos) } } : {}),
    // Interest and past prices can make the label stricter than the usual bands, never milder.
    ...(raisedText(pos) ? { whyRiskLabelIsStricter: raisedText(pos) } : {}),
    ...(pos.riskOutlook?.interestDays != null ? { interestAloneClosesInDays: Math.floor(pos.riskOutlook.interestDays) } : {}),
    ...(pos.riskOutlook?.past ? { pastWeeksThatWouldHaveClosedItPercent: percent(pos.riskOutlook.past.share) } : {}),
    fallToLiquidationPercent: applicable ? percent(roomOf({ healthFactor: pos.healthFactor, debt: pos.debtUsd ?? 0, debtLimit: pos.debtLimit })) : null,
    // The lender's own ratio. Its price source can differ from the USD prices below, so this one decides.
    ...(pos.liquidationQuote ? { liquidationRatio: { current: short(pos.liquidationQuote.current), liquidatesAt: short(pos.liquidationQuote.threshold), unit: pos.liquidationQuote.unit.slice(0, 100) } } : {}),
    // Only what the borrowers can pay back is in the figures above. The claim on paper is not net value, and its interest is not income.
    ...(failedDeposit(pos) ? { depositNotPaidBackInFull: { coinsOwedOnPaper: short(pos.covered!.claim), coin: pos.covered!.symbol.slice(0, 48), partPaidBackPercent: percent(pos.covered!.part) } } : {}),
    suppliedAssets: pos.assets.filter(a => a.supplied > 0).map(a => ({
      ...identity(a), collateral: a.collateral, valueUsd: worth(a.supplied, a.priceUsd),
      supplyAprPercent: percent(supplyApr(a.supplyRate, a.intrinsicSupplyRate, a.merklSupplyRate)), ...ofWhichRewards(a.merklSupplyRate), ...(poolLossText(a) ? { poolLossPercent: percent(a.poolLoss ?? null), poolLossNote: poolLossText(a) } : {}),
      priceUsd: short(a.priceUsd), liquidationPriceUsd: short(a.liquidationPriceUsd),
    })),
    borrowedAssets: pos.assets.filter(a => a.borrowed > 0).map(a => ({
      ...identity(a), valueUsd: worth(a.borrowed, a.priceUsd),
      borrowAprPercent: percent(borrowApr(a.borrowRate, a.merklBorrowRate)), ...ofWhichRewards(a.merklBorrowRate), ...(a.borrowRate30d === undefined ? {} : { borrowApr30DayAveragePercent: percent(a.borrowRate30d) }), priceUsd: short(a.priceUsd),
    })),
  };
}

/** A loan or a claim with an end date. The dollar figures above are today's value of the amount due. */
function termFields({ term }: Position) {
  return term ? { fixedTerm: { kind: term.kind, coinsDue: short(term.due), coin: term.symbol.slice(0, 48), endsOn: new Date(term.endsAt * 1000).toISOString().slice(0, 10), daysLeft: Math.floor(daysLeft(term)), ended: hasEnded(term), note: termText({ term }) } } : {};
}
/** Fluid loans in shares of a trading pool. What the trades brought is not in the figures at today's rates. */
function tradingFields(pos: Position) {
  const income = tradingTotal(pos); if (!income) return {};
  return { poolTradingIncome: income === 'unknown' ? null : { monthlyUsd: short(income.monthlyUsd), measuredOverDays: Math.round(income.days) } };
}
/** The part of a rate that Merkl pays, and when the first of these programmes ends. */
export const ofWhichRewards = (rate: Asset['merklSupplyRate']) => { const ends = rate?.components.flatMap(c => c.endsAt ? [c.endsAt] : []).sort()[0]; return rate?.apr ? { ofWhichRewards: { aprPercent: percent(rate.apr), firstEndsAt: ends ?? null } } : {}; };

type Entry = ReturnType<typeof cookbookPositions>[number];
export const riskFilters = ['lower', 'watch', 'high'] as const;
export interface BestPositionsQuery {
  minimumAprPercent?: number; limit?: number; network?: NetworkId; coin?: string; risk?: (typeof riskFilters)[number][];
}

const active = (entry: Entry) => entry.position.assets.filter(a => a.supplied > 0 || a.borrowed > 0);

/** When the first Pendle token of a position matures. Older saved positions hold the date only with the PT rate, in seconds. */
function expiryOf(entry: Entry): number | null {
  const dates = active(entry).map(a => a.pendleReference?.expiry ? Date.parse(a.pendleReference.expiry) : (a.supplyRate?.pendlePt?.expiry ?? NaN) * 1000).filter(Number.isFinite);
  return dates.length ? Math.min(...dates) : null;
}

/** One account of these protocols holds many coins, so a market there is the account's market with its coins. */
const sharedMarkets = new Set(['aave-v3', 'aave-v4', 'spark', 'hyperlend', 'euler', 'compound', ...ctokenProtocols]);
function marketKey(entry: Entry): string {
  const coins = (side: 'supplied' | 'borrowed') => entry.position.assets.filter(a => a[side] > 0).map(a => a.address.toLowerCase()).sort();
  return JSON.stringify([entry.chain, entry.protocolId, (entry.position.marketAddress ?? entry.position.id).toLowerCase(), ...(sharedMarkets.has(entry.protocolId) ? [coins('supplied'), coins('borrowed')] : [])]);
}

const NATIVE = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
/** What a person may call this coin: its symbol, its name in config/token-matches.json, a part of its Pendle name (PT-sUSDe-…), and ETH for WETH. */
function coinNames(asset: Asset, chain: Entry['chain']): (string | undefined)[] {
  const { nativeSymbol, wrappedNative } = networks[portfolioNetwork(chain)], contract = asset.address.toLowerCase();
  return [asset.symbol, ...asset.symbol.split('-'), configuredAssetGroup(chain, asset.address), asset.pendleReference?.underlyingAsset?.symbol,
    ...([NATIVE, wrappedNative.toLowerCase()].includes(contract) ? [nativeSymbol, `W${nativeSymbol}`] : [])];
}
function hasCoin(entry: Entry, coin: string): boolean {
  const wanted = coin.trim().toLowerCase(), contract = /^0x[\da-f]{40}$/.test(wanted);
  return active(entry).some(a => contract ? a.address.toLowerCase() === wanted : coinNames(a, entry.chain).some(name => name?.toLowerCase() === wanted));
}

/** The label without the part that points at one person's position. */
const marketName = (label: string) => label.replace(/ · (?:NFT \d+|account 0x\S+)$/, '').slice(0, 100);

/** Smaller positions are not shown: a few cents of leftovers can show any APR. */
const MINIMUM_USD = parameters.plugins.minimumPositionUsd;

/** Saved positions of at least $100 as one row per market: the best one that fits the filters, without markets whose Pendle token has matured. */
export function bestPositions(file: CookbookFile, { minimumAprPercent = 0, limit = 10, network, coin, risk }: BestPositionsQuery, now = Date.now()) {
  const markets = new Map<string, { best: Entry; details: ReturnType<typeof positionDetails>; saved: number }>(), expired = new Set<string>();
  // Highest APR first, so the first position of a market is its best.
  for (const entry of cookbookPositions(file, now)) {
    if (entry.netValueUsd < MINIMUM_USD || entry.apr * 100 < minimumAprPercent || network && entry.chain !== networkNames[network] || coin && !hasCoin(entry, coin)) continue;
    // Older snapshots predate the peg-family field.
    const details = positionDetails(entry.position.pegFamily ? entry.position : applyPeggedRisk(entry.position, portfolioNetwork(entry.chain)));
    if (risk && !risk.some(r => r === details.risk)) continue;
    const key = marketKey(entry), expiry = expiryOf(entry), market = markets.get(key);
    if (expiry !== null && expiry <= now) expired.add(key);
    else if (!market) markets.set(key, { best: entry, details, saved: 1 });
    else market.saved++;
  }
  return {
    asOf: file.updatedAt, matches: markets.size, expiredMarketsLeftOut: expired.size,
    positions: [...markets.values()].slice(0, limit).map(({ best, details, saved }) => {
      const expiry = expiryOf(best);
      return {
        network: best.chain, protocol: best.protocolName, market: marketName(best.position.label),
        ...details, aprPercent: best.apr * 100, savedPositions: saved,
        ...(expiry === null ? {} : { expiresAt: new Date(expiry).toISOString() }),
        ...(best.ended ? { rewardsEndedAt: best.ended.endedAt, aprPercentAtSnapshot: best.ended.savedApr * 100 } : {}),
        asOf: best.snapshotAt, verification: best.verification,
      };
    }),
  };
}
