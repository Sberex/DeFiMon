import type { Position } from './types';
/**
 * A loan that its lender closes when the debt passes a set number of coins, whatever the collateral is worth (DeFiMon Manifest
 * rule 98, docs/lending/lending-specification.md, "Loan from a treasury"). Only time brings it closer to that point: the interest.
 */
export interface DebtLimit {
  /** The coin that is owed, and how many of them the loan may reach now. */ symbol: string; coins: number;
  /** Owed now. */ owed: number; /** The yearly rate that the debt grows with. Null when it is not known. */ apr: number | null;
  /** What the lender keeps when it closes the loan. */ collateral: { symbol: string; coins: number };
}
const coins = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : 2 });
/** Days until the interest alone brings the debt to the limit. Null when it never does or the rate is not known. */
export const daysToLimit = ({ coins: limit, owed, apr }: Pick<DebtLimit, 'coins' | 'owed' | 'apr'>) => owed >= limit ? 0 : apr !== null && apr > 0 ? 365 * Math.log(limit / owed) / apr : null;
/** For the position itself and for the plugins. */
export function debtLimitText({ debtLimit: d }: Pick<Position, 'debtLimit'>): string | null {
  if (!d) return null;
  const days = daysToLimit(d), held = `${coins(d.collateral.coins)} ${d.collateral.symbol}`, end = `When it is closed, you lose all ${held} and owe nothing any more.`;
  if (days === 0) return `You owe ${coins(d.owed)} ${d.symbol}, more than the ${coins(d.coins)} ${d.symbol} that this loan may reach. Anybody may close it now. ${end}`;
  const time = days === null ? '' : days > 730 ? ` Interest alone gets there in ${(days / 365).toFixed(1)} years.` : ` Interest alone gets there in ${Math.floor(days)} days.`;
  return `This loan is closed when you owe more than ${coins(d.coins)} ${d.symbol}. You owe ${coins(d.owed)} now.${time} The price of ${d.collateral.symbol} plays no part, so a fall of it closes nothing. ${end}`;
}
