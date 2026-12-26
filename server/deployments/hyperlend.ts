import type { Address } from 'viem';
/**
 * HyperLend: Aave v3's code on HyperEVM, checked on 26 December 2026 (POOL_REVISION 10, the same functions for efficiency
 * mode, free coins and open losses). Addresses: docs.hyperlend.finance/developer-documentation/contract-addresses.
 */
export const HYPERLEND = {
  provider: '0x72c98246a98bFe64022a3190e7710E157497170C' as Address,
  pool: '0x00A89d7a5A02160f20150EbEA7a2b5E4879A1A8b' as Address,
  id: 'hyperlend', name: 'HyperLend', label: 'Core pool',
} as const;
/** HyperLoop puts each leveraged position in a contract of its own, which owes the loan. This contract lists them for a wallet. */
export const HYPERLEND_LOOPS: Address = '0xc3Ed646181Ca80562e96d9e6CF4AF317d22F34b0';
export const HYPERLEND_COVERAGE = 'Core pool with loans and deposits, and HyperLoop positions, on HyperEVM. Isolated pairs, staked HPL and the rebates it gives on interest are not covered.';
