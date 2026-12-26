import type { MarketAlternative } from './market-comparison';
import { lendingLimits as limits } from './app-config';
import { poolLossDanger } from './pool-loss';
/**
 * Is a place to lend safe enough to suggest (DeFiMon Manifest rules 48 to 53)? Everyone who lends in a market shares its bad
 * loans, and whoever comes last can be the one who pays for them: new money lets the earlier lenders leave.
 */
/** One coin that stands behind the loans. */
export interface BackingCoin {
  token: string; symbol: string;
  /** What the lender counts one coin as, in coins of the loan. Null when its price source gives no price. */
  price: number | null;
  /** The part of that value at which the lender sells the coin (LLTV). A sale that brings less leaves a loss. */
  limit: number;
  /** Coins lent out against it. */
  loans: number;
  /** The market is on the lender's own list, so the lender has checked the coin and its price source. Such a coin may be one that only its issuer buys back. */
  listed?: boolean;
}
/** What was read of one isolated market or one vault. Amounts are in coins of the loan. */
export interface LendingFacts {
  lent: number; free: number;
  /** The part of the loans that is larger than everything that can stand behind them. */
  uncovered: number;
  /** Only for a vault: the part of its money in markets that would be left out themselves. */
  broken: number;
  /** The coins whose sale is tested. For a vault, those of its large markets. */
  backing: BackingCoin[];
}
/** `issuer`: the issuer buys the coin back after `days`, and what it pays in can be sold. */
export interface SaleTest { state: 'sells' | 'issuer' | 'thin' | 'none' | 'unknown'; symbol: string; days?: number; /** What a sale brings, as a part of the value the lender counts. */ share?: number; limit?: number }
export interface LeftOutMarket extends Pick<MarketAlternative, 'targetId' | 'protocol' | 'network' | 'market' | 'route' | 'label' | 'supplyApr'> { reasons: string[] }

const percent = (part: number) => `${(part * 100).toFixed(part < 0.1 ? 1 : 0)}%`;
const dollars = (usd: number) => `$${Math.floor(usd).toLocaleString('en-US')}`;
type Row = Pick<MarketAlternative, 'supplyApr' | 'borrowApr' | 'lending' | 'liquidity' | 'poolLoss'>;

/** What can be said without a price in dollars: the rate, a full market, loans without cover, a vault with such markets. */
export function clearDangers({ supplyApr, borrowApr, lending: facts, liquidity, poolLoss }: Row): string[] {
  const found: string[] = [];
  if (supplyApr * 100 > limits.highestSupplyAprPercent) found.push(`It shows ${percent(supplyApr)} a year. Rates above ${limits.highestSupplyAprPercent}% appear where a market stays full because loans are not paid back, so the interest exists only on paper.`);
  if (borrowApr !== null) return found;
  const lost = poolLossDanger(poolLoss, limits.uncoveredPercent); if (lost) found.push(lost);
  if (!facts) return liquidity?.amount === 0 ? [...found, 'Nothing can be withdrawn right now.'] : found;
  if (facts.lent > 0 && facts.free < facts.lent * limits.fullBelowPercent / 100) found.push('Every coin is lent out, so nobody can withdraw. Your deposit would let earlier lenders leave.');
  if (facts.backing.some(b => b.price === null)) found.push('The lender has no price for the collateral.');
  if (facts.uncovered * 100 > limits.uncoveredPercent) found.push('The loans are larger than everything pledged for them.');
  if (facts.broken * 100 > limits.brokenVaultPercent) found.push(`${percent(facts.broken)} of the vault is lent in markets that would be left out themselves.`);
  return found;
}
/** Too small to matter to anyone, or too little to get out again. An unknown size is said, never passed. */
export function sizeDangers({ lending: facts, liquidity }: Pick<Row, 'lending' | 'liquidity'>, price: number | null): string[] {
  const free = facts ? facts.free : liquidity?.amount;
  if (free === undefined) return [];
  if (price === null) return facts ? ['Its size in dollars is not known.'] : [];
  if (facts && facts.lent * price < limits.minimumLentUsd) return [`Only ${dollars(facts.lent * price)} is lent there.`];
  return free * price < limits.minimumFreeUsd ? [`Only ${dollars(free * price)} can be withdrawn right now.`] : [];
}
export function saleDanger({ state, symbol, share, limit }: SaleTest): string | null {
  if (state === 'sells' || state === 'issuer') return null;
  if (state === 'none') return `No exchange was found that buys ${symbol}, the coin behind the loans.`;
  if (state === 'unknown') return `Whether ${symbol}, the coin behind the loans, can be sold could not be checked now.`;
  return `Selling ${symbol}, the coin behind the loans, brings ${percent(share ?? 0)} of the value the lender counts. Below ${percent(limit ?? 1)} lenders lose money.`;
}
/** What is said beside a suggestion whose collateral no exchange buys for enough. It is suggested because the issuer buys the coin back (owner's decision, 24 December 2026). */
export function saleCaution({ state, symbol, days }: SaleTest): string | null {
  if (state === 'sells') return null;
  if (state === 'issuer') return `${symbol} is bought back by its issuer${days ? `, which takes about ${Math.ceil(days)} ${Math.ceil(days) === 1 ? 'day' : 'days'}` : ''}.`;
  if (state === 'unknown') return `Whether an exchange buys ${symbol} could not be tested now. If none does, lenders have to wait until its issuer buys it back.`;
  return `No exchange pays enough for ${symbol}. If the loans fail, lenders have to wait until its issuer buys it back.`;
}
