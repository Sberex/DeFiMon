# Morpho savings-market borrower analysis

[The scan report](../../analysis/morpho-savings-borrower-scan.json) records the market rankings, selected wallets, all discovered lending-position summaries, APR decisions and test-case eligibility. Qualified snapshots are saved in [Cookbook](../../analysis/cookbook.json), and qualifying wallet addresses are appended to test-cases.json (private, in Google Drive).

## Saved batch: December 8, 2026

- 21 configured savings assets, 29 matching Morpho markets; all market rankings reconciled on-chain.
- 61 borrower selections, representing 57 distinct wallets; 13 markets had fewer than three active borrowers.
- 56 positions above 14% APR saved/refreshed in Cookbook and verified against the final file.
- 21 new test-case addresses with at least three distinct borrowing positions.
- All selected wallets were analysed across the seven supported portfolio networks. Failed Morpho lookups were retried successfully. Three wallets retain Fluid partial statuses because some collateral USD values use liquidation-oracle estimates; those warnings remain in the report.

## Selection and ranking

The input is the 21 savings assets with verified sources in [the candidate rate-source manifest](../../analysis/token-candidate-rate-sources.json). Contract identities are resolved through the current token config across DeFiMon’s Morpho-supported chains. Every matching market is included, regardless of available liquidity or whether it currently has borrowers.

For each market, the existing DeFiMon borrower indexer pins a block, reads current borrower positions and reconciles their aggregate borrow shares against the market’s native total. It falls back to Borrow event history if the API hints do not reconcile. A failed reconciliation never produces a partial “top three.” Debts are ranked in the market’s loan-token units, using verified decimals and the accrued market state.

Up to three active borrowers are retained per market. Markets with fewer active borrowers report the smaller count. A wallet selected by several markets is analysed once, with every source ranking retained.

## Wallet overview analysis and persistence

The script invokes `getCombinedPortfolio`, `readMerklRewards` and `applyMerklApr`, the same loaders and reward matching used by Wallet overview, across all seven portfolio-supported networks. It evaluates all discovered lending positions, including positions outside the source Morpho markets.

Cookbook eligibility uses the shared `positionMonthlyInterest` and `annualizedNplApr` functions:

```text
Position APR = known monthly net interest × 12 / positive net position value
```

Only fully calculable position APRs strictly greater than 14% with a known finite Health factor strictly greater than 1 qualify. The shared Cookbook policy excludes bad-debt positions and retains unread previous snapshots rather than treating missing data as zero. Each saved position contains its actual asset rows, protocol, network and observation block.

Test-case eligibility requires at least `testCases.minimumPositions` distinct positions with positive borrowed balances. This setting lives in [`config/config.json`](../../config/config.json) and defaults to 3. Several borrowed asset rows in one position still count as one position. Deposit-only and zero-balance curator listings do not count. Shared Spark/Morpho views of one holding are deduplicated; separate chains remain separate positions. Existing test-case addresses are retained without adding duplicates. Resuming a batch re-evaluates saved borrowing-position counts against the configured minimum without repeating completed wallet reads.

Markets and wallets have separate observation times; this is a collection of pinned snapshots, not a simultaneous cross-chain state. Protocol coverage and missing rates remain explicit in the report. Complete wallet snapshots are cached locally during the batch, and each completed wallet is checkpointed before moving on.

## Run or resume

```sh
npx tsx scripts/analyse-morpho-savings-borrowers.ts --rank-only
npx tsx scripts/analyse-morpho-savings-borrowers.ts
npx tsx scripts/analyse-morpho-savings-borrowers.ts --retry-partial
```

The script resumes the report’s existing batch, skipping verified rankings and completed wallets. A fresh batch needs a separate saved report/checkpoint. Wallet lookups run with three workers; JSON persistence is serialized to preserve concurrent results. The batch uses the local Wallet overview readers so the test-case rule can count borrowing positions explicitly.

`--retry-partial` rechecks wallets whose protocol coverage is partial or unavailable, using one wallet worker to reduce provider load. Existing test-case additions are retained in the audit. A completed batch means each selected wallet was attempted successfully; remaining partial protocol coverage is reported separately and is not a claim that every holding was discovered.
