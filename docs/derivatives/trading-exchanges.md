# Trading exchanges in DeFiMon

Lighter, Aster, Arcus, GMX, Boros, Veranta, RISEx, Nado and Polymarket Perps, and the pools of Gains and Ostium.

Exchanges where a wallet trades with margin, beside [Hyperliquid](hyperliquid.md). Wallet overview shows a card for each one where the wallet has something: open positions, coins, pools, vaults and staking.
Net value, Networks breakdown, Net position, Risk assessment and Simple view count the same figures. The reasons and the measurements are in the [specification](derivatives-specification.md).

## What is asked, and what an exchange sees

DeFiMon asks the public service of Lighter, Aster, Arcus, Boros, RISEx, Nado and Polymarket Perps, without a signature, for the wallet's address. **So each of these exchanges sees every address that is checked.** The owner allowed this on 24 December 2026, with an off switch for each one:
`exchanges.ask` in [`config/config.json`](../../config/config.json). An exchange that is switched off is never asked.
**GMX, Veranta, the pools of Gains and Ostium, and Aster's pool ALP are read from their contracts**, so nobody there learns an address. GMX' service is asked only for markets, tokens and prices, which are the same for every wallet.

Lists that are the same for every wallet (markets, limits, funding, pools) are kept for 5 minutes. A wallet without an account costs one question for each exchange, and the exchanges are asked at the same time as the networks.
An exchange that fails, or needs longer than both `exchanges.giveUpSeconds` and the reading of the networks, is named on the page, its money is left out and the totals are marked partial.

| Exchange | Questions about a wallet | Lists |
| --- | --- | --- |
| Lighter, `mainnet.zklighter.elliot.ai` | `account?by=l1_address`, and `pnl` for each account in use | `orderBookDetails`, `assetDetails`, `funding-rates`, `systemConfig`, `publicPoolsMetadata`, the staking pool's account |
| Lighter on Robinhood Chain, `api.rh.lighter.xyz` | the same | the same |
| Aster, `tapi.asterdex.com` | `aster_getBalance` | `exchangeInfo`, `premiumIndex`, `fundingInfo`, `assetIndex`, the limits of each market, spot prices |
| Arcus, `api.arcus.xyz` | `account` for account 0, for 1 to 4 when 0 is in use, `portfolio` | `markets`, `spotAssets`; pTokens on chain through Robinhood Chain's node |
| Boros, `api-boros.pendle.finance/apis/v1` | `accounts/market-acc-infos-by-root`, `accounts/amm-states`, and `accounts/active-positions` when there are swaps | `assets`, `markets/by-ids` |
| GMX, contracts on Arbitrum and Avalanche | One request on each network for positions, pool shares, waiting funding, GMX account and staking; one or two more when there is something | `markets/info`, `tokens`, `glvs/info`, `prices/tickers` from `arbitrum-api.gmxinfra.io` and `avalanche-api.gmxinfra.io` |
| Veranta, contracts on Base | Two requests, and two or three more when there are positions | none |
| RISEx, `api.rise.trade/v1` | `portfolio/details`, and `account/position/funding` for each of the 10 largest positions | `markets` |
| Nado, `gateway.prod.nado.xyz` and `archive.prod.nado.xyz` | `subaccounts`; for each account `subaccount_info`, `account_snapshots`, `portfolio`, and `isolated_positions` when the wallet ever had one | `symbols`, `funding_rates` |
| Polymarket Perps, `api.perpetuals.polymarket.com/v1/info` | `portfolio` | `instruments`, `tickers` |
| Gains, contracts on Arbitrum, Base and Polygon | One request on each network, and two more when there are shares | none. The pools are asked from the exchange's own contract, so a new one shows up without a change here |
| Ostium, contract on Arbitrum | One request for shares, locked deposits and the requests of every settled day; two more when there is something | none |
| ALP, contracts on BNB Chain | One request | none |

Lighter answers about 60 questions a minute from one address on the internet. "Too many requests" is tried again after 1 and 3 seconds.

**Prices of past days** (`server/price-days.ts`) are asked for the markets of open trades, to work out [a bad day](../accounting/defimon-manifest.md#a-bad-day-large-trades-and-the-price). Such a question names a market and never a wallet, and each answer is kept until the
next day (UTC). At most 25 questions a minute go to Hyperliquid, for all wallets together, because its limit is shared with the balances.

| Trades on | Daily prices from |
| --- | --- |
| Lighter, on both networks | `candles` |
| Aster | `klines` of `fapi.asterdex.com`; what a market trades from `ticker/24hr` |
| Arcus | `candles` |
| Nado | `candlesticks` of its archive; what a market trades from `v2/tickers` |
| Polymarket Perps | `klines` |
| Hyperliquid, RISEx, GMX, Veranta, and every market above with less than a year of its own | `candleSnapshot` of Hyperliquid, for the market of the same name. Shares, metals and fuels are at its market `xyz` |

## How the value is counted

Net value = coins less loans + unrealized P&L at the exchange's mark price + funding that is not booked yet + pools, vaults and stakes. The size of a position is never net value. An account that owes more than it holds counts as zero.
USDC, USDT, USDG, USD1 and PUSD count at their market price (Chainlink, then DefiLlama), never at an assumed $1.

| Exchange | What needs care |
| --- | --- |
| **Lighter** | Its `total_asset_value` leaves out pool shares, staked LIT and coins that back no positions. `locked_balance` is already inside the other two balances. `index_price` already holds the coin's `multiplier`. Pools that the wallet runs are left out, because their money belongs to everyone who paid in |
| Lighter's pools | Share × (`total_asset_value` + `total_spot_value`), less the manager's part of the profit. The first figure alone leaves out the pool's coins and was 4.5% too low for LLP |
| Staked LIT | The wallet's part of the LIT in the staking pool × price. What is above the LIT put in are rewards |
| **Aster** | It gives no total, entry price, funding paid or 30-day record. The entry price follows from size, mark price and unrealized P&L. A negative balance is a loan. AFEE and BONUSUSD are vouchers and not counted |
| **Arcus** | Its `equity` leaves out funding since the last change of each position (`sinceChange`, plus when received). DeFiMon adds it and says so |
| Arcus pTokens | The wallet's part of the account that trades for the token, now. The contract's own `convertToAssets` stands still between deposits: up to 12% away |
| **GMX** | Every position has money of its own. Its worth is that money + profit − fee for borrowing − funding that waits, as GMX' own `netValue`. Coins count at the lower of GMX' two prices. The fee and the effect on the price of closing now stand beside the position and are not taken off |
| GMX, waiting money | Funding that can be collected is added: what grows with open positions (`getAccountPositionInfoList`) and what was left from before (`CLAIMABLE_FUNDING_AMOUNT`). Coins in the GMX account (`MULTICHAIN_BALANCE`) are added too, and so are coins that wait in open orders (`getAccountOrders`; they left the wallet when the order was placed) |
| GM and GLV | GM: `getMarketTokenPrice` with the lower prices. GLV: the lower price of GMX' service. The coins inside (WETH, WBTC, USDC …) follow from what each pool holds, so a fall of ETH shows in a GM share. A share that the coin list knows as a wallet coin too (GM ETH/USD, GLV [USDG-USDG]) counts on GMX' card only; the wallet table names it and says so (`countSharesOnce`) |
| Staked GMX | GMX, esGMX and esGMX that turns into GMX, at the price of GMX. The collected rewards are paid only when GMX costs $90, so they are a sentence and not a value |
| **Boros** | Rate swaps. Each margin coin has an account of its own, counted **in that coin** with 18 decimals. Value = cash + `positionValue` of the swaps = Boros' `netBalance`, compared for each account |
| Boros' pools | `depositValue` in the margin coin × its price. Paid in = LP × `averageLpPrice`. After the market has ended the share is still there and earns nothing |
| **Veranta** | Money of the position + size × (price − entry) − rollover fee − funding, never under zero. Profit-based fees stand beside it as the cost of closing. Money in open orders is added |
| Veranta's price | `pairFundingFees` of the contract `0x81F2…77e5` keeps the price of the last trade or update. Crypto: not used when older than `prices.oldestMinutes`. Shares, metals and currencies: the last price of the day, up to `exchanges.closedMarketHours`, because their markets close |
| avUSDC | `convertToAssets`. Taking it out pays `previewRedeem`, 0.5% less, and that stands beside it |
| **RISEx** | USDC balance + size × mark price + the cash of each position (`quote_balance`) − waiting funding, which is plus when the wallet has to pay. Closed profit can wait in that cash. The money of an isolated position is already inside the USDC balance. An unknown address gets zeros and not an error |
| **Nado** | Coins × price + size × price + the cash of each position (`v_quote_balance`), all in USDT0 with 18 decimals and × the price of USDT. That is Nado's `healths[2]`. The funding is inside already. An isolated position is an account of its own; its money is added to USDT0 |
| Nado's pool NLP | Coin number 11 of the account, at Nado's price. It backs the positions with 85% of its value and is counted once |
| **Polymarket Perps** | Its `equity`. The money beside the positions is that total less their unrealized P&L. Funding paid, coins and money of single positions are not public |
| Pools of Gains | Shares × `shareToAssetsPrice` × the exchange's own Chainlink price of the coin. A **locked deposit** lies in the pool's own contract, and an NFT says whose it is: on 25 December 2026 that was a third of all gUSDC. Shares that were asked back stay in the wallet and are named |
| OLP of Ostium | Shares × `shareToAssetsPrice`. Beside the wallet: locked deposits (an NFT), withdrawals that wait (today's price) or are settled (the price of that day), deposits that wait (USDC) or are settled but not collected |
| ALP of Aster | (wallet + `stakeOf`) × `alpPrice`. More than half of all ALP is staked. The coins inside come from `totalValue` |

Every account of Lighter, Arcus, Boros, RISEx and Nado is compared with the exchange's own total. More than 2% and $25 apart marks the card "Partially checked" and shows both figures. On 25 December 2026 ten of eleven public accounts were equal to the cent, and one of $3.8M was $1.75 apart.
All accounts of three Boros wallets were equal to the cent. GMX' service names a value for each position: every position of four wallets was equal to the cent with prices of the same second. Veranta names none.
Three RISEx and five Nado accounts were equal to the cent, one with isolated positions on each. Polymarket gives nothing to compare with. The locked gUSDC of all owners together is what the pool's contract holds, and the coins in ALP divided by all shares give its price.

## Forced close

The distance and its bands are worked out as for [any exchange](derivatives-specification.md#1-how-far-to-a-forced-close). Lighter names the price of a forced close; the formula gave the same price for all 45 positions with such a price in six test wallets.
Aster and Arcus name none, so the page works it out and says "Worked out by DeFiMon". Coins behind the positions count for the part the exchange accepts: 80% for ASTER on Aster, 85% for a share of a company on Arcus.

- **GMX:** worked out from the limits in its DataStore: the larger of `MIN_COLLATERAL_USD` and the size × `MIN_COLLATERAL_FACTOR_FOR_LIQUIDATION`. When the money is the coin of the market itself (WBTC behind a BTC long), it falls with the price and the forced close comes nearer. Within 0.04% of the price GMX' own page shows, 0.1% for gold.
- **Veranta:** the contract's own price. A position is closed when 85% of its money is lost.
- **Boros:** no price closes a swap, because the money and the swaps are counted in the same coin. Rates do. The page shows how much of the money the swaps need: at 100% Boros closes them. The label comes from what is left: under 9.1% is high risk, under 23.1% is watch.
- **RISEx:** the exchange's own price for each position.
- **Nado:** worked out from its weights for each coin and market. Positions that protect each other need less than their sum; then Nado's own figure for the whole account (`healths[1]`) says how much less.
- **Polymarket Perps:** worked out: a position needs 0.5 ÷ the highest leverage of its market, whatever its size. It does not say which positions have money of their own, so all money is taken to stand behind all of them, and the page says that such a position closes sooner.

## In History

Five of the readers keep records of the past, so History follows them back like [Hyperliquid](hyperliquid.md#in-history): value at each month start, money moved in and out, and what the trades brought.

| Exchange | Value of a past day from | Funding, closed trades and fees from | How far back |
| --- | --- | --- | --- |
| Lighter, on both networks | `pnl` for each day: profit of trades, coins, pools and stakes, and all money moved | `positionFunding` and `trades` | From the first day |
| Arcus | `portfolio`, one figure a day | `funding` and `fills` | From the first day |
| Nado | `portfolio`: every hour for a day, coarser before | `account_snapshots` at both ends of the month | From the first day |
| RISEx | `portfolio/chart` plus all payments | `trade-history`; `funding-payments` | Value from the first day, funding for about 26 days |

- **Between two days** a value changes by profit and by money that moved. Each gives the other, so a payment that no list names is found as well. It carries only the day, and History matches it with the wallet's own transfer of that day.
- **A month start** between two points gets a share of the profit made between them. The two points are the range, shown with ≈ when it is wide.
- **Closed trades** follow the average opening price. Lighter names no result of a trade, so it is worked out from the size and cost before it. Nado names no fee: there, closed trades are after fees.
- **Open trades** are what the exchange's own trading profit leaves after funding, closed trades and fees.
- **Lighter books a coin that is bought or sold on its spot market** against the profit of trades on the same day. Only the two together are right.
- **Lighter lists only the latest 3,000 trades** of an account (`exchanges.records.lighterTrades`, measured on two wallets; its documents do not say so). For the time before the first of them closed trades and fees are not known.
- **What a list no longer reaches is not guessed.** A list longer than `exchanges.records.mostPages` pages, or a month older than the exchange keeps, leaves that part out. The month's result then stands in one figure, "Other result on trading exchanges".
- **Saved once, kept for good.** Every rebuild saves the month starts and how far each month was read, and the next one reads on from there. A new exchange starts with the last `exchanges.records.mostMonths` months; older ones keep one figure.
- **When an exchange does not answer,** a wallet with saved values keeps its last report. A wallet without them gets the closing value only.

### Exchanges without records

Aster, GMX, Boros, Veranta and Polymarket Perps do not say what an account was worth on a past day. Polymarket shows a profit for each day, but it does not explain the value. So DeFiMon writes down what it saw at every rebuild (`readings` in the report) and works from that.

**The rule.** Result = change of the value between two rebuilds − money paid in + money taken out. With $10,000 on GMX on 1 January, $2,000 added and $13,000 at the end, January made +$1,000.

- **A month start** between two saved values gets a share of the result made between them, by time, and every payment on its own day. The two values are the range, shown with ≈ when it is wide.
- **Before the first saved value nothing is known.** History says "Not known", never $0. The money seen first stands on its own line, "Counted for the first time, without a history", and is not a profit.
- **The first usable value** is the first rebuild after this was built, on 25 December 2026. Two rebuilds are needed for a result, and 1 January 2027 is the first month start that can be known.
- The result stands in one figure, "Other result on trading exchanges". Funding, closed trades and fees are not split, because no list names them.

**Money that moved** is found in the wallet's own transactions (`server/exchanges/payments.ts`):

| Exchange | A payment is |
| --- | --- |
| GMX, on Arbitrum and Avalanche | What the wallet pays or gets in a transaction in which GMX' event contract names it |
| Boros, Veranta | The same, with their own contracts |
| Aster | The deposit and withdrawal events of its treasury on each network, less its fee |
| Polymarket Perps | The deposit and withdrawal events of its contract on Polygon |

- Such a transaction is no longer read as a swap when only one side of it is in the wallet. A GMX order pays today and is filled later, so its money looked like a loss before. When both sides are worth the same (within `exchanges.records.samePercent`), it stays a swap.
- A network on which the wallet used one of these exchanges must be read in full, or nothing is said about that exchange.
- GM, GLV and avUSDC are coins in the wallet. They stay with their network and are not counted a second time here.

**When the change can't be explained, it is not a profit.** This happens when a payment was missed, for example one that somebody else made for the account. A gain of more than `exchanges.records.mostGainPercent` of the money there, of which price moves explain less than half, is set apart as money that was not seen. So is every change with a payment without a price, or with an answer that came only in part. A loss always counts as a loss. An empty account earns nothing before its first payment.

**Checked** on 25 December 2026 with a public GMX account of $251,656, followed for 24 minutes: it fell by $2,639.07. Price moves explain −$2,660, coins that came in +$13.07, and $7.87 is left.

**Still without a history:** the pools of Gains, Ostium and Aster, and Arcus accounts with pTokens (their value lies in another account). Their money stands in the last column only.

### How the trading did

The section "Trading accounts" on History shows, for every exchange with records and for the whole report (`trading` in the report, `server/exchanges/performance.ts`):

- **How good was the trading?** The result of each interval of the record on the own money at its beginning, joined together. Money that comes in counts from the beginning of the interval, money that goes out until its end, so a large deposit just before midnight cannot blow up a day.
- **What did your money earn?** The one growth that leads from every payment to the last value.
- **Largest fall,** from a high point of the first figure to the lowest point after it, with both dates. Lighter, Arcus and RISEx have a point for every day. Hyperliquid has one a week for the time before the last 30 days, so a short fall before that is not seen.
- **Under `exchanges.returns.leastDays` days** there is a result in dollars and no return. Nothing is made yearly under a year.

### Where each day's result came from

Every rebuild keeps one reading of each account: trades with size and price, coins, shares. The next one explains the change since (`src/explained.ts`, `server/tx-history/trading.ts`):

| Part | From |
| --- | --- |
| Prices | Size of each trade at the first reading × the move of the exchange's price |
| Funding | The exchange's list; what the open trades say when none of them changed |
| New and closed trades | Closed trades from the list, plus the change of the open ones, less the line Prices |
| Fees | The exchange's list |
| Coins and shares there | Amount at the first reading × the move of the price |
| Money in or out | The exchange's list of payments. Arcus has none: there it is the value less all profit so far, at both readings |
| Not explained | What is left. Above `exchanges.explained.restUsd` dollars **and** `restPercent` percent of the own money the day reads "Partly explained" |

- Aster, GMX, Boros, Veranta, Polymarket Perps and the pools give no lists. A day without new trades and payments is explained all the same; otherwise these end up in "Not explained", and the page says so.
- When an exchange or its lists do not answer, the reading stays, and the next rebuild explains both days together.

**Tried on 25 December 2026** with two readings of seven test wallets, half a minute to 15 minutes apart. Nothing was left on Lighter, Arcus, Nado and RISEx, also for a Nado account with 37 trades that had closed some ($0.01). A Lighter account with 25 trades left $2.00 of $93,741. On Hyperliquid $129 was left of $16.1M, because the prices of one check are a few seconds apart.

Checked on 25 December 2026 with six wallets of the [specification](derivatives-specification.md#test-wallets), numbers 1, 2, 6, 13, 15 and 19: the lines of every month add up from value to value, and the last value is the one on Wallet overview.

Code: `server/exchanges/records.ts` reads, `server/tx-history/exchange.ts` books. Tests: `tests/exchange-history.test.ts`, `tests/explained.test.ts`, `e2e/exchange-history.spec.ts`.

## What is not known

- **A private Aster account looks the same as no account.** Aster answers `accountPrivacy: enabled` for both, so the page says nothing about either. Whoever hides an account there does not see it here.
- Aster does not say which positions have their own margin. All its margin coins are taken to back all positions. If a position has less money of its own, its forced close is nearer than shown.
- Shares of Aster's vaults cannot be found by address. Staked ASTER is read, but no staker was found to test it with.
- Yes/no bets on Lighter are named as not counted.
- GMX on networks other than Arbitrum and Avalanche.
- Boros: money on its way out, for about 15 minutes after a withdrawal is asked for.
- Aster accounts filled from Solana or SUI: a payment from there is not seen, so History can't tell it from a profit and sets a large gain apart.
- Boros lists only the first account of a wallet (number 0). Other accounts are not covered, and the page says so.
- Veranta: **staked AVNT is not covered.** Its documents name no contract, its site does not open from the test machine, and the large holders of AVNT that were looked at are exchange pools.
- **Trading positions on Gains and Ostium are not read,** only their pools. The cards say so.
- What a pool earned since the money came in, except where the exchange or a locked deposit gives the price paid.
- History knows the exchanges without records only from the first saved value on ([how](#exchanges-without-records)).
- Trading results, funding, pool results and staking rewards are not in APR and Monthly NPL. That was the owner's decision. What Merkl pays for a pool, vault or staked share is in them, because it is known for today ([Merkl rewards](../rewards/merkl-rewards.md#what-merkl-pays-now)).

Adding a market on GMX or Nado that follows a share, metal, currency or fuel: its name goes to `exchanges.notCrypto`, or a fall of crypto is counted for it.

Code: `server/exchanges/` reads, `src/exchanges.ts` holds the common form and the formulas, `src/Exchanges.tsx` is the card. Tests: `tests/exchange-readers.test.ts`, `tests/more-exchanges.test.ts`, `tests/exchange-contracts.test.ts` and `tests/pool-shares.test.ts` with saved answers, `tests/exchanges.test.ts`, `e2e/exchanges.spec.ts`.
