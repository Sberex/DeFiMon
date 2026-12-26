import type { Asset, InterestRate } from './types';
/**
 * Every rate counts in one form: a simple yearly rate, which is what one more month at the same rate pays, for a whole year
 * (DeFiMon Manifest rule 95). Pendle names a yearly rate with interest on interest, its Implied APY.
 */
const MONTH = 30, YEAR = 365;
export const simpleYearlyRate = (apy: number) => ((1 + apy) ** (MONTH / YEAR) - 1) * YEAR / MONTH;
/** The rate of a PT, with Pendle's own number kept beside it. */
export const fromImpliedApy = (impliedApy: number): Pick<InterestRate, 'apr' | 'impliedApy'> => ({ apr: simpleYearlyRate(impliedApy), impliedApy });
/** Snapshots saved before 26 December 2026 hold the Implied APY itself as the rate of a PT. */
export function inOneForm(asset: Asset): Asset {
  const rate = asset.supplyRate; if (!rate?.pendlePt || rate.impliedApy !== undefined || !rate.apr) return asset;
  return { ...asset, supplyRate: { ...rate, ...fromImpliedApy(rate.apr) } };
}
