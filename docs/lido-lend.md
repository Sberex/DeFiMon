# Lido Lend

Ethereum support for the production deployment published at https://lend.lido.fi/ (verified 12 December 2026). Lido Lend uses its **own lending core**, not Ethereum Morpho Blue; it is not discovered through api.morpho.org. No Lido Lend contracts are queried on other networks.

| Contract | Ethereum address |
| --- | --- |
| Core | `0x026a770badc7126c7252Ef8d407E5b9C56147491` |
| Controller | `0xCF1B266d320CA9c0d4e13eF2C46465962F040e88` |
| Guardian signals | `0xc8a8CBBF4c55980F85332fD8470DF0fC52d690aC` |
| WETH ERC-4626 vault | `0xd8765FA896be3D30A49B9a7d95453E34E2c7A056` |
| Oracle | `0x20a078F9940dC05C46De4153D1bCbd54D2b5b151` |
| Interest-rate model router | `0x81B7cC9523B30429110282d90db2fa90ff443d91` |

Market ID: `0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29`. Loan: WETH; collateral: wstETH; LLTV: 98%. Both underlying tokens and their existing USD oracle/staking-rate sources were already configured; no duplicate token entries or substitute price feeds were added.

## Sources and verification

- Official production app https://lend.lido.fi/ and its published mainnet configuration in `/assets/v2/index-1UTGWz2R.js` (configuration `$F`, production selector `mainnet`). Local/hoodi configurations in that bundle are deliberately excluded.
- Official market indexer https://lend-indexer.lido.fi/api/markets/0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29 confirms assets, oracle, IRM and LLTV. It is a verification reference, **not a runtime discovery dependency**.
- On Ethereum at block **26615456**, `idToMarketParams`, accrued `market`, vault `asset`, `marketId`, `convertToAssets`, `totalAssets`, `totalSupply` and decimals were read. Market identity and parameters matched the published configuration. The vault returned WETH as its asset and the exact registered market ID.
- Real borrower **0x17704eca9ba19ed723b1ac172f65c09fff53e792**, found through the public indexer, was independently read on-chain at block **26615473**: **89.0887117132 wstETH** total collateral and **88.0045095161 WETH** debt, health factor **1.2417886895**, current borrow APR **1.3072118455%**. These are verification observations, not stored portfolio balances or guaranteed current rates.

## Accounting and risk

Wallet Overview checks direct vault shares, direct core supply shares and the controller's borrower view at the wallet snapshot block. ERC-4626 shares are converted to underlying WETH. The vault receipt is excluded from wallet-token totals even when its protocol read fails; a failed protocol family stays unknown instead of becoming zero. Deposits, debt and income enter the existing wallet and network/protocol summaries once.

Controller collateral is **active + activating + dust**. The total is valued once and receives the existing wstETH intrinsic staking APR once. Borrow capacity uses active collateral only; eligible matured activating collateral is recognized using the official application's time/frozen/quorum-frontier rule. Dust never contributes to capacity. Controller `debtAssets` is authoritative for borrowing. If activation checks fail, borrow capacity is unknown but health and liquidation estimates remain; if the native price oracle fails, balances remain visible while health and liquidation estimates are unavailable. Controller ban/settlement flags are shown as position notes.

Health factor uses the native oracle ratio, **all deposited collateral (active + activating + dust)** and 98% LLTV, matching Lido's app ("All deposited collateral counts here, including collateral still activating. Only active collateral raises your borrow limit — any deposit protects your position from liquidation immediately."). The core market also holds the activating collateral, so liquidation sees it. Using active collateral only made a fresh top-up look like no change (a 26.86 wstETH deposit left HF at 1.02 instead of 2.09 until activation), with the existing integer-floor Morpho-compatible accounting. USD reporting uses the configured USD pricing pipeline separately. A native oracle-ratio liquidation boundary is retained; it is not recomputed from a reporting USD quote.

Lending APR comes from the on-chain interest-rate router after simulated accrual; supplier APR deducts the protocol fee. Vault APR is explicitly an estimate using the current market lending rate, not historical vault performance. Lido staking APR is added separately to wstETH collateral, never to WETH deposits. Unclaimed protocol incentives, linked wallets and third-party wrapped positions are outside this reader's coverage.

Market Discovery/Strategy Search and market comparison include the native market, with accrued WETH supply-minus-debt liquidity. Activation/permissions still constrain actual execution; displayed liquidity is not a deposit or borrowing guarantee. Management links open https://lend.lido.fi/markets/eth. No transaction execution is added.

## Check a wallet

```sh
npm run check:lido-lend -- 0xWallet
```

Requires `ETHEREUM_RPC_URL`. The diagnostic reads on-chain only; it does not persist wallet history, Cookbook entries or test cases. Reader failures sanitize provider errors and keep vault and borrower failures independent.

A separate live vault-holder check at block **26615496** for public wallet `0xfc832da3d688352c0ab1a32136c7fabbb16d66e6` returned **212.1918958373 WETH** underlying, **$312,384.50** at that block's reporting price, and estimated lending APR **1.0295877838%**. This diagnostic also returned `status: ok` and no duplicate direct supply position.

## Validation

The integration passes the production build/type check, **1,041 unit tests** and **149 browser tests**. Focused tests cover activation eligibility, oracle/price failures, independent vault/loan failures, exact receipt accounting, staking-versus-lending yield, native-core market and borrower routing, and the visible vault value/management link in Wallet Overview. Native borrower loading reconciles core debt shares and uses Lido-specific position IDs; it does not query the main Morpho catalog for this deployment.
