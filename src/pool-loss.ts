import { lendingLimits } from './app-config';
import type { Asset, Position } from './types';
/**
 * A shared pool can keep an open loss in its own books: loans that nobody paid back and that nobody has made up for yet. It is
 * spread over nobody, so whoever leaves first gets everything and whoever comes last gets what is left (DeFiMon Manifest rule 88).
 */
const matters = (share: number | null | undefined): share is number => typeof share === 'number' && share > 1 - lendingLimits.paidBackFromPercent / 100;
/** The part of a deposit that counts: all of it while it can be taken out now, else at least what the pool still has for every coin it owes. */
export const paidByPool = (deposit: number, loss: number, free: number) => matters(loss) && deposit > 0 ? Math.max(Math.min(1, 1 - loss), Math.min(1, free / deposit), 0) : 1;
const percent = (part: number) => `${(part * 100).toLocaleString('en-US', { maximumFractionDigits: 1 })}%`;
export function countPoolLosses(p: Position): Position {
  let missing: number | null = 0;
  const assets = p.assets.map((a): Asset => {
    const part = paidByPool(a.supplied, a.poolLoss ?? 0, a.poolFree ?? 0); if (part === 1) return a;
    const uncovered = a.supplied * (1 - part); missing = missing === null || a.priceUsd === null ? null : missing + uncovered * a.priceUsd;
    // The lender's health factor still counts the whole claim.
    return { ...a, supplied: a.supplied * part, uncovered, ...(a.paperInterest && a.supplyRate ? { supplyRate: { ...a.supplyRate, apr: 0, note: `The lender shows ${percent(a.supplyRate.apr ?? 0)} a year. None of it is counted as income, because it comes from loans that nobody pays back.` }, supplyRate30d: 0 } : {}), ...(a.collateral ? { collateralSupplied: a.collateralSupplied ?? a.supplied } : {}) };
  });
  return missing === 0 ? p : { ...p, assets, suppliedUsd: p.suppliedUsd === null || missing === null ? null : p.suppliedUsd - missing };
}
/** For the position itself and for the plugin. Null where the pool has no loss worth naming. */
export function poolLossText(a: Asset): string | null {
  if (!matters(a.poolLoss) || !(a.supplied > 0)) return null;
  const loss = `${percent(a.poolLoss)} of all ${a.symbol} lent in this pool is lost: those loans were never paid back, and nobody has made up for it yet.`;
  return a.uncovered ? `${loss} The pool has less left than your deposit, so ${percent(a.supplied / (a.supplied + a.uncovered))} of it is counted${a.paperInterest ? ', without the interest that the lender shows' : ''}.` : `${loss} You can take your whole deposit out now, so it counts in full. Whoever comes last gets less.`;
}
/** Said where somebody looks for a place to lend. */
export const poolLossDanger = (share: number | undefined, limitPercent: number) => share !== undefined && share * 100 > limitPercent ? `${percent(share)} of everything lent there is lost: those loans were never paid back, and nobody has made up for it yet.` : null;
