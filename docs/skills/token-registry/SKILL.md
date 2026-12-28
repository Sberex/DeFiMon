---
name: token-registry
description: Add, classify, tag or review coins in config/token-matches.json (categories, BTC/ETH pegs, price and yield sources, spam exceptions). Use for new tokens, missing coins, wrong categories, 0% or negative intrinsic APR, or real coins shown as spam.
---

# Coins in DeFiMon

`config/token-matches.json` is the only list of coins. Pendle's PT, YT, SY and LP coins come from `analysis/pendle-assets.json`. No coin list may exist in the
code and no coin may be listed in `config/config.json` (owner's rule, tested by `tests/asset-registry.test.ts`). The format is in
[token-registry.md](../../assets/token-registry.md), the classification method in [asset-classification-methodology.md](../../assets/asset-classification-methodology.md).

## Add a coin

1. **Find the contract** on every supported network from the issuer's own page, then CoinMarketCap (first source) and CoinGecko. Chainlink's CCIP directory also lists addresses per chain.
2. **Read each contract on chain:** name, symbol, decimals. The same address can be another coin on another network, and the same ticker another coin on the same one.
3. **Look for an existing group** by address. Add the network there instead of making a second group. Coins from different bridges stay separate. Ask the owner before merging two groups.
4. **Choose the category** by at least 28 days of daily prices: about $1 is `Stablecoin`, slowly rising with a yield source that can be verified is `Savings stablecoin`, everything else `Other`. Ask when it is unclear.
5. **Add the peg** where it holds: `BTC` or `ETH` for coins that redeem one to one, `Savings BTC` or `Savings ETH` for shares that grow against it. Check with a price, because a name proves nothing. Add `_follows`, `_issuer` and `_backing` where they apply, and for a stablecoin that Pharos grades the link in `Safety Score`.
6. **Price source:** a Chainlink feed, Ethereum first. Skip a coin without a reliable USD price and write the reason down.
7. **Yield source** (`_intrinsicOracles`) for every coin that grows, also staked coins of category Other. Verify it now and 30 days ago.
8. Run `npm run check:config`, `npx vitest run tests/asset-registry.test.ts tests/token-registry.test.ts`, and
   `npm run check:savings-apr -- <group> <network>` for a new yield source.

Pendle coins inherit category, peg and Safety Score from their underlying coin. Never add a PT by hand to give it a category.

## A yield looks wrong

- **Negative:** check the direction of the feed first. "savETH / avETH" answered savETH per avETH, so growth had the wrong sign.
- **0% or Unknown:** the feed may be younger than 30 days or younger than the month in History. Read the coin's own exchange rate for the time before.
- **Different from the issuer's page:** compare the same period, and yearly rate with yearly rate (not APY).
- A growth rate is not a price. A coin can trade 1 to 4% away from its redemption value.

## Review many coins

1. Find the gaps: `scripts/discover-morpho-missing-collateral.ts`, `scripts/discover-morpho-non-ethereum-collateral.ts` and
   `scripts/discover-protocol-missing-collateral.ts --resume`. They look at collateral only, so check the coins that are lent too.
2. Do **not** rerun `scripts/import-cmc-tokens.py` for a review: it takes every top-1,000 coin unchecked and overwrites categories.
3. Leave out funds with leverage, coins whose market value is not confirmed, and coins with little real liquidity ($100,000 was the limit used).
4. Save what was added and what was skipped, each with its reason, in `analysis/<name>-review-<date>.json`.
5. Show the owner the number of coins, networks and doubtful cases, and merge after the yes.

## Real coin shown as spam

The filter ([transaction-spam-filter.md](../../history/transaction-spam-filter.md)) drops coins without a price that only ever arrived. If the
owner says a coin is real, add its contract to `token-matches.json` as `Other`. Don't weaken the filter for one coin.
Look-alike addresses and tickers with hidden letters are attacks: never add them because they look familiar.
