# Perps and other derivatives: specification

How DeFiMon reads trades with margin on any exchange: what they are worth, what they earned and what they can lose. One method for perpetual futures (perps),
interest rate swaps and options, and for the vaults, pools and staking that belong to the same exchanges. Written on 24 December 2026, second version on 25 December.
**The owner approved all seven steps on 25 December 2026, and [all of them are live](#building-it).** Hyperliquid and Rysk were in DeFiMon before, and [another table](#what-changes-for-hyperliquid-and-rysk) says what changes for them.

The accounting is the [Manifest](../accounting/defimon-manifest.md)'s. Rules 58 to 86 there came with this page and were approved together with it. Figures of trades were read on 24 December 2026 at 19:03 UTC, figures of vaults,
pools and staking on 25 December between 8:15 and 8:35 UTC. All wallets are public addresses, taken from leaderboards, open position lists and the depositors of a vault.

## Summary

- **Net value is the account's equity, never the size of the trades.** One test wallet has trades of $53.8M and $16.4M of its own money.
- **DeFiMon works the equity out itself and compares it with the exchange.** "Equity" means something else on each exchange. The usual shortcut,
  cash plus unrealized profit, gives $1.12M for a RISEx account that holds $1.95M.
- **Profit has four parts:** the price result, funding, borrow fees, trading fees. Together they must equal what the account is worth now, less what it was worth before, less
  money put in, plus money taken out.
- **Risk is one number for every account:** how far prices can move, up or down, before the exchange closes trades by force. It uses the same bands as the health factor.
  Before, DeFiMon tested only falling prices, so a wallet that bets on falling prices saw no danger.
- **Tested on real accounts.** The net value formula gave the exchange's own total in 17 of 17 accounts on Lighter, RISEx, Nado and GMX. On Arcus it finds funding that the exchange's total leaves out.
- **A share of a vault is worth what the wallet would get, not what the vault shows.** Hyperliquid shows a vault share before the manager's 10% of the profit is taken off. One test wallet
  is shown $67,511 and would get $62,669. DeFiMon counts the lower figure.
- **Rysk Accumulator can be valued live from its contract.** Rysk sets the official share price only on Fridays. Opened up, one share is worth $67.21 today, and the official price is $66.34.
- **Every day's profit has to be explained** by prices, funding, fees and new trades, as banks do it. Tried on nine test accounts without a new trade, it explained the change to the cent for seven. It also found a wrong
  sign in the first version of this page.
- **A bad day is worked out from the trades the wallet has now.** One test wallet would lose 51% of its own money on an average bad day. Its largest trade is 1.6 times what its market trades in a day.
- **Nine more exchanges can be read with nothing but an address:** Lighter, Aster, Arcus, GMX, Boros, Veranta, Nado, RISEx and Polymarket Perps. With Hyperliquid they hold about half of the
  open trades that [DefiLlama](https://defillama.com/perps) lists. Most of the others show an account only to its owner.

## What the owner decided

| Question | Decision | Date |
| --- | --- | --- |
| Does funding count in APR and Monthly NPL? | **No.** It has its own line and its own yearly rate beside the trade. Funding changes every hour and can turn around | 25 December 2026 |
| At which price do open trades count? | **The exchange's mark price,** the one that decides a forced close. The cost of closing stands beside it | 25 December 2026 |
| May DeFiMon ask these exchanges about a wallet? | **Yes, with an off switch for each exchange.** Each one then sees every address that is checked, as Merkl, Morpho and Metric do | 24 December 2026 |
| Which bands for a forced close? | **The health factor's own:** High risk under 9.1%, Watch under 23.1% | 25 December 2026 |
| In which order is it built? | **By money and by how well they can be read:** Lighter, Aster and Arcus first ([steps](#building-it)) | 25 December 2026 |

**Choices made in the second version.** They follow from the Manifest and from decisions the owner has already taken, and can be changed in the review:

| Choice | Why |
| --- | --- |
| A vault share counts after the manager's unpaid part of the profit | It is what a withdrawal pays. Net value of wallets with a winning vault goes down by up to 10% of that profit |
| Rysk Accumulator counts at today's outcome of its options, without time value | The owner's rule for Rysk options (21 December 2026) |
| Accumulator is read from its contract, not from Rysk's service | Everything needed is on chain, so Rysk does not learn which wallets are checked |
| Results of vaults and rewards of staking stay out of APR and Monthly NPL | As for Hyperliquid today, and in line with the decision on funding |
| A locked stake counts in full, with the label Locked and the cost of leaving early beside it | The same as for locked YB |
| The new risk figures are facts beside the label. They do not change High risk, Watch or Lower risk | They need a few months of checking first ([own warnings](#checking-our-own-warnings)) |

## What these products are

| Product | What it is | What it earns | What it costs |
| --- | --- | --- | --- |
| Perp | A bet on a price without an end date. **Long** gains when the price rises, **short** when it falls | The price moving your way; funding when the other side pays | The price moving against you, funding, fees, a forced close |
| Rate swap (Boros) | One side pays a fixed rate, the other a funding rate that changes, until a set date | The difference between the two rates | The same difference, the other way |
| Option | The right, or the promise, to buy or sell at a set price | The premium when sold, a price move when bought | A payout when sold, the premium when bought |

- **Margin** is the money that stands behind the trades. **Cross** margin is shared by all trades of an account. **Isolated** margin belongs to one trade, and no more than that can be lost there.
- **Funding** is a payment between the two sides, every hour or every few hours. It keeps the perp near the market price. It is not paid by the exchange.
- **Maintenance margin** is the least an account must hold. Below it the exchange closes trades by force.
- A perp is no coin and no loan. So it never appears in wallet coins, in Borrowed, or in the health factor of a loan.

## Net value

```math
E = \sum_a c_a \, p_a \;-\; L \;+\; \sum_i \left( q_i \, m_i + b_i \right) \;+\; F
```

| Part | Meaning |
| --- | --- |
| `c·p` | Every coin held as margin at its own market price. USDC, USDT, USDG and USD1 are priced too, never taken as $1 |
| `L` | Coins borrowed from the exchange |
| `q·m + b` | What closing the trade at the mark price `m` would pay: size `q` (minus for a short) and the trade's own cash `b`. When the trade was opened at price `e` and nothing has been settled since, `b = −q·e`, and this is the unrealized profit |
| `F` | Funding and borrow fees that have grown but are not booked yet. Plus when they come to the wallet |

Shares of the exchange's pools, coins outside the margin, and staked coins are **separate rows**, each once: see [Vaults, pools and staking](#vaults-pools-and-staking).

**Why this value**

- It is what the owner would have after closing everything at the exchange's own price. International accounting measures derivatives at fair value, with changes in profit or loss
  ([IFRS 9](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-9-financial-instruments/)). Fair value is the price to leave the trade
  ([IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/)), before the cost of the sale itself (paragraph 25).
- The mark price is what the exchange uses to close trades by force, so value and risk speak about the same number.
- **The size of a trade is never net value.** It is shown as "Size", with how many times the own money it is.
- **An account is never worth less than zero** when nobody can ask the owner for more. The missing part is the exchange's loss.
- **Isolated margin** is inside the exchange's total on some exchanges and beside it on others. It is counted once.

### What each exchange's own figure holds

| Exchange | Its figure | What has to be added or taken care of | How it was tested |
| --- | --- | --- | --- |
| Hyperliquid | `accountValue`; in the newer account types the coin balances already hold it | Built: see [Hyperliquid](hyperliquid.md) | In use |
| Lighter, on its own network and on Robinhood Chain | `total_asset_value` = collateral + unrealized profit | Built: see [how it is counted](trading-exchanges.md#how-the-value-is-counted). Pool shares and other coins stand apart. The two are separate exchanges with separate accounts. One wallet can have several | 6 of 6 equal to the cent |
| Aster | No total. `walletBalance` for each coin and `unrealizedProfit` for each trade | Built. Work the sum out. USD1 can be negative, which is a loan. A private account answers `accountPrivacy: enabled`, and so does an address that never used Aster | Read for 3 wallets. No figure of its own to compare with |
| Arcus | `equity` | Built. **Leaves out funding since the last change of a trade** (`cumulativeFunding.sinceChange`): −$52 to +$526 in the test wallets | 5 of 5 within $1 before that funding |
| RISEx | `total_account_value` | Built. Profit of closed trades waits in `quote_balance` and is in neither cash nor unrealized profit. Waiting funding has the opposite sign: plus means paid | 3 of 3 equal to the cent |
| Nado | `healths[2]` (all assets less all debts) | Built. A negative coin balance is a loan. Shares of its pool NLP are coins there. Several sub-accounts, named `default`, `default_1`, … | 4 of 4 equal to the cent |
| GMX | `netValue` = collateral + profit − borrow fee − funding fee | Funding that can be claimed is outside: $4,543 for one test wallet. The collateral can be BTC or ETH, and then its price moves too | 4 of 4 equal to the cent |
| Boros | `netBalance` = cash + value of the swaps | Kept apart by margin coin and counted **in that coin** (BTC, ETH, USDT, BNB, HYPE) | 3 of 3 equal, and 30 more before |
| Veranta (formerly Avantis) | None | Collateral + profit − rollover fee ± funding. The answer has no price, so the contract's last one is used | Three wallets read; the exchange gives no total to compare |
| Polymarket Perps | `equity` | Built. Only the total and the unrealized profit are public. It is shown as the exchange's own figure | Cannot be tested |

Every account's sum is compared with the exchange's. More than 2% and $25 apart marks the card "Partially checked" with both figures, as for Hyperliquid today.

### Is the price right?

Banks have every price checked by people who do not trade, and sort values by how good their prices are. For DeFiMon this means three facts beside the value:

| Fact | How | Limit |
| --- | --- | --- |
| **The exchange's price against an outside price** | Mark price against the exchange's own index or oracle, both from one answer, so that they are of the same moment. On Hyperliquid's 177 markets half were less than 0.08% apart. Two were more than 1% apart, one of them (INIT) 8.2% | More than 1%: the row says by how much. The mark price still counts |
| **Where the price comes from** | `A` a coin that trades in many places; `B` worked out from such prices, as a pool share or a rate swap; `C` only the exchange's own price, as for small markets and shares of companies at the weekend | More than 25% of net value on `C` is said on the page |
| **What closing would cost** | Fees, the gap between buying and selling price, and the size against the market. A trade that takes more than 10 days to close is what European bank rules call a concentrated position | More than 10% of what the market trades on an average day of the last month (of the last 24 hours where no such record is read): "Large for this market" |

The third one matters more than it seems. The wallet `0xa7a4…e278` is short $488,233 of VVV on a market that traded $301,609 in a day. That is 162% of the day and 77% of the trades open there. The account's value is right, but nobody
could close that trade at the mark price.

None of the three is taken off net value. The owner's decision stands: open trades count at the mark price, the cost of closing stands beside it.

### When something cannot be read

| Case | What the page says |
| --- | --- |
| The account is private (Aster) | Nothing. Aster gives the same answer for an address that never used it, so a notice would stand on almost every wallet. [What is not known](trading-exchanges.md#what-is-not-known) says so |
| The exchange does not answer | "Not known", never zero |
| A coin or a trade has no price | That coin or trade is named as missing, the rest counts |
| No account there | Nothing is shown |

### Options

| Option | Net value |
| --- | --- |
| Sold and fully backed, as on Rysk | The two possible outcomes at today's price, without time value. The owner's rule of 21 December 2026 stays |
| Bought | What a sale pays now, or the exchange's mark price. Zero after the end date if it is not in the money |
| Inside a margin account | The exchange's mark price, with a minus when sold. The account can be closed by force at that price, so the intrinsic value would hide a danger |
| Sold by a vault, as in Rysk Accumulator | The vault's options at today's outcome, and the wallet's part of them ([how](#rysk-accumulator)) |

## Profit

```math
\text{Profit} = \underbrace{q\,(m - e)}_{\text{price}} + \text{funding received} - \text{funding paid} - \text{borrow fees} - \text{trading fees} - \text{forced close fees}
```

**The check every account must pass:** profit = worth now − worth then − money put in + money taken out. What does not fit goes to Not classified, as everywhere in the Manifest.

| Line on the card | What it is |
| --- | --- |
| **Result since opening** | The sum of all parts, in dollars. First line |
| Price | Closed part and open part together. By average opening price |
| Funding | Received or paid since opening. Beside it: the rate now and the average of 30 days |
| Fees | Trading, borrowing, closing |
| **Result of the account, 30 days** | From the exchange's own record of profit and transfers. In dollars and as a return on the wallet's own money |

- **The return uses the wallet's own money.** Exchanges show a profit in percent of the starting margin of a trade. One test wallet reads +258% there. Its gain is real, but the
  percentage only says how much was borrowed. See [Two returns](#two-returns-and-the-largest-fall-beside-them).
- **All profit is after costs:** trading fees, borrow fees, the manager's part, and payments for faster orders.
- **Only funding can be made yearly,** and only as a rate that is paid now or was paid over 30 days. A price result never is.
- **Margin in a coin** has a price result of its own. It belongs to the coin, not to the trade.
- **Points and airdrops** count when they can be claimed.
- **Two sides of one plan.** When a wallet holds a coin and sells the same amount short, both rows keep their own result. A line under them adds them up: "Together: price +$120, funding +$1,450".

### In the statement (History)

| What happens | Line |
| --- | --- |
| Money put into the exchange or taken out | None. It moves between the wallet's own places |
| Funding received | **Funding received**, operating income (new) |
| Funding and borrow fees paid | **Funding paid**, operating expenses (new) |
| A trade is closed, in whole or in part | **Closed trades**, realized result (new), at the average opening price. This holds also when the exchange moves the profit to the cash balance earlier |
| Trading fees | **Trading fees**, realized result (new), beside swap cost |
| Forced close | Closed trades and Trading fees: the exchanges list it as a trade like any other |
| Month end | **Open trades**, unrealized (new): the change of the price result of trades still open |
| Rate swap settles | Funding received or paid |
| The exchange gives only one profit figure, or its lists do not reach the month | One line outside Net income, "Other result on trading exchanges" |

Funding is shown apart because it is earned by waiting and the price result by being right. International accounting leaves this split to the reporter. No rule was found that names funding of perps.

### Accounts worked out by hand

| | BTC short (`0x218a…7da2`, Hyperliquid) | Oil short (`0x0f0c…1403`, Lighter) | BTC long (`0xf764…a71e`, GMX) |
| --- | --- | --- | --- |
| Size | 1,107.83 BTC, $53,807,535 | 10,000 WTI, $806,600 | $998,977 when opened |
| Own money behind it | $16,439,318 (isolated) | $208,550 (cross) | $612,100 put in |
| Price result | +$25,545,553 | +$74,194 | −$270,499 |
| Funding | +$1,756,041 | −$11,375 | −$1,732 not yet paid |
| Borrow fee | none | none | −$397 not yet paid |
| **Result so far, before trading fees** | **+$27,301,594** | **+$62,819** | **−$272,628** |
| Net value | $16,439,318 | $208,550 | $339,472 |
| Closed by force when the price | rises 28.9% to $62,626 | rises 22.2% to $98.56 | see the exchange's figure |

The first wallet shows why size, result and net value are three numbers: its profit was larger than what is left inside, because money had been taken out of the trade. For GMX only fees that still wait are in the figure.

**The check over 30 days,** from Lighter's own records:

| Wallet | Worth then | Money in or out | Result | Together | Worth on 24 December, exchange's record |
| --- | --- | --- | --- | --- | --- |
| `0x080f…347f` | $118,778 | −$14,106 | −$6,992 | $97,680 | $97,680 |
| `0xa7a4…e278` | $490,037 | −$126,140 | −$49,109 | $314,788 | $314,788 |
| `0xfba3…2db7` | $313,698 | none | +$72,930 | $386,629 | $386,629 |

The first account shrank by $21,099, and only a third of that was a loss. All six Lighter accounts and two Arcus accounts passed: profit since the start, plus money in, less money out, is the account's worth
within 0.2%, which is the time between the record and the reading.

### Every day's profit has to be explained

Every evening a bank takes the day's profit of a trading desk apart: this much from prices, this much from interest, fees and new trades. What is left has no explanation, and somebody has to look. It is the best check
there is, because a wrong sign, a missing trade or an old price all end up in the rest.

```math
E_1 - E_0 = \underbrace{\sum_i q_i (m_{i,1} - m_{i,0})}_{\text{prices}} + \text{funding} - \text{fees} + \text{new and closed trades} + \text{margin coins} + \text{money in} - \text{money out} + \text{rest}
```

`q` are the trades of the earlier reading. DeFiMon does this with the readings of two rebuilds of History, so every day for a wallet with a daily rebuild.

**Tried on the test wallets,** from 24 December 19:03 to 25 December 08:27 UTC. Nine of the accounts had not traded in between:

| Account | Own money | Change | From prices | From funding | Rest |
| --- | --- | --- | --- | --- | --- |
| Lighter `0x0f0c…1403` | $208,550 | −$320.96 | −$350.00 | +$29.04 | $0.00 |
| Lighter `0xbd1b…2362` | $36,747 | −$737.60 | −$745.92 | +$8.32 | $0.00 |
| Lighter, Robinhood `0xfba3…2db7` | $386,606 | −$1,099.07 | −$1,110.39 | +$11.33 | $0.00 |
| Lighter, Robinhood `0xa7a4…e278` | $314,265 | −$10,265.44 | −$10,399.97 | +$134.52 | $0.00 |
| Arcus `0xd230…70aa` | $750,178 | +$1,348.41 | +$1,445.34 | −$96.94 | $0.00 |
| Nado `0x0645…e453` | $20,705 | −$3.60 | −$3.11 | −$0.49 | $0.00 |
| Nado `0xbacd…4381` | $20,537 | +$327.02 | +$321.60 | +$5.41 | $0.00 |
| Nado `0x6434…cdd5` | $267,128 | +$5,105.47 | +$5,085.22 | +$18.73 | $1.52 |
| RISEx `0x679f…f59a` | $376,800 | −$1,516.86 | −$1,503.75 | not read apart | −$13.11 |

The rest of the RISEx account is its funding, which was not asked for in this test. Accounts that did trade left up to $10,607, which is the result of the new trades and needs the list of trades.

**Limit:** a rest above $25 and above 0.1% of the own money marks the account "Partly explained" and names the amount. A small rest is shown, never spread over the other lines.

### Two returns, and the largest fall beside them

| Figure | What it answers | How |
| --- | --- | --- |
| **How good was the trading?** | Compares one account or vault with another | Time-weighted: the returns between the days when money moved are joined. The size of deposits has no influence |
| **What did your money earn?** | The owner's own experience, with the timing of deposits | Money-weighted: the rate at which all money put in and taken out leads to today's value, for the whole time shown and not yearly |
| **Largest fall** | What had to be endured for it | Largest fall from a high point to a low point, in percent, with its dates |

- The two returns can have different signs. Someone who put most of the money in just before a fall lost money in an account with a good record. The first figure alone would hide it.
- The performance standard of the investment industry ([GIPS](https://www.gipsstandards.org/wp-content/uploads/2021/03/2020_gips_standards_firms.pdf), 1.A.35) lets a manager show the second one only when the manager decides when money comes in.
  The owner of a wallet does decide it. US rules for managers of futures accounts ask for the worst fall beside the returns ([17 CFR 4.35](https://www.ecfr.gov/current/title-17/chapter-I/part-4/subpart-D/section-4.35)).
- **What the return is measured on.** Own money for the account, because the margin belongs to the same owner. The size for funding and for a hedge, because the margin of a hedge says nothing about what it protects. The same standard calls
  collateral alone [an inappropriate base](https://www.gipsstandards.org/wp-content/uploads/2022/01/gs_overlay_2022.pdf).
- **Under 30 days** there is a result in dollars and no return. Under a year no return is made yearly.

### The first day

A trade usually starts with a small loss: it is opened at the price of the seller and valued at the mark price. This difference is shown as "Cost of getting in", not as a price move. A gain on the first day is a warning: either the
price of the exchange is off, or the order moved the market.

## Risk

### 1. How far to a forced close

All prices move together by `x`. The account is closed when its equity falls to the maintenance margin, which grows and shrinks with the size of the trades:

```math
E + N x = M\,(1 + x) \quad\Rightarrow\quad x = \frac{M - E}{N - M}
```

`E` is the equity, `M` the maintenance margin and `N` the longs less the shorts, together with margin coins that move in price. A plus means "when prices rise", a minus "when prices fall".
A fall of more than 100% means that a common fall alone cannot do it.

| Label | Distance | The same as a health factor |
| --- | --- | --- |
| High risk | under 9.1% | under 1.1 |
| Watch | 9.1% to 23.1% | 1.1 to 1.3 |
| Lower risk | 23.1% and more | 1.3 and more |

- **Isolated trades** have their own distance: price of the forced close against the mark price. The exchange's price is used when it gives one.
- **The label of an account** is the worst of its cross trades together and its isolated trades.
- **Every trade wrong at once:** `(E − M) ÷ (G + M)`, with `G` for longs plus shorts. It is a fact beside the label. It shows how thin an account is whose longs and shorts seem to cancel out.

| Test account | Equity | Longs, shorts | Maintenance | All prices together | Every trade wrong at once | Label |
| --- | --- | --- | --- | --- | --- | --- |
| Lighter `0x0f0c…1403` | $208,550 | 0, $806,600 | $24,198 | +22.2% | 22.2% | Watch |
| Lighter `0x080f…347f` | $97,859 | $385,250, $413,898 | $33,752 | +102.7% | **7.7%** | Lower risk |
| Lighter, Robinhood `0xa7a4…e278` | $314,265 | 0, $1,098,430 | $70,231 | +20.9% | 20.9% | Watch |
| Lighter, Robinhood `0xda0c…9f14` | $86,535 | $347,241, $877,672 | $34,253 | **+9.3%** | **4.2%** | Watch |
| RISEx `0xabbc…5787` | $1,946,977 | $372,069, $4,891,487 | $103,378 | +39.9% | 34.4% | Lower risk |

For the first account the exchange names $98.56 as the price of the forced close. That is 22.2% above the price then, the same as the formula.

**How often such moves happen,** from 1,001 days on Hyperliquid, highest or lowest price of a day against its opening:

| Move within a day | BTC | ETH | Ten other large coins |
| --- | --- | --- | --- |
| Fall of more than 9.1% | 0.9% of days | 3.8% | 6.0% |
| Rise of more than 9.1% | 1.0% | 2.8% | 6.4% |
| Fall of more than 23.1% | none | 0.2% | 0.5% |
| Rise of more than 23.1% | none | 0.1% | 0.4% |

So "Watch" is not safe for a small coin. It is reached about once in 200 days in each direction.

### 2. What a move costs

- **Falls and rises are both tested,** by 10, 20, 30 and 50%, on the trading account together with the coins and loans of the wallet. Loss = the sum of `q·m·x` over the trades.
- **When a forced close is reached,** the maintenance margin counts as lost too, because exchanges keep a part of it or all of it.
- **The most to lose** is the isolated margin of a trade, or the equity of a cross account. Nobody can ask for more on the exchanges described here.
- **A bad month** for falls is already in `config/risk-rates.json`. Rises are new. From overlapping months of the same 1,001 days, the average of the worst 2.5% was +43% for BTC, +67% for ETH and +159% for the others.
  DeFiMon uses the method it uses for falls, six years of prices, and measures again every month. On 25 December 2026 that gave +47%, +61% and +115%.
- **An option is worked out anew at every price,** not with its present slope, because a sold put loses faster the deeper the fall.
- **Funding.** From 240 days of BTC, ETH, SOL and HYPE on Hyperliquid, longs paid 0.4 to 0.9% of the size in an average month, and 1.2% in the worst. The page shows what a month costs at today's rate, and at 1% of the size.
  Smaller coins can cost much more.

### 3. What the wallet really bets on

For each coin, the page adds up coins held, collateral, loans, pool shares, and longs and shorts on every exchange: "BTC: you own $400,000 and are short $380,000. Together you gain or lose like $20,000 of BTC."

**Three figures for each wallet,** as European rules ask of funds that borrow ([gross and commitment method](https://www.legislation.gov.uk/eur/2013/231/article/8)):

| Figure | What is in it |
| --- | --- |
| Everything added up | All longs and shorts without setting one against the other, as a multiple of net value |
| After hedges | Long and short of the same coin are set off. Different coins never are, even when they usually move together |
| Largest single bet | The coin with the largest amount after hedges |

**How good is the hedge?** "95% of your 10 BTC are hedged." The coin and the trade have two prices, and they can move apart: a staked coin against its base coin, a small coin on two exchanges. The gap now and its
largest in 30 days stand beside the pair. *(This gap is not built yet: a staked coin and its base coin need the rate between them for every one of the 30 days.)*

**Margin that falls together with the trade.** Who is long ETH with ETH as margin loses twice. The margin coins are in `N` of the formula in part 1, so the distance already knows it. The page also says it in words.

**A hedge is not margin.** When the price rises, the coin in the wallet gains but the short on the exchange loses, and the exchange cannot see the coin. The short can be closed by force while the wallet as a whole
lost nothing. So the hedge lowers the number in this part, and never the distance in part 1.

### 4. A bad day, from the trades you have now

Distances and round falls treat all coins alike. This figure does not: it takes the trades the wallet has now and asks what they would have made on each of the last 365 days.

- **Bad day** = the average of the worst 2.5% of these days (nine days of a year). Banks have to measure the risk of their trading books this way ([expected shortfall at 97.5%](https://www.bis.org/basel_framework/chapter/MAR/33.htm)). It keeps
  the moves of coins together as they really happened, and it needs no assumption about normal days.
- **Worst day,** with its date, stands beside it.
- **Known for how much of the trades.** The share of the size that has a price history is always shown. Under 90% the page says "Known for 54% of your trades" and gives no total. The history comes from the exchange of the trade, with at least 90 days,
  or from Hyperliquid's market of the same name when that goes back further.

| Test account | Own money | Known for | Bad day | Worst day | Spare money covers |
| --- | --- | --- | --- | --- | --- |
| Lighter, Robinhood `0xa7a4…e278` | $314,265 | 100% | −$160,768, **51%** | −$326,829 on 13 February 2026, more than it has | 1.5 bad days |
| Lighter `0x080f…347f` | $97,859 | 54% | −$25,816 for this part | −$41,873 on 5 February 2026 | not known |
| Lighter `0xbd1b…2362` | $36,747 | 32% | −$5,053 for this part | −$8,096 on 27 January 2026 | not known |

The history was taken from Hyperliquid alone for this test, which has few shares of companies. That is why two accounts are only partly known. With the exchange's own prices, as built, the second account is known for 92%.

For comparison: European funds may lose at most 20% within a month in a case that occurs once in a hundred ([CESR/10-788](https://www.esma.europa.eu/sites/default/files/library/2015/11/10_788.pdf)). The first account can lose 51% in a day.

### 5. Is there money for a margin call?

Most accounts are not closed because the bet was wrong in the end, but because money was missing on one day. Supervisors ask funds to test exactly this
([Financial Stability Board, 2024](https://www.fsb.org/2024/12/liquidity-preparedness-for-margin-and-collateral-calls-final-report/)).

| Fact | How |
| --- | --- |
| **Spare money** | `E − M`: what can be lost before the exchange closes trades |
| **In bad days** | Spare money ÷ bad day. Under 1: "One bad day would be enough" |
| **Ready to send** | Stablecoins and margin coins that lie free in the wallet or on another exchange. Money in a vault, a queue or a locked stake is not ready |
| **What would cost half of your money** | The question asked backwards: the common price move `x = ± E ÷ 2N`, and which single trade could do it alone |

### 6. What if…

Added to the falls and rises of Risk assessment:

| Event | What is worked out |
| --- | --- |
| The worst day again | Each coin's real move on the wallet's worst day of the last year, and on 10 October 2025 to the lowest price of that day, for coins that existed then. The others are named |
| Every trade wrong at once | The figure of part 1, in dollars |
| The largest trade alone goes 25% wrong | One coin, all others unchanged |
| The exchange closes your hedge, then prices fall 20% | The trade is taken away at the mark price, the coin stays |
| The margin coin breaks | The loss of a broken stablecoin in the Manifest (60%) on the margin |
| Funding turns | 1% of the size a month for three months, against the wallet |
| A vault has its largest fall again | The vault's own record, on the wallet's part |

### 7. What the exchange itself can do

| Fact | Where it is shown |
| --- | --- |
| **Winning trades can be closed too.** When losers cannot pay, the exchange closes the other side (auto-deleveraging). It happened at large scale on Hyperliquid on 10 October 2025. [One study](https://arxiv.org/html/2512.01112v3) says that $45M to $52M of profits were lost needlessly; the exchange's founder says that the closings earned its users money. A hedge can disappear in the moment it is needed | Way out |
| On exchanges with a pool as the other side (GMX, Veranta) a profit is limited by the pool | Behind it |
| Who runs the exchange, where the money is kept, and how to leave when its service stops | Behind it, way out |
| Past losses: Arcus lost money to an accounting fault on 10 November 2026, since repaired ([DefiLlama](https://defillama.com/hacks)) | Behind it |
| More than 25% of net value on one exchange: trades, vaults, pools and stakes there added together | The Manifest's existing limit |

### Checking our own warnings

Banks count how often a day was worse than their measure allowed, and lose the right to use a measure that is wrong too often. DeFiMon does the same once a month with the test wallets and publishes the count on this page: days that lost more
than the line which only one day in 40 should cross. More than twice as many means the figure is marked "being checked" until it is repaired. Only after three months of this can the new figures become part of a label.

- **How it counts.** `scripts/check-warnings.ts`, on the first day of a month: the trades of the perps test wallets above, as they were a month ago, meet the real prices of every day of the month since. The line of a day comes from the 365 days before it, never from the day itself.
- **Where it stands.** The count is in [`config/warning-check.json`](../../config/warning-check.json), and Risk assessment names it under the bad days. The last twelve months count together, because one day on which everything falls is a bad day for all accounts at once.
- **First count,** 25 December 2026, with the trades of that day, for June to November 2026: 124 of 4,701 days in up to 29 accounts, 2.6% or one day in 38. The months differ much: October had 0.7%, November 4.5%.
- **What it cannot say.** The accounts are few and own much of the same coins, so a month is not 30 independent tries for each of them. The first count uses trades that are open today: those that went wrong before are no longer among them. From January on this is no longer so.

## Vaults, pools and staking

Every exchange sells more than trades. The wallet can hand its money to somebody who trades, stand on the other side of all traders, or lock the exchange's own coin. These are four products, and each has one way to be counted:

| Product | What the wallet owns | Examples |
| --- | --- | --- |
| **Managed vault** | A part of an account that somebody else trades | Hyperliquid's vaults, Aster's vaults, Arcus pTokens |
| **The exchange's own pool** | A part of the money that stands on the other side of the traders | HLP, LLP, NLP, GM and GLV, gTokens, avUSDC, OLP, ALP |
| **Option vault** | A part of options that were sold | Rysk Accumulator, Rysk Premium |
| **Staking** | Coins that are locked and earn more coins | HYPE, LIT, ASTER, GMX, AVNT, GAINS, PENDLE |

### Net value of a share

```math
V = \frac{\text{own shares}}{\text{all shares}} \times A \qquad\qquad \text{Net value} = V - c \cdot \max(0,\; V - B) + \text{money in a queue}
```

| Part | Meaning |
| --- | --- |
| `A` | Everything the vault owns less everything it owes, by the same formula as an account: coins, loans, trades at the mark price, waiting funding |
| `c` | The manager's part of the profit |
| `B` | What was paid for the shares that are still there. A withdrawal takes its part of `B` with it |
| Money in a queue | Paid in and waiting for shares, asked back and waiting, or ready to collect. Each once |

- **Why the manager's part comes off.** It is taken at the withdrawal, so nobody ever gets the figure before it. Investment companies do the same and record the fee on gains that are not realized yet
  ([an example from a report to the SEC](https://www.sec.gov/Archives/edgar/data/1633336/000095017023020540/R40.htm)). There is no fee on a loss.
- **What a withdrawal costs** stands beside the value and is not taken off, as for open trades: fees, the discount for leaving early, closing of trades.
- **An old share price is not today's price.** Several vaults set their price once a day, every three days, or only when somebody comes or goes. Where the content can be read, DeFiMon works the value out live. Where it cannot, the date of the price is shown.
- **The part of the vault that can be paid today** is shown when it is known. A share price says what a share is worth, not whether the money is there.

### Profit of a share

```math
\text{Profit} = \text{net value} + \text{taken out} - \text{put in}
```

- In dollars, and beside it in the coin that was put in. This is the same rule as for liquidity pools: compared with keeping the coin.
- **A vault that trades has results, not interest.** Its profit is never made yearly and stays out of APR and Monthly NPL. The page shows the result of 30 days and of the whole time, time-weighted, with the largest fall.
- **The rates shown by the services are not used.** They measure different things:

| Service | It shows | What was measured |
| --- | --- | --- |
| Hyperliquid, vault "HyperGrowth" | 258% a year | +29.5% in the last 30 days, with a fall of 9.9% in between. The largest fall so far was 40% |
| Hyperliquid, vault "L/S Grids" | −6.4% a year | −5.4% in the last 30 days, with a fall of 36% in between |
| Hyperliquid, HLP | 7.8% a year | +0.6% in the last 30 days. The largest fall so far was 5.8% |
| Lighter, staked LIT | 33% a year | 6% a year in LIT. The rest is the price of LIT in dollars, which also once fell 66% |
| Rysk Accumulator | 57% a year on average | The vault is a few weeks old. A share rose 3.4% between 30 November and 18 December |

Vault returns come from the vault's own record of value and result, which has a point every 15 hours for the last month and about one a week or two before. A fall between two points is not seen.

### Hyperliquid's vaults

[App](https://app.hyperliquid.xyz/vaults), [documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults). 3,011 open vaults hold $334.7M, of which HLP, the exchange's own, $137.1M.

- **The figure Hyperliquid gives** (`userVaultEquities`, `vaultDetails.followerState.vaultEquity`) is **before the leader's 10%**. Proof: in three vaults with fewer than 100 depositors, these figures add up exactly to the vault's whole account.
- **What was paid,** `B`, is `vaultEquity − pnl`. For 12 of 12 depositors this is their deposits less the part that left, to the cent. `allTimePnl` is value plus withdrawals less deposits, also to the cent.
- **A withdrawal** in the records names each part: `requestedUsd`, `basis`, `commission`, `closingCost`, `netWithdrawnUsd`. Example: $1,097.12 asked for, $487.61 of it paid in earlier, so the leader took 10% of $609.51 = $60.95.
- **HLP and the other vaults of the exchange take no part of the profit.** A leader pays none on their own money. What a leader will earn from others is not counted before it is paid.

| Wallet | Vault | Hyperliquid shows | Paid for it | Leader's unpaid part | **Net value** |
| --- | --- | --- | --- | --- | --- |
| `0x07a2d478316a511126376d49d4288b6e8bfb1394` | HyperGrowth | $67,511.03 | $19,091.04 | $4,842.00 | **$62,669.03** |
| `0x0830b23d0f78e390ff27abbcd487d3b11e9b0c1f` | L/S Grids | $6,526.92 | $8,000.00 | none, it is a loss | **$6,526.92** |
| `0x029fa9d9a10ea5c8187bfe9fa6a428792cc3a945` | HLP | $319,017 | $250,000 | none | **$319,017** |

**Risk of a vault share**

- **The way out.** One day after the last deposit, four days for HLP. What can be paid at once is `maxDistributable`: $4.6M of HLP's $137M. When a vault has too little free money, it closes a fifth of its trades again and again, and the cost comes off the withdrawal.
- **Look inside.** The vault's trades are public. They get the same distance to a forced close as an account of one's own, and the wallet's part goes into [what it really bets on](#3-what-the-wallet-really-bets-on).
- **The most to lose is the share itself.**

### Staked HYPE

[App](https://app.hyperliquid.xyz/staking), [documentation](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking).

```math
\text{Net value} = (\text{delegated} + \text{not delegated} + \text{on its way out}) \times \text{price of HYPE}
```

- **Profit is counted in two lines.** Rewards are income, each day's at the price of that day (`delegatorRewards`). The price move of HYPE is a price move. With this, a falling price never hides the rewards, and a rising one never looks like a yield.
- **The rate:** rewards of 30 days ÷ the coins that were with a validator on each of those days × 365. Five stakers got 2.19 to 2.24% a year. Counted over all their coins, also those that wait, it was 1.83 to 2.20%. 438.2M HYPE are staked, and the rate falls when more are. Rewards are staked again by themselves, so there is nothing to collect and nothing to count twice.
- **A check:** deposits − withdrawals + rewards = coins now. It is exact for `0x856c35038594767646266bc7fd68dc26480e910d` (235,697.5074 HYPE). Four other stakers have 209 to 22,385 HYPE less. The most likely reason is
  [payments for faster orders](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/priority-fees), which are taken from the coins that are not delegated and appear in no list a wallet can ask for. The difference is a cost with the label Estimated,
  "Paid for faster orders, or not explained".
- **Risk:** one day before coins can leave a validator, then seven days in a queue. A validator that is suspended pays nothing: 6 of 35 were. There is no automatic penalty on the coins. The price of HYPE is the largest risk by far.

### Rysk Accumulator

[App](https://app.rysk.finance/accumulator/). The vault takes USDC and sells puts on HYPE with it, week after week. **It earns the premium. In return it has to buy HYPE at a fixed price, even when HYPE is cheaper.** Today that price is $55, HYPE costs
$70.06 and the options end on 1 January 2027.

**Net value = deposit in the queue + money ready to collect + shares × what one share holds now.**

| HYPE on the last day of the options | One share holds |
| --- | --- |
| At or above $55 | (free USDC + locked USDC) ÷ all shares |
| Below $55 | locked USDC ÷ $55 as **HYPE**, and the free USDC |

| Read on 25 December 2026 | USDC |
| --- | --- |
| Locked behind 7,250 puts at $55 | 398,750.00 |
| Free | 5,477.93 |
| All shares | 6,014.775 |
| **One share** | **67.2058 USDC**, or below $55: 1.2054 HYPE and 0.91 USDC |
| Waiting deposits, not part of the shares | 264,899.78 |
| Ready to collect, not part of the shares | 2,209.13 |
| Fees of Rysk, not part of the shares | 1,616.00 |

- **Checked:** the four free amounts are the contract's whole USDC balance, exactly. The shares of all 138 owners add up to all shares. $67.2058 and the HYPE outcome are the same as Rysk's own preview of a withdrawal.
- **Shares are in three places:** in the wallet, not yet collected (`getRedeemableShares`), and in the withdrawal queue. Most owners have none in the wallet, so a look at the wallet alone finds nothing.
- **Three prices of one share.** $66.34 is the official one of Friday 18 December. $67.21 is today's outcome. With the options at their market price it would be about 0.17% lower, because the time until 1 January is worth something. DeFiMon counts
  today's outcome and shows the official price with its date.
- **Profit** = net value + collected − paid in. `0xfb69f38eae27705720eb4aabb04be9edbec5b555` paid in 100,000 USDC and has $104,710.51, so +$4,710.51. Rysk's fee of 10% of the premium is already off. The profit is premium income of the block Option. HYPE that
  was bought at $55 has its price result from the market price of that day on, and the difference to $55 is the cost of the option.
- **Possible loss.** Nothing until HYPE has fallen 21.5%. After that the share loses with HYPE: a fall of 50% costs 36% of the share. The most is everything. In what the wallet bets on, it counts as a sold put.
- **The way out.** Deposits and withdrawals are handled on Fridays, a withdrawal between two rounds of options and up to two weeks later, always for all shares, and in HYPE when the options were used. A deposit in the queue cannot be taken back, but it is returned
  when the options end below their price.

**Two more vaults** wait on Ethereum: BTC at $40,000 and ETH at $1,500. **Rysk Premium** has 13 pools of the same family, run by outside managers. They set their own price for each round, sell through a fee of 5%, and can hold shares nobody has collected. Their formula
is the same. On 25 December 2026 all 13 were read: 12 are empty, and one holds $1.51. DeFiMon reads the 10 that are open to the public, so new money there is seen.

### The same services on the other exchanges

| Exchange | Pool or vault | How a share is valued | Way out | Test |
| --- | --- | --- | --- | --- |
| **Lighter** | LLP, $120M | Share × (`total_asset_value` + `total_spot_value`). It equals the record `pnl` (paid in − taken out + `pool_pnl`). **Not** `total_asset_value` alone: it leaves out the coins the pool owns, and would show $124,798 instead of **$130,646** for `0x0f0c…1403` | 5 minutes. No wait on Robinhood Chain. Deposits only up to 10 USDC for each staked LIT | Equal to the pool's own sum: $120.0M |
| **Aster** | Vaults of managers; pool ALP on BNB Chain and Arbitrum | ALP: `alpPrice` in the contract, $1.7428. Manager's part 0 to 100% of the profit, at the withdrawal | ALP: 48 hours, then a fee of about 0.25%, and at most half of the pool of the others. Vaults: from 1 day on, set by the manager | ALP's price read. No way was found to ask for a wallet's vault shares |
| **Arcus** | pTokens: shares of an account that holds one market 1, 3 or 5 times | The live account's worth ÷ all shares. **Not** the contract's `convertToAssets`, which stands still between deposits | Sell it, or ask for it back and collect it later, without a fixed time | Contract against live account: −12.2% (pBTC) to +10.0% (sBTC) |
| **Nado** | NLP, $6.4M | Coin 11 of the account × its price. It is already inside the account's total, so it is a line of that account and never added again | 4 days after the deposit, then $1 and 0.1%, at least $2 | Price × all shares = the worth of the pool's accounts, $6,437,191 on both sides |
| **GMX** | GM (one market) and GLV (many) | GLV: the price of GMX' service. GM: `getMarketTokenPrice` of the Reader. Lower and upper price, and the lower one counts | At once, as far as the pool has free coins | 3 of 3 GLVs: the sum of their markets ÷ all shares lies between the two prices |
| **Gains** | gUSDC, gDAI, gETH, gGNS, gBTCUSD | `convertToAssets` | Ask in one 3-day period, collect 1 to 3 periods later, in that period only. Whoever misses it starts again | Read. On Arbitrum the traders have since won another 0.4% of gUSDC, which its price only shows in the next period |
| **Veranta** | avUSDC, $9.1M | `convertToAssets`, $1.4392. A withdrawal pays $1.4321 | 0.5% less than the price | Read |
| **Ostium** | OLP | `shareToAssetsPrice`, set once a day | 2 to 3 days, then collect | Read: **$0.36**. The vault was robbed of $23.75M on 15 July 2026, see below |
| **Boros** | Money lent to a rate market | `lpPrice` × LP, **in the margin coin** | Until the market ends | Wallet 25: 2.729 LP = 0.7202 ETH and 31,237.5 LP = 4,920.3 USDT |
| RISEx, Polymarket Perps | None found in their documentation | | | |

| Exchange | Staking | Rewards | Way out |
| --- | --- | --- | --- |
| **Lighter** | LIT: the wallet's part of the pool's LIT × price. `0x0f0c…1403`: 12,819.78 LIT, of which 119.24 are rewards | 6% a year in LIT, inside the share | 3 days |
| **Aster** | ASTER: `staking` in the account's answer. No staker was found among 247 wallets, so not tested | Weekly, more for a longer lock and for more trading | A lock of up to 208 weeks. Leaving early costs `max(2%, min(60%, time left ÷ 4 years))` of the stake, with the figures of the documentation's example |
| **GMX** | GMX and esGMX | Collected by the exchange and paid **only when GMX reaches $90** | **180 days** since 28 October 2026. Taking out more than 20% loses all rewards so far |
| **Veranta** | AVNT | Target 15% a year in AVNT | Up to 20% can be taken to cover losses of the pool |
| **Gains** | GAINS | Switched off for now | At once |
| **Pendle** | sPENDLE, one for one | Every two weeks, to collect | 14 days, or at once for 5% |

**What these pools have in common.** They earn fees, and they win when the traders lose. So a pool has a price risk of its own, even when it holds only dollars, and it is largest on the days when everybody else loses too. "Lost in a bad month" for a pool is its
own largest fall, or 20% when it is younger than a year (an assumption until there is a longer record).

**A share price does not say that the money is there.** Ostium's vault lost $23.75M in July 2026 to [forged price reports](https://www.theblock.co/news/ecosystems/2026-07-30-ostium-post-mortem-exploit-410122). A share pays $0.36 today, and at the moment
of reading the contract held $234,281 for shares worth $1,076,633. The exchange moves money out during the day to its hedges, so this alone is not a loss. But it belongs on the page: "$22 of every $100 could be paid at this moment."

### When can you have it?

A new line for the wallet. It adds up all protocols, and the longest wait of each position counts:

| At once | Within a day | Within a week | Within a month | Later, or not known |
| --- | --- | --- | --- | --- |
| Coins, free margin, LLP, GM and GLV | A vault on Hyperliquid with one-day lock | HLP, NLP, OLP, ALP, staked LIT | Staked HYPE (8 days), gTokens (up to 9 days), Accumulator, sPENDLE | Staked GMX (180 days), locked ASTER, vaults without free money |

The Manifest's limit stays: more than 15% of net value that cannot be out within 7 days, or whose time is not known, is marked.

### Rules for staking and rewards

- **A locked stake counts in full,** with the label Locked and its date. What leaving early would cost stands beside it.
- **A reward that depends on something that has not happened is not money.** GMX' rewards are shown as a fact, "paid when GMX reaches $90", and do not count.
- **A reward is counted when it can be collected.** Rewards that are staked again by themselves are income of that day.
- **A staked coin that can be traded** (kHYPE, asBNB, sPENDLE) is one row, never the stake and the coin.

### Vaults and staking in History

| What happens | Line |
| --- | --- |
| Money goes into a vault, a pool or a stake, or comes back | None. The part that is profit goes to the lines below |
| Result of a vault or pool on the exchange, held or given back | Other result on trading exchanges, after the manager's part. The records do not say which part was taken out |
| The manager's part, fees for leaving | Inside that result, and named in its details |
| Staking on the exchange, with its rewards | Other result on trading exchanges, because the records give rewards and price in one figure |
| Premium inside Accumulator | Option premiums, operating income, when a round of options ends |
| Coins taken as a penalty or for faster orders | Operating expenses |

## One form for every exchange

A new exchange needs a reader that fills this form, and a description file. Net value, profit, risk, page and History then work without new code.

| Field | Meaning |
| --- | --- |
| `exchange`, `account`, `marginMode` | Which account, and whether trades share margin |
| `coins[]` | Margin coins with amount, price, loan or not |
| `trades[]` | Market, side, size, opening price, mark price, own cash, isolated margin, maintenance margin, price of the forced close, date when it ends |
| `waiting[]` | Funding and fees that are not booked, each with its sign as **plus = to the wallet** |
| `sinceOpening` | Price result closed, funding, fees. Not known when the exchange does not say |
| `ownTotal` | The exchange's own figure, and what it leaves out |
| `state` | read, no answer, partly read |
| `shares[]` | Pool shares, vaults, stakes and coins outside the margin: own part, value before and after the manager's part, what was paid, money in each queue, days until it is free, date of the price, content when it can be read |

The description file `config/protocols/<exchange>.json` names the instruments with the new block **Trade with margin** (`margin-trade`). Hyperliquid's perps used the block Option before, which earns a "premium". That did not fit.
Vaults and pools use the block Pool share, and staking the block Deposit with the label Locked, as on Hyperliquid today. No other new block is needed.

## Exchanges

Volume of one day and open trades from [DefiLlama](https://defillama.com/perps), 24 December 2026.

| Exchange | Volume | Open trades | How it is read |
| --- | --- | --- | --- |
| Hyperliquid | $7,061M | $5,296M | Built |
| Aster | $1,383M | $831M | Built. Its service, by address, unless the account is private |
| Lighter, both networks | $2,481M | $492M | Built. Its service, by address. About 60 questions a minute |
| Boros (Pendle) | not listed | $127M | Its service, by address |
| Veranta | $149M | $66M | Contract on Base, `0x44914408af82bC9983bbb330e3578E1105e11d4e`, or its service |
| Arcus | $110M | $52M | Built. Its service, by address |
| GMX, on EVM networks | part of $133M | $38M | On chain. Arbitrum: Reader `0xAda708aFf0f1D784D28cd8Ff4d6D977fF9599e5D`, DataStore `0xFD70de6b91282D8017aA4E741e9Ae325CAb992d8` |
| Polymarket Perps | $73M | $34M | Its service, by address: total and unrealized profit only |
| RISEx | $122M | $30M | Its service, by address |
| Nado | $186M | $22M | Its service, by address |

**Smaller, later:** Ostium ($6M) and Gains ($3M) can be read, and Contango is loans underneath.

**Not possible with an address alone:** Variational and Derive, by their documentation. edgeX, Grvt, ApeX, Extended, Paradex, Orderly, Antarctic, QFEX and Ondo also seem to need the owner's key, but not every one was tried.
DeFiMon never asks for a key. Such an exchange can be named by the owner as "moved where DeFiMon can't look".
**Other kinds of wallets:** Jupiter, Phoenix, Pacifica and GMTrade are on Solana, dYdX has its own addresses.

## What changes for Hyperliquid and Rysk

| | Today | With this page |
| --- | --- | --- |
| Hyperliquid: net value | Right | The same to the cent. It only uses the common form |
| Hyperliquid: price rises | No loss is shown for a short | Falls and rises |
| Hyperliquid: forced close of a long | Judged by the trade's own price, also when several trades share the margin | Judged by the whole account |
| Hyperliquid: Net position | Leaves open trades out | A second line with them, so a hedge can be seen |
| Hyperliquid: History | One line for the whole result | Five lines from the day it is built, as far as the exchange's records reach. Older months keep the one line |
| Hyperliquid: vaults | Before the leader's part of the profit, so up to 10% of the profit too high | After it. Result of 30 days and largest fall instead of Hyperliquid's yearly rate. The vault's own trades count in what the wallet bets on |
| Hyperliquid: staking | Coins × price | The same value. Rewards and price in two lines, the measured rate, days until the coins are free, suspended validators |
| Rysk: options | Net value without time value | The same |
| Rysk: Accumulator and Premium | Read since step 3 | [Net value from the contract](#rysk-accumulator), profit, the sold put in possible losses |

## How it looks in DeFiMon

- **Each exchange is its own protocol** with logo, card and filter. Its amount counts in Net value.
- **The card,** from top to bottom: net value; result of 30 days; longs, shorts and how many times the own money that is; label and distance, such as "Forced close if prices rise 20.9%"; funding a month at today's rate.
- **One row for each trade:** market, Long or Short, size, opening and mark price, result with its parts, price of the forced close. More than ten trades are folded, the largest first.
- **Rate swaps** say which rate is paid, which is received, and when it ends.
- **Words:** "Size" and not notional, "forced close" and not liquidation, "money behind the trades" and not margin. The switch Expert words adds the exact terms.
- **Simple view:** "You have $314,000 on Lighter. You bet $1.1M on falling prices. If prices rise 21%, the exchange closes your trades and most of that money is gone."

| Lighter, Robinhood Chain | Watch |
| --- | --- |
| Net value | $314,265 |
| Result, 30 days | −$49,109, after $126,140 taken out |
| Trades | 3 shorts, $1,098,430: 3.5 times your own money |
| Forced close | if prices rise 20.9% |
| Funding since opening | +$7,708 |
| A bad day | −$160,768, half of your money. Your spare money covers 1.5 of them |
| Hard to close | VVV: 1.6 times what the market trades in a day |

## Test wallets

Chosen from the largest traders of each exchange, so that every case occurs. Net value is DeFiMon's formula at 19:03 UTC and only for that exchange. Several of them trade on more than one.

| # | Exchange | Wallet | Trades | Net value | What it tests |
| --- | --- | --- | --- | --- | --- |
| 1 | Hyperliquid | `0x218a65e21eddeece7a9df38c6bbdd89f692b7da2` | 2 | $16.4M | Isolated short, very large profit |
| 2 | Lighter | `0x0f0c0e2ce67fa41eb4d2948f2fbcf6013b3b1403` | 1 | $208,550 | One trade with an exact price of the forced close; two pool shares outside the total |
| 3 | Lighter | `0x080fc395599cd2322b66f6495c1f06d3f94f347f` | 25 | $97,859 | Longs and shorts that seem to cancel out; also RISEx |
| 4 | Lighter | `0xbd1b3513bb0ce1529242cfb28926618809592362` | 2 | $36,747 | A pool share; also Boros and Hyperliquid |
| 5 | Lighter, Robinhood | `0xfba31dfa3c6612abca9a27f65af77d9fed7e2db7` | 4 | $386,606 | A second Lighter exchange; also Hyperliquid |
| 6 | Lighter, Robinhood | `0xa7a4d86b692e5b4e0711a48184065f64a3ace278` | 3 | $314,265 | Only shorts, money taken out, a loss |
| 7 | Lighter, Robinhood | `0xda0c3744c699d09e1511b9f6171dc275c97e9f14` | 23 | $86,535 | The thinnest account |
| 8 | Aster | `0xfc27136e42af1732ddc9ce2605ea9bff1b959d9d` | 73 | 6,600,010 USDT + 3,613,301 USD1 + 114,828 ASTER + $469,321 open profit | Three margin coins, no total to compare with |
| 9 | Arcus | `0xd993dcb195be82e2357a7b4222cfc9d89d89e6c4` | 43 | $3,769,493 | Funding outside the exchange's total (+$526) |
| 10 | Arcus | `0xbc46f56c0caac0e934a1c9afaf364701582353b8` | 30 | $2,855,192 | The same with a minus (−$48) |
| 11 | Arcus | `0x8880c996750f93e4acc7769a203ec9f8ed8e9275` | 16 | $2,239,674 | A coin as margin |
| 12 | Arcus | `0xaafc855e89741ab84d7294af4e7d2e720900746d` | 23 | $1,198,437 | Funding (+$428), mostly shorts |
| 13 | Arcus | `0xd230724148476cf0f1e8bbcfa90e305a9ad670aa` | 3 | $750,178 | Much money, small trades |
| 14 | RISEx | `0xabbc45d1726e3231e6fbad61eb72aef71b035787` | 7 | $1,946,977 | Closed profit in neither cash nor unrealized profit |
| 15 | RISEx | `0x679fb6c74b531e3f3136decbe9238cec6029f59a` | 4 | $376,800 | Waiting funding in the wallet's favour |
| 16 | RISEx | `0x05e6ffff89d05b7ed820dfedb665e430252c8132` | 34 | $112,379 | Many shorts, nine times the own money |
| 17 | Nado | `0xf27ebb91ea420f73b59b205ac7e0b77a90ec8f3c` | 37 | $175,411 | Many trades |
| 18 | Nado | `0x06453f99650515950478a7f396fb266e33d2e453` | 3 | $20,705 | Pool share and a loan; also Hyperliquid with portfolio margin |
| 19 | Nado | `0xbacd891f2707ab7ae3e7a77cae7c543db2584381` | 3 | $20,537 | Pool share, another coin and a loan of $23,225 |
| 20 | Nado, Aster, Hyperliquid | `0x643430283b19fa5bd70a1138b495c2b43523cdd5` | 23, 29, 13 | $267,128 on Nado | One wallet on several exchanges; a negative USD1 balance on Aster |
| 21 | GMX | `0xf76433de9a7a0a9dd56ef6e2226c6e8351c1a71e` | 3 | $447,435 | Only longs, a large open loss |
| 22 | GMX | `0x08fc297828cd6ee79e7543b010788d8e78ab93d6` | 11 | $336,766 | $4,543 of funding to claim; also on Avalanche |
| 23 | GMX | `0x95465e180697879cdd127b210c4830a16e3f96e4` | 3 | $285,576 | Only shorts, seven times the own money |
| 24 | GMX | `0x0f9274f72a787b612a17fc22dd4e1894f442a6c8` | 12 | $221,970 | Both directions |
| 25 | Boros | `0x65ea92ca2870c38322e22c71041615d16bdd93a6` | 11 | 102,414 and 21,624 USDT, 25.10 ETH, 0.63 BTC, 22.97 BNB | Several margin coins and accounts |
| 26 | Boros | `0x19fd1c605f6568d6e63cb1a6a90fa1d6aa679989` | 16 | 98,504 USDT, 73.65 ETH, 2.29 BTC | The same |
| 27 | Boros | `0xf09c63a2b47d7b383ecc517a295727312384eaed` | 6 | 63,357 USDT, 42.35 ETH, 2.09 BTC, 4.95 BNB | Swaps beside perps on Hyperliquid |
| 28 | Polymarket Perps | `0x9fcbd754b7b4f507e20bc8c75fa97ae9146b32a2` | 13 | $3,044,042 | Total from the exchange only |
| 29 | Polymarket Perps | `0x51c26e97ba5c928401e40ade260264ee91b2fbc5` | 6 | $349,292 | Shares of companies |
| 30 | Polymarket Perps | `0x0f99b5289f433ebd6328579f5bfcaf63b0e44a95` | 6 | $271,243 | The same |
| 31 | Veranta | `0x7032223c02a92d36c6da93c3d4fef41c38f7494c` | 34 | $14,317 put in | Many small trades |
| 32 | Veranta | `0xb753a7e31af2f670ab7a91c021b8e58b7aca8df6` | 3 | $7,845 put in | Few trades |
| 33 | Veranta | `0xf4144d5dba2f66140c7022b44dbbe20699be0fb0` | 14 | $4,104 put in | Many trades, little money |

**Vaults, pools and staking,** read on 25 December 2026 between 8:15 and 8:35 UTC. Wallets 2, 4, 18 and 19 above belong here too.

| # | Service | Wallet | Net value of this position | What it tests |
| --- | --- | --- | --- | --- |
| 34 | Hyperliquid vault | `0x07a2d478316a511126376d49d4288b6e8bfb1394` | $62,669.03 | The leader's unpaid part, $4,842.00 |
| 35 | Hyperliquid vault | `0x0830b23d0f78e390ff27abbcd487d3b11e9b0c1f` | $6,526.92 | A loss, so no part for the leader; three withdrawals |
| 36 | Hyperliquid vault | `0x1308b2682fc15c9c2d4e9461f52193708f644dd7` | $87,002 | A large loss |
| 37 | HLP | `0x029fa9d9a10ea5c8187bfe9fa6a428792cc3a945` | $319,017 | No manager's part |
| 38 | HLP | `0x0a3343b600d81cdaac131342652241cd32e14349` | $972,104 | $419,596 of it is profit |
| 39 | Staked HYPE | `0x856c35038594767646266bc7fd68dc26480e910d` | 235,697.51 HYPE | The check of deposits, withdrawals and rewards is exact |
| 40 | Staked HYPE | `0x6ba889db7f923622d3548f621ecc2054b80c1817` | 80,849 HYPE | 66,295 of them on their way out in two withdrawals |
| 41 | Staked HYPE | `0x87f9cd15f5050a9283b8896300f7c8cf69ece2cf` | 502,253 HYPE | Payments for faster orders: about 6,190 HYPE that no list explains |
| 42 | Rysk Accumulator | `0xfb69f38eae27705720eb4aabb04be9edbec5b555` | $104,710.51 | All shares not yet collected; 100,000 USDC paid in |
| 43 | Rysk Accumulator | `0xbe504fbfc1ad30708a79f5821ed5ea6eef1a877b` | $100,338 | 60,640 USDC in the queue and 590.68 shares in the wallet |
| 44 | Rysk Accumulator | `0xc20b51ad516e303f6882d687217f5cd0c5b54de3` | 67,000 USDC | Only a deposit in the queue |
| 45 | Rysk Accumulator | `0x8d7a001cfc096c3c6b747fb9d56ddfafdce27524` | $2,178.69 | Half of the 32.42 shares on their way out |
| 46 | Rysk Accumulator | `0xc1f59e072a8e75e911171d6e8e5b17ca19f4aa1f` | $3,362.06 | 2,209.13 USDC ready to collect, and 17.16 shares |
| 47 | Arcus pTokens | `0xf6c1dca6220983e07930a1a6298f4d00692e3089` | $5,887 in pBTC3x, about $36,500 in all five | 201.80 pBTC3x. The contract's own figure is 1.3% lower |
| 48 | GMX pools and staking | `0x7811df09c3415e99beb22122123932e2fe1ef0b0` | $192,674 | Two GM and two GLV shares, staked GMX with a request, esGMX and esGMX that turns into GMX |
| 49 | GMX pools | `0x360e68faccca8ca495c1b759fd9eee466db9fb32` | $3,915 | Thirty small GM shares |
| 50 | Nado | `0x480fb6b1c9bdda022caebbda6cabd0d617dfdba0` | $61.39 | Two isolated positions, each an account of its own |
| 51 | RISEx | `0x88d1be6ccb7e1ead57a8b3e928c18c1782fcaed4` | $13,193 | One isolated position |
| 52 | Pools of Gains | `0x11f7b18a78f7294b8ad1f075dd7554163a07df31` | $411,416 | Two locked deposits of gUSDC, nothing in the wallet itself |
| 53 | Pools of Gains | `0x37728ee6e3d4604af6361127c671f37da78feb3e` | $356,745 | gUSDC on two networks, all of one asked back, and gETH |
| 54 | OLP of Ostium | `0xa76e0fdc290a2df9ac750ff1e7315a20628b529c` | $7,497 | Two locked deposits that are free now, $21,394 paid in |
| 55 | ALP of Aster | `0x41be49a140ce4ee46894a91f38527181c3958ba1` | $96.98 | Read on BNB Chain, with the coins inside |

GMX has the claimable funding in it. The first 33 are saved in the wallet history: 31 through a check of the live site on 24 December 2026, the first one earlier and number 13 separately the same day. The 31 with three or more trades on one exchange
are in `analysis/test-cases.json`. Wallets 1 and 2 are not, because they have two trades and one. Wallet 4 qualifies with its 29 swaps on Boros. After the merge the monitor job joins that file with the
private list and removes it from the repository. Numbers 34 to 49 are saved in the wallet history as well, each through a check of the live site on 25 December 2026. They are not in the test cases, which ask for three positions of one kind. Open trades change every minute, so the figures above are a record of that moment.

### Acceptance tests

1. From saved answers of the exchanges, the formula gives the net values above to the dollar, and the exchange's own total where there is one.
2. RISEx wallet 14 gives $1,946,977 and never $1.12M. Arcus wallet 9 is $526 above the exchange's `equity`.
3. Pool shares of wallets 2 and 4 are rows of their own and are not in the $208,550 and $36,747.
4. The accounts worked out by hand give the same lines, and the three 30-day checks close within $1.
5. The distances in the table of test accounts come out within 0.1 points. For wallet 2 it equals the exchange's own price of the forced close.
6. A short loses when prices rise. A long and a short of the same size and coin on two exchanges give no price loss but two separate distances.
7. A private or silent account is never shown as $0, and the wallet's total says partial.
8. No perp appears in Borrowed, in the health factor of a loan, in wallet coins or in Monthly NPL.
9. Hyperliquid's and Rysk's net values are the same as before for the wallets already saved.
10. A deposit to an exchange changes net value by its cost only.
11. The live site is checked with wallets 2, 7, 9, 14, 20, 22 and 25, using the header for test scripts.
12. The nine accounts of the explained-profit table give the same lines from the two saved readings, with a rest under $25.
13. Funding of the oil short (wallet 2) since 12 October is −$11,345.61 at 08:27 UTC on 25 December, the sum of its single payments.
14. Vault wallets 34 to 38 give the net values above. Wallet 35 has no manager's part. A leader's own share has none either.
15. A withdrawal from a vault changes net value only by its closing cost and what prices do.
16. LLP of wallet 2 is $130,646 and never $124,798. NLP of wallets 18 and 19 is counted once.
17. One Accumulator share is 67.2058 USDC with HYPE at or above $55, and 43.13 USDC with HYPE at $35.03. The three places of shares and the two queues are each counted once.
18. A pToken follows the live account, also when the contract's own figure stands still.
19. GMX' collected rewards appear as a fact and in no total.
20. No yearly rate of a service is shown as DeFiMon's own. A vault's result never appears in Monthly NPL.
21. The bad day of wallet 6 is −$160,768 from the saved prices. With less than 90% of the trades known there is no total.
22. When a price, a share price or a queue cannot be read, the row says so and is not zero.

## Building it

The owner's answer of 25 December 2026: "Build all seven steps". Each goes live after its checks.

| Step | What | State |
| --- | --- | --- |
| 1a | **Hyperliquid vault shares after the leader's part**, also in History; the vault's own result; staking in two lines | live, [how it works](hyperliquid.md#how-the-value-is-counted) |
| 1b | The common form, net value and distance to a forced close, with Hyperliquid moved onto it; falls and rises on Risk assessment | live, [the forced close](#1-how-far-to-a-forced-close) |
| 2 | Lighter (both, with LLP and staked LIT), Aster, Arcus (with pTokens) | live, [how it works](trading-exchanges.md) |
| 3 | Rysk Accumulator and Rysk Premium | live, [how it works](rysk-finance.md#shares-of-rysks-vaults) |
| 4 | GMX (with GM, GLV and staking), Boros (with its pools), Veranta (with avUSDC). Staked AVNT is left out: its contract is not known | live, [how it works](trading-exchanges.md) |
| 5 | RISEx, Nado (with NLP), Polymarket Perps; the pools of Gains (gUSDC, gDAI, gETH, gGNS, gBTCUSD), OLP and ALP as single shares, with locked and staked ones | live, [how it works](trading-exchanges.md) |
| 6a | What the wallet really bets on, spare money, more *What if…* events, when you can have it; Simple view; a warning before a forced close | live, [how it works](../accounting/defimon-manifest.md#what-your-wallet-really-bets-on) |
| 6b | A bad day from real prices, large trades, the price check | live, [how it works](../accounting/defimon-manifest.md#a-bad-day-large-trades-and-the-price) |
| 7a | History: month starts and the five new lines, for Hyperliquid, Lighter, Arcus, Nado and RISEx | live, [how it works](trading-exchanges.md#in-history) |
| 7b | The explained profit, the two returns and the largest fall, on History | live, [how it works](trading-exchanges.md#how-the-trading-did) |
| 7c | The monthly check of our own warnings | live, [how it counts](#checking-our-own-warnings) |

- **Month starts** cannot be asked for later on every exchange. Hyperliquid, Lighter, Arcus, Nado and RISEx keep records of past values. For Aster, GMX, Boros, Veranta and Polymarket Perps every rebuild saves the value, and History works from these ([how](trading-exchanges.md#exchanges-without-records)). The first month start that can be known this way is 1 January 2027.
- **Weight.** One to three questions for each exchange and wallet, side by side with the networks, with a time limit. A slow exchange never holds back the rest. None of them uses the Alchemy limit, except contracts on chain.
- **A switch for each exchange** in `config/config.json`, with the bands and limits of this page.

### Traps

- "Funding" has a different sign on almost every exchange. RISEx' waiting funding and Hyperliquid's `cumFunding` are plus when the wallet **paid**. Arcus' is plus when it **received**, and so is Lighter's `total_funding_paid_out`,
  against its name. The first version of this page had Lighter the other way round. The [explained profit](#every-days-profit-has-to-be-explained) found it, and the 4,455 single payments of the oil short confirm it.
- Nado moves results between the trade's own cash and the coin balance at any time. Only the two together show the funding.
- Unrealized profit is not enough where closed profit waits in the trade (RISEx, Nado).
- The exchange's price of a forced close can be missing or far out of reach in a cross account. That means "not near", not "safe".
- Portfolio margin and unified accounts count the same money in two places ([Hyperliquid](hyperliquid.md#how-the-value-is-counted)).
- Aster leaves out fields that have no value, `markPrice` among them. Its limits for each market are public: `bapi/futures/v1/friendly/future/common/brackets`.
- Lighter's list of pools starts just below the number that is asked. The answer has to be checked for the pool that was meant.
- Nado refuses questions that do not accept compressed answers.
- Boros' amounts have 18 decimals whatever the coin.
- Shares of an account that trades (Arcus pTokens, pool shares) are worth their part of that account and not $1.
- HLP's money lies in several smaller vaults of the exchange. Who adds them to HLP counts it twice.
- A vault's own address is no wallet. Its money belongs to the depositors.
- The records of Rysk's Accumulator count a deposit in USDC and a withdrawal in shares, under similar names.
- Tokens of a pool can lie in the pool's own contract: 32% of gUSDC and 16% of OLP did, and 56% of ALP. They are locked or staked deposits, and at Ostium also withdrawals that wait. A look at the wallet alone misses them.

### Not tested yet

- Aster, Veranta and Polymarket have nothing to compare with.
- The largest holder of ALP found has $97, and nobody was found with a waiting deposit or withdrawal at Ostium. Those rules follow the contract's code.
- Profit over time was checked on Lighter and Arcus, and earlier on Hyperliquid.
- Margin in coins that count for less than their price (haircuts) is in the formula, but no test wallet has a large amount.
- Shares of Aster's vaults, staked ASTER, AVNT, GAINS and PENDLE were read about but not measured on a wallet. Nobody has a share worth measuring in Rysk Premium today.
- Accumulator has not yet ended a round below its price, so the case "paid out in HYPE" is known only from the contract's own preview.
- That missing staked HYPE are payments for faster orders is a conclusion. Hyperliquid's documentation says where the payments come from, but no list for a wallet names them.

## What was looked at and not taken over

| Practice of banks and funds | Why it is not here |
| --- | --- |
| Value at Risk as the main figure | It says which loss is rarely exceeded and nothing about how bad the rare day is. The average of the bad days does. Banks changed for the same reason |
| Sharpe ratio | Assumes many ordinary days. A vault or a sold option has small gains and rare large losses, and looks best just before one. The largest fall is easier to read and harder to flatter |
| Deductions from the value for size, model or doubt | Banks take them off for their capital rules. Here they would make net value a matter of opinion, so they stand beside it |
| A price for the chance that the exchange fails | There is no market that prices it. The existing limit for one exchange and the record of past losses say more |
| Hedge accounting | It moves a hedge's result to another month. DeFiMon shows both sides on the day they happen, and adds them up in a line |
| Sensitivities to volatility and time, for everybody | Useful for a book of options. They come with Expert words, the money loss at falling prices comes first |

## Changes to the Manifest

Approved with this page: [rules 58 to 86](../accounting/defimon-manifest.md#the-rules), the block Trade with margin, five lines of the statement (Funding received, Funding paid, Closed trades, Trading fees, Open trades), and the risk of rising prices.

## Sources

- Size of the exchanges: [perps](https://defillama.com/perps), [open interest](https://defillama.com/open-interest) and [hacks](https://defillama.com/hacks) at DefiLlama
- Accounting: [IFRS 9](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-9-financial-instruments/), [IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/). Paragraph 25 was read
  in a [copy](https://www.scribd.com/doc/265785911/IFRS-13-Fair-Value-Measurement) and an [ACCA article](https://www.accaglobal.com/an/en/student/exam-support-resources/professional-exams-study-resources/strategic-business-reporting/technical-articles/ifrs-13.html), and IFRS 9 in secondary sources
- Exchanges: [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint), [Lighter](https://docs.lighter.xyz/trading/pnl-and-total-account-value), [Aster](https://docs.asterdexcorp.com/),
  [Arcus](https://docs.arcus.xyz/), [GMX](https://docs.gmx.io/docs/api/contracts/reader), [Polymarket Perps](https://docs.polymarket.com/perps/concepts)
- Vaults, pools and staking: Hyperliquid ([vaults](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/vaults), [staking](https://hyperliquid.gitbook.io/hyperliquid-docs/hypercore/staking), [payments for faster orders](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/priority-fees)),
  Lighter ([pools](https://docs.lighter.xyz/trading/public-pools), [LIT](https://docs.lighter.xyz/about-lighter/lit-utility)), Aster ([staking](https://docs.asterdexcorp.com/aster-chain/staking), [vaults](https://docs.asterdexcorp.com/aster-open-standards/aos3-asset-management-vault/how-vaults-work), [ALP](https://docs.asterdexcorp.com/earn/overview/aster-alp)),
  [Arcus pTokens](https://docs.arcus.xyz/concepts/ptokens), [Nado NLP](https://docs.nado.xyz/core/nlp), GMX ([pools](https://docs.gmx.io/docs/providing-liquidity), [staking](https://docs.gmx.io/docs/tokenomics/rewards)), [Gains](https://docs.gains.trade/liquidity-farming-pools/gtoken-vaults),
  Veranta ([avUSDC](https://docs.veranta.xyz/liquidity-providers/veranta-lp-vault-avusdc), [staking](https://docs.veranta.xyz/avnt-token/staking-security-module)), [Ostium](https://docs.ostium.com/vault/reference/olp-token), [Boros](https://docs.pendle.finance/boros-dev/Mechanics/AMM), [sPENDLE](https://docs.pendle.finance/pendle-v2/ProtocolMechanics/Mechanisms/sPENDLE)
- Practice of banks: [Basel rules for trading books](https://www.bis.org/basel_framework/chapter/MAR/33.htm) (average of the worst 2.5%, a period of stress), [profit explained by risk](https://www.eba.europa.eu/sites/default/files/document_library//EBA-RTS-2020-02%20Final%20draft%20RTS%20on%20Backtesting%20and%20PLA%20requirements.pdf) (EBA),
  [cost of closing](https://www.legislation.gov.uk/eur/2016/101/article/10) and [positions too large for their market](https://www.legislation.gov.uk/eur/2016/101/article/14) (EU 2016/101)
- Practice of funds: [GIPS standards 2020](https://www.gipsstandards.org/wp-content/uploads/2021/03/2020_gips_standards_firms.pdf) and their [guidance for derivatives on top of a portfolio](https://www.gipsstandards.org/wp-content/uploads/2022/01/gs_overlay_2022.pdf), [exposure of funds that borrow](https://www.legislation.gov.uk/eur/2013/231/article/8) (EU 231/2013),
  [limits for European funds](https://www.esma.europa.eu/sites/default/files/library/2015/11/10_788.pdf) (CESR/10-788), [money for margin calls](https://www.fsb.org/2024/12/liquidity-preparedness-for-margin-and-collateral-calls-final-report/) (Financial Stability Board), [records of futures managers](https://www.ecfr.gov/current/title-17/chapter-I/part-4/subpart-D/section-4.35) (17 CFR 4.35)
- Prices and funding: Hyperliquid's daily candles (1,001 days, and 365 days for the bad day) and hourly funding (240 days), to 24 and 25 December 2026
