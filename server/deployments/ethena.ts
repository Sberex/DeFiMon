import type { Address } from 'viem';
// Ethena official addresses: https://docs.ethena.fi/technical-design/key-addresses
// Lock workflow: https://docs.ethena.fi/video-guides/how-to-un-lock-positions
// EthenaLPStaking's verified source and wallet stake records are read at the same block.
export const ETHENA_ENA = '0x57e114B691Db790C35207b2e685D4A43181e6061' as Address;
export const ETHENA_USDE = '0x4c9EDD5852cd905f086C759E8383e09bff1E68B3' as Address;
export const ETHENA_LOCKER = '0x8707f238936c12c309bfc2B9959C35828AcFc512' as Address;
export const ETHENA_VAULTS = [
  {address:'0x8bE3460A480c80728a8C4D7a5D5303c85ba7B3b9' as Address,symbol:'sENA',asset:ETHENA_ENA,assetSymbol:'ENA',periodGetter:'vestingPeriod' as const},
  {address:'0x9D39A5DE30e57443BfF2A8307A4256c8797A3497' as Address,symbol:'sUSDe',asset:ETHENA_USDE,assetSymbol:'USDe',periodGetter:'VESTING_PERIOD' as const},
] as const;
export const ETHENA_LOCK_TOKENS = [ETHENA_ENA,ETHENA_VAULTS[0].address,ETHENA_USDE,ETHENA_VAULTS[1].address];
export const ETHENA_COVERAGE = 'Ethereum Ethena: directly held sENA/sUSDe, underlying assets waiting in their unstaking silos, and ENA/sENA/USDe/sUSDe in the canonical locking contract. Locked shares and cooling-down shares are converted to underlying assets. Excludes rsENA/Mellow restaking, third-party vaults, other LP tokens, points and unclaimed campaign rewards.';
export const ethenaReceiptTokens = (network:string):Address[] => network==='ethereum'?ETHENA_VAULTS.map(v=>v.address):[];
