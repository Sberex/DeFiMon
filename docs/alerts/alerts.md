# Alerts

What can be watched, how it is checked every five minutes, and how the message reaches Telegram. What each alert means and when it is sent: [the eight Telegram alerts](telegram-alerts.md). Setting up the trigger: [external scheduler](external-alert-scheduler.md).

With the `GDRIVE_*` settings, every `analysis/…` file named here is in the private [Google Drive folder](../operations/data-files.md). What is said about GitHub commits holds for a setup without Google Drive.

## Position alert preferences

**Wallet overview → Alerts** lists active lending and pure deposit positions from the overview, excluding Bad debt, empty/unreadable positions, wallet tokens and rewards. Each position has three alerts: a forced sale is near, it earns less than a percent of your choice (0 by default, so when it costs more than it earns), and free money in its market changes a lot. A loan has a fourth: you can borrow more.

**Save alerts** posts to `/api/wallet-history/:address/alerts` and stores an optional `alerts` array inside the wallet record in the private `wallet-history.json`. Each entry has `network`, `protocol`, `positionId`, server-generated `updatedAt`, and `rules` (`borrowAprAboveSupplyApr`, `newLiquidityAdded` and `liquidityWithdrawn` (booleans, default to false for older saved preferences), `borrowMore` (boolean, left out in preferences saved before 31 December 2026), `utilizationAbove: { enabled, thresholdPercent }`, `healthFactorBelow: { enabled, threshold: 1.01 }` (the switch of “A forced sale is near”; `threshold` is kept from the older alert and no longer used), `positionAprBelow: { enabled, thresholdPercent }`). Disabled rules are retained so a later save can turn alerts off without stale merges re-enabling them. Preferences are restored on subsequent checks, remain separate across wallets/chains/positions, and merge independently of manual liquidation prices and check timestamps. No credentials go into JSON. Example dashboards cannot save preferences.

**The saved format is older than these alerts** and stayed when they replaced six rules on 31 December 2026, so no saved choice was lost. Only `borrowMore` was added to it; a server from before that day can't read a file with it. `presentRules` in `src/alert-rules.ts` is the one place that reads it: `borrowAprAboveSupplyApr` means a level of 0, `positionAprBelow` a level of your own, and any of `newLiquidityAdded`, `liquidityWithdrawn` and `utilizationAbove` means free money. Where `borrowMore` is left out, `newLiquidityAdded` turns that alert on too, because it asked for the same news. `rulesToSave` writes what the form shows.

## The check every five minutes

[One workflow](../../.github/workflows/market-liquidity-monitor.yml) runs all checks and then sends the messages. It starts at minutes 2, 7, 12 and so on, by hand, and after a change of its code. GitHub may delay or drop a scheduled run, so an [external scheduler](external-alert-scheduler.md) starts it too. Its name is still "Track market liquidity, utilization and position alerts", because other workflows start after it by that name.

- One run at a time. A check that fails makes the run fail visibly, after what was read has been saved. A value that could not be read never counts as zero.
- The log and the summary are public, so they show counts and lenders, never a wallet, a position or an amount.
- The Alerts page shows when the last automatic check was, apart for the positions, for free money and for full markets. It warns when no automatic check has been recorded, when the last one is more than 15 minutes old, or when a saved position has no recent successful check.
- The workflow writes with its own `GITHUB_TOKEN` or to Google Drive. Nodes without a key are the fallback for the Actions secrets `ETHEREUM_RPC_URL`, `ARBITRUM_RPC_URL` and so on. Render's variables are not Actions secrets.

## Free money in the market

`npm run track:free-money -- --publish` checks the positions with this alert ([what is told and when](telegram-alerts.md#3-free-money-in-your-market)). `-- --dry-run` reads `analysis/wallet-history.json`, prints the readings and saves nothing.

- **`server/free-money-reader.ts`** reads each market at one block: the free coins, the wallet's own part, and whether it lent or borrowed. A loan is read with the borrowing cap, a deposit without it. Morpho and Lista markets count interest up to that block. A vault is one reading. Aave v3 and v4, Spark, HyperLend, Euler, Compound, the lenders with Compound v2's code, Curve LlamaLend, Fluid and Lido Lend each have their own way.
- **`server/free-money.ts`** decides what to tell. `free-money-state.json` keeps for each market the last reading and the amount that later ones are compared with: the first reading, then the one of the last message. `free-money-notifications.json` holds the messages with a ready text and `type: "free-money"`.
- **You can borrow more** is decided by the same check. For a loan with this alert the reader asks `server/position-pools.ts` for the rate rules of its pool, as the website does, and `roomToTarget` in `src/loan-rate.ts` says how far the pool is from its target. Each market in `free-money-state.json` then has `room`, and keeps `full` (the last reading at the target), `offered` (the last amount told) and `openedAt`. When the target can't be read, nothing is told and nothing forgotten. The two kinds of message are `opened` and `more`.
- A change of the saved alerts starts anew. A failed reading keeps what was known. An older block changes nothing. A closed position is forgotten.
- The own part is not known for a Curve loan and for a Fluid vault with a pair of coins. Changes are then told whatever their size.
- Positions without a market that can be read (savings such as sUSDS, sUSDe or 3Jane, Curvance, Dolomite, Midnight) don't offer this alert: `src/alert-support.ts`, kept in step with the reader. The API refuses to save it for them.

Until 31 December 2026 two trackers for liquidity and utilization told every change. Their files `liquidity-alert-*.json` and `utilization-alert-*.json` stay in the Google Drive folder and are not read any more.

## Room in full markets

`npm run track:room -- --publish` checks the alert about the caps of markets ([what is told and when](telegram-alerts.md#8-room-in-a-full-market)), in the same step of the workflow as free money. `-- --dry-run` prints the readings and saves nothing.

- **The choice** is not about a position, so it has its own list `roomAlerts` in the wallet record: `network`, `protocol`, `market` (a Compound market, the address provider of an Aave pool, a Spoke of Aave v4, or a Compound v2 controller), `reserve` (the coin; `hub/number` at Aave v4), `least`, `symbol`, `enabled` and `updatedAt`. One that is turned off stays in the list with `enabled: false`, so an older copy can't turn it on again. `POST /api/wallet-history/<wallet>/room-alerts` saves one of them. The server reads the market first: the coin has to be there and have a cap, and its name comes from the chain.
- **`server/market-room.ts`** has the list of markets and reads one of them at one block: each coin with its cap, what still fits, and whether the market takes it at all. A cap of one coin with nothing left is how lenders close a coin, so it counts as closed. `GET /api/room-markets` and `/api/room-markets/<network>/<protocol>/<market>` give this to the form, without any wallet, and keep an answer for a minute.
- **`server/room-alerts.ts`** decides what to tell. `room-alert-state.json` keeps the last reading and the amount of the last message (`told`), which is forgotten when the market fills up. `room-alert-notifications.json` holds the last 200 messages with a ready text and `type: "room"`.
- A failed reading keeps what was known. An older block changes nothing. A new amount starts anew. Only the first `alerts.mostRoomAlerts` are checked.

## What a position earns, and forced sales

`npm run track:positions -- --publish` checks the alerts **A forced sale is near** and **It earns less than X%**.

- The reading uses no Render traffic (owner's rule, 31 December 2026): the workflow starts a DeFiMon server on GitHub's machine for some seconds, without Drive or GitHub access. Only when that reading fails, as a whole or for one position, is the live server asked (`scripts/first-good-reading.ts`). A separate step asks the live server for `/api/health`, about 1 KB, because a free Render server without requests sleeps after 15 minutes.
- Each saved wallet and network is read once through the DeFiMon API, `GET /api/portfolio/<wallet>?chain=<network>&initiator=monitor`, plus `/api/rewards/<wallet>` for matched Merkl APRs, so the numbers are the ones the website shows. `initiator=monitor` is read-only: it is not recorded as a wallet check and saves no Cookbook or test-case data.
- **Position APR** is Monthly NPL × 12 ÷ Net value, with intrinsic yield and Merkl rewards.
- **What it earned is an average.** `earned` in `position-alert-state.json` keeps for each hour of the last day the average of its readings, in dollars a month, with the net value. Then every hour counts the same: an hour with twelve readings weighs as much as one with a single reading. It exists once the position was watched for a day and at least 8 hours were read. It stays when only the percent is changed.
- An alert is saved when two successful checks in a row (about five minutes apart) show that it is true, so one odd reading cannot send a false alert. It is not repeated while it stays true, and starts anew after a check shows that it is false. Unknown values (unreadable balances, rates or prices) keep the last verified result and never count as true or false. Closed positions clear their state.
- **Missing rewards.** A Merkl reward rate that applied to the position recently but is missing from a check is treated as a gap for up to 12 hours (`alerts.merklGapMinutes`): these readings don't enter the average. Comparing with the lender's rate alone caused a false "Supply APR 0.00%" alert for an Aave v4 USDe position on 15 December 2026. The gap was 30 minutes until 31 December 2026: the weekly USDe campaign of 25 December was registered 2.4 hours after the last one ended, which caused another false alert. After 12 hours without it, the campaign is treated as ended.
- `position-alert-state.json` holds the last result per saved position; `position-alert-notifications.json` holds `position-health-factor-below` (High risk), `position-forced-sale-close` (urgent) and `position-apr-below` with its `average`. Messages of the older rule `position-borrow-apr-above-supply-apr` stay in the file and are never sent.
- Telegram messages use the short format: title, Wallet, Chain, Market, the values that matter, and the observed time in Kyiv.

### A forced sale is near

One switch per loan, two messages. Both go by the limits that give the loan its label on the website ([risk levels](../risk/risk-levels.md)), so a loan against SOL is told much earlier than a loan of one dollar coin against another.

- **High risk: a forced sale is near** is sent when the loan enters High risk, whatever made it so: the health factor, the interest of the next seven days, past prices, or an end date within seven days.
- **Urgent: a forced sale is close** is sent when `alerts.urgentPartPercent` (50) of the way from the High risk limit to a forced sale at 1 is gone. With a limit of 1.18 that is below 1.09. With an end date it is sent in the last 3.5 days. When the sale can start already, the title says **A forced sale can start now**.
- When both begin at the same check, only the urgent one is sent.
- A loan close to its limit crosses it again and again. The first message is not repeated for seven days (`alerts.sameWarningDays`) and the urgent one not for three days (`alerts.urgentRepeatDays`), unless two readings in a row found the loan back at Lower risk. The time of the last message is `toldAt` in the state file.
- The message says how far the collateral can still fall against the loan, and what brings the loan back to Lower risk: the dollars to pay back, `debt × (1 − health factor ÷ Lower risk limit)`, or to add as collateral, `collateral × (Lower risk limit ÷ health factor − 1)`. Neither is said when an end date or a limit for the debt closes the loan.
- A loan within one coin such as BNB or HYPE gets its closer limits only with past prices. While those are missing, only the closest limits (1.01) count, so a gap in the prices sends no false message.

Until 31 December 2026 this was one message below health factor 1.01 for every loan. [Why the limits changed](telegram-alerts.md#1-a-forced-sale-is-near).

### The whole wallet: all loans and coins

**Watch all my loans and coins** is one switch for each wallet (`loanAlerts` in `wallet-history.json`, saved by `POST /api/wallet-history/<wallet>/loan-alerts`, at most `alerts.mostWatchedWallets`). Its three alerts are described in [the eight Telegram alerts](telegram-alerts.md). `server/wallet-guard.ts` holds the rules, and the position check runs them:

1. **Every check** reads the lenders where the wallet has a loan or a deposit, together with the positions that have rules of their own. A loan without a rule becomes a watch marked `auto` in `position-alert-state.json`, for the forced sale alert only, and is dropped when it is closed.
2. **Every `alerts.newLoanHours` (6)** all lenders on all networks are read, for one wallet in each run and only through the server inside the workflow, never through Render. It finds new lenders and the coins held. When a lender did not answer, the reading is repeated after an hour, and what was known about it stays.
3. **Prices** of those coins come from DefiLlama (`server/coin-prices.ts`): now, and the middle of 168 hourly prices, refreshed with the same six hours. The questions name coins, never a wallet.

What was found and what was told is in `wallet-guard.json` in the Google Drive data folder. Its messages have `type: "guard"` and a ready text. The workflow's log shows counts only.

A lender that is only missing a price counts as read: every lender's answer says with `balanceDiscoveryComplete` whether all balances were found.

### Limits of the whole wallet

**Tell me when a limit is crossed or a position weakens** is one switch for the whole wallet on Alerts. It is checked after the daily History rebuild, and each crossing is told once ([how it works](../accounting/defimon-manifest.md#when-a-limit-is-crossed)).

## External five-minute scheduler

A free external scheduler can trigger the existing workflow using GitHub's `workflow_dispatch` API, while GitHub Actions still runs the checks and stores data in the same files. Follow the [cron-job.org setup guide](external-alert-scheduler.md) for the exact URL, POST body, headers and dedicated Actions-write token permissions.

The dispatch input `source: external-scheduler` records `lastRunEvent: external_scheduler` and `lastExternalRunAt` separately from native `lastScheduledRunAt`. The source is caller-reported attribution, not vendor authentication or proof of recurring scheduling. Ordinary manual runs default to `manual` and do not refresh either automatic heartbeat. The Alerts page uses the most recent native-cron or external-triggered check for its 15-minute overdue warning and shows both timestamps separately. GitHub cron remains enabled as a fallback; workflow concurrency and existing baseline/notification deduplication handle overlapping triggers.

The external account/job must be configured and enabled by the account owner. Deploying this integration or making a single dispatch test does not create or verify a recurring external job. Check at least two unattended runs after enabling it. External triggering bypasses GitHub cron dispatch delays, but GitHub runner queues and service outages can still delay execution.

## Telegram alert delivery

The monitoring workflow delivers new messages to the single Telegram destination configured in repository Actions secrets `TELEGRAM_BOT_TOKEN` and `TELEGRAM_CHAT_ID`. Start the bot in Telegram first. Each workflow run (including cron-job.org dispatches) attempts delivery after all checks, even if one failed. It reads the latest files rather than stale checkout copies, so messages created earlier in that run are available immediately. Credentials stay in Actions secrets and Telegram requests, never in the data files or application logs.

`analysis/telegram-deliveries.json` stores activation time (`enabledAt`) and per-notification delivery receipts. Alerts observed before activation are not replayed. A notification is sent only if its corresponding current wallet alert is enabled and its saved rule has not been edited after the observation; disabled/changed preferences are skipped. The original notification JSON files are unchanged. Changing the Telegram destination does not replay already delivered notifications.

Before sending, the workflow atomically claims a five-minute delivery lease using a non-forced Git update with conflict retries and fresh preference checks. After Telegram confirms a message, its message ID and sent timestamp are checkpointed before attempting the next notification. Sent/skipped receipts are not sent again. Failed sends remain pending for later runs with exponential backoff (5 minutes up to 1 hour), and Telegram `retry_after` is respected. Batches are bounded to ten attempted messages / about two minutes, and messages are spaced to avoid per-chat flooding. Failures are recorded using safe error codes (`unauthorized`, `forbidden`, `invalid_request`, `rate_limited`, `telegram_unavailable`, `invalid_response`, `network_error`), without raw API descriptions or chat details.

Telegram has no idempotency key for `sendMessage`. If it accepts a message but the response or GitHub checkpoint is lost, a retry after lease expiry can produce a duplicate. This is retryable delivery with persistent duplicate suppression, not an exactly-once guarantee. Delivery records retain stable notification IDs for diagnosing such duplicates. A failed connection test is recorded; rerun an explicit test after fixing credentials. Regular messages retry automatically.

To test, open [monitoring runs](https://github.com/Sberex/DeFiMon/actions/workflows/market-liquidity-monitor.yml), choose **Run workflow**, leave `source` as `manual`, and enable **Send a one-time Telegram connection test** (`telegram_test: true`). A successful test creates a `kind: test`, `status: sent` receipt and sends “DeFiMon · Telegram delivery test”; it does not create a fake alert. The external scheduler's existing request body needs no changes and does not send connection tests every five minutes.

Read-only local check: `npm run deliver:telegram -- --dry-run`. Publishing is `npm run deliver:telegram -- --publish` and requires GitHub Contents write credentials plus both Telegram secrets. Missing or invalid secrets fail the delivery step visibly; the tracker results already stored in GitHub are retained.
