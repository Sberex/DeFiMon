# Ethena wallet positions

DeFiMon reads the verified Ethereum deployments of Ethena at the wallet snapshot block. Positions include:

- Wallet-held sENA and sUSDe, converted to their ENA or USDe redemption amounts.
- ENA, sENA, USDe and sUSDe deposited in the canonical Ethena locking contract.
- Underlying ENA or USDe withdrawal claims recorded by the staking vaults after shares have been burned.

The canonical locker is `0x8707f238936c12c309bfc2B9959C35828AcFc512`. Its `stakes(wallet, token)` records separate active and cooling-down amounts. Their sum is converted to underlying assets once for staking-share deposits. Locker withdrawal dates use its current token-specific cooldown parameter. Native staking-vault unstaking is a separate step and may have a separate cooldown.

## Valuation and income

Underlying token amounts are priced through DeFiMon's wallet price sources; USDe is not assumed to equal $1. Wallet-held staking receipt shares are excluded from Wallet tokens totals because their underlying value belongs in Ethena. Ordinary ENA and USDe wallet balances remain separate liquid holdings. Verified Ethena principal enters wallet, protocol and network Net value once.

Current base staking APR uses the active on-chain reward distribution:

`vestingAmount / vestingPeriod × secondsPerYear / totalAssets`

sENA exposes `vestingPeriod()` and sUSDe exposes `VESTING_PERIOD()`. The estimate stops at the current distribution's end. It is an instantaneous annualized vesting rate, not a trailing APY or a guarantee of future distributions. Fixed underlying withdrawal claims have no continuing staking yield. Locked staking shares continue to follow their share redemption rate. Points, locking boosts and campaign rewards are not assigned a cash income value.

Failed balance or conversion reads are reported as unknown holdings; failed prices or rate reads retain verified token amounts and mark the result partially checked. Missing income is not guessed as zero.

The integration excludes rsENA/Mellow restaking, third-party vaults, other LP tokens, and unclaimed campaign rewards. The management link opens Ethena; DeFiMon does not submit transactions for these positions.

## Verification

Run `npm run check:ethena -- 0xWallet` to inspect the read-only, block-pinned adapter result. For `0x523b27014b865c4d8f3dac9c6e3b1bad13d22b87`, block 26606106 verified approximately 5,640,942.58 locked sENA shares redeemable for 5,743,998.95 ENA. Values and balances may change after this snapshot.

References:

- [Ethena official key addresses](https://docs.ethena.fi/technical-design/key-addresses)
- [Ethena locking guide](https://docs.ethena.fi/video-guides/how-to-un-lock-positions)
- [Verified locking contract](https://etherscan.io/address/0x8707f238936c12c309bfc2B9959C35828AcFc512#code)
- [Contract constants](../../server/deployments/ethena.ts)
