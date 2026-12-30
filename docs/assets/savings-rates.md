# Yield of savings coins and staked coins

The return that a coin earns by itself, apart from what a lender pays for it.

## Formula and sources

Supplied assets marked **Savings stablecoin** in `config/token-matches.json` receive a separate past-month intrinsic rate across supported protocols and networks. So does every other coin with a source in `_intrinsicOracles`: staked ETH and BTC, staked HYPE (kHYPE, wstHYPE, beHYPE), staked AVAX (sAVAX), staked BNB (slisBNB, asBNB) and the bond fund OUSG. Their growth counts in the coin behind them, and OUSG's in dollars. The formula is **(current oracle rate − rate 30 days ago) × 365 / (30 × rate 30 days ago)**. This component adds to protocol Supply APR and matched Merkl supply rewards once, then enters asset monthly earnings, position/protocol NPL, Total NPL and recommendation supply rates through the existing calculations. Plain wallet-token balances are not newly assigned monthly earnings.

Verified sources are configured in the `_intrinsicOracles` lists in `config/token-matches.json`; source identity is matched by network and contract, never by symbol. reUSD uses its verified reUSD/USD NAV adapter, and sUSDS/sDAI/sUSDe use the on-chain canonical redemption rate. Source details show the correct token, oracle/contract, observation dates and observed rates. Missing or invalid old data remains unknown and cannot silently contribute zero earnings. Existing token balances, USD prices and liquidation risk stay separate from this return estimate. See [config/README.md](token-registry.md#savings-token-oracle-sources) for source discovery, validation and archive-provider requirements.

The savings-rate registry also pins Midas’s mHYPER/USD NAV feed and InfiniFi’s iUSD/USD accounting oracle, with their official deployment references in the `_intrinsicOracles` lists in `config/token-matches.json`. Both use current and 30-day-old on-chain prices and the same simple APR formula. InfiniFi’s explicitly configured computed adapter returns round 0, a zero `startedAt`, and the queried block timestamp; its exact `receiptToken()` identity is checked at both blocks. Stored feeds retain their normal freshness checks. Plain iUSD does not earn siUSD/liUSD staking or locking rewards: an unchanged accounting price produces a verified 0% intrinsic APR, while falling prices retain negative growth. Existing token categories are preserved.

If the regular Ethereum provider reports pruned historical state and `ETHEREUM_ARCHIVE_RPC_URL` is unset, savings-rate reads retry once through the public `https://eth.drpc.org` archive endpoint. The fallback independently verifies the network, historical block boundary, oracle identity, units and observations. An explicitly configured archive provider takes precedence; invalid prices/identities never trigger a fallback or become zero earnings. Only public rate-source reads are sent to the fallback, without wallet addresses or credentials. Public endpoint availability can vary; failed historical checks remain unavailable.

### Checking derivative rates

Run `npm run check:savings-apr -- kmHYPE hyperevm` with the relevant group and network. Compare the two block numbers and the redemption amounts in the same units. An APR of 0% means two verified readings were equal. A missing rate means the check could not establish a return.

- The Monad and JitoSOL feeds report coin units per share. MaticX uses the Polygon POL feed. Lido stMATIC uses its Ethereum conversion contract. Neither flat rate proves that exits remain open.
- The sPOL controller must match the token’s own controller at both blocks. Wrapped stLINK reports units of stLINK per share.
- Looped HYPE uses the compact accountant layout and checks its vault, base asset, timestamp and pause state. Kinetiq’s router must return the configured kmHYPE token for its manager. The Hyperbeat lstHYPE pricer uses eight decimals and has no separate publication timestamp.
- wiTRY and stBRL redeem in iTRY and tBRL. Foreign exchange changes against USD are separate from intrinsic APR.

## The page Savings stablecoins

**Recommendations → Savings stablecoins** lists every Savings stablecoin identity in `config/token-matches.json`, once across its configured networks. It opens without checking a wallet. The table links live Pharos grades to each configured asset page and intrinsic APRs to their actual oracle contract or external rate source. Rates reuse the wallet/lending intrinsic-rate service: historical oracles use 30-day simple annualization; other sources retain their documented period. Missing grades show NG; missing or unreadable rate sources show Unavailable. Verified negative rates are preserved. Name, Safety Score and Intrinsic APR column headers toggle sorting in both directions; ungraded assets and unavailable APRs stay last. A name filter and Refresh APRs button are available. Requests run three at a time and use the existing shared five-minute rate cache (one minute for unavailable rates).

## The page Pegged assets

**Research → Pegged assets** sits directly below Savings stablecoins and follows the same layout and filter row. It lists every `config/token-matches.json` group whose `_peg` is **Savings ETH** (first table), then every **Savings BTC** group (second table), once per configured identity. Columns are Name, Networks (every network the group lists), Intrinsic APR and Price oracle / source; there is no Safety Score column. It opens without a wallet and reads each rate from `/api/pegged-assets/:group`, which shares the savings-rate concurrency limit. Rates reuse the wallet/lending intrinsic-rate service and its `savingsApr` formula over the first configured `_intrinsicOracles` source (30-day simple annualization). wstETH, matched by its Ethereum contract, uses Lido's published seven-day staking APR, labelled as such. Groups without a configured source (for example tETH, wBETH, mETH, MRE7ETH and bsdETH) are not queried and show Unavailable; failed reads also stay Unavailable, never zero. Name and Intrinsic APR are sortable within each table; unknown APRs stay at the bottom.

## sUSDai

Supplied **sUSDai** includes a separately labeled **Intrinsic (30d)** APR across all protocol families on Ethereum, Plasma, Arbitrum, and Base. Matching uses the deployed token contract `0x0B2b2B2076d95dda7817e785989fE353fe955ef9`, not a token symbol. Other assets and borrow APR remain unchanged.

The source is Ethereum’s [sUSDai/USDai exchange-rate feed](https://etherscan.io/address/0x0fBE44B96320EBD455FF9CCE0781fA9A83Ddee7a#readContract). Its address is the raw rate source in [Fluid’s pinned Ethereum CappedRateChainlink_SUSDAI deployment](https://github.com/Instadapp/fluid-contracts-public/blob/404d73f91e6806f881f8dabeb30494f93f9e99b7/deployments/mainnet/CappedRateChainlink_SUSDAI.json). The reader verifies Ethereum chain ID, feed description and decimals, and valid positive oracle rounds. It never uses the capped oracle’s maximum permitted APR as earned interest.

```text
intrinsic_APR = (end_exchange_rate / start_exchange_rate - 1)
                × seconds_in_365_days / elapsed_seconds
```

“Last month” means a trailing **30-day lookback**, not the previous calendar month. The reader selects the last oracle observation at or before 30 days ago and the latest available observation, annualizing their actual elapsed time. Oracle updates are discrete: the current reading and the old boundary may each lag by up to three days, and accepted observation windows must span 27–33 days. Details show the actual observation dates, source, and Ethereum reference block. The feed’s existing round records are queried at one current block, including previous aggregator phases when necessary; no archive-node subscription, USD.ai API access, wallet history collection, or database is required. Missing/gapped rounds, stale prices, incompatible feeds, or failed provider reads produce **Unavailable**, never an invented zero. No new domain or key is required beyond the configured Ethereum provider.

The supply cell shows **Estimated total APR**, consisting of current protocol lending APR plus this annualized past-month intrinsic return and any separately matched Merkl incentive APR. This is an approximate combination of different observation periods, not a current combined quote, compounded APY, or USD.ai’s advertised dashboard APY. Share-rate performance can include losses and differs from the USD market price or bridge premium. If the protocol or intrinsic component is unknown, the combined supply APR stays unavailable while verified components remain visible. Unverified Merkl incentives are excluded with a notice as described below. Balances, net value, borrowing rates, health and liquidation prices are not changed by the yield estimate.

The oracle quote is shared across protocol/network lookups and cached for five minutes; unavailable quotes retry after one minute. No wallet address is sent to the oracle. Live verification at Ethereum block **26414491** found sUSDai/USDai rates of about **1.11884234** and **1.12579575** over **30.008 days**, yielding an estimated intrinsic APR of **7.5594%**. This is a verification snapshot, not a hardcoded rate.

To repeat the public check on your host:

```sh
npm run check:susdai-apr
```

## wstETH: Lido staking APR

Recognized wstETH collateral on Ethereum, Plasma, Arbitrum, Base and Binance Smart Chain receives Lido’s current published **seven-day average stETH staking APR** from `https://eth-api.lido.fi/v1/protocol/steth/apr/sma`. The same staking return accrues through wstETH’s stETH exchange rate. The API percentage is divided by 100 once; it is already APR and is not converted from APY. It is added once as a separate intrinsic component to protocol supply APR. Existing matched Merkl rewards remain separate. Monthly interest earned, monthly NPL, protocol/position APR and portfolio totals all use that combined supply rate.

Recognition uses exact chain/contract addresses rather than the ticker. Ethereum, Arbitrum and Base addresses come from `lidofinance/docs@a7b0f5bd52d13e55a7cfcb6bf152bb695ddf304c/docs/deployed-contracts/index.md`; Plasma’s wstETH reserve comes from `bgd-labs/aave-address-book@266429eefae828d52c91ffcb3a75656ab18f7160/src/AaveV3Plasma.sol`. This does not change token categories or existing token-match addresses. Direct wallet tokens, deposits without collateral status and borrowed-token rates are not assigned this collateral income.

The reader verifies Lido’s Ethereum stETH metadata, seven distinct daily observations and their reported mean. The latest report must be no older than 72 hours (Lido reports daily), and observations may not be more than ten days old or future-dated. Valid quotes are shared for five minutes; failed lookups retry after one minute. Missing or stale rates remain unknown instead of zero. The dashboard identifies **Lido staking APR**, its observation dates and a link to Lido, separately from the 30-day savings-token oracle estimates. The server needs access to **eth-api.lido.fi**, with no API key or archive connection required for this rate.

```sh
npm run check:lido-apr
```
