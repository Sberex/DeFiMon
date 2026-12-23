import type { NetworkId } from '../../src/types.js';
/**
 * Synthetix loans. Its second version lent sUSD against SNX that stays in the wallet, and wrote the loan down as debt
 * shares (SDS), a coin nobody can sell. The shares themselves are worth nothing; what they stand for is read on chain.
 * In 2025 Synthetix took the staked coins and the loan together into its own pool (the "420 pool"), which gave the coins
 * back in 2026 and never asked for the loan. Until then the loan stays the wallet's.
 */
export interface SynthetixLoans { /** The SNX coin, which answers `debtBalanceOf`. */ snx: string; shares: string; susd: string; /** Synthetix's own pool that took coins and loans over. */ pool: string }
const loans: Partial<Record<NetworkId, SynthetixLoans>> = {
  // docs.synthetix.io (addresses, OP Mainnet) and the Synthetix v2 AddressResolver, read on chain 2026-12-23.
  optimism: { snx: '0x8700daec35af8ff88c16bdf0418774cb3d7599b4', shares: '0x45c55bf488d3cb8640f12f63cbedc027e8261e79', susd: '0x8c6f28f2f1a3c87f0f938b96d27520d9751ec8d9', pool: '0x19f03fcf06204df85b2593145b87134d3366170c' },
};
export const synthetixLoans = (network: NetworkId) => loans[network] ?? null;
/** `sUSD` as Synthetix names a currency: 32 bytes, the letters first. */
export const SUSD_KEY = `0x${'sUSD'.split('').map(c => c.charCodeAt(0).toString(16)).join('').padEnd(64, '0')}` as const;
export const loanLocation = (contract: string) => `synthetix:${contract}`;
