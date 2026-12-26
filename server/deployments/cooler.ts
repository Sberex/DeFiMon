import type { Address } from 'viem';
/**
 * Cooler Loans: Olympus lends USDS from its own treasury against gOHM. One contract holds all loans (MonoCooler, verified on
 * Sourcify, 26 December 2026). The loans with a fixed end from before May 2025 are in contracts of their own and are left out.
 */
export const COOLER = '0xdb591Ea2e5Db886dA872654D58f6cc584b68e7cC' as Address;
export const COOLER_NAME = 'Cooler Loans';
export const COOLER_COVERAGE = 'Cooler Loans by Olympus on Ethereum: the loan in USDS from the treasury, the gOHM behind it, and the debt at which it is closed. Loans of the first version, each in a contract of its own, are left out.';
