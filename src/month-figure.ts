import { loanRates as settings } from './app-config';
import { almostNoOwnMoney } from './monthly-interest';
import { interestBearingToken } from './wallet-interest';
import { overviewProtocols } from './risk-assessment';
import type { Asset, IntrinsicRate, Portfolio, Position, WalletToken } from './types';
/**
 * What the last 30 days paid, beside the figure at today's rates (DeFiMon Manifest rules 95 and 96). All rates come from the same
 * 30 days: the lender's own counters, and the growth of the coin itself. Balances and prices are those of now. Rewards are left out,
 * because what they paid in the past is not known here. A rate that is not known is never replaced with today's.
 */
const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);
/** The coin's own growth. A quote without `apr30d` was itself measured over 30 days. */
const ownGrowth = (rate?: IntrinsicRate) => !rate ? 0 : rate.apr30d !== undefined ? rate.apr30d : rate.apr;
/** What a supplied coin earned a year over the last 30 days, or null when that is not known. */
export function supplyMonth(a: Asset, paidBackInPart = false): number | null {
  if (a.supplied === 0) return 0;
  // Pendle's rate is one of today. An expired PT earns nothing any more.
  if (a.supplyRate?.pendlePt) return a.supplyRate.apr === 0 ? 0 : null;
  // Collateral that its lender doesn't lend out earns nothing there. The rate of a failed market already leaves out what nobody pays.
  const lender = paidBackInPart || a.supplyRate30d === undefined && a.supplyRate?.apr === 0 ? a.supplyRate?.apr ?? null : a.supplyRate30d ?? null, own = ownGrowth(a.intrinsicSupplyRate);
  return finite(lender) && finite(own) ? lender + own : null;
}
/**
 * A side in shares of a trading pool (Fluid): what one share is worth now against 30 days ago, at the growth of its coins. That holds the
 * interest, the trades and the growth of savings coins at once, for the coins that the share really stood for in those days.
 */
function sharesYear(p: Position, side: 'collateral' | 'loan'): number | null {
  const month = p.poolShares?.[side]; if (!month || month.vaultApr === null) return null;
  let then = 0, now = 0, held = 0;
  for (const coin of month.coins) {
    const asset = p.assets.find(a => a.address.toLowerCase() === coin.address.toLowerCase()), price = asset?.priceUsd;
    // A loan in a savings coin counts without the growth of that coin, as everywhere else.
    const growth = side === 'loan' ? 0 : ownGrowth(asset?.intrinsicSupplyRate); if (!asset || !finite(price) || !finite(growth)) return null;
    then += coin.then * price / (1 + growth * month.days / 365); now += coin.now * price; held += (side === 'loan' ? asset.borrowed : asset.supplied) * price;
  }
  const year = held * ((now / then - 1) * 365 / month.days + month.vaultApr) * (side === 'loan' ? -1 : 1);
  return Number.isFinite(year) ? year : null;
}
export interface Month { netUsd: number; /** Earned less paid in a year at the rates of the last 30 days. */ yearUsd: number }
/** Null when one of its rates or values is not known. */
export function positionMonth(p: Position): Month | null {
  if (!finite(p.suppliedUsd) || !finite(p.debtUsd) || !p.assets.length) return null;
  let yearUsd = 0; const shares = p.poolShares ?? {};
  for (const side of ['collateral', 'loan'] as const) if (side in shares) { const year = sharesYear(p, side); if (year === null) return null; yearUsd += year; }
  for (const a of p.assets) for (const [amount, rate] of [['collateral' in shares ? 0 : a.supplied, supplyMonth(a, !!p.covered)], ['loan' in shares ? 0 : -a.borrowed, a.borrowed === 0 ? 0 : a.borrowRate30d]] as const) {
    if (!amount) continue;
    if (!finite(rate) || !finite(a.priceUsd)) return null;
    yearUsd += amount * a.priceUsd * rate;
  }
  return Number.isFinite(yearUsd) ? { netUsd: p.suppliedUsd - p.debtUsd, yearUsd } : null;
}
export const positionMonthApr = (p: Position) => { const m = positionMonth(p); return m && m.netUsd && !almostNoOwnMoney(p) ? m.yearUsd / m.netUsd : null; };
const tokenMonth = (t: WalletToken): number | null => t.pendle?.kind === 'PT' ? t.pendle.matured ? 0 : null : t.intrinsicSupplyRate ? ownGrowth(t.intrinsicSupplyRate) : t.interestBearing || t.category === 'Savings stablecoin' ? null : 0;
export interface PortfolioMonth { apr: number | null; /** The part of net value whose rates are known, from 0 to 1. */ known: number; /** Something here is paid by a reward programme, which is not in the figure. */ rewards: boolean }
/** For the whole wallet: positions whose rates are not known are left out of both sides, and the part that is left is named. */
export function portfolioMonth(data: Pick<Portfolio, 'protocols' | 'wallets'>, netValueUsd: number | null): PortfolioMonth {
  let year = 0, out = 0, rewards = false;
  for (const p of overviewProtocols(data.protocols)) for (const position of ['ok', 'partial'].includes(p.status) ? p.positions : []) {
    const m = positionMonth(position); if (m) year += m.yearUsd; else if (finite(position.suppliedUsd) && finite(position.debtUsd)) out += position.suppliedUsd - position.debtUsd;
    rewards ||= position.assets.some(a => !!a.merklSupplyRate?.apr || !!a.merklBorrowRate?.apr);
  }
  for (const t of data.wallets?.flatMap(w => w.status === 'error' ? [] : w.tokens) ?? []) {
    if (t.excludedReason || !interestBearingToken(t) || !finite(t.valueUsd)) continue;
    const rate = tokenMonth(t); if (finite(rate)) year += t.valueUsd * rate; else out += t.valueUsd;
    rewards ||= !!t.merklSupplyRate?.apr;
  }
  const base = netValueUsd === null ? 0 : netValueUsd - out, known = netValueUsd ? base / netValueUsd : 0;
  return { apr: base > 0 && known * 100 >= settings.monthFigureKnownPercent ? year / base : null, known: Math.max(0, Math.min(1, known)), rewards };
}
