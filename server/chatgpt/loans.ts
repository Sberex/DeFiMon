import parameters from '../../config/config.json' with { type: 'json' };
import { riskLevelBands } from '../../src/app-config.js';
import { riskNames } from '../../src/components/institutional/position-rows.js';
import { loanWarnings } from '../../src/loan-rate.js';
import { pieces } from '../../src/losses.js';
import { availableToBorrow, betterAlternatives, comparisonId, comparisonTargets, rewardRate, type BetterAlternative, type ComparisonTarget, type MarketSearch } from '../../src/market-comparison.js';
import { borrowApr } from '../../src/monthly-interest.js';
import { networkNames, portfolioNetwork } from '../../src/networks.js';
import { STEPS, amountAtLowerRisk, planStep, poolAnswer, safeHealth, stepAnswer, stepNote, steppable, usualFall, type StepKind, type StepResult } from '../../src/planned-step.js';
import { recommendationPositions, type RecommendationPosition } from '../../src/recommendations.js';
import { missing } from '../../src/simple-view.js';
import type { Asset, ChainName, Portfolio, Position } from '../../src/types.js';
import { riskLevel } from '../risk.js';
import { Told } from './answers.js';
import { percent, short } from './positions.js';
/** The loans of one wallet for the plugins: what they cost elsewhere (page Recommendations), and what a step would do to them ("Try a step before you take it"). */

/** How an assistant names one loan between questions. The same as on the page (`Piece.id`). */
export const loanId = (chain: string, position: Pick<Position, 'id'>) => `${chain}:${position.id}`;
const owes = (p: Position) => (p.debtUsd ?? 0) > 0 || p.assets.some(a => a.borrowed > 0);

export interface LoanReading { portfolio: Portfolio; warning: string | null; /** Something failed, so it is worth reading again soon. */ failed: boolean }
/** Only what the questions about loans need, so a kept reading stays small. */
export function loansOf(portfolio: Portfolio): LoanReading {
  const failed = (portfolio.networks ?? []).filter(n => n.status !== 'ok').map(n => n.chain);
  // Protocols of an unread network are named once, with their network.
  const rest = missing({ ...portfolio, protocols: portfolio.protocols.filter(p => !failed.includes(p.chain as ChainName)) });
  const gaps = [failed.length ? `${failed.join(', ')} could not be read.` : null, rest].filter(Boolean).join(' ');
  return {
    portfolio: { address: portfolio.address, chain: portfolio.chain, blockNumber: portfolio.blockNumber, updatedAt: portfolio.updatedAt, protocols: portfolio.protocols.map(p => ({ ...p, positions: p.positions.filter(owes) })) },
    warning: gaps ? `${gaps} Loans can be missing or incomplete here. Say this first.` : null,
    failed: failed.length > 0 || portfolio.protocols.some(p => p.status === 'error'),
  };
}
const usd = (a: Asset, side: 'supplied' | 'borrowed') => a.priceUsd === null ? null : a[side] * a.priceUsd;
const bySize = (side: 'supplied' | 'borrowed') => (a: Asset, b: Asset) => (usd(b, side) ?? 0) - (usd(a, side) ?? 0);
const symbol = (a: Asset) => a.symbol.slice(0, 48);

interface Pair { id: string; chain: ChainName; protocol: string; position: Position; place: RecommendationPosition; row: number; collateral: Asset; loan: Asset; others: string[] }
/** One row for every borrowed coin. A loan with several collateral coins is compared by its largest one. */
function loanPairs({ portfolio }: LoanReading): Pair[] {
  const places = new Map(recommendationPositions(portfolio.protocols, networkNames[portfolioNetwork(portfolio.chain)]).map(p => [p.key, p]));
  return portfolio.protocols.flatMap(protocol => protocol.positions.flatMap(position => {
    const chain = protocol.chain ?? networkNames[portfolioNetwork(portfolio.chain)], place = places.get(`${protocol.id}:${chain}:${position.id}`);
    if (!place) return [];
    const supplied = position.assets.filter(a => a.supplied > 0).sort(bySize('supplied')), collateral = supplied.find(a => a.collateral) ?? supplied[0];
    if (!collateral) return [];
    return position.assets.filter(a => a.borrowed > 0).map(loan => ({ id: loanId(chain, position), chain, protocol: protocol.name, position, place, collateral, loan, others: supplied.filter(a => a !== collateral).map(symbol),
      row: place.rows.findIndex(r => r.supplied === collateral && r.borrowed === loan) }));
  })).filter(p => p.row >= 0).sort((a, b) => bySize('borrowed')(a.loan, b.loan));
}

export interface RateQuery { loan?: string; anyNetwork?: boolean }
/** Each pair takes the live server about 10 to 25 seconds on all networks, so a wallet with many loans is compared in parts. */
const MOST_LOANS = parameters.plugins.mostLoans, MOST_ALTERNATIVES = parameters.plugins.mostAlternatives, MOST_NAMED = parameters.plugins.mostLendersNamed;
const noLoan = 'DeFiMon found no loan with this loan id in the wallet. Leave it out to see all loans with their ids.';

/** The part of the two rates that Merkl pays, and when the first of these rewards ends. */
const rewardsOf = (c: BetterAlternative) => c.rewards.supply || c.rewards.borrow ? { ofWhichRewards: { onCollateralAprPercent: percent(c.rewards.supply), offBorrowAprPercent: percent(c.rewards.borrow), firstEndsAt: c.merklPrograms?.map(r => r.endAt).sort()[0] ?? null } } : {};
function compared(pair: Pair, search: MarketSearch) {
  const { position, loan, collateral } = pair, debtUsd = usd(loan, 'borrowed'), hf = position.healthFactor, pledged = usd(collateral, 'supplied');
  // Only a loan of one coin against one coin can be moved as a whole, so only there the new health factor and the collateral's interest are known.
  const whole = position.assets.filter(a => a.supplied > 0).length === 1 && position.assets.filter(a => a.borrowed > 0).length === 1;
  let worse = 0, tooLarge = 0, tooLittle = 0, dearer = 0, noRoom = 0;
  const found = betterAlternatives(pair.place, pair.row, search).flatMap(c => {
    if (c.fit === 'full') { noRoom++; return []; }
    // A cheaper loan whose collateral would earn so much less that the whole position loses.
    if (c.fit === 'worse') { worse++; return []; }
    // Of a loan that is limited by a supply cap only this part moves, with the collateral that still fits.
    const part = c.fit === 'capped' ? c.part! : null;
    // The largest collateral has to carry the loan alone where the others are not known to be accepted.
    const share = pledged && debtUsd !== null ? debtUsd / pledged : null, alone = share && c.lltv !== null ? c.lltv / share : null;
    const health = part ? part.health.there : whole && hf !== null && collateral.liquidationThreshold && c.lltv !== null ? hf * c.lltv / collateral.liquidationThreshold : null;
    if ((health ?? (part ? null : alone) ?? Infinity) <= 1 || (part?.health.rest ?? Infinity) <= 1 || !part && share !== null && c.collateralLtv !== undefined && share > c.collateralLtv) { tooLarge++; return []; }
    // Cheaper today, but not once the whole loan is taken there.
    if (c.fit === 'dearer') { dearer++; return []; }
    // The rate with the whole loan in it: not known where only a part can move, or where the lender's rate model could not be read.
    const after = c.fit === 'short' || c.cost?.after == null ? null : c.cost.after - c.rewards.borrow;
    const gain = after === null ? null : c.yearlyGainUsd;
    if (gain !== null && gain <= 0) { worse++; return []; }
    const available = availableToBorrow(c);
    if (!part && available !== null && available < loan.borrowed) { tooLittle++; if (available < loan.borrowed / 10) return []; }
    return [{ c, after, health, gain, available, over: loanWarnings(c.cost), part, covers: part ? false : available === null ? null : available >= loan.borrowed }];
  }).sort((a, b) => Number(b.covers === true) - Number(a.covers === true) || Number(a.covers === false) - Number(b.covers === false) || Number(b.after !== null) - Number(a.after !== null) || Number(!!a.over.length) - Number(!!b.over.length) || (b.gain ?? 0) - (a.gain ?? 0) || a.c.comparedApr - b.c.comparedApr);
  return {
    alternatives: found.slice(0, MOST_ALTERNATIVES).map(({ c, after, health, gain, available, over, covers, part }) => ({
      network: networkNames[c.network], sameNetwork: networkNames[c.network] === pair.chain, protocol: c.protocol, market: c.label.slice(0, 100), link: c.url,
      borrowAprPercent: percent(after), borrowAprBeforeLoanPercent: percent(c.borrowApr === null ? null : c.borrowApr - rewardRate(c, 'borrow')), ...(after !== null && c.cost?.later != null ? { borrowAprLater: { days: c.cost.days, percent: percent(c.cost.later - c.rewards.borrow) } } : {}),
      ...(over.length && (part || covers !== false) ? { overLimits: over } : {}), cheaperByPercentagePoints: after === null ? null : percent(c.difference), ...(covers === false ? { cheaperForUpToUsd: c.cheaperUpTo === null || loan.priceUsd === null ? null : short((part?.amount ?? c.cheaperUpTo) * loan.priceUsd) } : {}), ...(part ? { limitedBySupplyCap: true, collateralToMove: { coin: symbol(collateral), amount: Number(part.collateral.toPrecision(6)) }, healthFactorOfTheRest: short(part.health.rest) } : c.supplyRoom === null ? { supplyCapNotKnown: true } : {}), collateralEarnsThereAprPercent: percent(c.supplyApr + c.rewards.supply), ...rewardsOf(c),
      gainPerYearUsd: short(gain), availableToBorrowUsd: available === null || loan.priceUsd === null ? null : short(available * loan.priceUsd), enoughToBorrowForWholeLoan: covers,
      liquidationLimitPercent: percent(c.lltv), ...(health === null ? {} : { healthFactorThere: short(health), riskLabelThere: riskNames[riskLevel(1, health, riskLevelBands[position.riskBands ?? 'standard'])] }),
    })),
    moreAlternatives: Math.max(0, found.length - MOST_ALTERNATIVES),
    leftOut: { cheaperOnlyBeforeTheLoan: dearer, cheaperLoanButWorseOverall: worse, loanTooLargeForItsLimit: tooLarge, tooLittleToBorrowForTheWholeLoan: tooLittle, noRoomUnderTheSupplyCap: noRoom },
  };
}

export async function betterRates(reading: LoanReading, { loan, anyNetwork }: RateQuery, search: (targets: ComparisonTarget[]) => Promise<MarketSearch>) {
  const all = loanPairs(reading), wanted = loan ? all.filter(p => p.id === loan) : all;
  if (loan && !wanted.length) throw new Told(noLoan);
  const readable = (p: Pair) => borrowApr(p.loan.borrowRate, p.loan.merklBorrowRate) !== null, asked = wanted.slice(0, MOST_LOANS), wide = anyNetwork ?? asked.length === 1;
  const ids = new Set(asked.filter(readable).map(p => comparisonId(p.place, p.row)));
  const targets = comparisonTargets([...new Set(asked.map(p => p.place))]).filter(t => ids.has(t.id)).map(t => wide ? t : { ...t, ownNetworkOnly: true });
  const result = targets.length ? await search(targets) : null, searched = new Set(targets.map(t => t.id));
  const gaps = [...new Set((result?.coverage ?? []).filter(c => c.status === 'error' || c.status === 'partial').map(c => `${c.protocol} · ${networkNames[c.network]}`))];
  return {
    address: reading.portfolio.address, walletReadAt: reading.portfolio.updatedAt, ratesCheckedAt: result?.checkedAt ?? null,
    ...(reading.warning ? { warning: reading.warning } : {}),
    loansFound: all.length, loansThatCantBeCompared: reading.portfolio.protocols.reduce((n, p) => n + p.positions.length, 0) - new Set(all.map(p => p.position)).size, networksCompared: wide ? 'all networks DeFiMon reads' : 'only the network of each loan',
    loans: asked.map(p => {
      const now = borrowApr(p.loan.borrowRate, p.loan.merklBorrowRate), debt = usd(p.loan, 'borrowed'), checked = searched.has(comparisonId(p.place, p.row));
      const found = result && checked ? compared(p, result) : null;
      return {
        loanId: p.id, network: p.chain, protocol: p.protocol, market: p.position.label.slice(0, 100), borrowedCoin: symbol(p.loan), borrowedUsd: short(debt), collateralCoin: symbol(p.collateral), ...(p.others.length ? { alsoSupplied: p.others.slice(0, 5) } : {}),
        borrowAprPercent: percent(now), borrowApr30DayAveragePercent: percent(p.loan.borrowRate30d ?? null), paidPerYearUsd: short(now === null || debt === null ? null : now * debt), healthFactor: p.position.healthFactor, riskLabel: riskNames[p.position.risk],
        ...(p.others.length ? { comparedByLargestCollateralOnly: true } : {}),
        result: now === null ? 'not compared: the rate of this loan could not be read' : !found ? 'not compared: the coins of this loan could not be matched' : found.alternatives.length ? 'better rates found' : 'no better rate found',
        ...(found ?? {}),
      };
    }),
    loansNotCompared: wanted.slice(MOST_LOANS, MOST_LOANS + 20).map(p => ({ loanId: p.id, network: p.chain, protocol: p.protocol, borrowedCoin: symbol(p.loan), borrowedUsd: short(usd(p.loan, 'borrowed')) })),
    notFullySearched: gaps.slice(0, MOST_NAMED), moreNotFullySearched: Math.max(0, gaps.length - MOST_NAMED),
    note: 'borrowApr30DayAveragePercent is what the market of the loan charged over the last 30 days, before rewards: one moment’s rate is not a forecast. borrowAprPercent of an alternative is its rate with the whole loan taken there, because a loan raises the rate of its market. borrowAprBeforeLoanPercent is its rate now. Where borrowAprPercent is null, the rate with the loan is not known: say so and never give the rate now as the cost. borrowAprLater is where a moving rate goes if nothing else changes. overLimits names the limits for one lending pool that the loan would cross there: say them, and never call such a market the best. Where limitedBySupplyCap is true, the lender accepts only a little more of the collateral coin: only cheaperForUpToUsd of the loan can move, together with collateralToMove, and borrowAprPercent, gainPerYearUsd and healthFactorThere are for that part; healthFactorOfTheRest is for the loan that stays where it is now. noRoomUnderTheSupplyCap counts cheaper markets that accept no more of it. Where supplyCapNotKnown is true, say that the room for the collateral was not checked. Moving a loan costs network fees, sometimes a swap, and a bridge to another network. None of that is in gainPerYearUsd. Merkl rewards of the new market are counted on the loan and on the collateral (ofWhichRewards): name them and their end date, because they can stop. gainPerYearUsd counts the loan and its collateral together. cheaperLoanButWorseOverall counts markets with a cheaper loan where the collateral would earn so much less that the position loses. Where comparedByLargestCollateralOnly is true, the other coins of the loan may not be accepted there, so say that the whole loan may not fit, and gainPerYearUsd counts the loan with the largest coin only. Rates change all the time.',
  };
}

export interface StepQuery { step: StepKind; amountUsd: number; loan?: string; fallPercent?: number }
export const stepKinds = Object.keys(STEPS) as [StepKind, ...StepKind[]];
const outcome = (r: StepResult) => ({
  healthFactor: r.healthFactor, riskLabel: riskNames[r.risk], fallThatStartsForcedSalePercent: percent(r.saleAt), lossIfPricesFallUsd: short(r.loss), forcedSale: r.forcedSale, ofWhichForcedSaleCostsUsd: short(r.saleLoss),
  repayThenToBeBackAtLowerRiskUsd: short(r.repay), loanRatePercent: percent(r.rate), earnsOrCostsAYearUsd: short(r.yearly),
  daysToForcedSaleIfPoolStaysFull: !r.daysKnown ? 'not known' : r.days === null ? 'never' : Math.floor(r.days),
});
export function tryStep(reading: LoanReading, { step, amountUsd, loan, fallPercent }: StepQuery) {
  const all = pieces(reading.portfolio).filter(p => p.kind === 'loan').sort((a, b) => b.debt - a.debt), loans = all.filter(steppable), piece = loan ? loans.find(p => p.id === loan) : loans[0];
  const name = (p: (typeof all)[number]) => ({ loanId: p.id, network: p.chain, protocol: p.protocol, market: p.label.slice(0, 100), borrowedUsd: short(p.debt), collateralUsd: short(p.owned), healthFactor: p.healthFactor });
  if (!piece) throw new Told(loan ? all.some(p => p.id === loan) ? 'DeFiMon can’t test a step on this loan, because its distance to a forced sale is not known.' : noLoan
    : `DeFiMon found no loan in this wallet that it can test.${reading.warning ? ` ${reading.warning}` : ''}`);
  const fall = fallPercent === undefined ? usualFall(piece) : fallPercent / 100, plan = planStep(piece, step, amountUsd, fall, undefined, all), cost = poolAnswer(plan, amountUsd), wanted = safeHealth(piece), text = stepAnswer(plan, fall), room = amountAtLowerRisk(piece, step), more = loans.filter(p => p !== piece);
  return {
    address: reading.portfolio.address, walletReadAt: reading.portfolio.updatedAt, ...(reading.warning ? { warning: reading.warning } : {}),
    loan: name(piece), ...(loan ? {} : { chosen: more.length ? 'The largest loan. Ask which one the user means, or test another by its loanId.' : 'The only loan that can be tested.' }),
    step: STEPS[step].name, amountUsd, testedFallPercent: percent(fall),
    ...(plan.refused ? { possible: false, whyNot: plan.refused, ifYouDont: outcome(plan.without) } : { possible: true, summary: [text.headline, text.difference, cost.cost].filter(Boolean).join(' '), ...(cost.warnings.length ? { overLimits: cost.warnings } : {}), ifYouDont: outcome(plan.without), ifYouDo: outcome(plan.with) }),
    lowerRisk: { startsAtHealthFactor: wanted, [step === 'repay' || step === 'add' ? 'leastAmountToReachItUsd' : 'mostAmountToStayThereUsd']: short(room) },
    ...(more.length ? { otherLoans: more.slice(0, 10).map(name) } : {}), loansThatCantBeTested: all.length - loans.length,
    note: `${stepNote} daysToForcedSaleIfPoolStaysFull: every coin of the loan’s pool is lent out from today on, the rate follows the pool’s own rule, and nobody reacts. Name overLimits to the user when it is there. A lender may refuse a new loan before its liquidation limit. Nothing was sent or changed.`,
  };
}
