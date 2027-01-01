# Rebuilding a wallet's history from its transactions: explanation and algorithm

> **Accounting version.** The transaction booking, bridge settlement and P&L rules in sections 11–13 describe the updated engine. Saved months without `pnl` use the earlier method. See the [report guide and examples](wallet-history-months.md#profit-and-loss) before comparing versions.


This document explains, step by step, how DeFiMon rebuilds a wallet's past from its on-chain transactions: what the
wallet held at the start of every month, how its Net value moved, and where each dollar of income came from. It is
the reference for anyone, person or AI agent, who changes the engine or checks its results. The short feature
description (what the History page shows, how the daily job runs) is in
[wallet-history-months.md](wallet-history-months.md); the working procedure for AI agents is the skill
[skills/wallet-history-rebuild/SKILL.md](../skills/wallet-history-rebuild/SKILL.md).

Code: `server/tx-history/` (engine), `scripts/rebuild-wallet-history.ts` (daily job and local runs),
`src/wallet-months.ts` (report format), `src/WalletMonths.tsx` (page), `tests/tx-history.test.ts` (tests).

## 1. Why rebuild from transactions

Snapshots (saving the wallet check every few hours) only show the state when someone looked; they cannot say why Net
value changed, they miss everything before the first save, and they break when a save is partial. A wallet's
transactions are a complete record. Read backward from a state we know exactly (a fresh wallet check), they give the
exact holdings at any earlier moment and the reason for every change: money sent in or out, a price move, interest,
yield, rewards, a swap's gain or loss, gas, a bridge's cost.

Snapshots were retired on 17 Dec 2026; History is now built only from the rebuild.

## 2. The idea in one paragraph

Start from **now**, where the wallet check gives every balance and position exactly. Walk back in time. Between two
transactions nothing happens except that interest accrues and prices move, so going back we *remove* the interest
(debts and deposits were smaller) and record the price move. At a transaction we *undo* what it did (if it moved
100 USDC from the wallet into Aave, before it the wallet had 100 USDC more and Aave 100 USDC less). At the start of
each month we write down the holdings. Every change is put in exactly one bucket, so for each month:

```
Net value at end = Net value at start + money in/out + market + income + not classified + Overview adjustment
```

and "Not classified" (field `unexplained`) measures how good the rebuild is. It should stay within a few tens of dollars
per month once every position type is modelled.

Why backward and not forward: going forward needs the starting balance of every token and position, which nobody
knows for a past date. Going backward starts from a check that is exact, and every step only needs what the
transaction itself says.

## 3. Words used here

| Word | Meaning |
|---|---|
| Anchor | The exact state the replay starts from: a fresh wallet check (`/api/portfolio/<wallet>?chain=all` plus `/api/rewards/<wallet>`). |
| Holding | An amount of one token in one place on one network. Key: `network|location|token` (token = lower-case address, `native`, or `usd` for dollar-denominated balances). Positive = held or supplied, negative = debt. |
| Location | Where a holding sits: `wallet`, or one isolated position (table in section 7). |
| Delta | A transaction's signed change to one holding, in token units. |
| Boundary | 00:00 UTC on the 1st of a month. Holdings are captured there. |
| Window | From `historySchedule.historyFrom` (set to the 1st of the previous month by the first "Add one more month" press, earlier with each later press) to the anchor (on 21 Dec: 1 Nov to 21 Dec). Wallets turned on before 21 Dec 2026 without `historyFrom` keep the 1st of the month three months back. Without any saved schedule, the 1st of the previous month. |
| Bucket | One of the month's money categories (section 11). |

## 4. Pipeline overview

```
wallet check (anchor) ──► holdings now, rates now, locations
                                  │
for each network:                 ▼
  scan wallet logs ──► transaction hashes ──► receipts ──► spam check ──► interpret each tx ──► deltas, rates, category
                                  │
prices (hourly, savings-token exchange rates) ─┤
month-start on-chain reads (native balance, smart vaults, Uniswap LP) ─┤
                                  ▼
backward replay per network ──► holdings at each month start, month buckets, ledger rows, position usage
                                  │
bridge pairing across networks ───┤
                                  ▼
report (<wallet>-months.json) + ledger (<wallet>-ledger.json) ──► Drive ──► API ──► History page
```

Entry point: `rebuildWalletHistory()` in `server/tx-history/engine.ts`.

After replay, `closeAtOverview()` reconciles the final network column against the same Wallet overview snapshot. The [Overview adjustment](wallet-history-months.md#closing-valuation) is zero for earlier months and excluded from P&L.

## 5. Step 1: the anchor

`scripts/rebuild-wallet-history.ts` → `freshCheck(address)` calls the public API (the preferred server from
`WALLET_HISTORY_API_BASE_URL`, then the defaults) for the full wallet check, exactly what Check wallet shows, with
Merkl campaigns. If retries yield no fresh valuation, the job records a failure and keeps the existing report and ledger.
The publisher reads the current Drive valuation again after replay and rejects older results before writing either file.
A local run can pass `--anchor <file>` for offline analysis only. See [closing valuation](wallet-history-months.md#closing-valuation).

`anchorFromPortfolio()` (`anchor.ts`) turns the check into holdings:

- Wallet tokens → `wallet` holdings (native coin only on networks where the check lists it: `nativeTracked`).
- Aave v3 positions → `aave3:<pool>` (Horizon has its own pool); Aave v4 → `aave4:<spoke>`; Compound v3 →
  `comet:<market>`; Morpho and Lido Lend → `morpho:<core>:<marketId>`; Fluid → `fluid-nft-<id>`;
  Uniswap v4 → `univ4:<tokenId>` (amounts plus uncollected fees); Yieldbasis → `yieldbasis:<market>`, read on chain at the
  closing block (section 8.5); Euler v2 `euler-<account>-…` → `euler:<account>`
  (one location per EVC account, underlying token amounts).
- Vault and fToken deposits become the **share tokens** the wallet holds, because share transfers are what
  transactions show.
- Each position's current supply and borrow APR is kept (`anchor.rates`): the fallback rate when no transaction
  in the window shows one.
- Merkl campaign APR per position (`rewardsApr`) for the latest month's rates table.
- A protocol position the engine cannot replay (Spark, Pendle markets, Uniswap v2…) is listed in `notRebuilt`
  with its value and left out, so it never shows up as a fake loss. Exception: a protocol position that *is* a token
  the wallet holds (Sky stUSDS) is counted once, with the wallet tokens, and not listed.

## 6. Step 2: finding every transaction

For each network in `chains.ts` (Ethereum, Plasma, Arbitrum, Base, BSC, Arc, Monad, Avalanche and HyperEVM), subject to [provider coverage](wallet-history-months.md#closing-valuation):

1. **Block range.** `blockAtTime()` finds the blocks for (window start − 1 hour) and the anchor time by bisection.
2. **Logs that name the wallet.** `walletLogs()` (`scan.ts`) runs `eth_getLogs` three times per window, with the
   wallet's padded address in topic 1, topic 2 and topic 3. That finds every Transfer to or from it and every protocol
   event with the wallet as an indexed argument (Supply on behalf of, Borrow, LogOperate user…). Windows start at the
   provider's maximum (`maxLogRange`) and halve when the provider refuses the range.
   Top-level calls are **not** used: a smart wallet (EIP-7702, ERC-4337) can send batches through
   bundlers, so the call data hides what happened; the logs do not.
3. **Alchemy.** Where `BASE_ALCHEMY_URL` (or `ALCHEMY_API_KEY`) is set, non-Ethereum networks list the wallet's
   transactions with `alchemy_getAssetTransfers` (every ERC-20, NFT and native transfer, both directions) instead of a
   log scan. Ethereum keeps the public log scan (it also finds wallet events without a token transfer) and uses
   Alchemy only for archive reads. One key serves every network; `alchemy.ts` swaps the subdomain.
4. **Scan state.** What was scanned is saved per wallet and network as `<wallet>-scan-<network>.json` (Drive folder
   "DeFiMon wallet history months", or `--cache`), only up to the network's **finalized** block (or blocks older than
   an hour where there is no finality tag), only after a scan finished without an error. The next run reuses those
   logs and scans only the missing ranges (`planScan()` in `scan-state.ts` returns `gaps`: newer blocks, and older blocks when the window was extended with "Add one more month"). If the saved scan is for another wallet or does
   not reach back to the window start, the network is scanned again in full.
5. **Receipts.** `loadTransactions()` reads each transaction and its receipt (and the block time). Receipts are cached
   per transaction (`--cache`, or `.tx-cache` in the workflow). If the logs provider cannot decode an old receipt
   (arb1 sometimes fails), the archive provider is asked.
   A mass send (more than 100 events, sent by somebody else) is kept without the token events that do not name the
   wallet; its ledger row still counts them. Whole receipts of such spam fill gigabytes.

## 7. Step 3: spam

`server/spam-tokens.ts` gives each token moved to or from the wallet a verdict: **known** (in DeFiMon's registry or
held at the anchor), **priced** (DefiLlama has a current price), **spam** (look-alike symbol of a known token, or
unknown and unpriced), **unpriced**. Unpriced tokens that only ever arrived in transactions other addresses sent, and
that the wallet never sent on, become **spam** (unsolicited airdrops, `markUnsolicitedTokens()`). A token with a
well-known ticker at another address counts when the wallet itself exchanged real money for it (`keepExchangedTokens()`):
it is an older version of the coin (sFRAX before its upgrade), or a mistake that really cost money. `checkTransaction()` also marks address-poisoning transactions (a third party
sends zero or dust of a look-alike token to make a fake entry in the wallet's history).

Spam transactions are **left out of the rebuild** but **kept in the ledger** with category `Spam` and the reason, so a
person can see them and later runs need no new analysis. See [transaction-spam-filter.md](transaction-spam-filter.md).

## 8. Step 4: interpreting one transaction

`interpretTransaction()` (`interpret.ts`) turns a receipt into:

- `deltas`: signed changes per holding (token units),
- `rates`: interest rates visible in the logs,
- `category`: Failed, Bridge, Position, Reward, Swap, Transfer in, Transfer out, Spam, Gas only,
- `notes` (e.g. Liquidation), `opened` (positions created here), `bridgeGuid`.

Events are decoded with the ABI in `abi.ts`. The rules, in the order they run:

### 8.1 Rates seen in the logs

| Protocol | Event | Rate |
|---|---|---|
| Aave v3 | `ReserveDataUpdated(reserve, liquidityRate, …, variableBorrowRate, …)` | supply = liquidityRate / 1e27, borrow = variableBorrowRate / 1e27, for `aave3:<pool>` and that reserve |
| Aave v4 | hub `UpdateAsset(assetId, …, drawnRate)` | borrow = drawnRate / 1e27, for `aave4hub:<hub>:<assetId>`; Spoke holdings are linked to it (`rateLinks`) |
| Morpho Blue, Lido Lend, Lista | `AccrueInterest(id, prevBorrowRate, …)` | borrow = prevBorrowRate × 31,536,000 / 1e18 |
| Fluid Liquidity | `LogOperate(user, token, …, exchangePricesAndConfig)` | borrow = (exchangePricesAndConfig & 0xFFFF) / 1e4, for `fluidliq:<token>` |
| Euler v2 EVault | `VaultStatus(…, totalBorrows, …, cash, …, interestRate, …)` | borrow = interestRate / 1e27 × 31,536,000; supply = borrow × utilization (totalBorrows / (totalBorrows + cash)) × (1 − interestFee), for `euler:<vault>`; account holdings are linked to it (`rateLinks`) |
| Compound v3 | none in logs | read on chain once a week (`cometRates`), only the base token earns |

A rate holds from the transaction where it was seen until the next observation.

### 8.2 Token transfers

Each ERC-20 `Transfer` with the wallet on one side (and not spam) adds `±amount` to `wallet|token`. Special cases:

- **aTokens and Aave debt tokens:** mints and burns are skipped (the Pool events below book them); a transfer between
  wallets moves the Aave position itself.
- **Compound v3 base supply receipts** (minted from zero) are skipped; the Comet `Supply` event books them.
- **Euler v2 vault shares and debt tokens** minted to or burned from the wallet are skipped (the vault events book
  them). Shares moved between the wallet's own EVC accounts move the deposit between those `euler:` locations
  (`convertToAssets` at that block).
- **Wrapped native** `Deposit` / `Withdrawal` move between `wallet|native` and `wallet|<WETH>`.

### 8.3 Lending protocols

| Protocol | Events read | Location | Booking |
|---|---|---|---|
| Aave v3 Pool | Supply (onBehalfOf), Withdraw (user), Borrow (onBehalfOf), Repay (user; `useATokens` repays from supply), LiquidationCall | `aave3:<pool>` | supply +, withdraw −, borrow − (debt), repay +; liquidation: debt +debtToCover, collateral −seized, note "Liquidation" |
| Aave v2 pool | as Aave v3, with its own `Deposit`, `Borrow` and `Repay` | `aave3:<pool>` | the same; which pools are v2 is in `config/protocols/aave-v2.json` |
| Aave v1 | `Borrow`, `Repay` of the LendingPool | `aave1:<pool>` | the loan and its fee; what is lent there is a wallet coin (aDAI, aMKR) |
| Aave v4 Spoke | Supply / Withdraw / Borrow / Repay with `reserveId` (suppliedAmount, withdrawnAmount, drawnAmount, totalAmountRepaid) | `aave4:<spoke>` | reserve read on chain gives the underlying token, decimals and hub |
| Compound v3 | Supply / Withdraw (base), SupplyCollateral / WithdrawCollateral, AbsorbDebt / AbsorbCollateral | `comet:<market>` | as above; absorb = liquidation |
| Morpho Blue, Lido Lend, Lista | Supply, Withdraw, Borrow, Repay, SupplyCollateral, WithdrawCollateral, Liquidate (onBehalf or borrower = wallet) | `morpho:<core>:<marketId>` | market params read on chain give loan and collateral tokens |
| Fluid T1 vault | vault `LogOperate(user_, nftId_, …)` plus Liquidity `LogOperate` with user = vault | `fluid-nft-<id>` (lending) | token amounts from the Liquidity layer events (supplyAmount, borrowAmount) |
| Fluid smart (DEX) vault | vault `LogOperate` whose collateral or debt has no Liquidity event under the vault's name | `fluid-nft-<id>` (smart-vault) | that side is a number of pool shares. The pool is the contract whose own event in the transaction carries exactly that number, and its Liquidity `LogOperate` events before it give the coins (its later trades are left out). When no pool matches, the wallet's token flows in the transaction, ETH included, move into the position. ETH paid straight to the wallet is read from the Liquidity event's `withdrawTo` / `borrowTo` |
| Euler v2 EVault | ERC-4626 `Deposit` / `Withdraw` (owner), `Borrow` / `Repay` (account), where the account is the wallet or one of its EVC sub-accounts | `euler:<account>` | the vault's `asset()` is the token; deposit/repay +, withdraw/borrow −. A sub-account is the wallet address with only the last byte changed (wallet XOR 0–255): it belongs to the wallet, so money moved there is a position, never a transfer out |
| Monad staking (`monad-staking.ts`) | `Delegate`, `Withdraw`, `ClaimRewards` of the built-in contract `0x…1000` (no token event) | `monad-stake:<validator>` | MON sent along becomes the stake; a paid-out withdrawal comes back to the wallet; a claimed reward is income once, also when it is staked again in the same transaction. Read on chain (active, starting, asked back) at month starts and today |
| Curve loans: crvUSD and LlamaLend v1 | the controller's `Borrow`, `Repay`, `RemoveCollateral`, `Liquidate`, only in a transaction the wallet sent (or a liquidation) | `curve-loan:<controller>` | collateral pledged +, loan −. The rate is the AMM's `SetRate` in the same transaction. Read on chain (`user_state`) at month starts and today. When the market traded collateral in its price band, the difference on that loan is a pool result, not interest |
| Fraxlend loans | the pair's `AddCollateral`, `RemoveCollateral`, `BorrowAsset`, `RepayAsset`, only in a transaction the wallet sent | `fraxlend-loan:<pair>` | coins pledged +, loan −. The rate is `AddInterest` in the same transaction. Read on chain at month starts and today |
| MakerDAO vaults (`maker-vaults.ts`) | the Vat's note of a `frob` call, only in a transaction the wallet sent (people use a proxy) | `maker:<vault>:<kind>` | coins pledged +, DAI owed − (the loan × the rate of its kind at that block). Read on chain (`urns`, `ilks`) at month starts and today |
| Farms and locks with a description (`config/protocols/`, `heldIn`) | the token `Transfer` to or from the farm | `held:<contract>` | the tokens stay the wallet's: a stake is a position, not a transfer out; read on chain at month starts and today, because Wallet overview does not list them |
| ERC-7540 redemption (sUSDai unstake queue) | `RedeemRequest(owner = wallet, shares)`, later `Withdraw` | `redeem:<token>` | the shares wait in the queue and keep their value as the savings token |

Spark runs Aave's code, Lido Lend and Lista run Morpho's. The events are the same; the contract's address says whose the
position is (`core` in `config/protocols/`, read by `protocolOf` in `labels.ts`).

A Fluid NFT minted to the wallet marks a new position (`opened`). Apps often open or change a loan through a helper contract
that mints or takes the NFT and hands it over in the same transaction. The position is then the wallet's too: every
`LogOperate` of an NFT that came to or left the wallet in that transaction is booked, each with the Liquidity events that
stand right before it. At a month start DeFiMon first asks the NFT factory who owned the position: if it did not exist or
belonged to someone else, it holds nothing.

### 8.4 Uniswap liquidity

Only transactions **sent by the wallet** with **no pool `Swap`** event, so a router swap that passes through someone
else's liquidity change is not mistaken for the wallet's own.

- **v4:** PoolManager `ModifyLiquidity` whose sender is the PositionManager; the position id is the event's `salt`.
  Every ERC-20 the wallet paid in or took out (liquidity and collected fees) moves between `wallet` and
  `univ4:<id>`.
- **v3:** NonfungiblePositionManager `IncreaseLiquidity`, `DecreaseLiquidity`, `Collect` (tokenId in topic 1) →
  `univ3:<id>`, the same way.
- Uniswap v2 liquidity is not replayed yet.

### 8.5 Yieldbasis

`yieldbasis.ts` opens a "book" for an Ethereum wallet: all markets, the wallet's Hybrid Vault and its vesting plans. If that read
fails, the positions stay in `notRebuilt`, as before. The [specification](../amms/yieldbasis-specification.md#since-the-deposit-in-history)
says which line everything belongs to.

| What is read | Location | Booking |
|---|---|---|
| Shares of a market, staked shares, and both in the Hybrid Vault: `Deposit` and `Withdraw` of the market, also when a helper contract made them | `yieldbasis:<market>` | the coins that went in or came out. Share tokens are never wallet coins. A stake changes nothing |
| `emergency_withdraw`, which writes no event of its own: shares burnt without a `Withdraw` | the same | the coins paid out −, the crvUSD that repaid the loan + |
| Shares that came from or went to somebody else | the same | their worth in the coin at that block; category Transfer in or Transfer out |
| YB paid by a gauge or by a vesting plan | `yieldbasis-waiting:<market or plan>` | leaves what was waiting. Nothing is earned by claiming |
| Fees for locked YB, paid in shares | `yieldbasis-waiting:fees`, in USD | the same |
| crvUSD in the Hybrid Vault's savings vault | `yieldbasis-vault:<vault>` | a deposit, measured at month starts |
| Locked YB | `held:<veYB>` | a lock described in `config/protocols/yieldbasis.json` |

Everything there is read on chain at each month start, at the closing time and right after each transaction that touched it.
From this the module gives the replay two things: the end of each period of a pool with the amounts it had without its result
(`resets`), and how fast YB and fees grew between two readings (`growth`).

### 8.6 Bridges

LayerZero `OFTSent` / `OFTReceived`, Circle CCTP `DepositForBurn` / `MintAndWithdraw`, and Chainlink CCIP's sent and
executed messages (v1.5, v1.6 and v2) → category Bridge, when the wallet's coins only left or only came in. An app that
bridges for the wallet counts too: the message is looked for in the whole transaction, and when one transaction delivers
several, the one written right after the wallet's own transfer is taken. `bridge-messages.ts` returns the message number
(`bridgeGuid`, the same on both networks; CCTP v2 writes it on one side only) and the network at the other end
(`otherNetwork`, from `config/bridge-networks.json`). Tokens minted to the wallet from zero in a transaction a relayer sent
are also a bridge arrival. An order can only pass through its first network (PYUSD sent to Arbitrum, sUSDai sent on to
Solana): when nothing arrived there, the call is read once more for a second LayerZero network number (`onwardNetwork`).

**Exit queues.** ERC-7540 `RedeemRequest`, and the queues described in `config/protocols` (`queue`), move the shares to
`redeem:<queue>`. The payment, usually sent by somebody else, takes them out again. A queue whose event does not say how
many shares it paid for takes the oldest request; when that request is older than the history, what was paid is what waited.

### 8.7 Rewards

A transaction is a Reward when a claim event names the wallet in an indexed topic and the wallet pays no token out:
Pendle `RedeemRewards(address,uint256[])` and `RedeemInterest(address,uint256)`, `Claimed(uint256,address,address,uint256)`
(Spark rewards), `Claimed(address,address,address,uint256)` (rewards distributors), Aave-style
`RewardsClaimed(address,address,address,address,uint256)`, Sablier's airdrop `ClaimInstant(…)`, and Merkl `Claimed(user, …)`. Topic hashes are computed
with `keccak256` from these signatures in code; never type them by hand.

A call to a reward function listed in a protocol's description (`claims` in `config/protocols/`: Fluid's and Stake DAO's
distributors, Aave's staked AAVE, Compound, Ethena, Curve's minter, Usual) is a Reward too when the wallet pays nothing.
Before, such a claim was a swap with one side missing and stayed out of the P&L. When a reward is paid in several coins
and one has no price, the others still count.

**Merkl rewards not claimed yet** (claimable plus pending, from the anchor's `/api/rewards` result) are part of Net
value: the anchor holds them in USD at location `merkl` on each network. Going back in time they shrink at the rate
the rewarded positions earn (each position's Merkl campaign APR × what it supplies), down to zero, and what they shrink
by is that month's `rewards`. With no campaign APR known they are spread evenly over the anchor's month. Claims seen
in transactions stay Reward rows, so a reward counts once: as accrued while unclaimed at the anchor, as claimed before.

### 8.8 Gas and native value

If the wallet sent the transaction: `−gasUsed × effectiveGasPrice` and `−value` from `wallet|native`. If someone sent
native coin to the wallet: `+value`. Native coin paid **inside** a contract call leaves no log; the engine finds it in
step 9. The native `value` (not gas) counts as a flow for the category: a plain ETH payment from another address is
Transfer in, a plain ETH payment to another address is Transfer out (not Gas only).

### 8.9 Category

First match wins: Failed (receipt status 0) → Bridge (a bridge's own event, or `WithdrawalFinalized` of an OP Stack network's portal: money that left that network days ago) → Reward (a claim, nothing paid, also when it arrives as a deposit receipt) → Position → Reward → Swap (wallet tokens both in and out; or
out only to the zero address or a token it then holds, i.e. wrap, unwrap, share burn) → Bridge (tokens minted to the
wallet by a relayer) → Transfer out → Swap (tokens in, transaction sent by the wallet: an earlier order filled) →
Transfer in → Transfer out (native value only) → Spam (only spam moved) → Gas only.

## 9. Step 5: internal native transfers

Where another address unwraps WETH in a wallet transaction (a borrow paid out in ETH, a router that sends ETH back),
or where Ethereum's Blockscout lists an internal native transfer to or from the wallet (`txlistinternal`: for example
a MetaMask Swap through a Uniswap v4 native-ETH pool, which never touches WETH), the wallet's native balance is read on
chain before and after that block. Whatever the known deltas of that block do not explain is booked on the
transaction with the note "Native token received inside the transaction", and the category follows: a Transfer out
that got ETH back becomes a Swap, a Gas only row becomes Transfer in or out. If the archive read fails, the
month-start native check (section 10) shows the difference. When several transactions of one block were paid this way (an
order filled in parts), each gets the amount Alchemy's `internal` list gives for it, and the first one gets the rest.

The Ethereum scan reads logs only, so transactions without a log naming the wallet (plain ETH payments, ETH paid
inside a contract) are added from Alchemy's `external` and `internal` lists (the `BASE_ALCHEMY_URL` key serves
Ethereum too), or from Blockscout's `txlist` / `txlistinternal` when there is no key. If neither answers, the search
below still finds them.

**Coins must add up** (`missing.ts`). For every wallet coin worth checking and the native coin, the balance is read on
chain at the last block before each month start. The balance at one month start plus the known moves must equal the
balance at the next. Where it does not, the interval is halved until the block where the balance stops matching is
found, and the transaction in that block is read like any other: by its `Transfer` log, or for native coin the
transaction sent to or by the wallet, or the only one whose call data names it. `coverage.recoveredTransactions`
counts the ones found this way. A block whose transaction cannot be named is listed in `coverage.unidentifiedMoves`
and its amount stays Not classified. Differences under `manifest.minimumGapUsd` (`config/config.json`) are ignored.

Staked MON is checked the same way, with the stake read from the staking contract. A smart account's transaction can be
sent by somebody else and moves no token, so no index lists it. A stake grows by its rewards between transactions, so
only a jump of more than a tenth of the stake is looked for.

## 10. Step 6: prices and on-chain month-start reads

**Prices** (`prices.ts`): DefiLlama `coins.llama.fi/chart` hourly; 4-hour and daily where hourly is missing (the gaps
are listed in the report). One chart request is capped at about 500 points across **all** coins in the batch, so
batches are sized by coins × span. Daily prices are not enough: a swap between two hourly-moving tokens priced at
different times of day shows a fake gain or loss.

**A history of many years.** Before the last `manifest.finePriceDays` days (`config/config.json`, 800) a coin is asked for
only while the wallet had it: one price a day, and hourly prices on the days it moved. ETH and WBTC take the coin's own
price (`coingecko:ethereum`) for the years before their wrapped tokens were quoted.

**A token nobody quotes** is worth what the wallet itself paid and got for it (`trades` in `prices.ts`), when it both
bought and sold some: old pool shares, old lending shares. Between two such trades the value moves evenly from the one to
the other; before the first and after the last there is none. `coverage.rateSources` says so for each token.

**Reusing historical prices.** Published rebuilds share monthly files named
`defillama-usd-v1-YYYY-MM.json` in the Google Drive folder **DeFiMon wallet history months**.
Local runs use the same files under `--cache`. Each series is keyed by interval and DefiLlama chain
and contract after the usual wrapper mapping. Slots use UTC request times in seconds. A quote stores
the actual observation timestamp and positive USD price. Interpolation still happens during replay.
The files contain no wallet balances or addresses of wallet owners.

- Fetch only missing ranges per series, including earlier months and newly discovered tokens.
  The most recent 24 hours stay live so unfinished periods can change.
- If a successful chart omits a historical quote, store a gap with a seven-day retry time.
  Gaps remain unpriced for that series. HTTP failures and malformed quotes remain eligible for retry.
- Save changed months after fetching the charts. An unreadable file is left intact and its data
  is requested from the provider. The shared workflow concurrency group serializes writers.
- Log cache hits and requested slots for each wallet. The counts include gap markers.
  The files also keep past days' on-chain exchange rates (`rate:<network>:<contract>`), which never change.
  Current-price checks and Wallet overview closing valuations remain independent.

- **Savings tokens** (sUSDai, wstETH, sUSDe, stUSDS…) are valued by their **on-chain exchange rate** (ERC-4626
  `convertToAssets`, Lido `stEthPerToken` on Ethereum for wstETH on every network) × the underlying's price. DefiLlama's
  price of such tokens lags the rate (in Oct 2026 sUSDai grew 0.34% on DefiLlama vs 0.57% on chain).
  `prices.rate(network, token, t)` returns that exchange rate.
  When the configured source is younger than the window (sUSDai's Chainlink exchange-rate feed on Ethereum was deployed
  on 18 Jun 2026), the earlier days come from the token's other configured `_intrinsicOracles` entry that reads a plain
  ERC-4626 vault (sUSDai: its home vault on Arbitrum), scaled to meet the feed on its first day. Without
  this, sUSDai showed 0% yield before 18 Jun (May 2026 read 0.00% instead of ≈6.7%). `coverage.rateSources` names both.
- The market level of a savings token (its DefiLlama price divided by its exchange rate) is the middle value of the last
  `manifest.savingsPriceDays` days, not the closing sample. DefiLlama jumps between the redemption value and a thin
  pool's price from hour to hour (USD3 in Dec 2026: $1.197 and $1.176), which moved the whole history by 2%.
- **The block of a past day** (`createBlockClock` in `scan.ts`) is checked against that block's own time and corrected to
  within half an hour. It used to be a straight line between two blocks. Base changed its block time and Plasma's first
  block carries the time 0, so 2025 rates came from blocks months later: syrupUSDC was priced 1.6% and syrupUSDT 5% too
  high. Rates saved with the shared prices under the old key (`rate:`) are not used any more.
- **BTC and ETH variants** use one BTC or ETH series, so a cbBTC→WBTC swap is not a fake gain.
- Unknown is never zero: an unpriced token is listed as unpriced, not valued at $0 or $1.
- A token marked `Stablecoin` that the wallet held before anyone quoted it uses its first quote, when that came within
  `manifest.stablecoinFirstPriceDays` days (Axis USDx: first quoted on 3 Sep 2026). Other coins stay unpriced until then.

- **Feeds that were not live yet.** A daily exchange rate that jumps by more than `manifest.maxRateJumpPercent` in one
  day and comes back, or a leading stretch far from what follows (a feed that returned almost zero before it went live),
  is dropped (`believableRates`). A real write-down, which stays, is kept. One-sample price spikes are dropped too
  (`withoutSpikes`).
- **Chainlink feeds that refuse `latestAnswer`** (reUSD's rate feed) are read with `latestRoundData`.
- **Shares without a market price** are valued through their underlying token when a protocol description says how
  (`shareOf` in `config/protocols/`), or when the wallet itself exchanged the share for that underlying token.
  The second kind also covers a share that got a market price only after the wallet had used it. Its value comes from a
  weekly read and from the rate the wallet itself got at each deposit and withdrawal. That rate is never treated as an
  impossible jump: in a small vault the value per share doubles when its only depositor leaves and comes back, because the
  vault keeps one unit behind.

**Month-start reads**, at the last block before each boundary (`lastBlockBefore()`, exact, so every transaction falls on
the right side of the balance):

- **Balances counted on chain** (`onchain.ts`): wallet tokens, Aave v3 and v4, Compound v3, Morpho Blue and Lido Lend
  (interest accrued to that block included), Euler v2 and the Fluid NFTs, all in one Multicall3 request per block.
  Tokens inside a described farm or lock are read with the `balance` read of its description. A position is read only
  between its opening and its last transaction. A contract that did not exist yet holds nothing; a refused read is
  unknown and leaves the replayed figure in place (`coverage.measured`).
  Multicall3 is on Ethereum since March 2022. For an earlier block the node gets its code for the one call (a state
  override), and before February 2019 also the block number from which Ethereum knows the instructions in it. The balances
  and the time stay those of the block that was asked for. Where a node cannot do that, each balance is asked on its own.
  Arbitrum's blocks before 31 August 2022 (Nitro) come from another node (`early` in `chains.ts`), because Alchemy has none.
  The last block before each month start is kept between runs for all wallets (`month-blocks.ts`), and what was read about
  blocks older than two days is kept for each wallet (`kept-reads.ts`): a daily rebuild of a long history asks only what is new.
- **Native balance** on networks where the anchor tracks it (`nativeAt`). The replayed balance is replaced by the
  real one; the difference goes to the bucket `nativeCheck` (part of Not classified).
- **Fluid smart vaults** (`fluid-smart.ts` → `smartVaultAt`): vault resolver `positionByNftId` + DEX resolver
  `getDexState` give the tokens the position is worth.
- **Uniswap v4** (`uniswap-v4.ts` → `uniswapV4At`): PositionManager `getPoolAndPositionInfo`, StateView `getSlot0`,
  `getPositionInfo`, `getFeeGrowthInside`; amounts from liquidity and price plus fees owed.
- **Uniswap v3** (`uniswapV3At`): NPM `positions`, factory `getPool`, pool `slot0`, `feeGrowthGlobal`, ticks.
- **Compound v3 rates** once a week.

Each read returns a token → amount map, an empty map if the position did not exist yet, and `null` on failure (then
the transactions alone value the position, and the log says so).

## 11. Step 7: the backward replay

`rebuildNetwork()` (`rebuild.ts`), one network at a time. `H` = holdings, starting as the anchor's.

```
snap(anchorTime)
t_cur = anchorTime
for each transaction e, newest first (block, then index, descending):
    while the next boundary b is after e.time:
        stepBack(t_cur → b); t_cur = b
        replace native balance and smart/LP positions with the on-chain reads at b (difference → buckets)
        snap(b)
    stepBack(t_cur → e.time); t_cur = e.time
    undo e:  for each delta (k, v):  H[k] = H[k] − v
    book e's USD value dv = Σ v × price(token, e.time) in the bucket of its category
after the last transaction: process the remaining boundaries the same way
```

### 11.1 stepBack: between two transactions

In steps of at most one day, from `t` back to `ta`, for each holding with amount `v`:

```
r      = rate(holding, ta)                    # APR as a fraction; 0 for wallet, pending, redemption, non-base Comet collateral
v_before = v / (1 + r × dt / YEAR)            # simple interest over the step
interest = (v − v_before) × price(t)          # v > 0 → interestEarned; v < 0 → interestPaid (negative)
k1, k0 = exchange rate of the token at t, ta  # savings tokens only
yield  = v_before × price(t) × (1 − k0 / k1)  # → savingsYield
market = v_before × (price(t) − price(ta)) − yield   # → market
H[holding] = v_before
```

This gives the split of interest **inside** a month. The month's total comes from the chain (section 11.3).

The rate used is the one observed **at the start** of the step (`lookup` takes the last observation at or before
`ta`, else the first one after it): the protocol charged that rate over the interval. Rate lookup order: Aave v4
hub link → `location|token` → `location|*` → Fluid Liquidity rate of the token (for Fluid borrows) → the anchor's
rate. A supply with no rate earns 0 (collateral such as BTC in an isolated market). A **borrow** with no rate is counted
in `unmodeledRates` and shown in the report, because that is a gap, not a zero.

Before this, rewards that wait at Yieldbasis shrink by what they grew in the step (`growth`), booked as `rewards` at that day's price.

Every position (not wallet, not pending) also accumulates **usage** per month: USD × seconds held, earned USD and the
yield part. The rates table is built from it (section 13).

### 11.2 Undoing a transaction

`H[k] = H[k] − v` for every delta. Then:

- **Position opened in this transaction** (no earlier one touched it). If, after the undo, a lending position holds a small leftover
  (< 3% of the amount moved) and no collateral, that leftover is interest the rate model missed. It is spread evenly
  over the position's life (to its close time, or the anchor) as interest earned or paid, and the holding is set to 0
  (`snapped` lists these). The same is done for locations in `opened` (Fluid and Uniswap NFTs minted here). What is left
  of a smart vault or a Uniswap position is pool income or loss, never loan interest.
- **Booking by category:**
  - Transfer in, Transfer out, Bridge → `moneyInOut` (bridge pairs are moved out of it later, section 12).
  - Reward → `rewards`.
  - Swap and Position → recognize the priced execution difference immediately. Missing prices or
    one-sided orders are flagged and excluded from attributed results.
  - Separate tracked gas from principal for every category, including Failed and Gas only.
  - Liquidations → debt relief less collateral surrendered in the event month.
  - After replay, release weighted-average price gains on disposals and reclassify closed pools.
    See [profit and loss](wallet-history-months.md#profit-and-loss) for the reconciliation.

### 11.3 At a boundary

- Native balance replaced with the on-chain read; difference → `nativeCheck`.
- **Every measured balance replaces the replayed one.** For a deposit or a debt the difference is interest the logged
  rates missed, and is booked as interest when it can be interest: the right sign, and below
  `manifest.maxInterestAprPercent` a year over the time the position was open. Anything else is a gap: it is listed in
  `coverage.gaps` and stays Not classified, never income. Wallet coins earn nothing, so a difference there is always a gap.
  This is why no coin appears before it arrived and no balance goes below zero.
- Each Fluid smart vault and Uniswap position: replayed amounts replaced with the on-chain read. The difference
  (replayed − real, in USD at the boundary) is what the position did during the month that starts there: for smart
  vaults it goes to `smartVault` (shown under Rewards: trading fees and pool moves); for Uniswap positions it goes to
  `swaps`, because narrow positions are often range orders, i.e. trades.
- **Yieldbasis** ends its period after the snapshot (`endPeriods`): the worth read at the boundary is replaced by what the
  period began with plus what was moved in it. The difference, at the boundary's price, is the pool result of the month that
  **ends** there. The same happens at the closing time and at the transaction that took the last share out.
- `forecast(b)`: the month's **expected** income made on the 1st: each holding × its rate that day, plus savings
  tokens at their trailing 30-day growth (rewards excluded).
- `snap(b)`: holdings and their USD value; unpriced tokens listed.

## 12. Step 8: bridges between networks

`matchBridges()` (`bridges.ts`) pairs ledger rows across networks, using principal excluding tracked gas:

1. The same message number on both sides (LayerZero, Chainlink CCIP, CCTP v1). Exact pairs come before any amount.
2. Bridge out and bridge in of the same value (±2% or $5) within 6 hours. Two different known message IDs cannot match by amount.
3. An order filled on another network: what comes back arrives where it was sent from, from the network it was sent to, often as
   another coin (PYUSD sent to Arbitrum returns as sUSDai): ±2% or $5 within 6 hours, the closest in time.
4. A bridge leg whose other side looks like a plain transfer: ±1% or $5 within 3 hours, one to one, with a token of the same symbol.
5. A relay (Across and others): coins go to a contract on one network, and somebody pays the same coin out on another within an
   hour: ±1% or $3.

Where a leg names the network at its other end, only that network fits. Circle's messages name HyperEVM for Hyperliquid's
exchange as well, so `hyperevm` also fits the place `hyperliquid`.

Paired legs are internal moves: each principal is removed from money in/out in its own month. Their sum is booked at arrival. Money
in transit at a month start (sent before, received after) is added to the sending network's Net value. Unpaired
bridge legs stay in the older `moneyInOut` and are listed; on the Manifest's statement they are on the line `unseen`, except coins that
arrive from a network DeFiMon reads and this wallet sent nothing from: somebody else sent those (money in).

## 13. Step 9: the report

`buildReport()` (`report.ts`) combines the networks.

**Per month** (`MonthRow`):

| Field | How |
|---|---|
| netValueStart / End | Σ networks' snapshot values at the boundaries (+ money in transit) |
| moneyInOut | Σ moneyInOut − paired bridge legs |
| market | Σ market |
| income.interestEarned / interestPaid / savingsYield | Σ buckets |
| income.rewards | rewards + smartVault |
| income.swapsAndGas | swaps + gas + liquidation difference |
| income.bridgeCosts | Signed sum of both principals for pairs arriving this month |
| pnl.netOperating | Supply interest + savings yield + rewards + signed borrowing, gas and bridge costs |
| pnl.realized | Released price gains or losses + execution + liquidation difference + closed pool adjustments |
| pnl.unrealized | Market change − released gains or losses + change in open pool adjustments |
| pnl.total | Net operating + realized + unrealized, equivalent to market + income.total before rounding |
| pnl.unresolved | Count of incomplete transactions, independent of their signed net residual |
| unexplained (shown as "Not classified") | replay end − start − moneyInOut − market − income.total (includes nativeCheck) |
| aprPct | income × 365 / days / (start + moneyInOut / 2) |
| expected | forecast × days / 365 |
| earnedFromRates | interestEarned + interestPaid + savingsYield |

**Also:** Net value by network with an "Other" row (in transit) so the network totals equal Net value;
holdings per network, position and token at every boundary (USD and amount, debt negative); rates by position per
month (average supplied and borrowed, supply APR, borrow APR, Merkl rewards APR for the latest month, margin, net APR
on own money, net USD, with "excluding rewards" variants); transaction counts by category and network; bridge pairs;
coverage (networks, anchor, not-rebuilt positions, unpriced tokens, unmodelled rates, price gaps).

**Ledger** (`<wallet>-ledger.json`): one row per transaction in the window, spam included. Fields: time, network,
hash, category, valueUsd, changes (text), tokens (location, label, token, symbol, signed amount), description (one
sentence from `describe()` in `tx-detail.ts`), notes, bridgeGuid, and from the receipt: block, from, to, method
(4-byte selector), gasFee, status, events (every event as `contract: event name`, wallet transfers with amount and
direction, repeats as ×n), counterparties. The raw logs stay in the scan files, so the decoding is redone each run in
seconds and engine fixes apply to old transactions too.

Both files go to the Drive folder "DeFiMon wallet history months" (`--publish`) or `--out`. The API serves them:
`GET /api/wallet-history/:address/months` and `.../ledger`.

**Protocols used** (`protocols.ts`): for every non-spam transaction in the window, `contractUses()` records the
contract called, the other side of each wallet token transfer (with the signed amount) and every contract whose
non-ERC-20 event names the wallet (in a topic or the data), and whether the engine booked the transaction into a
rebuilt position. `identifyContract()` reads `eth_getCode` (no code or an EIP-7702 delegation = a person, left out),
the token symbol, and the verified source name from Sourcify v2 (`fields=compilation.name,proxyResolution`; the
implementation name for proxies), with eth.blockscout.com as an Ethereum fallback; names are cached in
`contract-names.json`. `classifyContract()` maps names and symbols to a protocol and a status by ordered rules:
`infrastructure` (left out), `overview` (Wallet overview reads it, the rebuild does not), `route` (swap or bridge),
`rebuilt`, else `unsupported`. Unmatched contracts are dropped when every transaction with them was booked into a
rebuilt position (bundlers, adapters) or when no money moved with them. The report's `protocols` rows carry networks,
contracts, transaction count, USD sent and received at the time, unpriced flows, first and last use.

**List across wallets** (`unsupported-registry.ts`, `scripts/refresh-unsupported-protocols.ts`): after the daily run,
every `<wallet>-months.json` in the Drive folder is merged into `unsupported-protocols.json`: one entry per protocol
(rows join by `network:address`, else by protocol name), one line per wallet replaced by its newest report, totals
summed over wallets. Entries stay forever; one is `resolved` (with `resolvedAt`, `supportedAs`) once a current report
files any of its contracts under a supported status or `classifyContract()` on its cached name no longer returns
`unsupported`, and reopens only if a current report lists it as unsupported again. Shown on the admin page, tab Protocols.

## 14. After the daily rebuild: recent transactions

`GET /api/wallet-history/:address/recent` (`recent.ts`) reads the blocks after the report's `to` time on each rebuilt
network with the same scan, spam check and interpretation, values them at current prices and returns rows with their
description and events. Networks that cannot be read come back in `failedNetworks`. One read at a time on the server
(others get 429), 10-minute cache per wallet. These rows are not added to the months; the next daily run includes them.

## 15. How we know it is right

1. **The identity.** Not classified per month should be small against the month's flows. It is within tens of dollars once Fluid smart vaults are read
   at month starts.
2. **Archive reads at month starts.** Compare replayed holdings with on-chain balances at the boundary block:
   collateral and wallet tokens exact, debts within 0.1% on the prototype.
3. **An owner's own records.** Where the owner of a wallet keeps a tracking sheet, compare debts and balances with it.
4. **Rates.** Rates seen only in the wallet's own transactions can miss short spikes (Fluid GHO borrow spiked to
   23–40% on 17 Sep 2026); expect small differences there.
5. **Tests.** `tests/tx-history.test.ts` covers each interpretation rule with real receipts trimmed to the needed logs.

## 16. Known limits

- Networks: Base, Arc and HyperEVM need an Alchemy key (or their own log endpoint). A network that cannot be replayed is
  counted at the closing check only and the report says so.
- Hyperliquid's own exchange is not replayed trade by trade. Its month starts and transfers come from Hyperliquid's
  records ([hyperliquid.md](../derivatives/hyperliquid.md#in-history)); the rest is one figure.
- Spark, Pendle markets, Uniswap v2 liquidity are listed as not rebuilt. Euler v2: only transactions the wallet's
  scan finds (its own transactions); a liquidation of a sub-account by someone else is not seen, and interest uses the
  rates logged in the wallet's own Euler transactions or the anchor's rate. Pendle PT/YT held in the wallet are
  replayed as tokens, but their hourly prices have gaps (suspected cause of −$47.7k not classified in Dec 2026 on 0xB47c).
- Merkl APR per position only for the latest month.
- A token bought below its exchange rate (stUSDS through range orders at ~0.89 while the rate is ~1.11) shows a paper
  gain at purchase, because savings tokens are valued by exchange rate.

## 17. Pitfalls learned the hard way

- **Contracts of 2017–2019 answer strangely.** A read they do not know ends in `invalid opcode` or `InvalidJump`, or returns
  text in another form. That means "not this kind of contract", never "the network failed" (`chain-reads.ts`). A contract's
  own refusal is never asked again: one refusal text contains the word "migrate", which once matched the retry rule for "rate".
- **One coin, two addresses.** In 2020 SNX and sUSD answered at two addresses with the same balance.
  `presentAddresses()` in `labels.ts` puts the present address in old logs, or the coin counts twice.
- **Never run `server/portfolio.ts` readers at a past block:** Chainlink staleness is checked against now, contracts
  did not exist yet, results come back partial. Use the dedicated month-start readers.
- **Address poisoning:** dozens of look-alike USDT/USDC transfers with 0 holders. Drop them before interpreting.
- **Swaps that settle later** (borrow WETH into an order, wstETH arrives in another transaction) require a verified link. Without one, show incomplete legs and leave the residual Not classified.
- **DefiLlama hourly data can start late** (sUSDai on Plasma only from 18 Sep 2026); the coarser 4h/1d charts reach
  back. A flat stretch of price is a gap, not a fact.
- **Provider limits:** arb1 getLogs 30k blocks (first Arbitrum scan ~80 min without cache), eth.drpc.org getLogs 100
  blocks (use it for archive calls only), mevblocker 10k, Base public 2k (Alchemy only), `mainnet.base.org` lags and
  returns "block not found". Blockscout for Base and Arbitrum is behind Cloudflare from cloud machines.
- **Euler sub-accounts look like other addresses.** Before Dec 2026 a deposit into an EVC sub-account (the wallet's
  address with another last byte) was booked as a Transfer out and the withdrawal minutes later as one-sided swaps, leaving a
  phantom pending value and money in/out many times too large.
- **Fluid smart-vault events carry DEX shares (1e18), not tokens.** Only the month-start read values them.
- **Uniswap v4 `ModifyLiquidity` in a swap transaction** can be a third party's just-in-time liquidity; only the
  wallet's own transactions with no pool Swap count.
- **Event topic hashes typed by hand go wrong.** Compute them with `keccak256(toHex(signature))`.
- **The repository is public.** Ledgers, wallet data and the Alchemy key must not be committed; they live in Drive and
  in secrets.
