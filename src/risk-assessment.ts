import { failedDeposit } from './covered-part';
import type { Asset, Position, ProtocolResult } from './types';
const finite = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n);
/** Collateral that lies in a pool with losses is worth what the pool can pay back of it (src/pool-loss.ts). */
const unpaidCollateral = (collateral: Asset[]) => collateral.reduce((s, a) => s + (a.uncovered && a.priceUsd !== null ? (a.collateralSupplied ?? a.supplied) * a.uncovered / (a.supplied + a.uncovered) * a.priceUsd : 0), 0);
/** User-defined Bad debt rules, independent of liquidation LTV or display APR. */
export function badDebtReasons(protocol: string, position: Position): string[] {
  const reasons: string[] = [];
  // Whoever only lends is not hurt by the price source itself, but by borrowers who can't pay. That was tested (rule 88).
  if (position.covered?.part === null) reasons.push('What the borrowers of this market can pay back could not be worked out, so the deposit is left out of the totals.');
  if (position.covered && !position.assets.some(a => a.borrowed > 0 || a.collateral && a.supplied > 0)) return reasons;
  if (protocol === 'morpho' || protocol === 'lido-lend' || protocol === 'lista' || protocol === 'euler' || protocol === 'spark' && !!position.morphoMarket) for (const check of position.collateralOracleChecks ?? []) {
    if (check.status !== 'ok') reasons.push(`${check.asset} collateral oracle ${check.status === 'zero' ? 'returned zero' : 'could not return a price'}.`);
  }
  const debtAssets = position.assets.filter(a => a.borrowed > 0);
  const collateral = position.assets.filter(a => a.collateral && a.supplied !== 0);
  if (position.collateralValueUsd !== undefined) {
    if (finite(position.collateralValueUsd) && position.collateralValueUsd >= 0 && finite(position.debtUsd) && position.debtUsd > position.collateralValueUsd - unpaidCollateral(collateral)) reasons.push('Wallet borrowing value exceeds the value of its supplied collateral.');
  } else if (debtAssets.length && position.assets.every(a => finite(a.borrowed) && a.borrowed >= 0 && finite(a.supplied) && a.supplied >= 0) && debtAssets.every(a => finite(a.priceUsd) && a.priceUsd >= 0) && collateral.every(a => finite(a.collateralSupplied ?? a.supplied) && (a.collateralSupplied ?? a.supplied) >= 0 && finite(a.priceUsd) && a.priceUsd >= 0)) {
    const debt = debtAssets.reduce((s, a) => s + a.borrowed * a.priceUsd!, 0);
    const value = collateral.reduce((s, a) => s + (a.collateralSupplied ?? a.supplied) * a.priceUsd!, 0) - unpaidCollateral(collateral);
    if (finite(debt) && finite(value) && debt > value) reasons.push('Wallet borrowing value exceeds the value of its supplied collateral.');
  }
  return [...new Set(reasons)];
}
export const isBadDebtPosition = (protocol: string, position: Position) => badDebtReasons(protocol, position).length > 0;
/** Nothing here is an example to follow or a loan to move: a bad debt, or a deposit that can't be paid back in full. */
export const isBroken = (protocol: string, position: Position) => failedDeposit(position) || isBadDebtPosition(protocol, position);
/**
 * A lender can take the collateral of a loan and nothing else (Manifest rule 90). So Bad debt leaves out the loan and its
 * collateral, and what the wallet lent beside it still counts. Null when there is nothing else.
 */
export function besideBadDebt(protocol: string, position: Position): Position | null {
  // Where the price source is silent, a deposit counts only when its own test found what it is worth.
  if (position.covered?.part === null || !position.covered && position.collateralOracleChecks?.some(c => c.status !== 'ok')) return null;
  const free = position.assets.flatMap((a): Asset[] => {
    // Lido Lend's collateral that is still activating is pledged already.
    const supplied = !a.collateral ? a.supplied : protocol === 'lido-lend' ? 0 : a.supplied - (a.collateralSupplied ?? a.supplied);
    if (!(supplied > 0)) return [];
    const { borrowRate, merklBorrowRate, loanRate, borrowRate30d, aaveVariableBorrowed, collateralSupplied, lltv, lltvNote, ...own } = a;
    return [{ ...own, supplied, borrowed: 0, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null }];
  });
  if (!free.length) return null;
  const { collateralValueUsd, collateralOracleChecks, liquidationModel, liquidationQuote, forcedSale, exchangeBand, protocolDebtUsd, riskBands, pegFamily, riskOutlook, marketHealth, poolShares, term, debtLimit, ...rest } = position;
  return { ...rest, assets: free, suppliedUsd: free.some(a => a.priceUsd === null) ? null : free.reduce((s, a) => s + a.supplied * a.priceUsd!, 0), debtUsd: 0, healthFactor: null, risk: 'no-debt', depositOnly: true,
    notes: ['The loan in this position is a bad debt, so the loan and its collateral count as zero. The deposit beside it backs nothing and counts in full.', ...position.notes] };
}
export function overviewProtocols(protocols: ProtocolResult[]): ProtocolResult[] {
  return protocols.map(protocol => {
    if (!protocol.positions.some(p => isBadDebtPosition(protocol.id, p))) return protocol;
    const positions = protocol.positions.flatMap(p => isBadDebtPosition(protocol.id, p) ? besideBadDebt(protocol.id, p) ?? [] : p);
    // Excluded positions contribute zero, but incomplete discovery stays unknown.
    return { ...protocol, positions, balanceDiscoveryComplete: protocol.balanceDiscoveryComplete ?? true };
  });
}
