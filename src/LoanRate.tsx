import { describedLoanRate } from './loan-rate-descriptions';
import { loanWarnings, type LoanCost, type LoanRateModel } from './loan-rate';
/** The rate of a loan before and after it is taken, as Recommendations and Market discovery show it. */
const rate = (apr: number) => `≈ ${(apr * 100).toFixed(2)}%`;
const share = (use: number) => `${(use * 100).toFixed(1)}%`;

/** Shown where the loan fits. An unknown rate is said, never replaced by today's. */
export function RateAfterLoan({ cost }: { cost: LoanCost }) {
  const { now, after, later, days, useNow, useAfter, samePool, estimated } = cost;
  if (after === null) return <><span className="muted">Not known</span><small>{rate(now)} today, before your loan</small></>;
  return <><strong>{rate(after)}</strong><small>{estimated && 'Estimate · '}{rate(now)} before your loan</small>
    {samePool ? <small>Same pool as your loan now, so its rate stays the same</small> : useNow !== null && useAfter !== null && <small>Pool in use: {share(useNow)} now, {share(useAfter)} with your loan</small>}
    {later !== null && <small>{Math.abs(later - after) < 0.00005 ? `About the same after ${days} days` : `${rate(later)} after ${days} days if nothing else changes`}</small>}
    {loanWarnings(cost).map(w => <small key={w} className="over-limit">Over your limit: {w.charAt(0).toLowerCase() + w.slice(1)}</small>)}</>;
}
/** The lender's rate model, for "Market details". */
export function LoanRateHow({ protocol, model }: { protocol: string; model: LoanRateModel | null | undefined }) {
  const described = model && describedLoanRate(protocol, model.model);
  return <p><strong>How the loan rate is set:</strong> {described ? `${described.name}. ${described.how}` : 'DeFiMon could not read how this market sets its rate, so the rate after a loan is not known.'}</p>;
}
