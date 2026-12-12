import type { Address, Hex } from 'viem';
// Published production deployment: https://lend.lido.fi/assets/v2/index-1UTGWz2R.js
// mainnet configuration; independently verified on Ethereum 2026-12-12.
// This is Lido Lend's own core, NOT the main Morpho Blue deployment.
export const LIDO_LEND = {
  core: '0x026a770badc7126c7252Ef8d407E5b9C56147491' as Address,
  controller: '0xCF1B266d320CA9c0d4e13eF2C46465962F040e88' as Address,
  guardian: '0xc8a8CBBF4c55980F85332fD8470DF0fC52d690aC' as Address,
  vault: '0xd8765FA896be3D30A49B9a7d95453E34E2c7A056' as Address,
  id: '0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29' as Hex,
  loan: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2' as Address,
  collateral: '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0' as Address,
  oracle: '0x20a078F9940dC05C46De4153D1bCbd54D2b5b151' as Address,
  irm: '0x81B7cC9523B30429110282d90db2fa90ff443d91' as Address,
  lltv: 980000000000000000n,
  url: 'https://lend.lido.fi/markets/eth',
} as const;
export const LIDO_LEND_COVERAGE = 'Ethereum Lido Lend WETH lending vault, direct market supplies, and wstETH-backed WETH borrowing. Includes active, activating and dust collateral; only active collateral supports borrowing. Excludes linked wallets and unclaimed incentives. Lido staking yield is shown separately from lending interest.';
export const lidoLendReceiptTokens = (network: string): Address[] => network === 'ethereum' ? [LIDO_LEND.vault] : [];
