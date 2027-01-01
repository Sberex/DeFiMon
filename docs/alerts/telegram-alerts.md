# The eight Telegram alerts

What each alert says, when it is sent and when it stays silent. The owner chose the first six on 31 December 2026, added the seventh the same day and the eighth on 1 January 2027. How a check runs and how a message reaches Telegram is in [Alerts](alerts.md).

Every alert asks for one action, and says in dollars what is at stake. An alert that only reports a change of a number is not sent.

| Alert | Sent when | What you can do | Status |
|---|---|---|---|
| [1. A forced sale is near](#1-a-forced-sale-is-near) | The loan enters High risk by its own limit, and once more halfway from there to the sale | Pay back or add collateral | Built |
| [2. A loan costs more than it earns](#2-a-loan-costs-more-than-it-earns) | The average of 24 hours is below zero, or below your own percent | Close or move the loan | Built |
| [3. Free money in your market](#3-free-money-in-your-market) | It is less than your deposit, or it halved or grew by half | Take your deposit out, or borrow more | Built |
| [4. A coin loses its price](#4-a-coin-loses-its-price) | It is 2% or more under its usual price for an hour | Sell the coin or close the loan | Built |
| [5. DeFiMon can't see your loans](#5-defimon-cant-see-your-loans) | They could not be read for 1 hour, and again when it works | Look at the lender yourself | Built |
| [6. Limits of the whole wallet](#6-limits-of-the-whole-wallet) | A limit is crossed or a position weakens | Spread or reduce | Built |
| [7. You can borrow more](#7-you-can-borrow-more) | The lent out part of the market falls under its target | Borrow more while it is cheap | Built |
| [8. Room in a full market](#8-room-in-a-full-market) | Your amount of a coin fits under the market's cap again | Deposit it before others do | Built |

Alerts 2 and 3 replaced five older rules on 31 December 2026. A saved rule counts on as the alert that replaced it:

| Saved before | Watched now |
|---|---|
| Borrow APR higher than supply APR | Alert 2 with 0% |
| Position total APR is lower than X% | Alert 2 with X%. With both rules on, the higher of X and 0 |
| New liquidity | Alerts 3 and 7 |
| Liquidity withdrawn, or utilization above X% | Alert 3 |

**One switch for the whole wallet**, **Alerts → The whole wallet → Watch all my loans and coins**, turns on alerts 1, 4 and 5. It is off until you turn it on. Alerts 2, 3 and 7 stay a choice for each position, and alert 6 keeps its own switch. Alert 8 needs no position: you choose a market and a coin for it.

- A new loan at a lender where the wallet already has something is found by the next check, within minutes.
- A new loan at another lender is found within 6 hours, when all lenders on all networks are read again.
- Loans and coins of less than $1,000 are left out.
- Bets on trading exchanges such as Hyperliquid are not watched by it.
- At most 5 wallets can be watched this way, because all messages go to one Telegram chat.

## 1. A forced sale is near

Replaces "Health factor is lower than 1.01".

- **High risk** is sent when the loan enters High risk by its own limits, the same ones that give its label on the website ([risk levels](../risk/risk-levels.md)): the health factor for its kind of loan, the interest of the next 7 days, past prices, or an end date within 7 days.
- **Urgent** is sent when half of the way from that limit to a forced sale at health factor 1 is gone. With an end date it is sent in the last 3.5 days. If the sale can start already, the message says so.
- If both begin at the same check, only the urgent one is sent.
- **Two readings in a row** must agree, about 5 minutes apart.
- **Repeats:** High risk not for 7 days, urgent not for 3 days, unless two readings in a row found the loan back at Lower risk.
- **Silent when unknown:** a health factor or past prices that could not be read never send a message and never clear one.

| Loan | High risk below | Urgent below |
|---|---|---|
| Dollar coin against dollar coin, staked ETH against ETH | 1.01 | 1.005 |
| Bitcoin against a dollar coin | 1.13 | 1.065 |
| ETH or BNB against a dollar coin | 1.18 | 1.09 |
| Other moving coins | 1.2 | 1.1 |

These are the values of 31 December 2026. The present ones are in `riskLevels` of [config.json](../../config/config.json), and interest or past prices can raise them for one loan.

The message, with invented figures:

```text
High risk: a forced sale is near
Wallet: 0x1111…1111
Chain: Base
Market: Aave v3 · Base main market
Health factor: 1.1700, High risk starts below 1.18
The sale starts when the collateral falls another 14.5% against the loan
Back at Lower risk (1.4): pay back about $8,200 or add about $13,900 of collateral
Supplied: $70,500.00
Borrowed: $50,000.00
```

**Why these limits.** Replayed on 2,961 forced sales at Morpho, January 2024 to December 2026, of loans whose coins move against each other:

| | At least 1 hour before the sale | At least 1 day before | Messages a year for one loan |
|---|---|---|---|
| The older alert at 1.01 | 36% | 11% | 3.5 |
| High risk alone | 89% | 83% | 7.6 |
| High risk and urgent | 91% | 85% | 10.5 |

The average hides large differences: about 5 messages a year against BTC, 8 against ETH and 53 against HYPE. For pegged loans the limit stays 1.01, and 43% of 128 sales were told an hour before: when a pegged coin breaks, it often breaks at once.

## 2. A loan costs more than it earns

Replaces "Borrow APR higher than supply APR" and "Position total APR is lower than X%", which often sent two messages about the same event.

- Sent when the position lost money **on average over the last 24 hours**, with interest, growth of the coin and rewards counted. A short jump of the rate sends nothing.
- With your own percent (the X of the older rule), sent when that average is below it.
- The message says what it costs in dollars a day.
- **It starts a day after you turn it on**, because the average needs readings from 24 hours. At least 8 of those hours must have been read.
- **Missing rewards count as a gap for 12 hours.** Until then nothing is said. Weekly programmes are sometimes registered hours after the last one ended.
- Not repeated until the average was above the level again.
- It works for a deposit too: the title is then "A deposit loses money".

The message, with invented figures:

```text
A loan costs more than it earns
Wallet: 0x1111…1111
Chain: Ethereum
Market: Morpho · sUSDai / USDC
On average over 24 hours: -3.21% a year, about -$1.76 a day
Now: supply APR 5.00%, borrow APR 6.00%
Net value: $20,000.00
```

**Tested on a year of hourly rates**, December 2025 to December 2026, in the 47 listed Morpho markets with more than $1 million of loans. The figures are for a collateral that earns 1 point more than the market's usual borrow rate, and for the middle market:

| Rule | Messages a year for one loan |
|---|---|
| Borrow APR higher than supply APR, each reading (the older rule) | 69 |
| Average of 24 hours, borrowing half of the collateral | 2 |
| Average of 24 hours, borrowing 80% of the collateral | 8 |
| Average of 24 hours, borrowing 90% of the collateral | 17 |

## 3. Free money in your market

Replaces "New liquidity added to the market", "Liquidity is withdrawn from the market" and "Utilization ratio higher than". Free money is what can be borrowed or taken out right now.

- For a deposit, sent when it is **less than your deposit**, so you could not take all of it out. Sent again only after it was enough in between, and at most once a day.
- Sent when it **halved or grew by half** since the last message about this market. Smaller changes send nothing, and neither does a change of less than a tenth of your own deposit or loan.
- At most **once a week** for each market.
- **Two readings in a row** must agree, about 5 minutes apart.
- For a loan it is what can still be borrowed, with the market's borrowing cap. For a deposit it is what lenders can take out, where that cap does not matter.
- For a vault it is what the vault could pay out: its idle coins and, from each market, no more than it lent there and no more than is free there. Loans that end on a fixed day count as nothing.
- The message says how much is free, how much it was, and your own part.

The message, with invented figures:

```text
Free money in your market fell by 50% or more
Wallet: 0x1111…1111
Chain: Ethereum
Market: Morpho · wstETH / USDC
Free now: 400,000 USDC, it was 1,000,000 on 20 Dec, 12:05
Your deposit here: 100,000 USDC
Borrow APR: 5.00%
If more of it is borrowed, you may have to wait to take your deposit out.
Observed: 20 Dec, 12:20 (Kyiv)
```

**Why once a week and not once a day.** The first proposal said once a day. Tested on the same 47 markets, it would have sent about 49 messages a year for the middle market, almost one a week. With a week between them it is 27, against thousands of changes that the older rules could tell. The waiting time and both percents are in `alerts` of [config.json](../../config/config.json) (`freeMoney…`). For news about borrowing without this wait there is [alert 7](#7-you-can-borrow-more).

## 4. A coin loses its price

New. For dollar coins and for wrapped or staked coins that you hold or borrow against.

- The usual price is the middle price of the last 7 days: in dollars for a dollar coin, in BTC or ETH for a coin that follows one of them. A coin that earns interest rises slowly, and its usual price rises with it.
- Sent when the coin is **2% or more under its usual price for an hour**. One odd price sends nothing.
- The message says where you have the coin and for how many dollars.
- Sent again when it falls by another 10 percentage points, or falls again after an hour back at its usual price.
- While a coin is down, it is compared with its usual price from before the fall.
- The same coin on two networks is one message.
- Only prices of coins are asked, from DefiLlama, never anything about a wallet.
- Coins without a price at DefiLlama can't be watched. Neither are coins that follow another currency, gold, or a coin such as SOL.
- For a Pendle token, the price of the coin inside it is watched.

The message, with invented figures:

```text
A coin loses its price: sUSDe
Wallet: 0x1111…1111
Price: $1.1400, 5.0% under its usual $1.2000 of the last 7 days
You had about $120,000 of it before the fall: Aave v3 on Ethereum ($115,000), your wallet on Ethereum ($5,000)
Behind a loan, its fall brings a forced sale closer.
Observed: 31 Dec, 09:05 (Kyiv)
```

**Tested on two years of hourly prices.** No message for USDC, USDT, USDe, sUSDe, GHO, DAI, USDS, syrupUSDC, frxUSD, PYUSD, wstETH, weETH, cbBTC and WBTC. LBTC 1, ezETH 2, rsETH 10, each a fall of 2% or more in DefiLlama's prices. Three coins that broke:

| Coin | Under its usual price at the message | Lowest in the next 24 hours |
|---|---|---|
| xUSD, 3 November 2025 | 11% | 79% |
| USR, 22 March 2026 | 11% | 86% |
| deUSD, 6 November 2025 | 89% | 99%, so the message came too late |

## 5. DeFiMon can't see your loans

New. Without it, silence can mean that all is well or that nothing is checked.

- Sent when a loan could not be read **for 1 hour**, with its last known health factor, so you can look at the lender yourself.
- Sent once more when the loans can be read again.
- When the whole check stood still, one message afterwards says from when to when.
- Sent also when the wallet could not be read at all since the switch was turned on, or when a lender did not answer for a day, so that a new loan there would not be seen.
- The check runs on GitHub. While GitHub itself stops, no alert can be sent.

## 6. Limits of the whole wallet

Stays as it was. Once a day, after the History rebuild, one message for everything that is newly over its limit: one issuer or protocol, a bad month for crypto, money that can't be had within 7 days, one pool's loans, the days left to react, and positions that weaken ([how it works](../accounting/defimon-manifest.md#when-a-limit-is-crossed)). The limits are in `losses.limits` of [config.json](../../config/config.json).

## 7. You can borrow more

For a loan. Every market has a use, the part of its money that is lent out, and most have a target for it. Above the target the rate climbs steeply, and at 100% nothing can be borrowed. When borrowers pay back or lenders add money, use falls under the target and there is room for a larger loan, often only for some hours.

- Sent when use falls **1 percentage point under the target**, after it was at the target or above.
- **One reading is enough.** The other alerts about a position wait for a second one.
- Sent once more when **twice as much** can be borrowed as the last message said.
- Not more than one message an hour about a market that opens, fills up and opens again. If it is still open after the hour, the message comes then.
- **Silent** for a market that was under its target when you turned the alert on: the Alerts page shows the use, the target and the room. Silent also when the room is less than a hundredth of your loan.
- A market whose borrowing cap is used up counts as full, and the cap limits the amount in the message.
- The message replaces "Free money grew" at that moment.
- The target is the one that the lender's own contract uses, read at the same block ([loan rates](../lending/interest-rate-models.md)). Markets without such a point, such as some of Curve's, can't have this alert, and neither can an Aave v4 loan of one coin from two hubs. The Alerts page says so.
- It says what the market has. Whether your collateral allows a larger loan is a question for the health factor.

The message, with invented figures:

```text
You can borrow more now
Wallet: 0x1111…1111
Chain: Ethereum
Market: Lido Lend · wstETH / WETH
Lent out: 80% of the market, its target is 90%
You can borrow about 100 WETH before it is back at the target
Borrow APR: 2.10%, about 2.29% once all of that is borrowed
Free now: 200 WETH, it was 50 on 20 Dec, 12:05
Your loan here: 100 WETH
A larger loan lowers your health factor, so look at it first.
Observed: 20 Dec, 12:10 (Kyiv)
```

**Tested on every change of the Lido Lend wstETH/ETH market**, 2 to 31 December 2026, with a check every 5 minutes: 11 messages that it opened and 2 that much more was free. The market stayed open for 9 hours in the middle case, and for 5 and 13 minutes in the two shortest.

| Percentage points under the target | Messages in 30 days at Lido | Messages a year in the middle one of 54 Morpho markets |
|---|---|---|
| 0 | 14 | 248 |
| **1** | **11** | **123** |
| 2 | 7 | 78 |
| 3 | 6 | 56 |

With 0, some messages would have told of 3 ETH. With 2, openings of 12 to 23 ETH at Lido would be missed. The messages about twice as much add 2 at Lido, and about 34 a year at Morpho. The Morpho figures come from hourly readings. The numbers are in `alerts` of [config.json](../../config/config.json) (`borrowMore…`).

## 8. Room in a full market

Many lenders take only so much of each coin, up to a cap. When a market is full, nobody can add more of that coin, also not as collateral. Room appears when somebody takes coins out, or when the cap is raised.

**Alerts → Room in full markets.** Choose the market, then the coin, then the smallest amount that is worth a message to you. The form shows the cap and what fits now, and suggests an amount worth about $10,000. You need no position in that market.

- Sent when **at least your amount fits**.
- **One reading is enough**, because such room can be gone within hours.
- Then silence until less than your amount fitted in between. Sent once more when **twice as much** fits as the last message said.
- Not more than one message an hour about the same coin in the same market. If there is still room after the hour, the message comes then.
- If your amount fits already when you turn the alert on, the first message comes at the next check.
- A raised cap, a cap that was taken away, and a market that takes deposits of the coin again are told in the same way. The message says what the cap was before.
- Amounts are rounded down, because a deposit that is a little too large is refused.
- At most 20 of these alerts can be on, all wallets together, because all messages go to one Telegram chat.
- **Covered:** Compound, Aave v3 with its Horizon market, Aave v4, SparkLend, HyperLend, Venus and Moonwell, on every network where DeFiMon reads them. Not covered yet: Euler, Lista, Fluid and the deposit caps of vaults. BENQI, Compound v2 and Flux have no caps.

The message, with invented figures:

```text
There is room for your cbBTC now
Wallet: 0x1111…1111
Chain: Ethereum
Market: Compound · USDC market
You can deposit up to 1.4 cbBTC (about $70,000)
The cap of the market is 900 cbBTC
At 20 Dec, 12:05 there was room for 0.00002
Others can take this room before you. It can be gone within hours.
https://app.compound.xyz/markets/usdc-mainnet
Observed: 20 Dec, 12:10 (Kyiv)
```

**Tested on every change of cbBTC in Compound's USDC market on Ethereum**, 5 December 2026 to 1 January 2027, with a check every 5 minutes. The cap of 900 cbBTC was reached on 5 December and was not changed in the whole year before. Since then room came only from people who took coins out:

| Your amount | Messages in 27 days |
|---|---|
| 0.01 cbBTC | 8, most of them about 0.01 to 0.04 cbBTC |
| 0.1 to 0.5 cbBTC | 3 |
| 1 cbBTC | 2 |

The three larger openings were 1.4, 0.7 and 1 cbBTC, and lasted 4 days, 30 hours and less than 3 hours. The numbers are in `alerts` of [config.json](../../config/config.json) (`room…`).

## What no alert can do

- A check runs every 5 minutes at best, and GitHub needs a minute or two to run it. A fall within minutes gives no time in any design, and a market that opens for less can be missed.
- Past sales and past prices are no forecast.
- An alert is not advice, and it moves no money.
