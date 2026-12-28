import parameters from '../config/config.json' with { type: 'json' };
import { rateAtUse, useOf, type LoanRateModel } from '../src/loan-rate.js';
import type { AfterDeposit } from '../src/market-comparison.js';
/**
 * What a place to lend pays once a deposit is in it (docs/lending/interest-rate-models.md). A deposit makes a pool emptier: borrowers
 * pay a lower rate, and the same interest is shared by more coins. Rates are fractions a year, amounts whole coins.
 */
/** One pool that lends the deposit out. */
export interface DepositPool {
  /** The part of the deposit that goes there: 1 for a market, the vault's own division for a vault. */
  part: number;
  /** What borrowers pay for each coin that lenders put in: now, and with so many coins more. Null when the lender's rate model is not known. */
  now: number; with(coins: number): number | null;
  use?: (coins: number) => number;
}
export interface DepositTerms {
  pools: DepositPool[];
  /** Rewards in the same coin that the lender pays on top. They are a fixed sum a year, so `coins` and the deposit share them. */
  bonus?: { apr: number; coins: number };
  /** The lender sets the rate itself, whatever is deposited. */
  fixed?: true;
  /** A vault decides itself where it lends. */
  spread?: true;
}
/** Lenders get what borrowers pay, spread over all coins in the pool. The part that the lender keeps follows from today's rate. */
export function lentPool(model: LoanRateModel | null, part = 1): DepositPool | null {
  if (!model) return null;
  const use = (coins: number) => useOf(model.borrowed, model.supplied + coins);
  return { part, use, now: model.today * use(0), with: coins => { const rate = rateAtUse(model, use(coins)); return rate === null ? null : rate * use(coins); } };
}
export const marketTerms = (model: LoanRateModel | null): DepositTerms | null => { const pool = lentPool(model); return pool && { pools: [pool] }; };
/** A lender that sets what lenders get with a curve of its own (Compound). */
export const curveTerms = (model: LoanRateModel | null): DepositTerms | null => {
  if (!model) return null;
  const use = (coins: number) => useOf(model.borrowed, model.supplied + coins);
  return { pools: [{ part: 1, use, now: model.today, with: coins => rateAtUse(model, use(coins)) }] };
};
/** The deposit is divided as the vault divides its money now. A small part whose market has no known model keeps its rate. */
const SMALL_PART = parameters.loanRates.unknownPartPercent / 100;
export function vaultTerms(parts: { part: number; model: LoanRateModel | null; borrowersPay: number }[]): DepositTerms | null {
  const pools = parts.map(({ part, model, borrowersPay }) => lentPool(model, part) ?? (part < SMALL_PART ? { part, now: borrowersPay, with: () => borrowersPay } : null));
  return pools.some(p => p === null) ? null : { pools: pools as DepositPool[], spread: true };
}
/** Lenders can't get much more than borrowers pay. A premium for risky collateral (Aave v4) is the only reason for more. */
const MOST_PASSED_ON = parameters.loanRates.mostPassedOnTimes;
export function rateWithDeposit(now: number, terms: DepositTerms | null, deposit: number): AfterDeposit {
  const unknown: AfterDeposit = { apr: null }, shape = { ...(terms?.spread ? { spread: true as const } : {}), ...(terms?.fixed ? { fixed: true as const } : {}) };
  if (!terms || !Number.isFinite(now) || !(deposit >= 0)) return unknown;
  if (terms.fixed) return { apr: now, ...shape };
  const { pools, bonus } = terms, interest = now - (bonus?.apr ?? 0), paid = pools.reduce((sum, p) => sum + p.part * p.now, 0), rewards = bonus ? bonus.apr * bonus.coins / (bonus.coins + deposit) : 0;
  const passedOn = paid > 0 ? interest / paid : Math.abs(interest) < 1e-9 ? 0 : NaN;
  if (!(passedOn >= -1e-9 && passedOn <= MOST_PASSED_ON)) return unknown;
  let after = 0;
  for (const p of pools) { const rate = p.with(deposit * p.part); if (rate === null || !Number.isFinite(rate)) return unknown; after += p.part * rate; }
  const only = pools.length === 1 && !terms.spread ? pools[0]!.use : undefined;
  return { apr: passedOn * after + rewards, ...(only ? { use: { now: only(0), after: only(deposit) } } : {}), ...shape };
}
