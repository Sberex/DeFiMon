import { dateRisk, dateText } from './fixed-term';
import { alsoPegged, riskLevelBands, riskLimits, type RiskBands, type RiskGroup } from './app-config';
import config from '../config/config.json' with { type: 'json' };
import type { Asset, Position, Risk } from './types';
/**
 * What makes a risk label stricter than the usual bands of the health factor (Manifest rule 101): interest alone would close the loan
 * soon, or prices like those of the last two years often would have. It never makes a label milder. Each fact becomes a health factor
 * under which the label starts, so every place that names a label for this loan can use the same `limits`.
 */
export interface RiskOutlook {
  /** The health factors under which this loan is High risk and Watch closely: the strictest of the bands, interest and past prices. */ limits: RiskBands;
  /** Days until the health factor is 1 from interest alone, at today's rates. Null when the collateral earns as much as the loan costs. Left out when a rate is not known. */ interestDays?: number | null;
  /** The part of all past weeks, from 0 to 1, in which prices moved so far that this loan would have been closed, and how many weeks were tested, one starting on each day.
   * Left out when the prices of a coin are not known for long enough, or when every coin follows the same price. */ past?: { share: number; weeks: number; limits: RiskBands };
  /** The label from the usual bands, when these facts made it stricter. */ raisedFrom?: Risk;
}
/** One week, or how long the owner needs to react. */
export const REACT_DAYS = config.losses.limits.daysToReact;
const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);
export const pledged = (a: Asset) => a.collateral ? a.collateralSupplied ?? a.supplied : 0;
/** No price closes a loan with a limit for its debt, so only the days until interest reaches that limit count. */
const NO_BANDS: RiskBands = { highBelow: 1, watchBelow: 1 };
/** Every kind of loan that has limits of its own. The staked coins of `alsoPegged` are `pegged` too, and `pegFamily` tells them apart. */
export type LoanGroup = Exclude<RiskGroup, 'standard' | 'trading' | 'peggedCoins'>;
type Kind = Pick<Position, 'riskBands' | 'debtLimit' | 'pegFamily'>;
export const usualBands = (p: Kind): RiskBands => p.debtLimit ? NO_BANDS : riskLevelBands[p.riskBands === 'pegged' && p.pegFamily && alsoPegged.has(p.pegFamily) ? 'peggedCoins' : p.riskBands ?? 'standard'];
/** Where the labels of this loan start. */
export const limitsOf = (p: Kind & Pick<Position, 'riskOutlook'>): RiskBands => p.riskOutlook?.limits ?? usualBands(p);
/** The health factor under which the urgent Telegram message is sent: part of the way from the High risk limit to a forced sale at 1. */
export const urgentBelow = (highBelow: number) => 1 + (highBelow - 1) * (1 - config.alerts.urgentPartPercent / 100);
/** Where the labels of this loan start, in words. */
export const limitsText = (p: Kind & Pick<Position, 'riskOutlook'>) => p.debtLimit
  ? `For this loan the days count and not the health factor: Watch closely starts at ${riskLimits.watchInterestDays} days, High risk at ${REACT_DAYS} days.`
  : `For this loan, High risk starts below health factor ${limitsOf(p).highBelow.toFixed(3)} and Watch closely below ${limitsOf(p).watchBelow.toFixed(3)}. Past prices are no forecast.`;

/** How much faster the loan grows than its collateral, a year. Rewards change neither of them. Undefined when it is not known.
 * Not asked for a loan with an end date: all its interest is in the amount due from the first day on. */
export function interestGap(assets: Asset[]): number | undefined {
  let debt = 0, cost = 0, held = 0, growth = 0;
  for (const a of assets) {
    if (a.borrowed > 0) {
      if (!finite(a.priceUsd) || !finite(a.borrowRate?.apr)) return undefined;
      debt += a.borrowed * a.priceUsd; cost += a.borrowed * a.priceUsd * a.borrowRate.apr;
    }
    const coins = pledged(a);
    if (coins > 0) {
      if (!finite(a.priceUsd)) return undefined;
      // A growth that is not known counts as none, so the days are never too many.
      held += coins * a.priceUsd; growth += coins * a.priceUsd * ((a.supplyRate?.apr ?? 0) + (a.intrinsicSupplyRate?.apr ?? 0));
    }
  }
  return debt > 0 && held > 0 ? cost / debt - growth / held : undefined;
}

/** `weight`: this coin's part of the collateral (with the lender's limit) or of the debt. `prices`: by day number, or null for a coin that stays with the dollar. */
export interface PastCoin { weight: number; prices: ReadonlyMap<number, number> | null }
/** Prices of one moment a day miss the lowest ones in between, so each fall counts this much more. */
const BETWEEN_DAYS = 1 + riskLimits.betweenDaysPercent / 100;
/** For each past week, the health factor that a loan with these coins needed at its start to stay open. The largest first. */
export function neededHealth(collateral: PastCoin[], debt: PastCoin[]): number[] {
  const moving = [...collateral, ...debt].flatMap(c => c.prices ? [c.prices] : []);
  if (!moving.length) return [];
  /** What one dollar of these coins on day `from` was worth on day `day`. */
  const grown = (side: PastCoin[], from: number, day: number) => {
    let now = 0, before = 0;
    for (const { weight, prices } of side) { const then = prices?.get(from), at = prices?.get(day); before += weight; now += prices ? then && at ? weight * at / then : NaN : weight; }
    return now / before;
  };
  const needed: number[] = [];
  for (const from of moving[0]!.keys()) {
    let lowest = 1, known = 0;
    for (let day = from + 1; day <= from + REACT_DAYS; day++) {
      const ratio = grown(collateral, from, day) / grown(debt, from, day);
      if (Number.isFinite(ratio)) { known++; lowest = Math.min(lowest, ratio); }
    }
    // One missing day says little about a week, more of them say too much.
    if (known >= REACT_DAYS - 1) needed.push(1 + (1 / lowest - 1) * BETWEEN_DAYS);
  }
  return needed.sort((a, b) => b - a);
}
/** The strictest of the usual bands, interest and past prices. Null when nothing is known about either. */
export function riskOutlook(p: Kind & Pick<Position, 'assets' | 'healthFactor' | 'risk' | 'term'>, needed: number[]): RiskOutlook | null {
  const health = p.healthFactor, bands = usualBands(p), gap = p.term ? undefined : p.debtLimit ? p.debtLimit.apr ?? undefined : interestGap(p.assets), known = needed.length >= riskLimits.leastPastDays;
  if (!finite(health) || health <= 1 || gap === undefined && !known) return null;
  /** With interest alone, a loan with this health factor is closed after so many days. */
  const after = (days: number) => gap !== undefined && gap > 0 ? Math.exp(gap * days / 365) : 1;
  /** At or under this health factor, at least so many percent of the weeks would have closed the loan. */
  const often = (percent: number) => needed[Math.max(1, Math.ceil(needed.length * percent / 100)) - 1]!;
  const past = known ? { share: needed.filter(n => n >= health).length / needed.length, weeks: needed.length, limits: { highBelow: often(riskLimits.highPastWeeksPercent), watchBelow: often(riskLimits.watchPastWeeksPercent) } } : undefined;
  const limits = { highBelow: Math.max(bands.highBelow, after(REACT_DAYS), past?.limits.highBelow ?? 1), watchBelow: Math.max(bands.watchBelow, after(riskLimits.watchInterestDays), past?.limits.watchBelow ?? 1) };
  return { limits, ...(gap === undefined ? {} : { interestDays: gap > 0 ? 365 * Math.log(health) / gap : null }), ...(past ? { past } : {}) };
}
const order: Risk[] = ['lower', 'watch', 'high'];
const stricter = (a: Risk, b: Risk) => order.includes(a) && order.includes(b) ? order[Math.max(order.indexOf(a), order.indexOf(b))]! : a;
/** The label where the last day of the loan is near. The date alone can make it stricter. */
export const raisedByDate = (p: Pick<Position, 'risk' | 'term'>): Risk => { const date = dateRisk(p.term); return date === null ? p.risk : stricter(p.risk, date); };
/** The label with these limits, or the one it has when that is stricter. */
export function raisedRisk(risk: Risk, health: number, { highBelow, watchBelow }: RiskBands): Risk {
  const found: Risk = health < highBelow ? 'high' : health < watchBelow ? 'watch' : 'lower';
  return stricter(risk, found);
}

const dayCount = (days: number) => days < 1 ? 'less than a day' : days < 2 ? '1 day' : `${Math.floor(days)} days`;
const shareText = (share: number) => share === 0 ? 'None' : share < 0.001 ? 'Under 0.1%' : `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}%`;
/** Said beside the label: why it is stricter than the usual bands would make it. */
export function raisedText(p: Pick<Position, 'risk' | 'healthFactor' | 'riskOutlook' | 'term'>): string | null {
  const o = p.riskOutlook, date = p.term && dateRisk(p.term) === p.risk ? dateText(p.term) : '';
  if (!o?.raisedFrom || !finite(p.healthFactor)) return date || null;
  const high = p.risk === 'high', days = high ? REACT_DAYS : riskLimits.watchInterestDays;
  return [date, finite(o.interestDays) && o.interestDays < days ? `Interest alone closes this loan in ${dayCount(o.interestDays)} at today’s rates.` : '',
    o.past && p.healthFactor < (high ? o.past.limits.highBelow : o.past.limits.watchBelow) ? `In ${shareText(o.past.share)} of the weeks of the last two years, prices moved so far that this loan would have been closed.` : ''].filter(Boolean).join(' ');
}
/** Both facts for the details of a loan, whether or not they changed its label. */
export function outlookFacts(o?: RiskOutlook): { label: string; value: string }[] {
  if (!o) return [];
  return [
    ...(o.interestDays === undefined ? [] : [{ label: 'Interest alone closes this loan, at today’s rates', value: o.interestDays === null ? 'Never, the collateral earns as much' : o.interestDays > 730 ? 'In over 2 years' : `In ${dayCount(o.interestDays)}` }]),
    ...(o.past ? [{ label: 'Past weeks with price moves that would have closed it', value: shareText(o.past.share) }] : []),
  ];
}
