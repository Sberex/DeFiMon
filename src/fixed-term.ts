import config from '../config/config.json' with { type: 'json' };
import { riskLimits } from './app-config';
import type { Position, Risk } from './types';
/**
 * A claim or a loan with an end date (DeFiMon Manifest rules 97 and 98). The amount due is known from the first day. What it
 * is worth today is that amount less the interest until the day, so the interest is earned or paid day by day.
 */
export interface FixedTerm {
  kind: 'claim' | 'loan';
  symbol: string;
  /** Coins due on the last day. A loan owes all of them from its first day on, and the lender counts all of them. */ due: number;
  /** The last day, and when the balances were read. Unix seconds. */ endsAt: number; readAt: number;
  /** The simple yearly rate that was locked in. Null when it is not known. */ lockedApr: number | null;
  /** What others pay now for lending this amount until that day. Null when nobody offers that much. */ marketApr: number | null;
  /** A claim after its last day: coins that can be taken out now, up to `due`. */ ready?: number;
  /** A claim before its last day: the part of it that others would buy now, from 0 to 1. Null when their offers could not be read. */ sellable?: number | null;
}
const DAY = 86_400;
export const daysLeft = ({ endsAt, readAt }: Pick<FixedTerm, 'endsAt' | 'readAt'>) => Math.max(0, (endsAt - readAt) / DAY);
export const hasEnded = ({ endsAt, readAt }: Pick<FixedTerm, 'endsAt' | 'readAt'>) => readAt > endsAt;
/** Amount due ÷ (1 + rate × days left ÷ 365). Without any rate the whole amount stands, which `termNote` says. */
export const valueToday = (t: Pick<FixedTerm, 'due' | 'endsAt' | 'readAt' | 'marketApr' | 'lockedApr'>) => t.due / (1 + (t.marketApr ?? t.lockedApr ?? 0) * daysLeft(t) / 365);
/** What a loan counts for at its lender: the whole amount due, not today's value. */
export const owedAtLender = (p: Pick<Position, 'term'>, borrowed: number) => p.term?.kind === 'loan' && borrowed > 0 ? p.term.due : borrowed;

/** The label that the last day alone asks for: so few days are left to pay the loan back or to replace it (the limits are those for interest). */
export function dateRisk(term: FixedTerm | undefined): Risk | null {
  if (term?.kind !== 'loan') return null;
  const days = daysLeft(term);
  return hasEnded(term) ? 'liquidatable' : days < config.losses.limits.daysToReact ? 'high' : days < riskLimits.watchInterestDays ? 'watch' : null;
}
/** Said beside the label when the last day is near. */
export const dateText = (t: FixedTerm) => hasEnded(t) ? `This loan was due on ${dayText(t.endsAt)}. Anybody may close it now, whatever its health factor is.` : `This loan ends ${inDays(daysLeft(t))}, on ${dayText(t.endsAt)}. Without a payment anybody may close it from then on, whatever its health factor is.`;
const coins = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : 2 });
const rate = (apr: number) => `${(apr * 100).toFixed(2)}%`;
/** The day in the reader's words. Always in UTC, so that everybody reads the same day. */
export const dayText = (at: number) => new Date(at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
const inDays = (days: number) => days < 1 ? 'in less than a day' : days < 2 ? 'in 1 day' : `in ${Math.floor(days)} days`;
/** The amount due and the date, beside today's value. For the position itself and for the plugins. */
export function termText({ term: t }: Pick<Position, 'term'>): string | null {
  if (!t) return null;
  const amount = `${coins(t.due)} ${t.symbol}`, locked = t.lockedApr === null ? '' : ` at ${rate(t.lockedApr)} a year`, value = `${coins(valueToday(t))} ${t.symbol}`;
  if (t.kind === 'claim') {
    if (hasEnded(t)) return (t.ready ?? 0) >= t.due * 0.999999 ? `${amount} has been due since ${dayText(t.endsAt)}. You can take all of it out now. It earns nothing any more.` : `${amount} has been due since ${dayText(t.endsAt)}, and it earns nothing any more. ${coins(t.ready ?? 0)} ${t.symbol} can be taken out now. The rest follows when the last borrowers pay or their collateral is sold.`;
    const sale = t.sellable == null ? 'Whether somebody would buy the claim before that day could not be read.' : t.sellable >= 0.999999 ? 'Others would buy the whole claim today.' : t.sellable > 0 ? `Others would buy ${rate(t.sellable)} of it today. The rest has to wait for that day.` : 'Nobody offers to buy the claim today, so the money comes back on that day.';
    return `You get ${amount} on ${dayText(t.endsAt)}, ${inDays(daysLeft(t))}. You lent${locked}. Today that is worth ${value}. ${sale}`;
  }
  return hasEnded(t) ? `${amount} was due on ${dayText(t.endsAt)}. Anybody may close this loan now and take more collateral than you owe. Pay it back at once.`
    : `You owe ${amount} on ${dayText(t.endsAt)}, ${inDays(daysLeft(t))}. You borrowed${locked}. Today that is worth ${value}. Pay it back by then, or anybody may close it and take collateral, whatever the health factor is.`;
}
/** How the value was worked out, for "How these estimates work". */
export const termNote = (t: FixedTerm) => hasEnded(t) ? `The last day has passed, so the amount due counts in full.`
  : t.marketApr !== null ? `Today’s value is the amount due less the interest until the last day, at the ${rate(t.marketApr)} a year that others pay now for lending this amount until that day.`
  : t.lockedApr !== null ? `Estimated: today’s value is the amount due less the interest until the last day, at your own rate of ${rate(t.lockedApr)} a year. Nobody else offers this amount for that day now, so there is no market rate for it.`
  : 'Neither your rate nor a market rate is known, so the whole amount due counts today. It is worth a little less.';
