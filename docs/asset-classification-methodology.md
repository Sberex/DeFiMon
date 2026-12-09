# Classifying collateral assets by historical USD behaviour

This procedure extends the manual Ethereum review in [token-candidates.json](../analysis/token-candidates.json). It classifies exact token contracts for `config/token-matches.json`; it does not assign a safety grade or predict returns. The first non-Ethereum review is recorded in [morpho-non-ethereum-token-classification.json](../analysis/morpho-non-ethereum-token-classification.json).

## Identity and scope

Start with the collateral contracts in the relevant missing-collateral findings (Morpho or other supported lending protocols). The original scan required **available borrowing liquidity above $1,000**, rather than total market supply. This is the discovery criterion at scan time; it is not a guarantee of current liquidity.

Use **chain ID + contract address**, case-insensitively, as the identity. Check the live chain ID, token metadata and `idToMarketParams(marketId)` against the collateral, loan token and oracle in the findings. For other protocols, verify the corresponding native reserve, vault or pool relationship and its units instead of calling Morpho methods. Retain all relevant market IDs and oracle references in the review artifact.

Before importing, compare exact network/contract pairs with the current config. Preserve existing entries, categories and sources. A shared ticker does not prove equivalence: different vaults called steakUSDC remain separate assets, and PRIME can mean either a gaming token or a USD-denominated vault. Use `symbol#network-addressPrefix` when a group name is already taken. Do not join cross-chain deployments without bridge/issuer evidence.

## Historical USD evidence

1. Request up to **90 days of daily USD observations** for the exact contract from Morpho's GraphQL `assetByAddress(address, chainId).historicalPriceUsd(options)` at `https://api.morpho.org/graphql`. Set `startTimestamp`, `endTimestamp` and `interval: DAY`; retain timestamps and returned prices. When inspecting the schema, include deprecated fields: the API currently marks these fields deprecated.
   When Morpho has no usable history for the exact contract, a DefiLlama exact-contract USD chart (`coins.llama.fi/chart/chain:address`) can supply the daily observations. Require confidence of at least 0.9, an independently collected positive current quote with confidence at least 0.9 and a timestamp within four hours of collection, and the same native-oracle corroboration and coverage checks. Do not substitute another contract merely because its ticker matches.
2. Discard non-positive/non-finite observations. Sort and deduplicate timestamps. Assess the most recent continuous segment, allowing at most **seven days between observations**. Require **at least 21 observations spanning 28 days**, with the last observation no more than **72 hours old**. A newly launched asset with seven days of observations is insufficient.
3. Corroborate the current USD price with the on-chain Morpho oracle at a pinned block: `oracle.price / 10^(36 + loanDecimals - collateralDecimals) × observed loan-token USD price`. Verify the market parameters and decimals first. Do not assume the loan token is worth $1. Reject indexed/current native USD-price disagreement above **5%**. For other protocols, use the native USD feed or convert a verified collateral/loan quote using an observed loan USD price. Normalize accepted ERC-4626 share amounts into the underlying asset units; a smart-pool basket price cannot be treated as a single-asset quote. This checks valuation consistency; the API history and API loan quote are not fully independent data vendors.
4. If indexed history is absent, an independently readable redemption history can supply evidence. For the two Base steakUSDC vaults, sample **31 daily blocks across 30 days**, normalize `convertToAssets(10^shareDecimals)`, and multiply by the **contemporaneous** USDC/USD feed. Verify `asset()` at every sample, actual block timestamps within one hour of the intended daily boundary, positive feed answers and observations no more than three days old at each block. Base USDC/USD: [`0x7e860098f58bbfc8648a4311b374b1d669a2bc6b`](https://basescan.org/address/0x7e860098f58bbfc8648a4311b374b1d669a2bc6b#readContract), eight decimals, description `USDC / USD`. The review artifact retains block numbers, raw redemptions and oracle rounds.
5. An exactly flat indexed series, a token name, a current price, or a collateral/loan ratio alone is insufficient. If historical pricing or the underlying USD source cannot be verified, skip the asset and save the reason. Do not silently use $1, another same-symbol token's oracle, or an unavailable value as zero.

These are explicit review thresholds, not universal definitions of stablecoins. Reassess borderline cases and source quality manually.

## Category decisions

Apply the following decisions in order, after the evidence checks.

| Config category | Evidence |
| --- | --- |
| `Savings stablecoin` | Gradually appreciating USD-valued share, normally with median price between $1 and $2; positive period growth of at least 0.1%; maximum peak-to-trough drawdown no more than 1%; and a verified, token-bound 30-day redemption/NAV source. Review the underlying economics as well as the curve. |
| `Stablecoin` | At least 95% of usable historical observations within $0.95–$1.05, with maximum drawdown no more than 5%, after the savings test. This implements the requested “historically around $1” classification. |
| `Other` | Reliable history with material USD fluctuations in both directions and maximum drawdown above 5%. ETH/BTC/gold wrappers and equity tokens remain Other even if they accrue yield or track their non-USD underlying reliably. |
| Skip | No reliable history, insufficient coverage, conflicting quotes, a suspicious constant series, an unresolved category, or a savings candidate without a verified intrinsic-rate source. |

Maximum drawdown is the largest `1 − price / precedingPeak` in the usable segment. Period growth is `lastPrice / firstPrice − 1`. Store the actual statistics and observations, rather than only the decision.

**Denomination exception:** eTPLUS is a verified USDC-denominated ERC-4626 share worth roughly $930–$938, with a smooth appreciation curve and directly readable redemption history. It is classified Savings stablecoin. A share's high unit price alone does not make it volatile. This exception is recorded explicitly in its review entry.

**Pendle PTs:** five USD-denominated PTs satisfy the historical near-$1 test and are labelled Stablecoin for this review. They are fixed-maturity claims, not perpetual $1 redemption promises. Their approach to maturity is not a generic vault savings rate. Do not attach an ERC-4626 intrinsic source or extrapolate a 30-day price trend into PT yield; use Pendle's live implied APY and maturity rules. An expired PT's classification does not establish current trading liquidity or eligibility for an active strategy.

**LPs:** a USD-pair LP can meet the savings behaviour test, as the reviewed GMX GLV does, but remains exposed to LP losses, fees and protocol risks. The category does not imply a protected principal or guaranteed growth. MUX LPs without verifiable price history are skipped.

## Saving an intrinsic-rate source

For every imported Savings stablecoin, save `_intrinsicOracles` on its exact config group. Sources must pass DeFiMon's existing `createSavingsRateService` reader with a non-null 30-day APR before import.

- **ERC-4626:** configure `kind: erc4626`, the exact source network, vault address, token, and verified `asset()` underlying. Read `convertToAssets(10^shareDecimals)` at actual current and 30-day-old blocks; normalize using the underlying decimals and verify the same underlying at both boundaries. Redemption yield is measured in underlying units. Its USD peg/FX risk is separate.
- **NAV feed:** configure `kind: chainlink` for the compatible interface, address, token, decimals, description, label and explorer evidence. The kind identifies an interface; it does **not** assert that Chainlink operates every feed. Verify attribution through the native market's collateral feed and ensure a composite collateral/loan oracle has not been mistaken for a direct share NAV.
- **Stored aggregator rounds:** GLV and USPC retain readable `getRoundData` histories. Configure `history: rounds` so the reader can find and bracket the 30-day observation without depending on historical archive state. Retain the actual round IDs and timestamps.
- **Archive state:** earnAUSD exposes a compatible share-price adapter with constant round ID 1. Its 30-day history is verified through historical block state; do not configure round-history search. An archive-capable RPC is required for this adapter and the ERC-4626 sources.
- Reject a restricted-caller feed when the shared reader cannot verify public historical observations. In this review, Monad siUSD is skipped despite a promising USD curve.

The simple annualized estimate is:

`intrinsic APR = (endRate / startRate − 1) × 365 / 30`

An APR of `0.06` is 6%. The reader validates positive values, source identity, freshness and historical boundaries, and reports actual observation timestamps. Stored daily aggregator observations can bracket the requested boundary rather than land exactly 30 days apart. This backward-looking estimate is neither compounded APY nor advertised future yield. Protocol supply interest, incentives and accrued reward balances remain separate.

## Review record and validation

The non-Ethereum review artifact contains all 62 candidates, including skips; source and pre-import config hashes; exact contracts; USD histories and statistics; pinned native-market checks; oracle references; added config groups; and verified 30-day savings quotes. Historical data belongs in this analysis artifact, not in the lightweight Pendle identity registry or token config.

The completed review adds **38 chain-specific contracts**: **9 Savings stablecoins**, **5 Stablecoins** and **24 Other assets**, while skipping **24**. All nine savings contracts have verified 30-day sources. Run `npm run check:config`, the relevant token-registry/savings tests, and the build after import. Re-running a review must check exact addresses again rather than append duplicate groups. Preserve unknown values and explicit skip reasons during later refreshes.

## Non-Morpho review and bridged Pendle identities

The [non-Morpho classification report](../analysis/non-morpho-token-classification.json) reviews 41 contracts: 32 token-config additions (29 Other and three Savings stablecoins), one Pendle bridge identity, and eight explicit skips. Source histories, exact-contract price observations, market-oracle checks and rate verifications are retained. Proposed labels in supplemental candidate files never replace the evidence checks.

USCC follows the reviewed denomination exception: its USD NAV share is worth approximately $11.84. The exact token is bound through Aave Horizon `getSourceOfAsset`, the scaled adapter `source()` getter and the underlying six-decimal NAV aggregator. The configured source uses actual stored aggregator rounds, rather than inventing `latestRoundData` on the outer adapter. gAUSD and yzPrime use their canonical ERC-4626 redemption sources. All three pass the shared 30-day reader.

The CHF savings vault remains unresolved under the numeric thresholds: its USD path is outside the near-$1 band, declines rather than appreciating, and has less than 5% maximum drawdown. It is skipped rather than labelled a USD savings asset or assigned an undocumented exception.

A verified Pendle asset belongs in `analysis/pendle-assets.json`, avoiding a duplicate static token-config entry. A bridged PT must **not** be represented as a locally issued PT/YT/SY pair. Optional `bridgedTokens` entries contain only local contract identity, a canonical chain/PT reference and durable bridge-verification references. The canonical pair must already exist, share decimals must match, and native/bridge contract identities must not collide. There are no balances, price histories, APYs or liquidity fields.

For the reviewed BSC OFT PT, verification consists of reciprocal LayerZero peers (BSC endpoint 30102 and Arbitrum endpoint 30110), the Arbitrum adapter's `token()` getter, matching expiry, and the canonical Arbitrum PY factory's `getPT`/`getYT` relationships. Maturity comes from that canonical pair. `registryBridgedPtReferences` resolves these identities separately from native PY references, so registration never invents local SY/YT contracts, local redemption routes or a transferable native implied APY. The reviewed PT is already expired; registration does not make it an active strategy candidate.
