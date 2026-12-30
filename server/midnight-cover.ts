import { PAID_BACK } from './covered-part.js';
import { EXITS } from '../src/exits.js';
/**
 * How much of the money lent to one market of Midnight, Dolomite or Euler its borrowers can pay back (DeFiMon Manifest rule 88), as in
 * server/covered-part.ts, but here one loan can have several coins behind it. What the coins bring is asked on the exchanges.
 */
export interface TermLoan { debt: number; coins: { token: string; amount: number }[]; /** The lender may close it now, so its coins are for sale whatever a small sale brings. */ due?: true; /** What a forced sale of this very loan takes on top, where that depends on the loan and not on the coin (Euler). */ penalty?: number }
/** Dollars for this many coins, sold at once. 0 when nobody buys them, null when it could not be asked. */
export type Sale = (token: string, coins: number) => Promise<number | null>;
export interface TermMarket {
  /** All claims on this market, and what its borrowers have paid back already, in the loan's coin. */ claims: number; free: number;
  loans: TermLoan[]; /** What a forced sale takes on top, for each coin behind the loans. */ penalty: (token: string) => number;
  /** Dollars for one coin: a first guess, only used to choose the size of a small sale. */ guess: (token: string) => number | null;
  /** Dollars for one coin of the loan. */ loanUsd: number;
}
/** The part of all claims that can be paid back. Null when it can't be worked out. */
export async function termCover({ claims, free, loans, penalty, guess, loanUsd }: TermMarket, sell: Sale): Promise<number | null> {
  const owed = loans.reduce((s, l) => s + l.debt, 0), all = (list: TermLoan[]) => { const sum = new Map<string, number>(); for (const l of list) for (const c of l.coins) if (c.amount > 0) sum.set(c.token.toLowerCase(), (sum.get(c.token.toLowerCase()) ?? 0) + c.amount); return sum; };
  // The list must hold all loans: what it leaves out is not known.
  if (!(claims > 0) || owed < (claims - free) * PAID_BACK) return null;
  const priced = async (coins: Map<string, number>, amount: (token: string, held: number) => number) => {
    const found = await Promise.all([...coins].map(async ([token, held]) => { const size = amount(token, held), usd = await sell(token, size); return [token, usd === null ? null : usd / size] as const; }));
    return found.some(([, usd]) => usd === null) ? null : new Map(found as [string, number][]);
  };
  const worth = (l: TermLoan, prices: Map<string, number>) => Math.min(l.debt, l.coins.reduce((s, c) => s + c.amount * (prices.get(c.token.toLowerCase()) ?? 0) / (1 + (l.penalty ?? penalty(c.token))), 0) / loanUsd);
  // A small sale tells which loans are covered at all. Then the coins of all others are sold at once, and nobody pays the small price for that much.
  const small = await priced(all(loans), (token, held) => { const usd = guess(token); return usd ? Math.min(held, EXITS.smallSaleUsd / usd) : held; }); if (!small) return null;
  // A coin with a known price that nobody buys here may still sell elsewhere, so nothing is said about loans that hang on it.
  const listed = new Map([...small].map(([token, usd]) => [token, usd || guess(token) || 0])), hangs = loans.some(l => worth(l, small) < l.debt && worth(l, listed) >= l.debt); if (hangs) return null;
  const bad = loans.filter(l => l.due || worth(l, small) < l.debt), whole = bad.length ? await priced(all(bad), (_, held) => held) : new Map<string, number>(); if (!whole) return null;
  const least = new Map([...whole].map(([token, usd]) => [token, Math.min(usd, small.get(token) ?? 0)])), part = Math.min(1, (free + loans.reduce((s, l) => s + (bad.includes(l) ? worth(l, least) : l.debt), 0)) / claims);
  return part >= PAID_BACK ? 1 : part;
}
