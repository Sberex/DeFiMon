import type { Position } from './types';
/**
 * What the shares of a trading pool earned from trades, where a loan or its collateral is counted in such shares (Fluid's
 * "smart" vaults). Two readings of one share, as for every other pool (Manifest rules 42 and 43): the coins it stands for now
 * and 30 days ago, both at today's prices. The interest of the pool's coins is in the rates already, so it is taken out here.
 */
export interface ShareMonth { days: number; coins: { address: string; /** Coins that one share stood for. */ then: number; now: number; /** What the lending pool behind it added in these days, as a fraction. */ interest: number }[] }
/** Null for a side whose readings are not known, left out for a side that is counted in a coin. */
export interface PoolShares { collateral?: SharesInVault | null; loan?: SharesInVault | null }
export interface SharesInVault extends ShareMonth { /** What the vault itself added to this side a year over these days, below zero for a fee on collateral. */ vaultApr: number | null }
export interface TradingIncome { side: 'collateral' | 'loan'; days: number; /** As a yearly part of that side. Below zero when price moves in the pool cost more than the trades paid. */ apr: number; monthlyUsd: number }
export function tradingIncome(p: Pick<Position, 'assets' | 'poolShares'>): TradingIncome[] {
  return (['collateral', 'loan'] as const).flatMap((side): TradingIncome[] => {
    const month = p.poolShares?.[side]; if (!month) return [];
    let then = 0, now = 0, interest = 0, held = 0;
    for (const coin of month.coins) {
      const asset = p.assets.find(a => a.address.toLowerCase() === coin.address.toLowerCase()), price = asset?.priceUsd ?? NaN;
      then += coin.then * price; now += coin.now * price; interest += coin.then * price * coin.interest; held += (side === 'loan' ? asset?.borrowed ?? 0 : asset?.supplied ?? 0) * price;
    }
    // A debt that grew by less than its interest was partly paid by the trades.
    const apr = (side === 'loan' ? -1 : 1) * (now - then - interest) / then * 365 / month.days;
    return Number.isFinite(apr) && Number.isFinite(held) ? [{ side, days: month.days, apr, monthlyUsd: held * apr / 12 }] : [];
  });
}
export interface TradingTotal { sides: TradingIncome[]; days: number; monthlyUsd: number }
/**
 * Null when the position holds no pool shares, 'unknown' when a side of it could not be read. It is never added to today's
 * rates: the coins in a share change as the pool trades, so the two belong to different days. The yearly rate of the last 30 days
 * holds it (src/month-figure.ts).
 */
export function tradingTotal(p: Pick<Position, 'assets' | 'poolShares'>): TradingTotal | 'unknown' | null {
  const inShares = Object.keys(p.poolShares ?? {}).length; if (!inShares) return null;
  const sides = tradingIncome(p); if (sides.length < inShares) return 'unknown';
  return { sides, days: Math.min(...sides.map(s => s.days)), monthlyUsd: sides.reduce((sum, s) => sum + s.monthlyUsd, 0) };
}
