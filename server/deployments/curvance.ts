import type { Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
/**
 * Curvance: lending markets of two coins each. The borrowed coin and the coin behind the loan are both lent out, each in a vault
 * of its own (a cToken). One helper contract reads all markets and one account (https://docs.curvance.com/app/protocol-overview/monad-contract-addresses,
 * checked on chain on 28 December 2026).
 */
export const curvanceReaders: Partial<Record<NetworkId, Address>> = { monad: '0x55C7c1fe1DACB014aD3b21951728B5E580662268' };
export const CURVANCE_NAME = 'Curvance';
export const CURVANCE_COVERAGE = 'Curvance on Monad: every market of two coins, with deposits, coins behind a loan and loans. Its Earn vaults that spread one coin over several markets, locked CVE and the Universal balance are left out.';
