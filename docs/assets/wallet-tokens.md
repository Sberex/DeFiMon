# Wallet tokens

Which coins in a wallet are found, how they are priced and what they earn.

## Balances

Wallet overview collapses tokens with a verified, unrounded USD value below $0.01 into a closed **Tokens below $0.01** list within each network and token category. This includes zero values; exactly $0.01 and unknown values stay visible. All tokens continue to contribute to their existing wallet value, category APR and monthly income calculations.

The **Wallet tokens** section is grouped by network. It includes the native coin of every network, the supported ERC-20 token list, and any additional token contracts you enter. sUSDai (`0x0B2b2B2076d95dda7817e785989fE353fe955ef9`) is checked automatically on Ethereum, Plasma, Arbitrum and Base and shown when the wallet has a nonzero balance. Ethereum’s default list includes USDe, USDT, USDC, EUL, COMP, and the user-selected **WFRAX** at `0x04acaf8d2865c0714f79da09645c13fd2888977f`. WFRAX’s symbol and 18 decimals were checked on Ethereum and its address matches Frax’s official deployment list. Other symbols are read from their actual token contracts rather than guessed from names.

**Net value = priced wallet tokens + priced lending deposits − borrowing.** The Total supplied and Total borrowed cards still describe lending positions; ordinary wallet holdings appear in the wallet section. These holdings do not change a borrowing position’s health factor or liquidation rules.

The scanner reads the matching file for supported-network contracts (CMC top-1,000 snapshot filtered to EVM mainnets, plus manual and explicit savings entries). Stablecoin and Savings stablecoin labels appear beside wallet tokens; these labels never assume a $1 price or create an interest estimate. There is no other coin list in the code: every coin DeFiMon treats as an asset is in that file or, for Pendle parts, in `analysis/pendle-assets.json`. It is **not** an indexer that can discover every token ever sent to a wallet. Only nonzero ERC-20 balances are listed; native currency is always shown. To check another token, open **Add another token**, choose its network, paste its contract address, and select **Add token**. Up to 20 additional contracts are allowed per search. Adding/removing a token refreshes the currently displayed wallet; Refresh retains the added contracts. This list stays only in the open page and clears on a page reload.

Balances and token decimals use the same per-network block as lending positions. Prices first use the selected network’s Aave oracle, then Ethereum’s Chainlink registry where available. A public DefiLlama Coins API lookup supplies remaining prices without an API key. That optional service needs outbound HTTPS access to **`coins.llama.fi`**; it receives network/token addresses, not the searched wallet or provider credentials. Quotes must have matching token decimals, confidence of at least 0.9, and a timestamp within the last hour (with at most five minutes of future clock tolerance). USD prices may update at a different time than the displayed block. No stablecoin is assumed to equal $1.

If a balance, price, or token metadata cannot be read, it stays unknown and warnings identify incomplete coverage. Net value includes only known priced amounts. Lending receipt tokens represented by the supported protocol readers (Aave v3 aTokens, Aave v4 tokenized deposits, Compound v3 receipts, Fluid fTokens, and discovered Morpho vault shares) are excluded from wallet totals. If the receipt-token checks fail, ERC-20 values are excluded from the total until they can be checked; native currency remains independent.

Token-list provenance is recorded in [config/README.md](../operations/settings.md), with Uniswap’s upstream GPL-3.0 license included in `config/token-matches.uniswap.LICENSE`. Live Ethereum validation read native ETH and ERC-20 balances and valued ETH, USDe, and COMP using on-chain prices.

## Categories

**Wallet tokens** is split into **Interest bearing tokens** first and **Other tokens** second. Each category is grouped by network; tokens within each network/category are sorted by USD value, largest first, with unpriced tokens last. Interest bearing tokens contains all configured Savings stablecoins plus the user-confirmed wallet-held wstETH and Pendle PT. Other tokens includes ordinary stablecoins, native currency, other assets and YT, with no fixed intrinsic wallet income assigned.

## Income

Each interest-bearing row shows intrinsic APR and estimated monthly income in token-equivalent and USD units. Savings stablecoins use the **same rate resolver and source quotes as lending positions**: existing sUSDai oracle rounds, or verified 30-day rate/redemption snapshots for other configured savings assets. wstETH uses Lido’s seven-day staking APR. PT uses its verified Pendle Implied APY as a simple yearly rate, becoming zero after verified expiry. A source quote already obtained for the same token in a lending position is reused; the lending protocol’s own supply APR is never copied into a wallet holding.

Monthly wallet earnings = **current wallet USD value × intrinsic APR ÷ 12**. Category APR = **sum of monthly wallet earnings × 12 ÷ category USD value**, so it is weighted by current USD value rather than the number of tokens. The category summary spans all supported networks and each nonempty network shows its own summary. Receipt/debt tokens excluded from wallet value are excluded from wallet income too; their underlying protocol income is already counted under lending. Other-token price failures do not invalidate verified wallet income, while unreadable yield-token balances, unresolved receipt checks, missing yield rates or missing yield-token USD values remain unknown rather than zero.

When category checks are incomplete, the category and network summaries display **known monthly earnings** and **partial APR = known monthly earnings × 12 ÷ known category value**, explicitly labelled partial. Unknown income is omitted, not replaced with zero; no readable income leaves the summary unavailable. Strict totals remain unknown for completeness checks. Configured savings receipt tokens can show their verified intrinsic rate for reference while their value and income stay excluded from wallet totals. For steakUSDC, the canonical Morpho V2 vault's `convertToAssets` rate in USDC is verified at current and 30-day-old blocks; its historical share growth differs from the current Morpho allocation APR and must not be added again to the vault's own income.

**Total NPL = protocol monthly earned interest + interest-bearing wallet monthly earnings − protocol monthly borrowing costs. Portfolio APR = Total NPL × 12 ÷ existing Net value.** Net value continues to count each wallet token once. Pendle tokens displayed in both the Pendle section and Wallet tokens do not add a second value or a second income contribution. No wallet balance history or database is introduced; the figures are current-state estimates using fixed balances, prices and rates. `npm run diagnose:npl -- 0xWallet` now includes wallet income and its missing-data explanations.

## Failed reads

Wallet discovery retries a failed balance batch once with a smaller batch size, or retries only failed balance rows while retaining successful reads, at the same pinned block. Native balances, receipt registries, held-token metadata and Euler/Lista receipt classification also get one additional attempt. Persistent failures retain unknown balances and receipt exclusions. `interestDiscoveryIssues` identifies the failed token or receipt registry without exposing RPC errors or credentials. Pendle completeness is tracked separately from savings-token/receipt completeness; its catalog or PT/YT balance warning identifies Pendle rather than suggesting that all receipt checks failed. A successful refresh clears the failed-check diagnostics.

## Check a wallet

A standalone balance diagnostic is available:

```sh
npm run check:wallet -- 0xYourWalletAddress ethereum
npm run check:wallet -- 0xYourWalletAddress plasma
npm run check:wallet -- 0xYourWalletAddress arbitrum
```

The API accepts extra contracts as `tokens=ethereum:0xTokenAddress,plasma:0xTokenAddress,arbitrum:0xTokenAddress` alongside `chain=all` (or a per-network request). Contract inputs are validated and deduplicated; no provider URL can be supplied through this parameter.
