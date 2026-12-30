# History → Months: wallet history rebuilt from transactions

> **Report versions.** The page shows the statement of the [DeFiMon Manifest](../accounting/defimon-manifest.md) (`rules`, `statement` and `positionStatements` in the saved report). A report without them was made with the earlier rules: the page says so and shows only its balances, rates and transactions until the next rebuild.

History's **Months** view shows, for each calendar month, how a wallet's Net value moved: money in and out, market
moves, income (interest, savings-token yield, rewards, swaps, gas and bridge costs) and what is left not classified. It is
not built from snapshots but from the wallet's own transactions, replayed backward from a fresh wallet check made by
the daily run. Wallet snapshots are retired (owner decision, 17 Dec 2026): none are saved any more.

Code: `server/tx-history/` (engine; `recent.ts` reads transactions after the daily rebuild), `scripts/rebuild-wallet-history.ts` (job), `src/wallet-months.ts` (report
format), `server/wallet-months-store.ts` and `GET /api/wallet-history/:address/months` / `.../ledger` (API).

The full algorithm (every interpretation rule, the replay maths, checks and pitfalls) is in
[wallet-history-rebuild-algorithm.md](wallet-history-rebuild-algorithm.md); the working procedure for AI agents is the
skill [skills/wallet-history-rebuild/SKILL.md](../skills/wallet-history-rebuild/SKILL.md).

## On the page

**What you earned and what it cost.** History opens with three checks (what you have, what you earned, what you could lose), then a statement in plain lines from the opening to the closing value, and every position from most earned to most lost, each opening to its transactions. The [profit and loss guide](#profit-and-loss) explains the lines, the return, partial sales, liquidations and cross-month bridges.

**What single transactions cost you.** Under the statement, History lists money lost to MEV bots, swaps, liquidations, bridges and gas, the largest losses one by one, and swaps between pegged coins that allowed more than 0.001% slippage ([how it works](../accounting/defimon-manifest.md#the-loss-log)).

The accounting rules, the ten building blocks and how to describe a new protocol: [The DeFiMon Manifest](../accounting/defimon-manifest.md). Every protocol has a description file in `config/protocols/`. A lender's file also has a `lending` block: what is closed as one, what starts a forced sale and what it costs, whose health factor is used, the form of its rate, who pays for unpaid loans, and its own rewards. The build refuses a lender with loans and without it, and `tests/lenders.test.ts` runs the same accounting tests for every lender that has one ([specification](../lending/lending-specification.md)).

How the rebuild works, step by step: [docs/history/wallet-history-rebuild-algorithm.md](wallet-history-rebuild-algorithm.md). Procedure for AI agents running or extending it: [docs/skills/wallet-history-rebuild/SKILL.md](../skills/wallet-history-rebuild/SKILL.md).

**History** (Portfolio group, right below Wallet overview; `?section=history`) shows a wallet rebuilt month by month from its own transactions. Wallet snapshots are retired (owner decision, 17 Dec 2026): nothing is saved on a schedule or on Check / Refresh any more. Snapshot files already in the Drive folder "DeFiMon wallet history" are left untouched, and the old summary endpoint `GET /api/wallet-history/:address/summary` still answers, but the page no longer uses them.

- **Add one more month.** At the top of History, the button **Add one more month: <previous month>** replaced the daily-rebuild checkbox (21 Dec 2026). On a wallet whose history is off, the first press turns the daily rebuild on (`historySchedule.enabled` in `wallet-history.json`) and downloads the history from the 1st of the previous month; each later press reaches one month further back, up to 24 months (a private wallet can have its [whole history](#which-wallets-how-far-back), shown by year). A rebuild of that wallet starts at once where the server may start workflows, otherwise at the next daily run, and only the added month's blocks are scanned. While the daily rebuild is on, **Stop rebuild** turns it off (`POST /api/wallet-history/:address/history-schedule` with `{ "enabled": false, "intervalHours": 24 }`); the months already rebuilt stay. It is disabled until a wallet has been checked, and in the illustrative example. See [docs/history/wallet-history-months.md](#which-wallets-how-far-back).

- **Every day** (about 01:17 GMT) the workflow [Rebuild wallet history from transactions](../../.github/workflows/wallet-history-rebuild.yml) runs a fresh full check of each wallet whose history is on (through the public API, as Check wallet), reads only the blocks not scanned before, and rebuilds the history from its start (the 1st of the previous month when it was turned on, or the earlier month added) from that check.
- **Missed runs.** At 07:17, 13:17 and 19:17 UTC the same workflow checks for missed or failed daily rebuilds. It skips wallets already refreshed for the day unless an earlier month is due. History displays the last successful fresh valuation time.
- **Protocols DeFiMon does not support.** From the transactions, History lists the protocols the wallet used that DeFiMon does not read (or reads only in Wallet overview), and the swap and bridge routes it used, with money sent and received, last use and contract links (contracts named from their verified source on Sourcify). Details: [docs/history/wallet-history-months.md](#protocols-defimon-does-not-support).
- **Who is behind this money?** At the top of the months History asks the wallet's owner up to three questions a month about addresses that paid the wallet or were paid by it. The answers go to one private Google Drive file, are never shown again, and move the money to its own line: new money, living expenses, own accounts and so on. Details: [docs/history/address-questions.md](address-questions.md).
- **When you open History** for such a wallet, the transactions made after the daily rebuild's check (usually less than 24 hours of blocks) are read on chain on each rebuilt network (`GET /api/wallet-history/:address/recent`; one read at a time on the server, kept 10 minutes per wallet) and listed in **Since the last daily rebuild**, decoded like the rebuild and valued at current prices. They join the month figures at the next daily rebuild.

## Saved files and the daily run

For wallets whose history is on, History shows **Months**: each calendar month from the history start (the 1st of the previous month at first, earlier with Add one more month), with Net value at the start and end, money in and out, what you keep, Net income, price moves, total profit or loss, return, not classified, expected vs earned, rates by position, Net value by network and the wallet rebuilt at each month start. It is built from the wallet's own transactions, replayed backward across supported networks. The daily run reconciles closing Net value to Wallet overview, retains the previous report if fresh checks fail and separates pricing and coverage adjustments from P&L. See [closing valuation and network requirements](#closing-valuation). Fluid smart (DEX) vaults and Uniswap v3/v4 liquidity positions are read on chain at each month start; the ledger file keeps every transaction (spam labelled) with its decoded events and a plain description. The **Transactions** list (Show transactions) filters by Type, Network and Month (UTC calendar month of each transaction, newest first). The workflow [Rebuild wallet history from transactions](../../.github/workflows/wallet-history-rebuild.yml) runs daily (`npm run rebuild:wallet-history -- --publish`) and writes `<wallet>-months.json` and `<wallet>-ledger.json` to the Drive folder **"DeFiMon wallet history months"**; the page reads them through `GET /api/wallet-history/:address/months` and `GET /api/wallet-history/:address/ledger` (10-minute cache; 404 until the wallet is rebuilt; 503 without the `GDRIVE_*` settings). Each run saves the wallet logs it scanned up to each network's finalized block (`<wallet>-scan-<network>.json` in the same folder), so later runs scan only new blocks. Method, checks and limits: [docs/history/wallet-history-months.md](wallet-history-months.md).

## Unsupported protocols of all wallets

**Unsupported protocols across wallets (hidden page `/protocols`).** After each daily rebuild, `npm run refresh:unsupported-protocols -- --publish` merges the "Not supported" protocols of every rebuilt wallet into one file, `unsupported-protocols.json`, in the same Drive folder. A protocol used by several wallets is one entry (joined by contract address or name) with one line per wallet, replaced by that wallet's newest rebuild, so nothing is counted twice. Entries are never dropped: when DeFiMon recognises a protocol later (a newer rebuild files its contract under a supported protocol, or a new name rule in `server/tx-history/protocols.ts` matches its saved contract name), it is marked **Resolved** with the date and what it is now read as. The page `app.sberex.com/protocols` (not in the navigation, `noindex`) lists it through `GET /api/unsupported-protocols` (10-minute cache), with wallet addresses shortened; the Drive file keeps them in full. To refresh the list without a rebuild, run the workflow [Update unsupported protocols list](../../.github/workflows/unsupported-protocols.yml).

## Which wallets, how far back

- **Rebuild History now** sends `POST /api/wallet-history/:address/rebuild` for one previously checked wallet.
  It leaves the daily preference and history start unchanged. The server needs GitHub Actions write access
  through the same token as **Add one more month**. Both buttons share a ten-minute cooldown per wallet on each server.
  A successful request means GitHub accepted the job. History reloads the months when the job reports completion.
- Daily runs include only wallets whose history collection is on (`historySchedule.enabled` in `wallet-history.json`).
  There is no checkbox any more (owner decision 21 Dec 2026): the history is turned on with **Add one more month**.
- **Add one more month: <month>** (button at the top of History). On a wallet whose history is off, the first press
  turns the daily rebuild on and downloads the history from the **1st of the previous month** (on 21 Dec: from 1 Nov;
  it was three months before 21 Dec 2026). Each later press reaches one month further back (up to 24 months).
  `POST /api/wallet-history/:address/extend-history` saves `historySchedule.historyFrom` (the 1st of the added month;
  when two copies of the preference merge, the earlier start wins; months already rebuilt are never dropped) and
  starts the rebuild workflow for that wallet at once when the server's GitHub token may run workflows
  (`WALLET_HISTORY_DISPATCH_TOKEN`, else `COOKBOOK_GITHUB_TOKEN`; at most once per wallet per 10 minutes); otherwise
  the month is added at the next daily rebuild. The saved scan is extended backwards: only the added month's blocks
  are scanned.
- **The whole history.** For a wallet that is hidden from the public lists (`PRIVATE_WALLETS` on the server),
  `POST /api/wallet-history/:address/extend-history` with `{ "whole": true }` sets the start to the 1st of the month of the
  wallet's first transaction on any supported network (`first-transaction.ts`, needs the Alchemy key) and starts the rebuild.
  There is no button for it, because a button only some wallets have would show which wallets are private. For every other
  wallet the limit stays 24 months. **Add one more month** then says how far the history reaches.
- **Stop rebuild** (shown while the daily rebuild is on) turns it off; months already rebuilt and `historyFrom` stay
  saved, and the next Add one more month turns it on again from that start.
- Wallets turned on with the old checkbox before 21 Dec 2026 have no `historyFrom` saved and keep the old window:
  from the 1st of the month three months back, or the earlier month they added.
- History supports Ethereum, Plasma, Arbitrum, Base, Binance Smart Chain, Arc, Monad, Avalanche, HyperEVM, Polygon and Optimism.
  Robinhood Chain is counted at its current value only, without a history.
  Base replay requires an Alchemy key or `BASE_LOGS_RPC_URL`. Use `<NETWORK>_LOGS_RPC_URL` and
  `<NETWORK>_ARCHIVE_RPC_URL` when public log ranges or archive access are insufficient.

## Closing valuation

History displays the UTC time of the Wallet overview check. A later Overview refresh can have different prices,
balances or coverage. History tries the configured servers at least three times if needed. Each response must
be at most 15 minutes old on receipt, at most one minute ahead of the runner clock, and at least as recent
as the published valuation. The best fresh partial check can supply a known subtotal. If none qualifies,
the rebuild fails and leaves the previous report and ledger intact. Legacy snapshot reports show a warning
and no confirmed fresh timestamp. Before publication the job compares valuation times again in Drive.
The report generation time never determines which balance is newer.

The final column uses the same screened positions, wallet token totals, Uniswap liquidity and fees, and pending
and unclaimed Merkl balances as Wallet overview. A network with a failed replay can still contribute its checked
closing balance, but only while the saved report was not rebuilt from that network either. If a network of the saved
report can't be read now, for example because the data provider's monthly limit is used up, the rebuild stops and the
previous report is retained: a report with a hole would lose months that were right. Missing checks are flagged. If
every replay fails, the previous report is retained too.
The rebuild checks wallet identity and timestamp, then reconciles the summed closing network values to the
Overview total in cents before publication. Earlier monthly columns retain historical pricing.

```
Overview adjustment = Overview closing value − replay closing value
Closing value = opening value + external flows + total P&L + unexplained + Overview adjustment
```

The adjustment covers differences in pricing and coverage. It has no effect on income, P&L or APR.
Places without a history (a failed replay) are counted at the closing check only. Their
value is part of the saved `valuationAdjustment` and stored apart as `closingOnlyUsd`. The page shows it on its own line,
"Counted for the first time, without a history", and leaves it out of the change since the start: what was there earlier is not known.

Hyperliquid's exchange (HyperCore) is not a network, but it is rebuilt like one, as the place `hyperliquid`: its value at
each month start, its transfers, and what it made or lost ([how](../derivatives/hyperliquid.md#in-history)). Lighter, Arcus, Nado and RISEx work the same way, each as
a place of its own ([how](../derivatives/trading-exchanges.md#in-history)). Aster, GMX, Boros, Veranta and Polymarket Perps keep no records, so
their history starts with the first value that DeFiMon saved ([how](../derivatives/trading-exchanges.md#exchanges-without-records)). Older month
starts can be estimates; the page marks them with ≈ and gives the range. When its records could not be read, only the
closing value counts, split into trading account and coins, lending, vaults and staked HYPE. When the closing value itself
could not be read it is listed as unavailable, never as $0.
Reports generated before this change require a rebuild to reconcile.

## How it works

1. **Anchor.** A fresh full wallet check through the public API (`/api/portfolio/<wallet>?chain=all` and
   `/api/rewards/<wallet>`, the same as Check wallet; `WALLET_HISTORY_API_BASE_URL`, preferred server first) gives
   the balances for the closing valuation, with retries and fallback as described above. It covers every
   lending position (Aave v3/v4, Compound v3, Morpho, Lido Lend, Fluid), wallet tokens, and vault deposits (as
   shares). Positions the engine cannot replay yet are listed as *not rebuilt*.
2. **Transactions.** Every log with the wallet in an indexed topic (`eth_getLogs`, windows that shrink when a provider
   refuses the range), then each transaction's receipt. Top-level calls are not used: smart-wallet batches and bundlers
   hide what happened, the event logs do not.
3. **Spam.** Look-alike tokens and unsolicited airdrops of unpriced tokens the wallet never used
   (`server/spam-tokens.ts`) are dropped, with address-poisoning transactions.
4. **Interpretation.** Each transaction becomes changes per position and token: transfers, wrap/unwrap, Aave v3/v4
   supply/withdraw/borrow/repay/liquidation, Compound v3, Morpho/Lido Lend, Fluid vaults (from the Liquidity layer
   events), ERC‑7540 redemption requests (kept as a *redemption pending* position, valued as the savings token), bridge
   messages (LayerZero, CCTP, CCIP), reward claims and gas. ETH that a contract pays the wallet inside a transaction
   (no log) is found by reading the wallet's balance before and after the block.
5. **Backward replay.** Starting from the anchor, each transaction is undone newest first. Between transactions, debts
   and deposits grow at the rate seen **at the start** of the interval (Aave `ReserveDataUpdated`, Aave v4 hub
   `UpdateAsset`, Morpho `AccrueInterest`, Fluid Liquidity `LogOperate`; Compound rates are read on chain once a week).
6. **Prices.** DefiLlama hourly prices (4‑hour and daily where hourly are missing; the gaps are listed). Savings
   tokens (sUSDai, wstETH, …) are valued by their **on-chain exchange rate** × the underlying's price, because
   DefiLlama's price lags the rate; the rate's growth counts as yield, the rest as market. BTC and ETH variants use one
   BTC or ETH series, so a cbBTC→WBTC swap is not a fake gain.
   A price request that fails four times is asked again after the others, with pauses up to a minute; what stays without an
   answer is listed with the gaps and never kept as "no price". A coin with prices elsewhere and none for over 30 days is
   asked for that stretch again in every rebuild, because a busy provider can answer with an empty list. The job's log
   counts both.
7. **Swaps and positions.** A priced exchange records proceeds less the value surrendered at execution.
   Gas is a separate expense where native balances are tracked. An internal deposit or repayment at equal
   value has zero execution impact. Incomplete prices and one-sided orders are flagged. Their known residual
   stays not classified. Unrelated orders never offset each other through a synthetic pending balance.
8. **Bridges.** Matching uses the bridge's message number (LayerZero, Chainlink CCIP, Circle CCTP v1), else amount, time and
   the network the message names. A trading exchange writes down its own side of a payment: it is matched by the same transaction, else by a dollar coin and the
   same amount (±1%, or $5) within a day, because some exchanges name only the day and a withdrawal can wait for hours.
   Each matched leg is excluded from external capital in its own month. In-transit principal stays on the
   sending network until arrival. The signed difference in USD is booked on arrival and can include price
   changes. Unmatched bridge legs remain external flows until paired.
9. **Liquidations.** The difference between debt relieved and collateral removed is recognized immediately
   for decoded borrower liquidations. The price gain or loss on the disposed exposure is also released.
10. **Reconciliation.** Closing value minus opening value equals external capital plus total P&L plus
    not classified differences.
11. **Balances are counted, not assumed.** At every month start the balance of every wallet coin, loan and deposit is
    read on chain and replaces the calculated one, so loan interest is what the debt really grew by, no coin appears
    before it arrived, and no balance is below zero. A difference that interest cannot explain stays Not classified
    and is named under "How this is built". Where a coin does not add up between two month starts, the missing
    transaction is looked for. These are the first rules of the DeFiMon Manifest to be built;
    see [the algorithm](wallet-history-rebuild-algorithm.md#9-step-5-internal-native-transfers).

## Profit and loss

The lines, their order and what belongs on each are the Manifest's ([the statement](../accounting/defimon-manifest.md#the-statement)). The page
adds nothing to them. `src/history-period.ts` sums the saved months of the chosen period and works out the return and the
three checks.

**Opening value + money moved in and out + total profit or loss + not classified + Wallet overview adjustment
+ places counted without a history + rounding = closing value.** Every term is on the page.

| Example | Where it goes | Total profit or loss |
|---|---|---|
| Deposit $20,000 from another wallet and pay $5 gas | $20,000 Money in, $5 Gas | −$5 |
| Borrow $10,000 and receive $10,000 in the wallet | Cash and debt grow equally | $0 before interest and gas |
| Swap $100,000 for coins worth $99,945 and pay $5 gas | $55 Swap cost, $5 Gas | −$60 |
| Bridge $100,000 in January, pay $5 gas, receive $99,970 in February | January's closing value holds the $100,000 on its way. Neither leg is money in or out | January −$5, February −$30 Bridge cost |
| Send $100,000 to Solana | Moved where DeFiMon can't look | $0 |
| Lose $10,500 of collateral to clear $10,000 of debt | $500 Liquidations | −$500 before gas |
| Only one side of a swap can be found | Not classified, on the in or the out side | $0 |

**Partial sale.** One coin bought for $2,000 rises to $2,500 in January: January shows a $500 price move. In February the
wallet buys a second coin at $2,500, then sells one at $2,500. The average cost is $2,250, so February shows $250 under Gains
and losses on coins sold and −$250 under Price moves: Net income is +$250 and the total is zero. The coin still held carries
the other $250. Coins held on the first day of the report start at that day's price; what they cost earlier is unknown.

### What the page shows

1. **Three checks** (Manifest rule 32). *What you have* compares the closing value with Wallet overview (for an earlier month:
   were the balances counted on chain that day). *What you earned* needs a counted opening balance and every month explained to
   within `manifest.unexplained` in `config/config.json` ($100 or 0.1% of net value, whichever is larger; money in and out of
   Not classified add up, they never cancel). *What you could lose* is "Not available" here: Risk assessment works it out for today. A check
   that is not passed says why. Under them, **What this report covers** (rule 31).
2. **Five cards** and the **statement**, each line with a plain name, one sentence, its size as a bar and how it is known. The
   exact terms (Operating income, Realized result, Total P&L) stand under the plain ones.
3. **Positions**, from the one that earned most to the one that lost most, over the chosen period, with the coins held and owed.
   A position opens to its lines and its own transactions. "Adds up" means closing − opening − put in − result is under
   `manifest.positionGapUsd`. The bridge cost belongs to no single position and has its own row.
4. **What single transactions cost you** ([the loss log](../accounting/defimon-manifest.md#the-loss-log)): six causes that add up to the statement,
   the largest losses, swaps that allowed too much slippage, and the largest amount on a bridge.
5. **What moved Net value**, **Months**, **Why loan interest changed** ([how it is split](../accounting/defimon-manifest.md#why-loan-interest-changed): by month,
   or by loan when one month is chosen), and **Where DeFiMon can't look** (the report's `unseen` list).
6. Expected and earned from rates, rates by position, net value by network, the wallet at each month start, transactions,
   protocols DeFiMon does not support, transactions since the rebuild, and how it is built.

**More than 24 months.** The period buttons then offer the years, and the months of the chosen year. Tables show one
column for each year until a year is chosen; rates need one.

The period buttons drive everything except the lists named "Whole report".

**Return.** Total profit or loss ÷ (opening value + every payment in or out × the part of the period it was there). This is the
Modified Dietz method. Money moved out of DeFiMon's view counts as a payment. The saved months carry `flowDays` (each payment ×
the days left in its month) for it. It is the return of the period, not a yearly rate, and it is not shown when the owner's own
money is zero or less. 
**Average APR** = what you keep after costs × 365 ÷ days of the period ÷ average money × 100. Average money is what the wallet was
worth on an average day: for each month, its opening value × its days + every payment × the days left in the month, added up and
divided by the days of the period. Every month starts again from its counted opening value, so profit that stayed in the wallet
is part of the money, as in the APR of Wallet overview. The return above does not do that: over many years, dividing yearly
income by the money once put in would show far too high a rate. Rewards are included, and the card also shows the rate without them. Funding, sold
coins and price moves are left out. A second rate, **with prices**, puts the total profit or loss in place of what you keep, so sold coins, price
moves, exchanges and funding are in it; over one month prices can make it very large (owner's choice, 30 December 2026: show both). Neither is shown for less than `walletHistory.aprFromDays` (28 days), when the average money
is zero or less, or when an old report does not say when money moved. For one month it is that month's APR.

**The earlier Net income** left out every price move, also of coins that were sold. The method notes at the bottom of the page
lead from that figure to today's; the total is the same under both.

## Live progress on History

While a rebuild runs, the job writes `<wallet>-progress.json` to the Drive folder (at the start, at most every 15 s,
and at the end): status (running / done / failed), the current step in plain words ("Ethereum: downloading
transactions (120 of 400)"), each network's step (waiting, finding transactions, downloading, decoding, done) with
counts, the history start date, and an overall percent (each network an equal share of 85%: scanning 50%, downloading
30%, decoding 20% of it; prices, rebuild and saving the rest; 100% only when saved). `GET
/api/wallet-history/:address/progress` serves it (kept 10 s; 404 before the first tracked run); once a rebuild has
finished after the cached report was read, the cached report and ledger are dropped. History shows the **Rebuild
starting / in progress / finished / failed** panel while a rebuild runs, while a manual request
waits for a GitHub runner, and for 30 minutes after success. It checks every 15 seconds while waiting or running
and reloads the months once the job reports success. During long steps the job updates its timestamp every
minute even when the percentage stays unchanged. After six hours without an update, History warns that
completion is unconfirmed and allows a new request. This covers the 350-minute workflow limit.

## Alchemy

Base makes about five blocks a second, and its public nodes read only 2,000 blocks per request, so three months
cannot be scanned for free. With the owner's Alchemy key (one key serves every network; the engine builds
`arb-mainnet`, `base-mainnet`, `bnb-mainnet`, `hyperliquid-mainnet` for HyperEVM, … from the Base URL), the wallet's
transactions on every network but Ethereum and Plasma are listed with `alchemy_getAssetTransfers` (every token, NFT and native transfer to or from the wallet, both directions),
and Alchemy serves their receipts and archive reads. Ethereum keeps its public log scan (fast, and it also finds wallet
events without a token transfer); Alchemy lists its plain ETH transactions, which leave no log, and serves receipts and
archive reads.

## Fluid smart vaults

Smart (DEX) vault positions hold pool shares whose token value moves with pool trades. At every month start the engine
reads the position on chain (vault resolver `positionByNftId`, DEX resolver tokens per share) and replaces the
replayed amounts with it; the difference is what the position earned in that month and shows under Rewards.

## Uniswap liquidity

A Uniswap v4 liquidity position is the PositionManager NFT; its id is the `salt` of the PoolManager's `ModifyLiquidity`
event. In a transaction the wallet sent, with a `ModifyLiquidity` from the PositionManager and no pool `Swap`, every
token the wallet paid in or took out (liquidity and collected fees) moves between the wallet and the position
`univ4:<id>`. The anchor takes each v4 position from the snapshot (tokens plus fees not yet collected). At every month
start the position is read on chain the same way Wallet overview reads it (`getPoolAndPositionInfo`, StateView
`getSlot0`, `getPositionInfo`, `getFeeGrowthInside`) and replaces the replayed amounts, like a smart vault: the
difference is the fees and price effect of that month and shows under Rewards. Native-coin pools move only their ERC-20
side through transactions; the month-start read still values both sides. Uniswap v3 positions (NonfungiblePositionManager `IncreaseLiquidity` / `DecreaseLiquidity` / `Collect`, no pool `Swap`
in the transaction) are handled the same way as `univ3:<id>` and read with `positions`, `slot0` and the fee growth.
Uniswap v2 liquidity is not replayed yet.

**Yieldbasis** is followed as one position for each market, counted in the coin that was put in, with its own pool result each month. YB and fees count from the day
they can be claimed. See [the replay](wallet-history-rebuild-algorithm.md#85-yieldbasis) and the [specification](../amms/yieldbasis-specification.md#since-the-deposit-in-history).

A protocol position that is a token the wallet holds (for example Sky stUSDS or 3Jane sUSD3) is counted once, with the
wallet's tokens, and is not listed as not rebuilt.

## Farms, locks and shares: protocol descriptions

The accounting rules are in [The DeFiMon Manifest](../accounting/defimon-manifest.md). `config/protocols/*.json` describe every
protocol in its ten building blocks. Coins staked in a described farm stay the
wallet's position (`held:<contract>`) instead of looking like money sent away, and a described share without a market
price (staked AAVE, Fraxlend shares) is valued through its underlying coin. `npm run check:config` checks every file.

## Scanning only new blocks

Each run keeps what it has scanned, per wallet and network, as `<wallet>-scan-<network>.json` in the Drive folder
"DeFiMon wallet history months" (and in `--cache` when given): the wallet's logs from the start block up to the
network's **finalized** block. The next run reuses those logs and scans only the blocks after it, so a daily run takes
minutes instead of the first run's hour on Arbitrum (the free Arbitrum node reads 30,000 blocks per request). A scan is
saved only when it finished without an error, and only up to a finalized block (where the network has no `finalized`
tag, blocks older than an hour), so a saved range can never change later. When the window moves forward,
older logs are dropped; when it starts earlier (Add one more month), only the blocks before the saved scan are
scanned; if the saved scan belongs to another wallet or ended before the new start, the network is scanned again in full. Receipts are kept per transaction in the workflow cache (`.tx-cache`).

## The report

Each wallet gets these files in the Drive folder **"DeFiMon wallet history months"**:

- `<wallet>-months.json`: months (start/end Net value, money in/out, market, income split, not classified (field `unexplained`), APR,
  expected vs earned), Net value by network, holdings per position and token at each month start, rates by position
  each month, transaction counts, bridge pairs and coverage notes.
- `<wallet>-questions.json` and `<wallet>-answers.json`: the open questions about addresses, and the owner's answers. `<wallet>-draft.json` holds unfinished ones. The page never gets an answer
  back ([monthly questions](address-questions.md)).
- `<wallet>-ledger.json`: one row per transaction since the start of the window, **spam included** (category `Spam`,
  with the reason in `notes`; spam is still left out of the rebuild). Each row has time, network, hash, category, USD
  value, `changes` (text) and `tokens` (the same changes structured: location and its label, token address and symbol,
  signed amount), `description` (one sentence: paid, received, positions changed; gas left out), `notes`, the bridge
  `bridgeGuid` where there is one, and from the receipt: `block`, `from`, `to`, `method` (4-byte selector), `gasFee`
  (native coin), `status`, `events` (every event emitted, as `contract: event name`, with the wallet's token transfers
  as amount and direction; repeats counted as `×n`) and `counterparties` (addresses the wallet's tokens moved to or
  from). The raw logs stay in the scan files; the decoding is redone each run from them in seconds, so engine fixes
  apply to old transactions too. On the page, Transactions shows the description and the events, and lists spam only
  when "Spam" is chosen.
- Reward claims (Pendle `RedeemRewards` / `RedeemInterest`, `Claimed` events of reward distributors such as Spark's,
  Aave-style `RewardsClaimed`) that name the wallet, in a transaction where the wallet pays nothing out, count as
  Reward.

**The Manifest's statement.** Reports made since the [DeFiMon Manifest](../accounting/defimon-manifest.md) carry `rules` (the version of
the rules) and these parts. Reports without `rules` are older and are replaced by the next rebuild.

- `statement` in the months file: per month the opening and closing value, the amount on every statement line (`lines`),
  the evidence label of each line, the totals, and the unexplained money in and out apart. `opening + external + unseen +
  total P&L + not classified + valuation adjustment = closing`.
- `unseen`: the places DeFiMon can't look at (a network it does not read, a contract nobody has described), each with what was
  sent there and what came back, at the day's prices.
- `losses`: what single transactions cost, cause by cause and month by month, and the largest ones
  ([the loss log](../accounting/defimon-manifest.md#the-loss-log)).
- `questions`: how many questions about addresses are open in each month, and which months the newest answers changed. Counts only, never who or what.
- `positionStatements`: the same lines per position and month, with the building blocks it is made of, what was put in
  (`paidIn`) and `difference` (closing − opening − paid in − result, 0 when the position adds up). Gas and swap cost sit
  with the position the transaction was for. `result` leaves out money in, money out and Not classified; gains on coins
  sold are known for the wallet as a whole, so per position they are still part of `price`.
- `line` on every ledger row (`moved` when money only changed place) and `block` on every token of it.

- `coins` on every position (held and owed), and `flowDays` on every month, for the page's labels and return.

- `exchange` and `exchangeParts`: Hyperliquid's month starts as first saved, and what its trades brought in each month, with the moment up to which they were read (`until`).
- `exchanges`: the same for every other trading exchange (`values`, `split`), and for those without records what DeFiMon saw at each rebuild (`readings`).
- `trading`: for every trading exchange the last reading, the last 31 days explained, the two returns and the largest fall ([how](../derivatives/trading-exchanges.md#how-the-trading-did)).

The older fields stay in the file: `market` still contains fixed yield and bought yield, `pnl` still uses the earlier
definitions. The page uses them only for the step from the earlier Net income to today's.

Per month: `end = start + money in/out + market + income + not classified + Overview adjustment`. APR = income × 365 / days /
(start + money in/out ÷ 2). **Expected** is the forecast made on the 1st (balances × that day's rates, savings tokens
at their 30‑day trailing growth, rewards excluded); compare it with **earned from rates** (interest earned + interest
paid + savings yield).

## Running it

- Daily at 01:17 UTC by the workflow [Rebuild wallet history from transactions](../../.github/workflows/wallet-history-rebuild.yml)
  (also by hand, optionally for one wallet). It needs the `GDRIVE_*` secrets.
- The watchdog runs at 07:17, 13:17 and 19:17 UTC. All scheduled jobs use `--due-only` to check
  each enabled wallet against the latest 01:17 UTC deadline. They retry missing, stale or snapshot-based
  reports and requested extensions. Manual requests bypass the daily deadline. GitHub can delay scheduled jobs.
- Before a report is saved, it is checked: a statement that does not add up is never saved, and finished months that changed are
  listed ([How the figures stay right](../accounting/defimon-manifest.md#how-the-figures-stay-right)). `npm run check:history -- <new> [earlier]`
  runs the same checks on local files.
- The workflow's log is public, because the repository is: with `--publish` it names wallets by their place in the list and
  shows no address, amount, transaction or block (`scripts/public-log.ts`). A local run prints every month's figures.
- Locally: `npm run rebuild:wallet-history -- --wallet 0x… [--anchor portfolio.json] [--networks ethereum,plasma]
  [--from 2026-09-01] [--out dir] [--cache dir] [--publish]`. `--anchor` cannot be published. It takes a saved snapshot or a
  `/api/portfolio/<wallet>?chain=all` response; `--cache` keeps logs and receipts between runs.
- RPCs (override with `<CHAIN>_LOGS_RPC_URL`, `<CHAIN>_ARCHIVE_RPC_URL`, `<CHAIN>_LOGS_MAX_RANGE`): logs from
  rpc.mevblocker.io (Ethereum, 10k blocks), rpc.plasma.to, arb1.arbitrum.io; archive reads from eth.drpc.org and
  arbitrum-one.public.blastapi.io.

## Known limits

- wstETH is valued with Lido's `stEthPerToken` on Ethereum on every network.
- Merkl reward APR per position comes from the campaigns in the daily run's wallet check, so it is shown for the latest
  month only (earlier months show “—”; rewards claimed then still count under Rewards).
- Positions in protocols the engine does not replay (Spark, Euler, Pendle markets, Uniswap v2 liquidity) are listed
  as not rebuilt.

## Protocols DeFiMon does not support

While reading the transactions, the engine notes every contract the wallet dealt with: the contract it called, the other
side of each of its token transfers, and contracts whose events name the wallet (`server/tx-history/protocols.ts`).
Each contract is identified once (cached in `contract-names.json` in the Drive folder, or `--cache`): accounts without
code (people, EIP-7702 wallets) are left out; contracts are named from their verified source on Sourcify (the
implementation's name for a proxy; Ethereum's Blockscout as a fallback) or their token symbol, and grouped into a
protocol by name rules. History's **Protocols DeFiMon does not support** lists, per protocol: type, networks,
transactions, money sent to it and received from it (valued at the time), last use and the contracts (with explorer
links), in three groups:

- **Not supported by DeFiMon**: no DeFiMon reader at all (unverified contracts are listed by address).
- **Shown in Wallet overview, not yet in this history**: Pendle, Euler, Spark, Sky, Ethena, Lista, Curve LlamaLend.
- **Swap and bridge routes**: CoW, 1inch, 0x, KyberSwap, Curve pools, LayerZero, CCTP, CCIP…; nothing stays there,
  their transactions count as swaps or bridges.

Left out: wallet plumbing (Permit2, Multicall, smart-account contracts, wrapped native), protocols the rebuild replays
(Aave, Morpho, Compound, Fluid, Lido, Uniswap, Merkl; named once under the table), unnamed contracts met only on the
way to a rebuilt position (bundlers, adapters), and contracts with which no money moved. Positions in unsupported
protocols are not replayed: money sent there counts as money out, money back as money in, unless a token the wallet
holds stands for the position. Reports made before this list existed show it after the next daily rebuild.

## Transactions after the daily rebuild

`GET /api/wallet-history/:address/recent` (called when History opens) reads the blocks after the report's `to` time on
each rebuilt network: the same log scan or Alchemy transfer listing, receipts, spam check and interpretation as the
rebuild, with each transaction's decoded events and description. Values use current DefiLlama prices. A network that
cannot be read is returned in `failedNetworks`, with the reason in `failures` (no URLs or keys; the page shows it), rather than as having no transactions. Unless a custom Base log endpoint is configured, so the server needs the key as well as the daily job: `BASE_ALCHEMY_URL`, `ALCHEMY_API_KEY`, or an Alchemy URL in `BASE_RPC_URL` (how Render has it); `GET /api/health` reports `alchemyConfigured` (true/false only). One read runs
at a time on the server (others get 429 with Retry-After) and each wallet's result is kept 10 minutes. These rows are
not added to the months: the next daily rebuild includes them.
