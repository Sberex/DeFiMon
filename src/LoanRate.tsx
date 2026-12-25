import { describedLoanRate } from './loan-rate-descriptions';
import { loanWarnings, type LoanCost, type LoanRateModel } from './loan-rate';
import type { AfterDeposit } from './market-comparison';
/** The rate of a loan before and after it is taken, as Recommendations and Market discovery show it. */
const rate = (apr: number) => `≈ ${(apr * 100).toFixed(2)}%`;
const share = (use: number) => `${(use * 100).toFixed(1)}%`;

/** Shown where the loan fits. An unknown rate is said, never replaced by today's. */
export function RateAfterLoan({ cost, part = false }: { cost: LoanCost; /** Only a part of the loan is taken there. */ part?: boolean }) {
  const yours = part ? 'this part' : 'your loan';
  const { now, after, later, days, useNow, useAfter, samePool, estimated } = cost;
  if (after === null) return <><span className="muted">Not known</span><small>{rate(now)} today, before {yours}</small></>;
  return <><strong>{rate(after)}</strong><small>{estimated && 'Estimate · '}{rate(now)} before {yours}</small>
    {samePool ? <small>Same pool as your loan now, so its rate stays the same</small> : useNow !== null && useAfter !== null && <small>Pool in use: {share(useNow)} now, {share(useAfter)} with {yours}</small>}
    {later !== null && <small>{Math.abs(later - after) < 0.00005 ? `About the same after ${days} days` : `${rate(later)} after ${days} days if nothing else changes`}</small>}
    {loanWarnings(cost).map(w => <small key={w} className="over-limit">Over your limit: {w.charAt(0).toLowerCase() + w.slice(1)}</small>)}</>;
}
/** The rate of a place to lend before and after the deposit. `growth`: what the coin earns by itself, wherever it is. */
export function RateAfterDeposit({ now, after, growth, part = false }: { now: number; after: AfterDeposit | undefined; growth: number; part?: boolean }) {
  const yours = part ? 'this part' : 'your deposit';
  if (!after || after.apr === null) return <><span className="muted">Not known</span><small>{rate(now + growth)} today, before {yours}</small></>;
  return <><strong>{rate(after.apr + growth)}</strong>{after.fixed ? <small>The lender sets this rate, so your deposit doesn’t change it</small> : <small>{after.spread && 'Estimate · '}{rate(now + growth)} before {yours}</small>}
    {after.use && <small>Pool in use: {share(after.use.now)} now, {share(after.use.after)} with {yours}</small>}
    {after.spread && <small>As if the vault divides your deposit like its money now</small>}</>;
}
/** The average of the last 30 days, which a short spike or dip today does not move much. */
export const monthText = (monthApr: number | null | undefined, growth = 0) => monthApr == null ? null : rate(monthApr + growth);
/** The lender's rate model, for "Market details". */
export function LoanRateHow({ protocol, model }: { protocol: string; model: LoanRateModel | null | undefined }) {
  const described = model && describedLoanRate(protocol, model.model);
  return <p><strong>How the loan rate is set:</strong> {described ? `${described.name}. ${described.how}` : 'DeFiMon could not read how this market sets its rate, so the rate after a loan is not known.'}</p>;
}
