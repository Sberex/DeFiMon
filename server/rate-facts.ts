import parameters from '../config/config.json' with { type: 'json' };
import type { MarketAlternative } from '../src/market-comparison.js';
import type { NetworkId } from '../src/types.js';
import { rateWithDeposit, type DepositTerms } from './deposit-rate.js';
import type { Target } from './market-readers.js';
import { monthRates, type RateCounter } from './month-rates.js';
/**
 * Today's rate is one moment, before your own money is there. Beside each suggestion stand what it paid or charged over the
 * last 30 days, and for a place to lend what it pays with your deposit in it. The readers say how both can be known.
 */
export interface FoundMarket extends MarketAlternative {
  /** The lender's own counter that this rate moves. */
  counter?: RateCounter;
  /** What a deposit changes. Null when it can't be known. */
  terms?: DepositTerms | null;
}
/** Market discovery shows neither, so its rows carry nothing. */
export const rateFacts = (t: Target, counter: RateCounter, terms: DepositTerms | null = null): Pick<FoundMarket, 'counter' | 'terms'> =>
  t.discovery ? {} : { counter, ...(t.borrowed || t.deposit === undefined ? {} : { terms }) };
/** The rate models of deposits are read only when somebody asks what a deposit changes. */
export const asksDeposit = (targets: Target[], supplies: (t: Target) => boolean) => targets.some(t => !t.borrowed && !t.discovery && t.deposit !== undefined && supplies(t));

/** Under a supply cap only a part of the deposit may fit: the rate is then the one with that part. */
export function withDeposits(rows: FoundMarket[], targets: Pick<Target, 'id' | 'deposit'>[]): FoundMarket[] {
  const deposits = new Map(targets.map(t => [t.id, t.deposit]));
  return rows.map(({ terms, ...row }) => { const deposit = deposits.get(row.targetId); return terms === undefined || deposit === undefined ? row : { ...row, afterDeposit: rateWithDeposit(row.supplyApr, terms, Math.min(deposit, row.supplyRoom?.free ?? deposit)) }; });
}
/** Averages are an extra: the search doesn't wait longer than this for them. */
const LONGEST_MS = parameters.loanRates.averageWaitSearchSeconds * 1000;
export async function withMonths(network: NetworkId, rows: FoundMarket[], averages: Pick<typeof monthRates, 'many'> = monthRates, longestMs = LONGEST_MS): Promise<MarketAlternative[]> {
  const counted = rows.filter(row => row.counter), counters = counted.map(row => row.counter!);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const none = () => counters.map(() => null as number | null);
  const rates = !counters.length ? [] : await Promise.race([averages.many(network, counters).catch(none), new Promise<(number | null)[]>(done => { timer = setTimeout(() => done(none()), longestMs); })]).finally(() => clearTimeout(timer));
  const monthOf = new Map(counted.map((row, i) => [row, rates[i] ?? null]));
  return rows.map(row => { const { counter, ...rest } = row; return counter ? { ...rest, monthApr: monthOf.get(row) ?? null } : rest; });
}
