import { protocolRiskPrice } from './liquidation';
import config from '../config/config.json' with { type: 'json' };
import { pledged } from './risk-outlook';
import { owedAtLender } from './fixed-term';
import type { Position } from './types';
/**
 * The health factor at the prices of the market instead of the lender's own (Manifest rules 91 and 92). A lender whose price is
 * above the market's shows a loan as safe that nobody could close without a loss. The label does not change.
 */
export interface MarketHealth { healthFactor: number }
const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n), near = (a: number, b: number) => Math.abs(a / b - 1) <= 0.005;
/** `price`: what one coin costs on the market in dollars. Null when a price is missing, or when the lender's rule is not simply value × limit ÷ debt. */
export function healthAtMarket(p: Position, price: (address: string) => number | undefined): MarketHealth | null {
  const health = p.healthFactor, held = p.assets.filter(a => pledged(a) > 0), owed = p.assets.filter(a => a.borrowed > 0);
  if (!finite(health) || !(health > 0) || !held.length || !owed.length || held.some(a => !finite(a.liquidationThreshold))) return null;
  const at = (of: (a: Position['assets'][number]) => number | null | undefined) => held.reduce((s, a) => s + pledged(a) * (of(a) ?? NaN) * a.liquidationThreshold!, 0) / owed.reduce((s, a) => s + owedAtLender(p, a.borrowed) * (of(a) ?? NaN), 0);
  const quote = p.liquidationQuote, own = quote && held.length === 1 && owed.length === 1 ? pledged(held[0]!) * quote.current * held[0]!.liquidationThreshold! / owedAtLender(p, owed[0]!.borrowed) : at(protocolRiskPrice);
  // Only where this formula gives the lender's own figure does it say something at another price.
  if (!near(own, health) && !near(at(protocolRiskPrice), health)) return null;
  const healthFactor = at(a => price(a.address)); return Number.isFinite(healthFactor) && healthFactor > 0 ? { healthFactor } : null;
}
/** How much higher than the market the lender values the collateral against the loan, as a fraction. Below zero when it is lower. */
export const marketGap = (p: Pick<Position, 'healthFactor' | 'marketHealth'>) => p.marketHealth && p.healthFactor ? p.healthFactor / p.marketHealth.healthFactor - 1 : null;
/**
 * Said where the lender values the collateral so much higher that the difference is over `prices.marketDifferencePercent`, or
 * where the loan is within its limit at only one of the two prices. A lender with a lower price is only the more careful one.
 */
export function marketHealthText(p: Pick<Position, 'healthFactor' | 'marketHealth'>): string | null {
  const gap = marketGap(p), own = p.healthFactor, there = p.marketHealth?.healthFactor;
  if (gap === null || own === null || there === undefined) return null;
  const percent = `${(Math.abs(gap) * 100).toFixed(1)}%`;
  if (own > 1 && there <= 1) return `At the market’s price this loan is over its limit already: health factor ${there.toFixed(4)}. The lender’s own price for the collateral is ${percent} higher, so nobody closes it yet.`;
  if (own <= 1 && there > 1) return `The lender can close this loan, although it is within its limit at the market’s price: health factor ${there.toFixed(4)}.`;
  return gap * 100 > config.prices.marketDifferencePercent ? `The lender’s own price for the collateral is ${percent} higher than the market’s. At the market’s price the health factor is ${there.toFixed(4)}.` : null;
}
