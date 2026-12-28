# Robinhood Chain support

Robinhood Chain is Robinhood's own Ethereum layer 2, built on the Arbitrum stack (chain ID **4663**, native currency **ETH**, WETH `0x0Bd7D308f8E1639FAb988df18A8011f41EAcAD73`, explorer `https://robinhoodchain.blockscout.com`). It carries tokenized US stocks. DeFiMon uses the network key `robinhood`. Everything below was checked on 2026-12-23.

## In DeFiMon

Robinhood Chain is included in combined wallet scans, totals, network breakdowns, market discovery, Cookbook, alerts and Merkl rewards. Supported integrations are **Morpho** (markets and Vault V2), **Spark Savings** (spUSDG), **Lista** (one vault and its markets), **Uniswap** v2/v3/v4 and **Pendle**. Aave, Euler, Fluid and Compound have no deployment there. One stock token can stand for several shares, so these tokens are priced from their Chainlink feed or from Robinhood's own token price, never from the price of one share. History does not replay this network yet. The default RPC is `https://robinhood.drpc.org`; set `ROBINHOOD_RPC_URL` to override it. `npm run check:robinhood -- 0xWallet` reads only this network.

## RPC

| Endpoint | Old blocks | `eth_getLogs` range |
|---|---|---|
| `https://robinhood.drpc.org` (default) | Answers 30 days back | 100 blocks on the free plan |
| `https://rpc.mainnet.chain.robinhood.com` (official) | Keeps between 5,000 and 20,000 blocks, well under an hour | 30,000 blocks |

A block takes about 0.11 seconds. Set `ROBINHOOD_RPC_URL` (and optionally `ROBINHOOD_ARCHIVE_RPC_URL`, `ROBINHOOD_LOGS_RPC_URL`, `ROBINHOOD_TRACE_RPC_URL`) for a dedicated provider.

## Supported integrations

| Integration | Source | Contracts |
|---|---|---|
| Morpho | `morpho-org/sdks@f9e59dd`, `RobinhoodMainnet` | Core `0x9D53d5E3bd5E8d4Cbfa6DB1ca238AEA02E651010`; Vault V2 factory `0x0FBad98595b0186dA120E41f77C102beb49f803c`; no Vault V1 factory |
| Spark Savings | `sparkdotfi/spark-address-registry`, `Robinhood.sol` | spUSDG vault `0xde770c84FE66E063336b31737cFE9790f18c4087`; no SparkLend pool |
| Lista | The vault's own `MOOLAH()` and DefiLlama's adapter | Core `0xE4153Eb04417bE05b8d6B2222E4Cdd8AE674ee76`; one USDG vault `0xb03518022f7845e901F35ea39C64B0904cd36dA8`, deployed without a factory and therefore pinned |
| Uniswap | `Uniswap/sdks@b53374d` | v3 positions `0x73991a25c818bf1f1128deaab1492d45638de0d3`; v4 positions `0x58daec3116aae6d93017baaea7749052e8a04fa7`; v2 factory `0x8bceaa40b9acdfaedf85adf4ff01f5ad6517937f` |
| Pendle | Pendle core deployments for chain 4663 | Market and yield-contract factories in `server/pendle-lp-factories.ts` |
| Merkl | Merkl API, chain 4663 | Campaigns matched to the positions above |

Aave, Euler, Fluid, Compound and Curve LlamaLend have no official deployment here. Perpetual exchanges (Lighter, Arcus) and smaller lending protocols are not read.

**Uniswap v2:** the factory has 171,041 pairs, above the 60,000 limit of the daily pool list, and the explorer's ownership index refused requests from the test environment (403). When both are missing, v2 holdings are shown as unknown. v3 and v4 are read on chain.

**History:** the network is not replayed. DefiLlama's past prices of stock tokens are per share (see below), so past values would be wrong. A wallet's current value here is still counted, marked as having no history.

## Prices of stock tokens

One Robinhood stock token does not always stand for one share. The contract's `uiMultiplier()` was 8 for SNDK, 4 for CRWD and 3 for SOXX, and a little above 1 for funds that pay dividends (EWY 1.077, COST 1.021, SGOV 1.014). DefiLlama and the Morpho API publish the price of one *share*, so SNDK would show at about $85 instead of $682.

DeFiMon therefore uses, in this order:

1. The Chainlink feed of the token on Robinhood Chain, which includes the multiplier. Around-the-clock (24/7) feeds are used for TSLA, NVDA, GOOGL and SNDK.
2. Robinhood's own token price (`https://api.robinhood.com/rhj/prices`), the middle of bid and ask. It must be in dollars, less than 10 minutes old, not halted, have a spread of at most 10%, and equal the share price times the multiplier read on chain within 0.5%.

If neither passes, the price is unknown. A token that answers `uiMultiplier()` is never priced from a share price. The code is in `server/robinhood-stocks.ts`.

**Closed markets.** Most stock feeds stop from Friday 8 pm to Sunday 8 pm New York time and on exchange holidays. Such feeds carry `"marketHours": "24/5"` in `config/token-matches.json`, and closed hours do not count towards their age. During that time the last price before the close is shown with its time. On a trading day the usual age limit applies. Opening hours were checked against the rounds of the SPY and AAPL feeds around Labor Day and Thanksgiving 2026. An unscheduled closure is not known in advance and makes the price unknown after a day.

Chainlink recommends a sequencer check for this chain, but no address of such a feed was found. The reader still rejects blocks that are more than 10 minutes old.

## Tokens

The review is in [analysis/robinhood-review-2026-12-23.json](../../analysis/robinhood-review-2026-12-23.json): 44 stock tokens and 8 other contracts added, with the reasons for those left out. A stock token was added when it is on Robinhood's official list and has either a Chainlink feed or $100,000 of on-chain liquidity. Stock tokens that share a ticker with a coin have their own group, for example `NET#cg-cloudflare-inc-robinhood-token` and `NET#cg-netnet`. Stock tokens outside the list are not found automatically, but can be added on the page as a token contract and get the same price check.

## Live check

`npm run check:robinhood -- 0xWallet` reads only this network. Set `ETHEREUM_RPC_URL` for prices of coins with an Ethereum feed. Seven public wallets were read on 2026-12-23:

| What | DeFiMon | Morpho API |
|---|---|---|
| Largest USDe / USDG loan | $111.5M supplied, $100.5M borrowed, health factor 1.0166 | 1.0166 |
| Largest syrupUSDG / USDG loan | $58.4M supplied, $52.6M borrowed, health factor 1.0166 | 1.0166 |
| Largest QQQ / USDG loan | $173,679 supplied, $91,968 borrowed, health factor 1.4541 | 1.4541 |
| Largest SPY / USDG loan | $115,474 supplied, $70,254 borrowed, health factor 1.2656 | 1.2656 |

Uniswap v3 positions with unclaimed fees and a Spark Savings deposit were read as well. No wallet with more than dust in the Lista vault was found, so a Lista position with money in it is not yet confirmed live.
