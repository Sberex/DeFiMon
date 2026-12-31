# Morpho vault Deposit / Withdraw page

Every displayed Morpho V1/V1.1 and V2 vault on supported networks links to its standalone DeFiMon page, including depositor-only, creator-only, owned and curated vaults. Links appear in Wallet overview, Alerts, Cookbook, Risk assessment, Recommendations and discovered vault results:

```text
/?page=morpho-vault&network=ethereum&vault=0xF03F45AFB809412649Bfb879105517e39e28d406
```

This query-based route also works with GitHub Pages project paths and page reloads. The normal wallet dashboard remains read-only. Wallet connection and signing are available only on this separate page, after the user requests them.

## Contract discovery and asset identity

The backend verifies chain ID and registration against pinned official factories, then reads the vault name, asset, owner, curator, share precision, total assets and wallet balances on chain at one block. Factory and transaction bundle deployments are pinned from [Morpho's SDK](https://github.com/morpho-org/sdks/blob/139ecfe925f61b48b3f06c0eb9add6e5bc6717c4/packages/morpho-ts/src/addresses.ts); legacy Ethereum/Base V1 factories come from [this earlier SDK revision](https://github.com/morpho-org/sdks/blob/c4c4a7e36a54f23394f3afe8b896c2540da0b39e/packages/blue-sdk/src/addresses.ts). Supported networks are Ethereum, Arbitrum, Base, Arc and Monad, where those deployments exist.

The asset is always taken from `asset()`, with token precision read from that contract. It is not inferred from a vault name, URL slug or screenshot. In particular:

- Sberex USDC, `0xF03F45AFB809412649Bfb879105517e39e28d406`, uses Ethereum USDC, `0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48`.
- Sberex USDCV, `0x5285047B35b357157f3948925ac604FcCa4850a8`, uses `0x5422374B27757da72d5265cC745ea906E0446634`, not USDC. The supplied deposit guide's assumed USDC asset must not be used for this vault.

No Morpho website listing flag is used as an on-chain deposit permission. Official factory registration establishes contract provenance; it is not an endorsement of the vault's asset, configuration or curator.

## Deposits

"Connect wallet" in the header, and "Connect wallet to deposit" in the form, open one window with the wallets in this browser. Account access is requested only after selecting a wallet. The window supports waiting, cancellation and retry; late responses to a closed connection request cannot reconnect the page. Without a wallet it shows where to get one, and on a phone it opens the same vault in a wallet app: [Which wallets work](../operations/wallet-sign-in.md#which-wallets-work).

The wallet is then asked to change to the vault's network. When it does not have that network, it is asked to add it first (`changeWalletNetwork` in `src/vault-wallet.ts`), with the network's own coin and a public node; the person agrees in the wallet. If the wallet changes to another network later, the form closes and says so, and opens again without a new connection when the wallet is back on the vault's network.

The connected account opens a menu for copying its address, viewing it on the chain explorer, switching wallets and disconnecting. Disconnect clears the local account, balances, entered amount and quote. It does not revoke token approvals or cancel submitted transactions; pending transaction links remain available. Extension site permissions are managed in the wallet itself. WalletConnect QR sessions are not enabled by this browser-wallet interface.

1. Connect an injected EIP-1193 wallet (including EIP-6963 discovery) and switch to the vault network with wallet consent.
2. Enter an amount in the verified underlying asset's decimal units. No native-token transfer or wrapping is requested.
3. Review `previewDeposit`, asset identity, recipient, spender, share bound and five-minute deadline.
4. Approve **only the deposit amount** to the official `VaultBundlesV1` contract. If an incompatible nonzero allowance exists, reset it to zero first. Each approval requires a separate wallet confirmation.
5. Review again after the approval confirms. Simulate the exact deposit transaction using the connected wallet's `eth_call`, then request its signature.
6. Wait for the receipt and refresh balances.

Deposits use the audited [`vaultBundlesV1Deposit`](https://github.com/morpho-org/bundles/blob/ba58e7a57a773a145218192ba30ac3ab6142b527/src/vault/VaultBundlesV1.sol) entrypoint, without permit signatures, with zero referral fee and a zero referral recipient. Shares are minted to `msg.sender`, the connected wallet. No recipient supplied in a URL or API request is accepted.

The quote sets an upper bound on assets per share, scaled by 1e27. The minimum shares shown in the review are `ceil(assets × 1e27 / maxSharePriceE27)`. This bound is enforced atomically by the bundle. Slippage defaults to 0.50% and is limited to 0–1%.

Deposit Max fills the exact underlying-token wallet balance, limited by a positive V1 deposit capacity when present. If V1 reports zero capacity, Max still fills the balance and the page explains that deposits are closed; Review is disabled. This does not override the contract's allocation limits or permissions. V2 has no advertised numeric maximum, so Max uses the wallet balance and quotes still check gates and execution. Max is unavailable while balances refresh.

## Withdrawals

The input is an exact amount of the underlying asset to receive. The quote uses `previewWithdraw` and checks ownership and, for V1, available withdrawal capacity. It calculates an upper share bound from the preview and selected slippage, capped at the wallet's share balance.

The user approves **exactly that share bound** to `VaultBundlesV1`. Existing oversized or unlimited allowances must be reset before continuing. The standard vault's share allowance therefore limits the number of shares the bundle can burn. The bundle calls `withdraw(assets, ..., msg.sender)` and transfers the exact assets back to the connected wallet, with zero referral fee and a five-minute deadline. Insufficient liquidity or an excessive share burn reverts the transaction. The bundle does not itself implement a withdrawal price check; the exact bounded share allowance provides that constraint.

The Max button chooses the lesser of owned asset value and known withdrawal capacity. This is an asset-amount withdrawal; a small residual share balance may remain due to rounding or accrual. No in-kind redemption, forced withdrawal or portfolio reallocation is performed.

## V2 permissions and compatibility

V2 intentionally returns zero for `maxDeposit`, `maxMint`, `maxWithdraw` and `maxRedeem`. Those zero values are not used to disable transactions. The page checks V2 share/asset gates for the actual receiver, share owner and bundle, and simulations remain authoritative for execution.

The audited VaultBundlesV1 supports Vault V2 adapters from the `MorphoMarketV1AdapterV2` and `MorphoVaultV1Adapter` families. The backend and connected wallet verify those adapters against pinned official factories. Unsupported or unverifiable adapter configurations are disabled. Gate configurations that reject the bundle in the preflight checks are also disabled; no gate, allocation limit or liquidity rule is bypassed.

## Wallet and transaction lifecycle

- The looked-up dashboard wallet is never automatically connected or used as a signer.
- All transaction recipients and spender addresses come from the fixed transaction builder and verified contract identity. The backend cannot request an arbitrary wallet transaction.
- Before each signing request, the connected wallet independently checks chain, account, factory registration, underlying asset and bundle code. V2 adapters are rechecked too.
- Account/network changes invalidate transaction quotes. Amount, action and slippage changes also require a fresh review.
- No signing request follows a failed simulation. Cancellation remains recoverable.
- A submitted transaction is shown by hash. Another transaction cannot be submitted while its confirmation is pending; confirmation can be checked without re-sending it.
- Balances are refreshed after receipts. Rate availability does not determine whether a transaction quote can be produced.
- The backend only reads contracts and creates unsigned quotes. It holds no keys and never broadcasts a transaction.

## Validation

Automated tests cover amount precision, factory provenance, V1 capacity, V2 zero maximums and gates, deposit share bounds, withdrawal approval bounds, arbitrary spender rejection, simulations before signing, account changes, oversized allowance resets, wallet rejection, static-host routes and mobile layout. Live RPC checks use the reference vaults and test address `0x5cA1ab1e0000000000000000000000000000beef`; no mainnet funds are moved by those checks.


The reference vault's real approve/deposit/withdraw path was also executed on a local Anvil fork: 1 USDC deposited, 0.5 USDC withdrawn, with token and share balances reconciled and **zero mainnet transactions**. To repeat, install Anvil and run `npm run check:morpho-vault-fork` with `ETHEREUM_RPC_URL` configured (`ANVIL_PATH` may point to the executable). The script starts only a localhost fork, verifies Anvil identity before any mutation and stops it after the test. It never sends a mutation through the upstream provider.
