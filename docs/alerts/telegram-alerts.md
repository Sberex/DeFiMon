# The six Telegram alerts

What each alert says, when it is sent and when it stays silent. The owner chose this set on 31 December 2026. How a check runs and how a message reaches Telegram is in [Alerts](alerts.md).

Every alert asks for one action, and says in dollars what is at stake. An alert that only reports a change of a number is not sent.

| Alert | Sent when | What you can do | Status |
|---|---|---|---|
| [1. A forced sale is near](#1-a-forced-sale-is-near) | The loan enters High risk by its own limit, and once more halfway from there to the sale | Pay back or add collateral | Built |
| [2. A loan costs more than it earns](#2-a-loan-costs-more-than-it-earns) | The average of 24 hours is below zero, or below your own percent | Close or move the loan | Next, third step |
| [3. Free money in your market](#3-free-money-in-your-market) | It is less than your deposit, or it halved or grew by half | Take your deposit out, or borrow more | Next, third step |
| [4. A coin loses its price](#4-a-coin-loses-its-price) | It is 2% or more under its usual price for an hour | Sell the coin or close the loan | Built |
| [5. DeFiMon can't see your loans](#5-defimon-cant-see-your-loans) | They could not be read for 1 hour, and again when it works | Look at the lender yourself | Built |
| [6. Limits of the whole wallet](#6-limits-of-the-whole-wallet) | A limit is crossed or a position weakens | Spread or reduce | Built |

"Next" means that the older rules in [Alerts](alerts.md) still run until that step is merged. Saved rules are carried over.

**One switch for the whole wallet**, **Alerts → The whole wallet → Watch all my loans and coins**, turns on alerts 1, 4 and 5. It is off until you turn it on. Alerts 2 and 3 stay a choice for each position, and alert 6 keeps its own switch.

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
- **Missing rewards count as a gap for 12 hours.** Until then nothing is said. Weekly programmes are sometimes registered hours after the last one ended.
- Not repeated until the average was above the level again.

## 3. Free money in your market

Replaces "New liquidity added to the market", "Liquidity is withdrawn from the market" and "Utilization ratio higher than". Free money is what can be borrowed or taken out right now.

- Sent when it is **less than your deposit**, so you could not take all of it out.
- Sent when it **halved or grew by half** since the last message about this market. Smaller changes send nothing.
- At most once a day for each market.
- The message says how much is free, how much it was, and your own part.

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

## What no alert can do

- A check runs every 5 minutes at best. A fall within minutes gives no time in any design.
- Past sales and past prices are no forecast.
- An alert is not advice, and it moves no money.
