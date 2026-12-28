# BTC-pegged assets

Four asset groups were added to `config/token-matches.json`: **BTCB**, **BTC.b**, **FBTC** and **SolvBTC**. Each carries `_peg: "BTC"` and `_category: "Other"`. The existing Stablecoin/Savings stablecoin categories describe USD stable assets; a Bitcoin peg does not turn these wrappers into USD stablecoins or imply intrinsic savings income.

The existing registry parser retains both `BTC` and `Savings BTC` peg labels. It validates the marker and keeps it outside network/address matches; this addition preserves the concurrent classifications of existing assets. The marker does not merge distinct Bitcoin wrappers or assume they are interchangeable.

## Verified deployments

| Asset | Ethereum | Plasma | Arbitrum | Base | BNB Chain | Arc | Monad | Avalanche |
|---|---|---|---|---|---|---|---|---|
| BTCB | — | — | — | — | ✓ | — | — | — |
| BTC.b | ✓ | — | — | — | — | — | ✓ | ✓ |
| FBTC | ✓ | — | ✓ | ✓ | ✓ | — | — | — |
| SolvBTC | ✓ | — | ✓ | ✓ | ✓ | — | ✓ | ✓ |

A dash means no current issuer-confirmed deployment was identified for this addition, not proof that no historical or third-party bridged representation exists. Only DeFiMon's eight supported networks were in scope.

All **14 configured contracts** were checked on their own mainnets at pinned blocks for deployed code, token name, exact ticker, decimal precision and positive total supply. Every network/address identity is unique in the full registry; **zero duplicate entries** were added. Full addresses, source URLs and verification blocks are in [the evidence file](../../analysis/btc-pegged-assets.json).

BTC.b's current issuer documentation lists `0xb0f70c0bd6fd87dbeb7c10dc692a2a6106817072` on Ethereum and Monad, and `0x152b9d0fdc40c096757f570a51e494bd4b943e50` on Avalanche. Older bridge listings were not substituted for these contracts. SolvBTC is distinct from xSolvBTC and other yield-bearing wrappers; a CoinMarketCap URL containing `solvbtc` currently resolves to xSolvBTC and was not used as SolvBTC contract evidence.

Sources:

- [BTC.b issuer contract addresses](https://docs.lombard.finance/learn/transparency/smart-contracts) and [issuer asset definitions](https://docs.lombard.finance/learn/products/assets).
- [BTCB CoinGecko metadata](https://api.coingecko.com/api/v3/coins/binance-bitcoin) and [Aave BNB deployment reference](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3BNB.sol).
- [FBTC CoinGecko metadata](https://api.coingecko.com/api/v3/coins/ignition-fbtc) and [Function/FBTC issuer](https://www.fxn.xyz/).
- [SolvBTC CoinGecko metadata](https://api.coingecko.com/api/v3/coins/solv-btc), corroborated by native contract metadata. The linked issuer documentation and application were unavailable from the verification environment; they were not treated as successful contract-source reads.

## Price sources and limitations

The addition contains **11 Chainlink oracle references**, covering **15 unique source/conversion contracts**. Each source was checked for deployed AggregatorV3 responses, decimal precision, exact runtime description, positive complete rounds and documented heartbeat freshness. No proof-of-reserve or NAV attestation was configured as a token price.

- **FBTC:** FBTC/BTC exchange-rate feeds on Ethereum and Arbitrum, multiplied by a same-chain BTC/USD feed. Ethereum is the preferred source for every configured FBTC holding chain.
- **SolvBTC:** SolvBTC/BTC market/reference and exchange-rate feeds on Ethereum, Arbitrum, BNB Chain, Monad and Avalanche, multiplied by BTC/USD. The existing deterministic policy prefers Ethereum's market/reference quote, including for other holding chains. Neither xSolvBTC nor SolvBTC.BBN feeds are used.
- **BTCB:** BNB Chain Chainlink BTC/USD feed `0x264990fbd0A4796A3E3d8E37C4d5F87a3aCa5Ebf`, explicitly identified as `BTCB_ORACLE` in the Aave V3 BNB address book.
- **BTC.b:** Avalanche Chainlink BTC/USD feed `0x2779D32d5166BAaa2B2b658333bA7e6Ec0C65743`, explicitly identified as `BTCb_ORACLE` in the [Aave V3 Avalanche address book](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Avalanche.sol).

**BTCB and BTC.b use protocol-configured BTC peg benchmarks. These quote BTC/USD and assume the wrapper tracks Bitcoin; they do not measure token-specific secondary-market premiums or depegs.** Their config labels and identity evidence state this limitation. No dedicated Ethereum wrapper price feed was verified for those two assets. Their benchmark sources are on BNB Chain and Avalanche respectively.

`_peg` itself does not set a price, disable freshness checks, change liquidation oracles, or infer yield. Existing reporting rules remain in force: an unavailable configured feed stays unknown; no $1 or hard-coded BTC price is substituted. Prices from the configured paths were successfully retrieved for **all 14 token deployments** using the actual runtime reader. Source chains, blocks and snapshot values are recorded in the evidence file; these are verification observations, not a price-history feature.

Validation completed with configuration checks, TypeScript/production build and **1,031 passing unit tests**. New regression coverage validates the peg marker, rejects malformed values, keeps metadata out of address matching and confirms distinct BTC wrappers are not made interchangeable by sharing a peg.
