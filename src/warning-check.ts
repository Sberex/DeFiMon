import data from '../config/warning-check.json' with { type: 'json' };
import { MARKETS } from './bad-day';
/**
 * The check of our own warnings (Manifest rule 84; docs/derivatives/derivatives-specification.md, "Checking our own warnings"). Once a month DeFiMon
 * counts on how many days the trades of public test accounts lost more than the line that one day in 40 should cross.
 */
export interface CheckedMonth { month: string; /** Days counted, account by account, and those that were worse than the line of that day. */ days: number; worse: number; accounts: number; /** When the trades were read. */ tradesOf: string }
export const EXPECTED = MARKETS.badDay.worstPercent;
export interface WarningCheck { from: string; to: string; days: number; worsePercent: number; accounts: number; /** More than twice as many days were worse than there should be. */ beingChecked: boolean }
export function warningCheck(months: CheckedMonth[] = data.months): WarningCheck | null {
  const last = months.slice(-12), days = last.reduce((s, m) => s + m.days, 0); if (!days) return null;
  const worsePercent = last.reduce((s, m) => s + m.worse, 0) / days * 100;
  return { from: last[0]!.month, to: last.at(-1)!.month, days, worsePercent, accounts: last.at(-1)!.accounts, beingChecked: worsePercent > 2 * EXPECTED };
}
