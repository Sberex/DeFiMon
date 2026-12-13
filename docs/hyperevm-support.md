# HyperEVM (Hyperliquid) support

HyperEVM is the EVM execution layer of the Hyperliquid L1 (chain ID **999**, native currency **HYPE**, wrapped native WHYPE `0x5555555555555555555555555555555555555555`). DefiLlama's "Hyperliquid L1" chain page aggregates the same chain. DeFiMon uses the network key `hyperevm`, matching the existing `config/evm-chains.json` and `config/token-matches.json` key, so the 98 token groups that already listed HyperEVM contracts are active without renaming.

HyperCore balances (perpetuals, spot order-book accounts, HLP, staking) live outside EVM state and are not read.

## RPC

| Endpoint | Pinned block reads | `eth_getLogs` range |
|---|---|---|
| `https://hyperliquid.drpc.org` (default) | Honours historical block numbers (archive reads 2.7M blocks back verified) | 100 blocks on the free plan |
| `https://rpc.hyperliquid.xyz/evm` (official) | Returns the **latest** state for any historical block tag | 1,000 blocks |
| `rpc.hypurrscan.io`, `hyperliquid-json-rpc.stakely.io`, `999.rpc.thirdweb.com` | Same latest-state behaviour as the official endpoint | — |

Checked on 2026-12-13 with WHYPE `totalSupply()` at the current block and 5, 300, 86,400 and 2,700,000 blocks earlier. A provider that ignores block numbers would silently break DeFiMon's one-block snapshot rule and turn 30-day intrinsic rates into 0%, so the default is dRPC. Set `HYPEREVM_RPC_URL` (and optionally `HYPEREVM_ARCHIVE_RPC_URL`, `HYPEREVM_LOGS_RPC_URL`, `HYPEREVM_TRACE_RPC_URL`) for a dedicated provider.

## Supported integrations

| Integration | Deployment source | Contracts |
|---|---|---|
| Morpho | `morpho-org/sdks@1d8e389`, `packages/morpho-ts/src/addresses.ts`, `HyperliquidMainnet` | Core `0x68e37dE8d93d3496ae143F2E900490f6280C57cD`; VaultBundlesV1 `0xB5173417e28482c61C14A4C2e217b158fF0db666`; MetaMorpho factory `0xec051b19d654C48c357dC974376DeB6272f24e53`; Vault V2 factory `0xD7217E5687FF1071356C780b5fe4803D9D967da7`; adapter factories `0xaEff6Ef4B7bbfbAadB18b634A8F11392CBeB72Be` (market V2) and `0xdf5202e29654e02011611A086f15477880580CAc` (vault V1) |
| Euler v2 | `euler-xyz/euler-interfaces@5f9baca`, `addresses/999/CoreAddresses.json` | EVC `0xceAA7cdCD7dDBee8601127a9Abb17A974d613db4`; eVault factory `0xcF5552580fD364cdBBFcB5Ae345f75674c59273A` |
| Pendle | `pendle-finance/pendle-core-v2-public@82e69f0`, `deployments/999-core.json` | Market factories V5 `0x44A2…b128`, V6 `0xB5CD…7BEb`; yield-contract factories V5 `0x523e…6758`, V6 `0x3967…E831` |
| Merkl | Merkl API chain 999 (HyperEVM) | Campaigns matched to the positions above |

All listed contracts had deployed bytecode at HyperEVM block 53,817,821. The Morpho public API indexes chain 999 (markets, vaults and positions).

Not available on HyperEVM, so excluded: Aave v3/v4, Compound v3, Fluid, Spark, Lista, Curve LlamaLend (no official deployment) and Uniswap (no official SDK deployment). HyperLend, HypurrFi, Felix CDP and other HyperEVM-native protocols are separate products that DeFiMon does not read.

## Tokens

- The wallet roster (`server/deployments/wallet-tokens.ts`) adds WHYPE, USDC, USD₮0, kHYPE, wstHYPE, beHYPE, UBTC, UETH, WBTC, weETH, USDe, sUSDe, USDH, feUSD, USDHL, USR and XAUt0, the largest Morpho HyperEVM loan/collateral assets. Symbols and decimals were read on chain.
- 48 existing token groups gained a `hyperevm` address. Each one is the same contract address the group already uses on another chain, and the HyperEVM contract returned the same name and symbol on chain (for example WBTC, weETH, ezETH, SolvBTC, xSolvBTC, ENA, yoUSD, yoETH, yzUSD, USBD and the xStocks). Same-address contracts whose on-chain identity did not match their group (veCRV, a USDT contract, sUSDp, a USN implementation, pufETH under the PUFFER group, two contracts without a symbol and an unconfirmed GUSD) were left out.
- HyperEVM-native assets with no existing group (WHYPE/HYPE, kHYPE, wstHYPE, beHYPE, lstHYPE, UBTC, UETH, USR, cmETH, limUSD) are read in wallets and priced from verified sources, but are not yet matched across chains. Adding them needs an owner decision on category and peg.

## Live validation (2026-12-13)

`npm run check:hyperevm` for a top borrower of the Morpho kHYPE/USDC market at block 53,818,313 returned: Morpho position, collateral 31,206.41 kHYPE ($1,975,160), debt 518,122.49 USDC ($518,067), health factor 2.94, kHYPE liquidation price $21.56; Euler checked with no positions; Pendle checked across 50 HyperEVM markets; wallet tokens HYPE, USD₮0 and JOFF ($1,646). The Morpho numbers match the Morpho API. Market discovery for USDe → USDT returned `ok` for Morpho, Euler and Merkl on HyperEVM.
