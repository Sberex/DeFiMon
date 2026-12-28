# Aave v3, Aave v4 and pools with their code

## Aave v3: main markets and Horizon

Aave v3 on Ethereum also checks **Aave Horizon** through its own addresses provider `0x5D39E06b825C1F2B80bf2756a73e28eFAA128ba0` (Aave address book `dae05acef38c4d2305776695ac81c3cab7437e29`, `AaveV3EthereumHorizon.sol`). Main and Horizon positions are kept separate under Aave v3 and read at one Ethereum block, with each pool’s oracle, rates, enabled collateral and native health factor. One market failing does not discard the other. Horizon accounting tokens are excluded from wallet totals, and its market link opens `proto_horizon_v3`. Existing position totals, recommendations and Cookbook calculations consume the Horizon position. Diagnose with `npm run check:horizon -- 0xWalletAddress`.

Aave v3 uses the pool's native, unweighted `totalCollateralBase` and `totalDebtBase` for the debt-versus-collateral rule. eMode-enabled collateral is recognized using its verified category bitmap and effective liquidation threshold, even when the reserve's ordinary-mode threshold is zero. An unreadable category leaves per-asset LLTV unknown and preserves the user's enabled collateral flag; it never replaces the native collateral total with zero. Health-factor risk labels remain independent of the Bad debt classification.

## Pools with Aave v3's code

**Pools with Aave v3's code** beside Aave's main markets are listed in one table, `server/deployments/aave-pools.ts`: Aave Horizon, SparkLend and HyperLend. Each line holds the addresses, the network, the reader and the lender's name in a market search. The wallet reader, the pool facts, the search, the alerts, the ranking of borrowers, the wallet's token filter and History take the pool from there. Another copy of Aave needs one more line, a description in `config/protocols/` and a logo.

**HyperLend** (`server/adapters/hyperlend.ts`) is such a copy on HyperEVM, checked on 26 December 2026: pool `0x00A89d7a5A02160f20150EbEA7a2b5E4879A1A8b`, version 10 of the pool's code. HyperLoop puts each leveraged position in a contract of its own, and HyperLend's own dashboard does not show it with the other loans. DeFiMon asks HyperLoop's contract (`getUserStrategyManagers`) for the wallet's contracts, keeps those that the wallet still owns, and shows each as a position with its own health factor. If that list cannot be read, the result says that the loops are unknown. HyperLend publishes no contract that lists its efficiency modes, so the pool is asked for them one by one.

## Aave v4

- Aave v4 reads each lending Spoke separately: a healthy position in one market does not protect debt in another. Reserve enumeration includes non-collateral deposits. Current underlying balances come from `getUserSuppliedAssets`; debt from `getUserTotalDebt` includes drawn and risk-premium debt.
- V4 account Value units are **USD × 1e26**; `totalDebtValueRay` is **USD × 1e53**; health factor and average collateral factor are **1e18** scaled. These differ from v3. The reader checks that the market oracle uses the required 8-decimal USD precision before converting native USD account totals.
- V4 liquidation estimates use `getDynamicReserveConfig(reserveId, userPosition.dynamicConfigKey)`, not the reserve’s newest configuration key. Repeated underlying assets are merged with enabled-only collateral weights, so price scenarios account for the token appearing on both sides of the position. Native health stays authoritative.
- V4 tokenized-deposit balances use ERC-4626 `convertToAssets` once. A matching reserve for the exact Hub/asset pair supplies the USD oracle price. Deposit-only tokens have no borrowing or collateral liquidation risk. Missing feeds or failed market reads are explicit partial/unknown results, not zero balances.
- V4 estimates assume prices of other tokens, balances, and the current premium debt stay fixed. Future interest, risk-premium changes, user actions that refresh settings, and protocol rounding can change the boundary.

## Aave v4 deployments

Aave v4 deployments are pinned from the [official address book at b8c801a](https://github.com/bgd-labs/aave-address-book/blob/b8c801a413c4b934afaf7976d2ddc5fbada6dce6/src/AaveV4Ethereum.sol). The three Spokes of the Sentora Hub and the USAT tokenized deposit were added on 25 December 2026 from version 5.4.1 of its npm package (`@aave-dao/aave-address-book`, `AaveV4EthereumSentoraCurated`). Interfaces and normalization follow [Aave v4 at 8be3e0d](https://github.com/aave/aave-v4/tree/8be3e0d59efc23cd1d4664a88743340533dd5a0c/src/spoke), especially `ISpoke.sol` and `libraries/SpokeUtils.sol`. Lists are checked into `server/deployments/aave-v4.ts`; the application never loads executable configuration from a remote source at runtime.

### Base

Base discovery includes the MAG7 lending Spoke (`0x17905Db0e4A3514467539956c084180616AE7B8D`) and EQUITIES USDC tokenization Spoke (`0x7081CE7EB1282c53CF38EA9B622f6269cb8FeFDc`) from the [official address book snapshot](https://github.com/bgd-labs/aave-address-book/blob/967c772c19c63c8728c2a3bcf34f6bd5b0ff9abe/src/AaveV4Base.sol). Treasury infrastructure is excluded. Wallet overview, market readers and borrower analysis use these Base contracts; tokenization receipts are excluded from liquid wallet totals. The existing adapter reads reserve token precision, oracle prices, premium-inclusive debt and native health at one Base block.

Run `npm run check:aave-v4 -- 0xWallet base` for a read-only check. On 2026-12-11, block 68976895 verified wallet `0x523b27014b865c4d8f3dac9c6e3b1bad13d22b87` with 2,000 SPCXc collateral, 100,893.353562 USDC debt, a 1.50627 health factor and approximately $175,392.44 net value. These are snapshot observations; balances and prices can change.

## Live checks

Aave v4 live checks confirmed 14 lending contracts and 37 tokenized-deposit balance readers on Ethereum. The three Spokes of the Sentora Hub were checked on 25 December 2026 with a public wallet that lends and borrows there. A live Main-market borrower at block 26407382 returned wstETH collateral, USDC/USDT debt, and a native health factor near 4.10645, with estimated collateral liquidation prices. The second wallet in `analysis/test-cases.json` had no covered direct v4 positions at block 26407366. Tokenized-deposit conversion/valuation interfaces were also checked against live contract-wide supply; an individual active tokenized holder was not independently validated. Historical transfer discovery was limited by the public provider’s archive policy; current-state wallet lookup does not require historical logs.

Repeat a current-state check with a known active v4 wallet:

```sh
npm run check:aave-v4 -- 0xYourEthereumWalletAddress
```

Like the Fluid check, this reports the selected block and result and exits unsuccessfully for incomplete or empty portfolios. It does not store a balance history.
