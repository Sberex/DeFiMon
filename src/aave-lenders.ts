/**
 * Lenders that run the current version of Aave v3's code, by their names in a market search: efficiency modes in the pool, a
 * rate that compounds every second, and coins that count as collateral only inside a mode. Spark runs an older version.
 */
const lenders = new Set(['Aave v3', 'Aave Horizon', 'HyperLend']);
export const onAaveV3 = (lender: string) => lenders.has(lender);
