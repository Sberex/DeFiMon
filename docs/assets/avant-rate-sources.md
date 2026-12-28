# Avant token identities and 30-day intrinsic APR

The nine Avant token groups are registered in [token-matches.json](../../config/token-matches.json). avUSD is a Stablecoin; savUSD and avUSDx are Savings stablecoins. avBTC, savBTC, avBTCx, avETH, savETH and avETHx are Other, as requested. Existing avUSD Pharos metadata is preserved under its official mixed-case symbol (previously `AVUSD`).

Token addresses come from Avant’s [contract directory](https://docs.avantprotocol.com/security/contract-addresses) and [official app](https://app.avantprotocol.com/transparency?product=avusd). The directory distinguishes token contracts from issuance managers, cooldown silos, bridge pools and adapters. Only token contracts are added. The config holds EVM addresses; Movement and Stellar deployments use other address formats and are outside its schema. Existing savUSD deployments are preserved, including Arbitrum, which is listed in the official app. The nine groups cover 41 contracts across 12 EVM chains.

## Rate sources

savETH's home vault is on Ethereum. Chainlink's feed "savETH / avETH Exchange Rate" on Arbitrum answers the other way round: 0.93489 on 28 December 2026, while the vault gives 1.06976 avETH for one savETH. Until that day DeFiMon used the feed, so savETH's growth of 4.4% a year counted as a loss of 4.3%.

Both USD savings tokens originate on Avalanche (chain ID 43114). Their bridged deployments use the same canonical home-chain exchange rate, resolved through the exact configured chain/address group.

| Asset | Rate contract | Observation | Denomination |
| --- | --- | --- | --- |
| savUSD | [0x06d47f3fb376649c3a9dafe069b3d6e35572219e](https://snowtrace.io/address/0x06d47f3fb376649c3a9dafe069b3d6e35572219e#readContract) | `convertToAssets(10 ** shareDecimals)` | avUSD per whole savUSD share |
| savETH | [0xda06ee2dacf9245aa80072a4407debdea0d7e341](https://etherscan.io/address/0xda06ee2dacf9245aa80072a4407debdea0d7e341#readContract) | `convertToAssets(10 ** shareDecimals)` | avETH per whole savETH share |
| avUSDx | [0x7b4e8103bddd5bca79513fda22892bee53ba9777](https://snowtrace.io/address/0x7b4e8103bddd5bca79513fda22892bee53ba9777#readContract) | `lastPrice()` | avUSD per avUSDx, scaled by 10^18 |

For savUSD, both observations verify `asset()` against canonical avUSD (`0x24de8771bc5ddb3362db529fc3358f2df3a0e346`), share decimals and underlying decimals.

For avUSDx, both observations verify the published [RequestsManagerV2](https://snowtrace.io/address/0x74d2df56bf72b191a2a759255403c373d20cd1ae#readContract): `ISSUE_TOKEN_ADDRESS()` must match canonical avUSDx (`0xdd1cdfa52e7d8474d434cd016fd346701db6b3b9`), `PRICE_STORAGE()` must match the configured rate contract, `PRECISION()` must equal 10^18, and canonical avUSD must be an allowed collateral. Both token decimals must be 18. The rate must be positive, dated, not in the future and at most eight days old at each sampled block. This accommodates Avant’s weekly rate updates without accepting indefinitely stale observations.

The reader locates the latest block and the last block at or before its timestamp minus 30 days, then calculates:

```text
Intrinsic APR = (end rate / start rate - 1) × 365 / 30
```

This is simple annualized historical growth. It preserves negative growth and excludes lending interest, incentives, compounding and market-price changes. It differs from Avant’s advertised forward-looking daily APY for staked tokens and realized weekly APY for boosted tokens ([Avant APY definitions](https://docs.avantprotocol.com/yield-strategies-and-revenue/apy-metrics)). Weekly observations can predate the exact sample boundaries; the displayed rate is sampled at those blocks. Reported exchange-rate growth does not remove redemption cooldowns or fees, nor does it measure a bridged token’s market-price deviation.

Avalanche is enabled as a rate-source chain, independently of the networks supported for Wallet overview position discovery. The default RPC is `https://api.avax.network/ext/bc/C/rpc`. Optional server variables `AVALANCHE_RPC_URL` and `AVALANCHE_ARCHIVE_RPC_URL` override it. Failed identity, history or freshness checks return unavailable yield rather than zero or an assumed USD peg.

## Reproduce verification

```sh
npx tsx scripts/check-avant.ts
npm run check:savings-apr -- savUSD ethereum
npm run check:savings-apr -- avUSDx ethereum
```

The first command verifies deployed token names, symbols and decimals and saves [the deployment and rate observations](../../analysis/avant-token-sources.json). It also reads both current and 30-day-old rate sources. RPC credentials and raw provider errors are not written to that file.
