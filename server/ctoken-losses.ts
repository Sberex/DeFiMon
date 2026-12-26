/** One account at a lender: what it has lent and what it owes in each market, in dollars at the lender's prices. */
export interface LenderAccount { held: readonly number[]; owed: readonly number[] }
const ROUNDS = 200;
/**
 * The part of each market's money that its borrowers will never pay back (DeFiMon Manifest rule 88), where the collateral of
 * a loan is itself money lent to markets of the same lender. Everybody pays as much as their collateral is worth, and that is
 * worth less when the market it lies in has losses too. So it is worked out again until nothing changes. Starting from no
 * losses at all, it finds the smallest losses that add up.
 */
export function clearLosses(accounts: readonly LenderAccount[], lent: readonly number[]): number[] {
  let loss = lent.map(() => 0);
  for (let i = 0; i < ROUNDS; i++) {
    const missing = lent.map(() => 0);
    for (const { held, owed } of accounts) {
      const debt = owed.reduce((s, x) => s + x, 0), worth = held.reduce((s, x, j) => s + x * (1 - loss[j]!), 0);
      if (debt > worth) owed.forEach((x, j) => { missing[j]! += x * (debt - worth) / debt; });
    }
    const next = lent.map((all, j) => all > 0 ? Math.min(1, missing[j]! / all) : 0), still = next.every((x, j) => Math.abs(x - loss[j]!) < 1e-9);
    loss = next;
    if (still) break;
  }
  return loss;
}
