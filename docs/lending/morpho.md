# Morpho

Markets, vault deposits and the vaults that a wallet manages. The lookup service: [Morpho Read API](morpho-api.md). Fixed-rate loans: [Morpho Midnight](morpho-midnight.md).

## Accounting

- Morpho uses the public Read API (`https://api.morpho.org/v0/…`) only for market/vault discovery and indicative USD prices on every supported network except Avalanche. See [Morpho Read API](morpho-api.md). Failed requests, incomplete pages, duplicate rows, and malformed/wrong-wallet records are explicit warnings, not a verified empty wallet; a network that the API does not cover is reported as not checked. No API key is required. Newly created/changed positions may be missing until indexed.
- Morpho identities and token decimals are rechecked on the selected network. Market parameters are loaded from canonical Morpho Blue (Ethereum `0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb`, Arbitrum `0x6c247b1F6182318877311737BaC0844bAa518F5e`) and hashed back to the market ID. A vault must be recognized by the factory reported by the official API; V1 vaults must also point to this canonical core. This verifies data identities, not investment safety or curator quality.
- One read-only multicall simulates Morpho market `accrueInterest` before reading market totals and user shares. Supply conversion rounds down; borrowing rounds up, using 1 virtual asset and 1,000,000 virtual shares. Collateral is counted separately from loan-token supply. Loan supply does **not** protect a borrowing position, even within the same market.
- Morpho oracle prices use **1e36** raw-unit scaling. Health matches the protocol’s two floor divisions: `floor(floor(collateral × oraclePrice / 1e36) × LLTV / 1e18) / rounded-up debt`. A reverting oracle gives unknown risk; a successfully read zero price gives zero collateral capacity, as in the protocol. Currency conversion accounts for both tokens’ decimals.
- Morpho vault shares are valued once, without adding their underlying market allocations again. V1 uses the current ERC-4626 conversion. V2 simulates accrual, then reads the user balance, total shares, stored assets, and virtual shares together so fee-share minting and current interest are included. Vault-only holdings have no wallet borrowing liquidation price.
- Morpho USD prices are indicative API prices and may update at a different time than the pinned network block. They never determine health. Missing prices stay unknown; a token is never assumed to be worth $1. A liquidation USD estimate assumes the loan-token price and both balances stay fixed. The collateral/loan oracle ratio is also shown independently of USD valuation.

## Morpho vault deposits and associated vaults

Morpho V1/V2 vault deposits are checked on every network where DeFiMon reads Morpho, using the selected network’s contracts and block. In addition to the depositor lookups, the dashboard finds vaults associated with the searched address even if its vault share balance is zero or the entire vault has no deposits:

- V1 vaults: **creator**, current **curator** and current **owner**.
- V2 vaults: current **curator** and **owner**. The creator of a V2 vault is not known, so a vault whose roles were all transferred is found only through a deposit. Owner is labeled Owner, rather than being relabeled Creator.

Morpho’s API lists only the vaults Morpho promotes, so DeFiMon combines that list with its own (`analysis/morpho-vaults.json`, updated daily from the factories’ on-chain events). See [Morpho Read API](morpho-api.md). Failed lookups, incomplete pages and invalid rows produce incomplete-coverage messages rather than a verified empty list. Deposit and role results are merged by vault contract on the selected network, so the same vault is counted once.

Vault registration and underlying assets are rechecked on-chain. V1 must point to the selected chain’s canonical Morpho core. Current owner/curator roles are read from the vault at the displayed block; stale roles that no longer match are removed. When a role getter is unavailable, the indexed role remains explicitly labeled **API record**, with partial coverage. Historical V1 Creator attribution is an API creation record and is labeled accordingly. Failed balance/factory/accounting checks remain unknown, never a fabricated zero.

Every displayed vault includes its contract, relevant roles, and **Vault assets · all depositors**. These assets are context only. Personal Supplied/Net value/NPL/APR use only the wallet’s current shares converted to underlying assets; managing a $1 million vault with zero personal shares does not add $1 million to the wallet. V2 share balances and assets are read together after simulated accrual, including fee-share minting; no transaction is sent. A zero-share associated vault shows $0 personal supply and no borrowing. An unfunded vault’s lending APR remains unavailable rather than being invented. Ordinary zero-share vaults with no associated role remain omitted. Discovered vault shares continue to be excluded from wallet-token totals to avoid double counting.

**Plasma is marked unsupported for Morpho discovery.** Morpho’s API does not cover chain 9745. This does not prove that no related contracts exist on Plasma. No Ethereum core/factory address is reused there and no empty Plasma Morpho balance is asserted; the page displays the limitation separately.

`npm run diagnose:morpho -- 0xYourWalletAddress ethereum` (or another network) checks holdings and vault roles and reports the associated vault contracts, versions and roles. New vaults may take time to appear. Organization/linked-smart-account relationships are not inferred from branding or curator names. No additional key is required.

## Deposits in a market without a loan

Morpho direct-market positions with positive loan-token supply shares, zero borrowing shares and zero pledged collateral use the vault-style deposit display: Supplied, APR and Monthly interest earned, without loan or liquidation fields. The market's accepted collateral remains separate context and is never added as a personal holding. These positions retain their market IDs/links and direct-market Supply APR; recommendations compare higher supply rates for the loan token, and income is counted once in Total NPL. Positions with any pledged collateral or borrowing keep the lending-position display.

## Deposit and withdraw

Owned or curated Morpho vault cards now link to a [separate transaction page](morpho-vault-actions.md). It supports verified V1/V1.1 and standard V2 vaults on supported Morpho networks, including unlisted vaults when their contracts permit deposits. The page reads the actual vault asset, connects only the wallet selected there, previews amounts and uses Morpho's audited VaultBundlesV1 with bounded approvals, deposit share-price protection, simulation and receipt tracking. The dashboard's wallet lookup stays read-only. See the linked document for verified addresses, V2 gates/adapter compatibility, withdrawal share limits and testing details.

## Live checks

Morpho interfaces, schema reference, share math, and deployment information follow [morpho-org/sdks at 56f1ed6](https://github.com/morpho-org/sdks/tree/56f1ed62827a7aab39d979c0143d1fbf970c37ca).

Repeat a current-state Morpho check for a known active wallet:

```sh
npm run check:morpho -- 0xYourEthereumWalletAddress
```

Morpho validation so far: deterministic calculation/discovery/API/browser tests pass. A live Blue borrower at blocks 26407512–26407513 returned USDC debt and an apyUSD/USDC liquidation ratio, with health near 1.02133. A live V1 Steakhouse USDC holder at block 26407555 returned 48,209.191007 underlying USDC. These were diagnostic reads with manually selected references, **not** successful full official-API wallet discovery; diagnostic USD prices were absent or separately sourced on-chain. V2 behavior is fixture-tested against the official interface and accounting formula; an active Ethereum V2 holder was not verified.

To diagnose a Morpho error on the computer hosting the website, run:

```sh
npm run diagnose:morpho -- 0xYourEthereumWalletAddress
```

This tests the same public API requests and proxy settings as the website, without using the blockchain provider. It reports connection/timeouts, HTTP status, refused parameters, or unexpected responses separately. It does not print provider credentials, proxy credentials, or `.env` contents. The public wallet address is sent to Morpho. A successful test checks discovery only; blockchain reads must still succeed.
