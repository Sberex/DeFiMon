# Hyperliquid in DeFiMon

Wallet overview shows what a wallet holds on Hyperliquid's own exchange (HyperCore): open positions, vault deposits, coins, lending and staked HYPE. Risk assessment shows the open positions and loans, and Simple view counts the money too. HyperEVM, Hyperliquid's EVM chain, is read as a normal network: see [hyperevm-support.md](../networks/hyperevm-support.md).

## Source

Three read-only sources, asked in this order. No signature is used, and all of them give the current state only, so these figures are not tied to a block like the networks are.

1. **Alchemy's Hyperliquid node**, with the server's own Alchemy key (`BASE_ALCHEMY_URL`, `ALCHEMY_API_KEY`, or an Alchemy URL in `BASE_RPC_URL`). It answers everything a wallet holds. An answer older than two minutes is not used.
2. **HyperEVM, on chain**, for coin prices: the read-only contract `0x…0808` gives the exchange's own price of each coin market.
3. **Hyperliquid's public API**, `https://api.hyperliquid.xyz/info` ([documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint)), for what only it knows (marked \* below). It is also asked for everything else when there is no Alchemy key or Alchemy fails.

Hyperliquid's API limits requests per internet address, and the live server shares its address with other sites. It refused most first checks there on 22 December 2026, which is why it comes last. When it refuses, the value stays complete. The card then says what is missing: current funding rates, vault details, and Hyperliquid's own total to compare with. Only yes/no market shares have no other price source; they are then named as not counted.

| What | Request |
|---|---|
| Used at all, or a vault's own address | `userRole` (without Alchemy: `portfolio`\*, `vaultDetails`\*) |
| Account type | `userAbstraction` |
| Open positions, on Hyperliquid's own and every builder (HIP-3) market | `perpDexs`, `allPerpMetas`, `clearinghouseState` for each market list |
| Coins and yes/no market shares | `spotClearinghouseState`, `spotMeta`, prices on chain or `spotMetaAndAssetCtxs`\*, `allMids`\* |
| Current funding rates | `metaAndAssetCtxs`\* |
| Vaults | `userVaultEquities`, `vaultDetails`\* for the leader's part, what was paid and the vault's own record |
| Lending | `borrowLendUserState`, `allBorrowLendReserveStates` |
| Staked HYPE, with what is on its way out | `delegatorSummary` |
| Staking rewards, and what went in and out | `delegatorRewards`\*, `delegatorHistory`\*, `delegations`\*, `validatorSummaries`\*, HYPE's price each day from `candleSnapshot`\* |
| Sub-accounts | `subAccounts` |
| Hyperliquid's own total | `portfolio`\* |

## How the value is counted

Net value = trading and coins + lending after loans + vaults + staked HYPE. Each account type keeps its money differently:

| Account type | Trading equity | Loans |
|---|---|---|
| Kept apart (`default`, `disabled`, `dexAbstraction`) | Added to the coins | Counted on their own |
| One balance (`unifiedAccount`) | **Already inside the coin balances**, with unrealized P&L | Counted on their own |
| Portfolio margin (`portfolioMargin`) | **Already inside the coin balances** | **Already inside the coin balances**, as a negative amount |

- Every account's sum is compared with Hyperliquid's own total. A difference above 2% (or 25 USDC, whichever is larger) marks the card "Partially checked" and shows both figures.
- Hyperliquid counts in USDC. The Chainlink USDC / USD price turns it into dollars. If that price cannot be read, nothing from Hyperliquid enters the net value and the card says so.
- A coin without a price is not counted as zero: it is named as missing.
- A vault's own address is not a wallet. Its money belongs to the depositors, so it is not counted.
- Funding, vault results, lending interest and staking rewards are shown but do not enter Monthly NPL.
- **A vault share counts after the leader's part of the profit.** Hyperliquid's own figure still holds it, but it is taken at a withdrawal, so nobody gets it. Value = Hyperliquid's figure − leader's percent × (figure − what was paid in), and nothing is taken off after a loss, for the leader, or in HLP. The card shows both figures. When the leader's part cannot be read, the value is before it and the card is "Partially checked". When DeFiMon compares an account with Hyperliquid's own total, it adds that part back.
- **A vault's result is measured from the vault's own record** (`portfolio` in `vaultDetails`): the last 30 days, the largest fall in them and the largest ever. Money that came or went counts for half of the time between two points. Hyperliquid's yearly rate is not used: it called +29.5% in a month "258% a year". Code: `server/hyperliquid/vaults.ts`.
- **Staked HYPE has two results.** Rewards of the last 30 days, each at the price of its day, and what the price of HYPE did to the coins that were there on each day. The yearly rate is rewards ÷ the coins that were with a validator on each day × 365. Code: `server/hyperliquid/staking.ts`.

## Limits

- The five largest sub-accounts are read; more are named as not counted. Details are read for the eight largest vaults. The value of every vault is counted; beyond those eight it is before the leader's part, and the card says so.
- Hyperliquid allows 1,200 points a minute from one internet address. After "too many requests" every question waits 1, 2 and then 4 seconds and is asked again (without an Alchemy key also 8 and 12 seconds). When all tries fail, nothing more is asked for 10 seconds. After 45 seconds in total the card says "Unavailable" and why.
- Alchemy limits by the second. A wallet with six accounts asks about 100 questions; these wait and are asked again the same way, with shorter waits.
- The health factor of loans is Hyperliquid's own. It counts pledged coins at the share that can be borrowed against them.
- Risk assessment tests falling and rising prices, and shows for each trading account how far all prices can move together before Hyperliquid closes trades by force. The least money a trade needs is its size ÷ 2 ÷ the highest leverage of its market, scaled to the total that Hyperliquid reports. Large trades can need more, because their limits rise in steps.
- A trade with isolated margin has its own distance, from Hyperliquid's own price of the forced close.
- Net position counts coins, loans and staked HYPE on the exchange, with "Hyperliquid" as their network. Open positions and vault deposits are not in it: they are neither coins owned nor coins owed. Net LBS position leaves Hyperliquid out, because Monthly NPL does.
- Alerts, Recommendations and the Cookbook do not read Hyperliquid's exchange.

## In History

The exchange is a place of its own in the rebuilt History (`hyperliquid`), next to the networks. Code: `server/hyperliquid/past.ts` reads the records, `server/tx-history/exchange.ts` turns them into the rebuild's form.

- **Past values cannot be asked for.** The public API answers for the present only, and so does the exchange data on HyperEVM: an old block gives an error or, at `rpc.hyperliquid.xyz`, silently today's value.
- **What there is:** `portfolio` gives each account's value and its profit so far, every two hours for a day, every two to four hours for a week, about every 16 hours for 30 days, and about once a week before that. Between two points the value changes by the transfers (`userNonFundingLedgerUpdates`, exact to the second) and by profit, of which only the total is known. Checked on a wallet with six accounts: profit and transfers explain every change to the dollar.
- **A month start** is the point before it plus the transfers since, plus a share of the profit between the two points. When that profit is large, open positions (`userFunding`, `userFillsByTime`) and hourly prices (`candleSnapshot`) say how much of it came before the month start, counted forward from the point before and backward from the point after. The two answers are the range (`lowUsd`, `highUsd`). A range above 1% of the value (and $1,000) is an estimate: History shows it with ≈ and the range.
- **Saved once, kept for good.** The close points are gone after 30 days, so the report keeps each month start as it was first saved (`exchange` in the report). The daily rebuild reads a new month start within hours, which makes it nearly exact.
- **The vault leaders' part** is taken off at every month start as well, or the first month would show it as a loss. An earlier share is worked out from today's: what the vault has earned since (its own record) and what the wallet put in or took out. For a test wallet the result is within 1% of five figures Hyperliquid wrote down at withdrawals. Month starts saved before 25 December 2026 are corrected once (`leaderUsd` in the report). A vault that was left before that is not corrected.
- **Transfers** over Hyperliquid's own routes are matched with the other network like any bridge. A payment to or from another account on Hyperliquid is money out or in. Payments under $1,000 are added up by month and account. Moves between the wallet's own accounts, lending, staking and vault deposits stay inside.
- **The result** is what the transfers do not explain: it is split into funding received, funding paid, closed trades, trading fees and open trades (`server/hyperliquid/parts.ts`). What stays is the line "Other result on trading exchanges": lending, vaults, staking and coins. That line is in Total P&L, but not in Net income.
- **Funding and trades** come from `userFunding` and `userFillsByTime`, account by account. Closed trades are before fees. A forced close stands in closed trades and in fees.
- **Open trades** at a month start are size × price less what they had cost. The size follows from the trades since, counted back from today, and the cost from the first trade that closed a part of it. Only the latest 10,000 trades of an account can be read. When they do not reach the month start, open trades stay in "Other result".
- **Trades of one instant** come in no order. They are put in order by the size before and after each one.
- **When Hyperliquid does not answer,** a wallet that has saved values keeps its last report, and the next run tries again. A wallet without them gets a report with the closing value only.

## Reproduce a check

```sh
npm run check:hyperliquid -- 0xWallet
npm run check:hyperliquid -- --refused 0xWallet
```

It prints DeFiMon's sum next to Hyperliquid's own total for each account. `--refused` acts as if Hyperliquid's own API refused every question, so only Alchemy and HyperEVM answer. Set `ETHEREUM_RPC_URL` for the USDC price and `BASE_ALCHEMY_URL` for Alchemy.
