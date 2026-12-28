# Chainlink USD valuation

Each asset group in `config/token-matches.json` can contain `_priceOracles`. These sources establish a **reporting USD price** for every configured contract in that group, regardless of the chain holding the position. They are independent of `_intrinsicOracles`, which measure 30-day share-rate growth for savings assets.

## Sources and identity

The import scans Chainlink's official reference-data catalogs for Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad and Avalanche. The initial import adds **644 feed references to 167 asset groups**. Those references and their USD conversion feeds contain **587 unique network/contract pairs**, all checked on their respective mainnets. The audit records one stale alternative answer at validation time; runtime freshness checks apply to every quote. All 167 preferred asset prices passed the runtime quote checks.

Matching requires the catalog's base asset and reviewed identity metadata from the existing CoinGecko/CoinMarketCap contract records, an explicit native-wrapper/name alias, or the exact previously verified intrinsic-oracle address. Tickers alone do not establish identity. For example, Falcon USDf is distinct from Aster USDF, legacy FRAX is distinct from the governance token formerly called FXS, and Smooth Love Potion is distinct from SIVO's SLP vault.

[Discovery results](../../analysis/chainlink-price-oracles.json) include every scanned catalog, counts, unmatched assets, and candidates requiring identity review. [Contract validation](../../analysis/chainlink-price-validation.json) records the exact source descriptions, units, update timestamps, block numbers and freshness observations. Unmatched assets retain their existing valuation sources; the importer does not invent feeds or assume a stablecoin peg. Data Streams requiring signed reports, reserve attestations, and feeds without a verified USD conversion path are outside this AggregatorV3 reader.

## Configuration

A source records `network`, `kind: "chainlink"`, `address`, live `description`, `decimals`, `heartbeatSeconds`, `baseAsset`, `quoteAsset`, `label`, the official `catalogUrl` and `feedPath`, and `identityEvidence`. A ratio feed also supplies a same-chain `quoteFeed` containing the quote asset's USD feed address, description, units and heartbeat. Primary and secondary/SVR feed contracts are retained as references; a deterministic preferred feed is used for calculation.

An optional `marketHours: "24/5"` marks a stock feed that stops while the US stock market is closed. Weekends and exchange holidays then do not count towards its age (`server/market-hours.ts`). Robinhood stock tokens without a feed use Robinhood's own token price: see [Robinhood Chain support](../networks/robinhood-chain.md).

Selection is:

1. If any Ethereum source exists for the group, use an Ethereum source for **all** supported chains.
2. Otherwise prefer a source on the holding's chain, then the first configured supported chain in network order.
3. Within that chain prefer direct USD over ratio conversions, standard feeds over SVR variants, and non-calculated feeds over calculated variants, with a deterministic path/address tie-break.

An unavailable preferred Ethereum feed does **not** trigger substitution with a local protocol oracle, a price API, or a feed on another chain. The affected USD value becomes unknown. Cross-chain feed snapshots carry their own source block and update time; an Ethereum block number is never passed to another chain.

The reader verifies chain ID, source description, decimal precision, positive finite answer, round completeness, nonzero timestamps, answer age against the documented heartbeat plus 300 seconds, and source block freshness. Arbitrum and Base feeds additionally require an up sequencer with a completed one-hour recovery grace period. Prices are cached briefly in memory; no oracle price histories or wallet balances are added to token configuration.

## Calculations

- Supplied USD = sum of supplied token quantities × selected USD prices.
- Borrowed USD = sum of borrowed token quantities × selected USD prices.
- Wallet USD, network totals, portfolio Net value and newly saved Cookbook entries use the same reporting prices.
- Monthly income/cost = token quantity × applicable APR ÷ 12 × reporting price. Accumulated rewards do not become forecast income.
- Uniswap principal and unclaimed fees, Pendle accounting-asset conversions/rewards, and unclaimed/pending Merkl rewards use the shared price reader.
- If a configured feed fails, readable quantities and other known valuations remain available. Unpriced amounts are excluded and labelled incomplete, rather than represented as $0.

Ratio prices are multiplied by the observed quote-asset USD price, with both legs validated independently. **PST is a reviewed catalog exception:** feed `0x4BE50bE32dB1510240d542f77c5B36Ca0D0965E6` returns USDC per PST even though its catalog metadata labels the quote USD. Its reporting price explicitly multiplies by the Ethereum USDC/USD feed.

The result of a liquidity pool over the last 30 days uses today's prices for both of its readings ([liquidity pools](../amms/liquidity-pools.md)), so it needs no historical price.

## Protocol risk remains independent

Health factors, LLTV rules and liquidation boundaries continue to use the lender's own risk oracle and account state. Reporting prices do not change a smart contract's liquidation trigger. Original `protocolPriceUsd` and `protocolDebtUsd` values are retained for liquidation scenarios, while displayed balance values and income use Chainlink reporting prices. Price cells link to the selected source and display additional precision near $1.

Saved historical snapshots retain the valuations captured when they were analysed; refreshing a wallet creates a newly valued result rather than rewriting its history.

## Refreshing the source metadata

```sh
python3 scripts/discover-chainlink-prices.py --apply
npx tsx scripts/check-chainlink-prices.ts --apply
npm run check:config
```

The importer can reuse downloaded catalogs through `--catalog-dir`. Remove/refresh those files to fetch a new official catalog snapshot. Contract checks use configured mainnet RPCs (with a public Ethereum endpoint when no Ethereum RPC is supplied to this diagnostic). Runtime reads use the application's configured RPCs. Review identity conflicts and validation results before committing source changes.

## One price for a coin at every lender

**One price for a coin at every lender** (Manifest rule 91, `server/usd-valuation.ts`, `server/market-prices.ts`). Net value, Monthly NPL and APR use the same price for a coin at all lenders of a network and in the wallet beside them: the configured Chainlink or Robinhood source, else DefiLlama's market price (not older than 60 minutes, confidence at least 90%), else the price of the lender that holds most of it. The page names the source: `Chainlink · <network>`, `Market price` or `Price of <lender>`. The lender's own price stays on the asset as `protocolPriceUsd` and is used only for its health factor and liquidation price.
