# The DeFiMon Manifest: one standard for reading DeFi transactions

The Manifest is the accounting standard behind DeFiMon's History. It says what every transaction means for a wallet's
money: did it earn, did it cost, or did it only move something. Any protocol is described with the same ten building
blocks, and each block has one fixed way to count earnings and losses. A new protocol therefore needs a description,
not new accounting.

**Status.** Step by step, one pull request each:

| Step | What | State |
|---|---|---|
| 1 | Balances counted on chain, interest measured from the balance | built |
| 2 | This page, a description file for every protocol, the same tests for each | built |
| 3 | Every transaction, position and month on the statement's lines, with evidence labels | built |
| 4 | Money in and out: known contracts recognised, orders in transit, monthly questions about who is behind an address | built ([questions](../history/address-questions.md)) |
| 5 | The statement on the History page, with the three checks, the return and every position | built |
| 6 | Checks on every rebuild, finished months that may not change in silence, a made-up wallet worked out on paper | built |
| 7 | Possible losses: what each position can lose, exits, limits and alerts, three risk facts per protocol | built |
| 8 | The loss log, and a check of a step before it is taken | built |
| 9 | Simple view: one page in everyday words | built |
| 10 | Loan rates that move: the rate after a loan, and every loan tested with its own pool | built |
| 11 | Liquidity pools of every exchange: one way to value them, profit against holding, a tested exit for pools with a hook | built ([specification](../amms/amm-pool-specification.md), [how it is read](../amms/liquidity-pools.md)) |
| 12 | Places to lend: nothing is suggested where the deposit could be lost to bad loans | built |
| 13 | Products with a loan inside, starting with Yieldbasis: rules 54 to 57 | built on 24 December 2026: net value, the last 30 days, possible losses, warnings and History ([specification](../amms/yieldbasis-specification.md#building-it)) |
| 14 | Trades with margin on any exchange (perps, rate swaps, options), and the vaults, pools and staking of these exchanges: rules 58 to 86, one more block and five lines of the statement | net value, risk, warnings and the lines in History, the explained profit, the two returns and the monthly check of our own warnings built on 25 December 2026 ([specification](../derivatives/derivatives-specification.md#building-it)) |
| 15 | One method for every lender: what a deposit or a loan is worth, earns and can lose, and which lenders come next: rules 87 to 101 | **in work:** the owner chose on 25 December 2026 to fix two faults first. Both are built: rules 88 to 90, 93 and 94, and rule 67 for loans. The owner approved all others on 26 December 2026 and they follow one by one: rules 91, 92, 95 to 99 and 101 are built ([specification](../lending/lending-specification.md)) |

## The ten blocks

| Block | Id | What it is | Where value is earned | Where value is lost |
|---|---|---|---|---|
| Cash | `cash` | Coins in the wallet | Nothing | Price |
| Deposit | `deposit` | A claim that grows | Interest, or a growing redemption rate | Bad debt, exit fee |
| Debt | `debt` | Something you owe | Nothing | Loan interest, liquidation |
| Fixed claim | `fixed-claim` | Pays a set amount on a set date | The locked-in yield, day by day | Selling early at a worse rate |
| Bought yield | `bought-yield` | A right that expires | Yield and rewards collected | Its purchase price, used up by the expiry |
| Pool share | `pool-share` | Part of a trading pool | A result better than holding the same coins | A result worse than holding them |
| Option | `option` | A promise to buy or sell | The premium received | Settlement against you |
| Trade with margin | `margin-trade` | A bet on a price or a rate, with money put down behind it: a perp or a rate swap | A price that moves your way, funding received | A price that moves against you, funding, fees, a forced close |
| Reward | `reward` | A claimable incentive | Its value when it becomes claimable | Its price after that |
| In transit | `in-transit` | On a bridge or in an exit queue | Yield, if it still grows | The bridge's or queue's cost |

Only the result of a Trade with margin and the money behind it are yours, never its size. Vaults and pools of an exchange stay in the block Pool share, and staking in the block Deposit with the label Locked.

Two labels can sit on any block. **Locked** means you cannot leave before a date or without a cost. **Shared** means the
amount can change because of what other people do.

A loop (deposit a coin, borrow against it, buy more of the coin) is a Deposit and a Debt read as one position.

### Everyday transactions

What common transactions do to net value, with invented amounts:

| Transaction | Effect on net value | Line |
|---|---|---|
| Borrow $10,000 USDC | $0 | None. Cash and debt both rise |
| Deposit it into a savings coin | $0, then grows daily | Savings-coin yield |
| Buy $1,000 of YT with 100 days left | $0, then −$10 a day | Cost of bought yield |
| Claim $400 from that YT | +$400 | Reward or yield |
| Buy a PT at 0.97 that pays 1.00 in 6 months | $0, then +0.03 over 6 months | Fixed yield |
| Bridge $10,000, receive $9,998 | −$2 | Bridge cost |
| Sell BTC bought at $90,000 for $95,000 | $0 at that moment | Moves $5,000 from unrealized to realized |
| Send $1,000 to a card or a person | −$1,000 | External capital |
| Lock a deposit in a farm for a year | $0 | None. The same deposit, now marked Locked |
| A Synthetix debt grows by $50 without borrowing | −$50 | Shared-debt change |
| A bot trades around a swap and $100 less arrives | −$100 | Lost to MEV attacks, in the realized result |
| Put $10,000 into a perp exchange and open a trade of $50,000 *(step 14)* | Only the trading fee | None for the money and none for the size |
| Receive $20 of funding on that trade *(step 14)* | +$20 | Funding received |
| Someone else pays the gas | $0 | None. Only gas the wallet paid is a cost, also for a failed transaction |
| A token sale sends back money it didn't use | $0 | None. Your own money comes back |
| A helper contract moves a loan from one market to another | Only its cost | The old loan closes and a new one opens. Collateral that only moved makes no profit |
| Borrow more from a pool where you already owe | $0, then more interest every day on the whole loan | Loan interest |
| Other people fill up the pool behind a loan | More interest every day, although you did nothing | Loan interest |

## The statement

| Line | What is in it |
|---|---|
| Operating income | Deposit interest, savings-coin yield, fixed yield, pool result, rewards, option premiums, funding received |
| Operating expenses | Loan interest, cost of bought yield, funding paid, gas, bridge costs |
| **Net operating income** | Income minus expenses |
| Realized result | Gains and losses on coins that were sold, swap cost, MEV attacks, money sent to a copied address, liquidations, option settlement, closed trades, trading fees |
| **Net income** | Net operating income plus the realized result |
| Other result on trading exchanges | What vaults, pools, stakes, loans and coins on a trading exchange made or lost, and the trades of a month that the exchange's records do not split. One figure, in neither Net income nor the unrealized change |
| Unrealized change | Price moves of coins still held, and of open trades |
| **Total P&L** | Net income plus the other result on trading exchanges plus the unrealized change |
| External capital | Money that came from people and exchanges, or went to them, once the owner has said what it was: new money, living expenses, moved between own accounts, money in, money out, invested where DeFiMon can't look, investments paid back. Never income, never a cost |
| Moved where DeFiMon can't look | Sent to a contract nobody has described or to a network DeFiMon does not read, less what came back. Not spent and not earned |
| Not classified | Payments nobody has explained yet (came in, went out), and balances the known transactions do not explain. Always shown |

**Lines for trades with margin (step 14).** They come in where [an exchange's records](../derivatives/trading-exchanges.md#in-history) can split the result. Elsewhere it stays in "Other result on trading exchanges".

| Line | Group | What is in it |
|---|---|---|
| Funding received | Operating income | Funding, and what a rate swap pays |
| Funding paid | Operating expenses | Funding, borrow fees of a trade, and what a rate swap costs |
| Closed trades | Realized result | Price result of the part that was closed, by average opening price |
| Trading fees | Realized result | Fees for opening and closing. Nado names none, so there they are inside closed trades |
| Open trades | Unrealized change | Change of the price result of trades still open |

The code is `src/manifest.ts` (the lines and their groups) and `server/tx-history/statement.ts`. The replay books every
amount once, at a position or coin (`book()` in `rebuild.ts`), so the positions add up to the statement. Four rules decide
where a price move ends up:

- **Fixed yield (PT)** grows evenly from the price paid to one accounting asset on the maturity day. Each purchase keeps
  its own rate, and a sale gives up the same part of every purchase. The rest of the PT's price move is a price move.
- **Bought yield (YT)** uses up its purchase price evenly to the same day. What the YT collects is income beside it.
- **Pool result** is what the chain shows at a month start against the same coins simply held: fees and impermanent loss
  together.
- **Sold** takes a coin's price moves out of the price line when the coin is sold, by average cost. BTC for another form
  of BTC, ETH for another form of ETH, and splitting a coin into PT and YT or joining them are not sales: the gain moves
  on with the new coin.

Net income includes gains on sold coins, in line with how international accounting (IAS 38, cost model) treats an
intangible asset that is sold. The History page shows it everywhere, and says how to get there from the earlier definition
([what the page shows](../history/wallet-history-months.md#what-the-page-shows)). Two figures stand beside the statement and are never added
to it: the result without rewards, because rewards can stop at any time, and the return on the owner's own money.

## The rules

1. **Moving is not earning.** Deposits, withdrawals, borrowing, repaying, bridging and wrapping change net value only by their cost.
2. **Every dollar lands on one line, once.** The lines add up to the change in net value; the remainder is shown as Not classified.
3. **A contract is never "money out".** Money sent to a contract DeFiMon does not know is shown on its own line, with the place and the amount at the day's price (`unseen`), until it is explained. It is not added to net value, because net value must equal Wallet overview.
4. **Interest is measured from the balance:** closing minus opening, minus new borrowing, plus repayments. Posted rates only spread it over the days, or fill a gap and are then marked estimated.
5. **Built-in growth is income, price is not.** Growth of a redemption rate is yield, valued at the new price; any other price move is a price result.
6. **Bought yield is a cost,** charged evenly to its expiry, beside the income it collects.
7. **Rewards are income once,** at their value when they become claimable. Later price moves are price results.
8. **A discount is not yield.** A coin bought below its redemption value is booked at the market price.
9. **Pools are compared with holding** the same coins. This covers fees and impermanent loss together.
10. **Like-for-like swaps are not sales:** one BTC wrapper for another, or splitting a coin into PT and YT.
11. **Every position passes a cash check:** its result equals cash taken out, minus cash put in, plus what is still inside. The `difference` of each position says how far it is off.
12. **Impossible numbers are stopped.** A yield, an interest rate or a rate jump outside the limits in `config/config.json` (`manifest`) is held back and listed.
13. **Unknown is never zero, and $1 is never assumed.**
14. **Every position shows what it could lose,** beside what it earns.
15. **Possible losses stay out of the statement.** Only a loss that has happened is booked.
16. **Risk is added up by who stands behind the coin,** across the coin, its PT, YT, pool shares and loans.
17. **Every chance shows its source, sample and range.** An unknown risk is Unknown, never low.
18. **Nothing exists before it was opened.** If the calculation needs an earlier balance, the amount goes to Not classified.
19. **Coins add up.** For every coin on every network: opening amount, plus received, minus sent, equals the balance. This includes ETH and other native coins, which can arrive without an event log.
20. **The opening balance is counted on chain,** including locked and staked positions.
21. **An account you control is you.** Sub-accounts, position NFTs and a stake on top of a deposit are looked through to the money inside.
22. **Locked money is worth what leaving pays,** with its unlock date. *(Risk assessment shows what leaving pays; net value still counts the issuer's value)*
23. **A shared debt can change by itself,** and that change is a pool result, never interest.
24. **No price means no result.** Such coins stay listed as unpriced and are never income.
25. **Gas belongs to the strategy that needed it,** also for a failed transaction, and only when the wallet paid it.
26. **A swap inside a loan move is still a swap.** Its cost against the market price goes to swap cost. Money lost to a bot trading right before and after it is shown as "Lost to MEV attacks". History lists what single transactions cost, cause by cause (see [the loss log](#the-loss-log)).
27. **One claim is counted once, in its own units.** A receipt coin and the deposit behind it are the same money.
28. **Three prices are never mixed:** what the issuer says a coin is worth, what a sale pays today, and what the lender uses. *(Risk assessment shows the first two; whose price the lender uses is told per protocol, `loanPrice`)*
29. **Every entry has two sides.** An entry that does not balance goes to Not classified.
30. **Gaps that cancel are still gaps.** Unexplained money in and unexplained money out are kept apart, month by month (`unclassifiedIn`, `unclassifiedOut`).
31. **Every report says what it covers:** wallet, networks, period in UTC, what was left out, and the version of the rules.
32. **Three answers need three checks.** What I have, what I earned and what I could lose are each marked Checked, Partly checked or Not available. A correct balance today does not prove the earnings. The third is on Risk assessment, for today; History looks back.
33. **An exit is tested, not assumed.** Every coin shows how much of the wallet's real amount could be out now and within 7 days.
34. **A finished month does not change in silence.** If a later rebuild finds other figures under the same rules, the report says which figure changed, from what, to what, and since when.
35. **A loan is priced after you take it.** A suggested or planned loan shows the rate it leads to, from the pool's own curve ([interest rate models](../lending/interest-rate-models.md)). If it can't be worked out it is Unknown, never today's rate.
36. **More borrowing reprices the whole loan.** The new rate applies to everything the wallet owes in that pool. Cost of an extra loan = yearly interest after it, minus yearly interest before it. Repaying a part lowers the rate on the rest in the same way.
37. **Each loan is tested with its own pool:** its curve, its limits and its speed. One number for every loan is wrong, because some rates have a ceiling and others keep climbing while the pool is full.
38. **A full pool is one event with two losers.** Borrowers pay more and lenders can't leave. Both are shown, for loans and for deposits.
39. **One moment's rate is not a forecast.** Today's rate stands beside its average over the last 30 days.
40. **A pool position is worth the coins its owner would take out now,** plus fees and rewards that wait. Never the exchange's own figure, a virtual price or $1 a share.
41. **Wrappers are opened.** A share staked in a farm, a gauge, Convex or Stake DAO is the same share. It is followed to the coins behind it and counted once.
42. **Profit is two readings of the pool,** now and 30 days ago, both at today's prices, against keeping the same coins. A price that moved is not a profit of the pool.
43. **Trading fees and impermanent loss are parts of one result.** The result stands first and the parts under it. Fees alone are never called the profit. A loan or collateral counted in pool shares (Fluid) shows this result on a line of its own. It is never added to today's rates, because the coins in a share change with every trade.
44. **What a coin earns by itself is not a trading fee.** A savings coin or staked ETH grows in a wallet too, so its growth has its own line.
45. **A staked position shows what it really receives.** Some farms take the trading fees and pay their own coin instead, others pay both.
46. **A pool with a hook is trusted after a test withdrawal.** What arrives wins over the formula. If the hook refuses, the position is Locked: its value still counts, with the label beside it.
47. **A missing old reading is Not known.** A younger pool is read over 7 days or 1 day, and the number of days is always shown.
48. **An extreme rate is a warning, not an offer.** It appears where a market stays full because loans are not paid back. The interest is then only a number on paper. Above the limit, a place to lend is never suggested.
49. **Nobody lends where nobody can leave.** In a full market a new deposit pays out the earlier lenders, and the new lender keeps the bad loans. It is not suggested while it is full.
50. **Loans must be covered.** Everything pledged, at the lender's own price, must be worth at least what was lent.
51. **Collateral is worth what a sale brings.** The sale is tested at the size of the loans. If it brings less than the part of the value at which the lender sells (LLTV), lenders lose money, whatever the lender's price source says. A redemption counts only when the coin it pays in can be sold too. **A coin that only its issuer buys back** is no reason to leave a place out when the lender lists the market itself. The place is suggested with a caution, because lenders then have to wait for the issuer (owner's decision, 24 December 2026).
52. **A vault is as good as the markets it lends to.** Its money in markets that fail these rules counts against it.
53. **Not checked means not suggested.** The reason is always shown.

**Products with a loan inside** ([why](#products-with-a-loan-inside-rules-54-to-57), approved by the owner on 24 December 2026):

54. **A loan inside a product stays inside it.** It is taken off what the share is worth. It is not the owner's debt when nobody can ask the owner for more than the share.
55. **A product that takes one coin is compared with keeping that coin,** also when it holds other coins and a loan inside.
56. **A book value is shown beside net value and never counted.** A gain that comes only from the gap between the two is not income.
57. **A gap that can close again is not made into a yearly rate.** It is shown in dollars for the days that were read.

**Trades with margin** ([how they are read](#trades-with-margin-vaults-and-staking-rules-58-to-86), approved by the owner on 25 December 2026, being built. Rules 62, 65 and the bands of 68 are decided by the owner):

58. **The size of a trade is not money you have.** Only the account's equity is net value: margin coins at their price, less loans, plus what closing the trades would pay, plus funding and fees that wait.
59. **An exchange's own figure is opened before it is used.** DeFiMon adds the account up itself and compares. Pool shares, coins beside the margin and isolated margin are counted once.
60. **Funding that waits is counted,** in both directions, also when the exchange leaves it out of its total.
61. **A hidden account is Private, not empty.** The wallet's total is then partial.
62. **Open trades count at the mark price.** The cost of closing them stands beside it.
63. **An account is not worth less than zero** when nobody can ask its owner for more.
64. **A trade's profit is its price result, plus funding, less fees.** For every account it must equal worth now, less worth before, less money put in, plus money taken out.
65. **Funding has its own line and its own yearly rate.** A price result is never made yearly, and neither of them is in Monthly NPL.
66. **A return is measured on your own money,** never on the margin of one trade.
67. **Prices are tested in both directions.** Who sells short loses when prices rise.
68. **The distance to a forced close belongs to the money behind it:** to the whole account when trades share it, to the one trade when they don't. The longs and shorts of an account are also tested as if each one went wrong.
69. **A hedge lowers the price risk, not the danger of a forced close.** The exchange does not see the coin in the wallet.
70. **An option that is sold and fully backed counts at its outcome today, without time value.** Any other option counts at what a sale pays or at the exchange's mark price.

*Vaults, pools and staking* ([how they are read](../derivatives/derivatives-specification.md#vaults-pools-and-staking)):

71. **A vault share counts after the manager's unpaid part of your profit.** You never get the figure before it. There is no part on a loss, and none on the manager's own money.
72. **A share is a part of everything the vault owns.** A total that leaves something out, such as the pool's coins, is not used.
73. **An old share price is not today's price.** Where the content can be read, the value is worked out live. Where it cannot, the date of the price is shown.
74. **Money in a queue counts once:** waiting to go in, waiting to come out, ready to collect.
75. **A vault that trades has a result, not interest.** It is never made yearly and is not in Monthly NPL. Its largest fall stands beside it.
76. **A yearly rate shown by a service is not taken over** before DeFiMon has worked it out itself.
77. **A stake earns coins, and the coin has a price.** Rewards are income at the price of their day, the price move is its own line, and coins taken as a penalty or a payment are a cost.
78. **A locked stake counts in full,** with the label Locked. What leaving early costs stands beside it.
79. **A reward that depends on something that has not happened is not money.** It is shown as a fact.
80. **An option that a vault has sold is an option you have sold.** Possible losses look inside the vault.

*Profit and risk, from the practice of banks and funds:*

81. **Every day's profit has to be explained:** prices, funding, fees, new and closed trades, margin coins, money in and out. The rest is shown, and a large rest marks the account.
82. **Two returns stand side by side:** how good the trading was, whatever was paid in, and what your own money earned. Both after all costs.
83. **An exchange's price is compared with an outside price.** More than 1% apart is said. So is a price that only the exchange itself knows.
84. **A bad day is worked out from the trades you have now:** the average of the worst 2.5% of the last 365 days, with the part of the trades it is known for. DeFiMon counts every month whether the figure held.
85. **Spare money is measured in bad days.** The question is whether there is money for a margin call, and how much more could be sent at once.
86. **A trade that is large for its market is marked,** from 10% of what the market trades in a day, because it cannot be closed at the price shown.

**Lending at every protocol** ([how it is read](#lending-at-every-protocol-rules-87-to-101), **proposed on 25 December 2026; the label says which ones are built or approved**):

87. **What is sold together is one position.** The account that the lender closes as a whole is valued, measured and shown as a whole, also when it lies in several coins, vaults or sub-accounts.
88. **A deposit is worth what its borrowers can pay back.** When a market is full and the coins behind its loans do not cover them, only the covered part is net value. What the coins bring is asked on the exchanges for the whole amount, with the price drop of that sale. A price source is no buyer. The claim on paper stands beside it. In a shared pool the lender's own books name the loss. Whoever can still take everything out has lost nothing yet, so the deposit counts in full and the loss is said beside it. **Built** for Morpho, Lista and Lido Lend, for vaults that lend there, and for the pools of Aave and Compound.
89. **Interest that cannot be paid is not income.** It is in no yearly rate, not in Monthly NPL and not on the statement. **Built** for the same lenders.
90. **A loan can take its collateral, and nothing else.** A debt that is larger than its collateral makes the pair worth zero. Free deposits of the same wallet still count. **Built.**
91. **One coin has one price at one moment,** at every lender. The lender's own price is used only for the distance to a forced sale. **Built.**
92. **The lender's price is compared with the market's.** A price that is more than 1% too high is said, and so is a loan that is healthy at only one of the two. Because a price is no buyer, each loan is also compared with what the exchanges pay for all of its collateral at once. **Built.**
93. **Every loan shows how far it is from a forced sale,** worked out with that lender's own rule and equal to the lender's own figure. When it can't be worked out it is Unknown, never "no forced sale". **Built.**
94. **A forced sale costs what the lender's own rules say:** the part that is closed, times that lender's penalty. **Built.**
95. **Rates are compared in one form and over one period.** Every rate is turned into a simple yearly rate, and all parts of one figure come from the same days. With almost no own money in a position (under 1% of what is supplied) there is no yearly rate, because it would say nothing. **Built.**
96. **Two yearly figures stand side by side:** at today's rates, and what the last 30 days paid. When one rate of the 30 days is not known, the figure is Not known. **Built,** without rewards.
97. **A fixed rate is earned day by day.** A claim or a loan with an end date is worth the amount due, less the interest until that day. The amount due and the date stand beside it. **Built** for Morpho Midnight.
98. **A date can close a loan too.** The days that are left are shown, and warned about like a price that is near: Watch closely from 30 days, High risk under 7 days, Liquidatable after the day. **Built.**
99. **A lender's own rewards count like any other reward,** from the moment they can be claimed. The claim is tried in a simulation. What the lender owes but would not pay out now stands beside net value. **Built.**
100. **A lender is added when the figures agree.** Balances, net value and health of public test wallets must equal the lender's own at the same block.
101. **Interest and past prices can make a risk label stricter, never milder.** A loan is High risk also when interest alone closes it within 7 days, or when the prices of at least 1 in 10 past weeks would have closed it. It is Watch closely within 30 days, or from 1 in 100 weeks. The label says why. Each kind of loan has health factor limits measured for it, on the same scale of 1 in 10 and 1 in 100 past weeks ([Risk levels](../risk/risk-levels.md)). Loans within the dollar, ETH or BTC have the closest limits and are judged by interest only, because their danger is a break of the coin (rule 27). The exception is a dollar coin that has not stayed with the dollar in the past: it counts with its own prices. Loans within another coin, such as staked BNB, HYPE or SOL against the coin itself, get close limits too, but only when past prices of all their coins are known, and these prices can still raise the label, because some staked forms swing further from their coin. **Built.**

Every line carries an evidence label: **Measured** (read on chain), **Calculated** (from rates and
time), **Estimated** (from a price source or a model) or **Unknown**.

### How a loan rate is tested (rules 36 to 38)

`src/loan-rate.ts` (`fullPool`), `src/losses.ts` (`loanRoom`, `poolLoans`); `server/position-pools.ts` reads the pool behind each loan and
deposit in the same block as the wallet check. Settings: `losses` in `config/config.json`.

| Test | How |
|---|---|
| A bad month | `badMonthRatePoints` (5) points higher for 30 days, but never more than the pool can charge: the average of the worst 2.5% of 1,203 pool-months in 156 pools of Morpho, Aave, Compound, Spark, Fluid and Euler, measured on 23 December 2026 against the 30 days before each. The likely range is 3 to 6 points, the worst month was 17 |
| A full pool | The pool fills up today and stays full for `fullPoolDays` (7) days. The rate is the curve's at 100% use. Moving curves keep climbing by `e^(speed · t)` up to their highest rate; Morpho's doubles in about 5 days |
| Time to react | Days until interest alone leads to a forced sale while the pool stays full. The owner's limit is 7 days (`limits.daysToReact`): of 726 full spells in 102 Morpho pools 99% ended within 4 days, half of them within 2 hours, and the longest lasted 12 days |

The sample holds pools that are large today. In Morpho pools behind coins that broke, everything stays lent out at the highest rate of
800% a year; there the danger is the coin, not the rate.

**Cost of borrowing more** = `rate(after) × (old debt + new loan) − rate(before) × old debt`. Two limits of the owner belong to it: a new loan
does not take its pool past the point where the rate starts to climb steeply (the target of a moving curve, or the corner where the line bends
up the most), and the wallet holds at most 35% of one pool's loans (`limits.onePoolLoansPercent`). Suggestions, "Try a step" and the plugins
name a limit that a loan would cross, and such a market is never called the best.

**Taking a deposit out** of a lending pool is limited by the pool's free coins. The same holds for collateral on Aave, Spark and Fluid, which
others may borrow. Morpho, Compound and Lido Lend do not lend collateral out.

**The 30-day average** (rule 39, `server/month-rates.ts`) comes from the market itself: every lender keeps a counter that a debt grows with, and
`ln(counter now / counter 30 days ago) ÷ years` is the average, whatever the rate did in between. It needs one reading of an old block, kept for an
hour per market. It is not known for a market that had no loan 30 days ago, and for networks whose node keeps no old blocks. Suggested
markets show it too, for what they charge or what they paid, read together in one request for each network.

### How a liquidity pool is read (rules 40 to 47)

`src/pools.ts` (the calculation), `server/liquidity/` (the readings). The formulas for every kind of pool, the traps and what was measured are in
[liquidity pools](../amms/liquidity-pools.md).

- **Net value** = units held × coins behind one unit × today's price + fees that wait + rewards that wait.
- **Result against holding** = Σ (coins now − coins 30 days ago × the coin's own growth) × today's price + fees paid beside the pool.
- **Trading fees** = growth of the pool's own fee counter. **Impermanent loss** = result − fees.
- **A year** = (result + rewards) ÷ average worth × 365 ÷ days. It describes the past at the present size of the position. It is not in the
  wallet's APR or NPL.

Two readings of all pools of a network take a few requests and about a second. No logs and no old prices are needed.

### Is a place to lend safe enough to suggest (rules 48 to 53)

`src/lending-quality.ts` (the rules), `server/lending-check.ts` (the readings). Settings: `lending` in `config/config.json`.

**How a deposit is lost.** A coin loses its value, but the lender's price source still names an old price, or the coin can't be sold. Borrowers keep the
money, and nobody can sell their collateral for what they owe. All lenders want to leave, so the market stays full and its rate climbs: on Morpho
it doubles about every 5 days, up to 800% a year. A new deposit is taken out by the earlier lenders within minutes.

| Test | Left out when | Limit |
|---|---|---|
| Rate | It lends at more than this a year | 1200% (120% until the owner raised it on 24 December 2026) |
| Free coins | Less than this part of the money can be taken out: the market is full | 0.1% |
| | All lenders together can take out less than this | $1,000 |
| Size | Less than this is lent there | $10,000 |
| Price source | The lender's price for the collateral is zero or does not answer | |
| Cover | The loans are larger than everything pledged, by more than this | 1% |
| Sale | A real quote for the collateral brings less than the lender's limit (LLTV). The amount equals the market's loans, but is at most this. Markets on the lender's own list get a caution instead | $100,000 |
| Vault | More than this part of it is in markets that fail the rate, price or cover test | 1% |
| | A market with more of the vault than this gets the sale test too | 25% |

- **Where:** Recommendations, for deposits. Market discovery and the plugins use the tests that need no sale quote. A loan is only left out when its collateral would
  earn an extreme rate, because the borrower is not the one who loses.
- **What is seen:** the coin behind the loans, the coins that can be withdrawn now, and a closed list of the places left out with the reason for each.
- **Cover** is an upper bound: Morpho keeps the collateral of all its markets in one contract, so the test takes all of that coin. When even that is too little,
  the loss is certain. When it is enough, one market can still have a gap, which the rate and the sale show.
- **The sale** is the exit check of [Can you get out today?](#can-you-get-out-today), with the same quotes. The highest rates are tested first, until 12 places
  passed for one lender on one network. Answers are kept for 30 minutes.
- **Order:** Morpho places are read from the largest to the smallest. Those with less than $1,000 are neither read nor listed.

**Measured on 24 December 2026** on the 408 Morpho markets with $100,000 or more in them:

| Rate | Markets | Full | On Morpho's own list |
|---|---|---|---|
| Under 30% | 335 | 5 | 299 |
| 30% to 100% | 0 | 0 | 0 |
| Over 100% | 73 | 72 | 0 |

The full 72 claim to hold $210 billion, which is interest added to loans that nobody pays back.
The other one, against LBTC, is sound and was almost full for a short time. Such a market is left out until its rate is below the limit again.
One example is a USDS market at 800%: loans of $1,415 against 128,750 BOBO, worth less than one cent.

**The limits are the owner's choice of 24 December 2026.** The rate of 120% alone lets in little, because the places with extreme rates are full: of the 612 Morpho
markets with $10,000 or more, none between 50% and 120% passes the test for free coins. The smaller sizes let in 183 more markets, 117 of them on Morpho's own list.
The others still need a real sale of their collateral.

**What the rate means for the user's own money.** A deposit makes a pool emptier and so lowers its rate, in a small market most. Each suggestion therefore shows the rate
*with the whole deposit in it*, the rate before it, and the average of the last 30 days, because a high rate is often a short spike. The order and the best place follow the
rate with the deposit. A place that pays more than now only before the deposit is folded away. A rate that can't be worked out is "Not known", and such a place is never the best.
The method: [The rate after a deposit](../lending/interest-rate-models.md#the-rate-after-a-deposit).

The sale test was tried on 265 healthy-looking markets: 189 passed, 28 brought too little, 22 had no buyer and 26 got no answer. Most of those that failed lend
against shares of funds and credit, such as mGLO, mF-ONE or wFalconX. No exchange buys them, but their issuers pay approved clients back.

**Coins that only the issuer buys back** (owner's decision, 24 December 2026) are not left out. No contract shows for every coin that its issuer buys it back,
so the sign is the lender's own list: Morpho puts a market there after it has checked the collateral and the price source. None of the 72 full markets above is
on it. The sale is still tested, and when it fails the suggestion says that lenders have to wait for the issuer. A redemption with a waiting time that the coin's
contract shows counts for every market, with the number of days. A market on no such list still needs a real sale or such a redemption.

**Not tested yet:** in the search for new places to lend, the coins behind Euler vaults (a deposit that a wallet has there is tested), who can create more of a coin or change the
lender's price source, one borrower who owes most of a market, coins with a price that a single small pool sets, and how many days a market has been full.

### Products with a loan inside (rules 54 to 57)

Yieldbasis takes one coin, borrows crvUSD for all owners together and trades with both. The [specification](../amms/yieldbasis-specification.md) has the formulas,
the measurements and the test wallets.

- **Net value** = coins the share takes out × price − its part of the loan × price of crvUSD + rewards that wait. It is rule 40 with a coin amount that can be negative.
- **Result against keeping the coin** = (worth in that coin now − worth in that coin 30 days ago) × today's price. Its two parts are the growth of the
  book value and the change of the gap between book value and net value. The gap takes the place of impermanent loss.
- **Why a book value is not enough:** on 24 December 2026 a share of the cbBTC market stood in the books at 1.0186 cbBTC, and its coins less its loan were worth 0.7560.
- **History:** a deposit during such a gap can look like a gain at once in the books. Only the change of net value, counted in the coin, is the pool result.
- **Possible loss:** the whole share, without a liquidation price of its own. It is worked out on the pool's own curve, because the pool buys more of the coin while the price falls and the
  loan stays. A share can lose more than the coin: 53% for cbBTC in a sudden fall of 20%.
- **Compared with Uniswap v2** the specification shows eight market scenarios and five real periods. Whether the pool's middle price is near the market decides more than the coin does.

### Trades with margin, vaults and staking (rules 58 to 86)

**Approved on 25 December 2026 and built in seven steps.** [This table](../derivatives/derivatives-specification.md#building-it) says which are live. The [specification](../derivatives/derivatives-specification.md) has the formulas, what each exchange's figure holds, the measurements and 47 test wallets.

- **Net value** `E` = margin coins × price − loans + Σ (size × mark price + the trade's own cash) + funding and fees that wait. On four exchanges it gave the exchange's own total in 17 of 17 accounts.
- **Why a shortcut is not enough:** cash plus unrealized profit gives $1.12M for a RISEx account worth $1.95M, because profit of closed trades waits in a third place.
- **Profit** = price + funding − borrow fees − trading fees, and it is checked against the account's worth and transfers.
- **Distance to a forced close** `x = (M − E) ÷ (N − M)`, with the maintenance margin `M` and longs less shorts `N`. Plus: when prices rise. Minus: when they fall. The bands are those of the health factor: 9.1% and 23.1%.
- **Possible loss** = the price move on every trade, up and down, with the maintenance margin on top after a forced close, and never more than the money behind the trade or the account.
- **An exchange can close winning trades too,** when the losers cannot pay. A hedge can disappear on the day it is needed.
- **A vault share** = part of the vault's worth − manager's part × (value − what was paid, when that is a profit) + money in a queue. For one test wallet on Hyperliquid this is $62,669 instead of the $67,511 shown there.
- **One share of Rysk Accumulator** = (free + locked USDC) ÷ all shares while HYPE is at or above the agreed price, otherwise locked USDC ÷ that price as HYPE, and the free USDC.
- **Bad day** = Σ (size × each day's real price move), over the last 365 days, average of the worst 2.5%. **Spare money** = `E − M`.
- **Explained profit:** on nine test accounts without a new trade, prices and funding explained the change of 13 hours to the cent for seven. The others left $1.52, and funding that had not been asked for.

### Lending at every protocol (rules 87 to 101)

**Proposed on 25 December 2026 and approved by the owner on 25 and 26 December.** Which rules are built is said beside each of them. The [specification](../lending/lending-specification.md) has the formulas, the comparison with the lenders that DeFiMon reads today, the lenders worth adding and the test wallets.

- **Nine families of lenders** differ in three things only: what one account is, what starts a forced sale, and how a rate is given. Everything after that is the same.
- **Covered part of a deposit** = (free coins + for each loan the smaller of the loan and what a sale of its collateral brings, less the cost of the forced sale) ÷ all deposits. The price of a small sale decides which loans are covered. The collateral of all others is asked as one sale, with its price drop. On 26 December 2026 four Morpho markets owed $1.48 billion, and a sale of all that is behind it brought $0.2M. A price list said $19M. It is tested when the market is full, when the lender's price source is silent, or when its price is far above the market's. When it can't be worked out, the value is Unknown. A vault that still names lost money in its total counts without it.
- **Simple yearly rate** of a rate with compounding `y` = ((1 + y)^(30 ÷ 365) − 1) × 365 ÷ 30. A counter that grows: (now ÷ before − 1) × 365 ÷ days.
- **Distance to a forced sale** = 1 − 1 ÷ health factor when the collateral falls, and health factor − 1 when the borrowed coin rises.
- **Claim or loan with an end date** = amount due ÷ (1 + rate × days left ÷ 365), at the rate that others pay now for that amount and day, or else at the locked rate, marked Estimated. The health factor counts the whole amount due.
- **What stays:** the bands of the health factor, the formulas of Monthly NPL and APR, and Merkl rewards inside the rates.

### Why loan interest changed

History sets the loan interest of a month against the month before (`src/interest-change.ts`). For every loan, with the average debt `D`, the
yearly rate `r` and the length of the month `t` (0 = the month before, 1 = this month):

| Part | Formula |
|---|---|
| Larger or smaller loans | `(D1 − D0) × r0 × t1`. A new loan has no earlier rate, so it counts in full here, at its own |
| Rate moved by your own borrowing | `own × D1 × t1`, see below |
| Rate moved by others and time | `(r1 − r0 − own) × D1 × t1` |
| Number of days and the rest | `D0 × r0 × (t1 − t0)`, plus loans under $1,000 and rounding |

The parts always add up to the change of the line "Loan interest". `own` is read by the rebuild (`server/tx-history/own-borrowing.ts`): the pool's
rate rule, as it was at the start and at the end of the month, gives the rate with this month's loan and with the loan of the month before. The
difference is the wallet's own doing, averaged over the two moments. It is an estimate, because a month has many moments. Where the pool can't be
read, or could no longer have lent the earlier loan because its lenders have left, the part is "Not known" and stands under others, never zero.

### How the figures stay right

`src/manifest-checks.ts` holds what must be true in every report. The rebuild, the History page and the tests use the same checks:

| Check | Most it may be off | When it fails |
|---|---|---|
| Each month's lines lead from its first value to its last | $1 (rounding) | The new report is not saved; the last good one stays |
| Each month starts where the one before ended | $1 | The same |
| The end is Wallet overview's net value | $1 | The same |
| The positions add up to the wallet | `manifest.positionGapUsd` ($20) | "What you earned" is Partly checked |
| Money in, result and value of each position agree | `manifest.positionGapUsd` | The position is marked in the list |
| The loss log adds up to the statement, cause by cause | $1 | `check:history` reports it |
| What stays unexplained, in plus out | `manifest.unexplained`: $100 or 0.1% of net value, whichever is larger | "What you earned" is Partly checked |
| A finished month has the figures it was first saved with | The same $100 or 0.1% | "What you earned" says what changed |

- **Finished months.** The report carries `finishedMonths`, each month's main figures as first saved, from one rebuild to the
  next. The comparison is always with the first figures, so small changes cannot add up unseen. `changedMonths` lists the
  differences. Raise `RULES_VERSION` in `src/manifest.ts` when a change is meant to alter finished months: their figures then
  start afresh.
- **Private wallets as a test.** Keep a wallet's rebuilt report outside the repository, and compare after every change of the
  engine: `npm run check:history -- <new months.json> <earlier months.json>`. It prints amounts, so it is for your own
  computer only.
- **A made-up wallet.** `tests/manifest-golden.test.ts` plays a wallet forward with figures that can be worked out on paper (a
  loan, a deposit, a savings coin, a PT, a bridge, a sale, payments, money sent out of view), rebuilds it backward and
  compares every line.

### Try a step before you take it

`src/planned-step.ts` tests a planned step twice with the same fall in prices: as if you take it, and as if you don't. It runs in
the browser on the last wallet check. Nothing is sent or saved.

- **On a loan:** borrow more, borrow and add it as collateral (a loop), repay, add collateral, take collateral out. The page
  compares the health factor and its label, the fall that starts a forced sale, the loss after the fall, what must then be
  repaid, the loan's rate, interest a year, and the days until a forced sale if its pool fills up and stays full.
- **Interest** follows the rate the step leads to, on everything the wallet owes in that pool, other loans in it included. The
  answer says what the step costs in a year, and names the limits for one pool that it would cross.
- **To repay** = debt − collateral after the fall × the lender's limit ÷ the wanted health factor. The wanted one is where the
  "Lower risk" label starts (`riskLevels` in `config/config.json`).
- The collateral falls and the debt keeps its price; the loan is closed in full, as in *What could you lose?*. A step the lender
  would refuse is called that. Loans without a readable health factor are not offered.
- **A swap** can lose its amount times the slippage limit. **A bridge** puts the whole amount at risk; above
  `oneBridgeTransferPercent` of net value the page says in how many parts to send it.

### When a limit is crossed

Alerts has one switch for the whole wallet: **Tell me when a limit is crossed or a position weakens** (`limitAlerts` in the
saved wallet, `POST /api/wallet-history/<wallet>/limit-alerts`). It needs the daily History rebuild.

- After each rebuild `scripts/limit-check.ts` tests the ways out and `src/limits.ts` lists what is over a limit: an issuer or
  protocol above `oneIssuerPercent`, a bad month above `badMonthPercent`, coins that can't be out within 7 days above
  `slowExitPercent`, and positions that are Weakened or Impaired (closed withdrawals, a price under the value DeFiMon counts,
  fewer than `daysToReact` days to a forced sale if a loan's pool fills up and stays full, a lending pool that could pay out less
  than half of a deposit), and more than `onePoolLoansPercent` of one pool's loans. What could not be read is never reported.
- `server/limit-alerts.ts` remembers what was told in `limit-alerts.json` on Google Drive. **One message per crossing:** a limit
  crossed again within 7 days is the same crossing. Turning the switch off and on starts afresh.
- The alert monitor sends the message to Telegram and checks the switch again right before it does.
- One transfer over `oneBridgeTransferPercent` and swaps over `peggedSlippagePercent` are over when they are seen, so they stand
  in the loss log instead.

### The loss log

`server/tx-history/loss-log.ts` writes the report's `losses`: what single transactions cost. Price moves are not in it.

- **Six causes:** Lost to MEV attacks, Swap cost, Liquidation, Option settlements, Bridge cost and Gas. For each month and cause it
  holds how many transactions lost money, what was lost and what was gained. Lost plus gained is that line of the statement.
- **The largest losses,** up to ten a month from $1, each with its transaction.
- **Attacks** (`attacks.ts`). For a swap on Ethereum, BNB Chain or Avalanche the block's trades in the same pools are read
  (Uniswap v2, v3 and v4 and their copies, Curve, Fluid, Balancer). One contract that trades the same way within six places
  before the swap, and the other way within six after it, is an attack. The loss is the difference between the price it left for
  the swap and the price once it had traded back. The log says how many swaps could be checked.
- **Allowed slippage.** Two coins with the same peg need no more than `losses.limits.peggedSlippagePercent` (0.001%).
  The limit is read from the numbers sent with the transaction, whatever the router: the least the swap accepts, or the most it
  pays. Swaps whose limit can't be found are left out of the count, and so are attacked ones, which ended at their limit.
- **Bridges:** the largest amount on the way at once, against `oneBridgeTransferPercent` of net value.
- **An option you sold** keeps its locked money in the wallet's value (`rysk:<vault>`). The premium is earned on the day of the
  sale. What the buyer gets at the end is an Option settlement. Until then an open option counts at its locked money.

### Money in, money out, and what DeFiMon can't look at

When coins only came in or only went out, `server/tx-history/unseen.ts` asks who is on the other side:

- **A person or an exchange:** an address without code, a personal address that borrows a wallet's code (EIP-7702), a Safe,
  or a smart account (ERC-4337, used by some exchanges), or a contract with an exchange's public name tag. Who it is and what the money was for, only the
  owner can say: [monthly questions](../history/address-questions.md) ask, and until then the payment stands under Not explained yet.
- **A bridge:** `bridge-messages.ts` reads the message's number and the other network (`config/bridge-networks.json`:
  LayerZero, Circle CCTP, Chainlink CCIP). The two ends are paired, and only the cost is booked.
- **An exit queue:** the shares wait at `redeem:<queue>` and stay the wallet's until the queue pays.
- **Anything else,** a contract nobody has described or a network DeFiMon does not read (Solana, Sui, X Layer): the line
  `unseen`. The report's `unseen` list names each place, what was sent there and what came back.

### Can you get out today?

`POST /api/exits` (`server/exits.ts`, `src/exits.ts`) tests every coin worth `exits.minimumUsd` or more, at the wallet's
whole amount. Loan collateral counts in full, because closing the loan means selling all of it.

1. **Redemption.** For a standard vault (ERC-4626) DeFiMon asks how many shares the holder may redeem, then tries the redemption
   as a call that changes nothing, from the contract that holds the coins. The try decides, not what the vault says about
   itself: strUSD says everything can be redeemed, but refuses and asks for a wait of 7 days.
2. **Sale.** The whole amount is priced at KyberSwap, in USDC and then USDT. While the price is more than
   `exits.costlyPercent` under the coin's worth, Pendle is asked too (it sells its own PT, YT and pool shares).
3. **Another network.** A coin that sells badly on its network, and exists on Ethereum, Arbitrum or Base as well, is priced there.

The two ways overlap, so the better one counts and they are never added up. States: **Open**; **Open, at a cost** (over 1%);
**After moving it**; **After a wait** (7 days at most); **Mostly stuck** (under half can be out); **Hard to sell** (the same, but
whether the issuer pays the coin back could not be tested); **Not known** when a service did not answer. Money that is late is not lost,
and a failed check is never shown as nothing.

The quote services get the coin and an amount rounded to three figures, never the wallet. Answers are kept for
`exits.cacheMinutes`. Limits: each coin is priced alone, so several coins of one issuer sold together would bring less;
issuers with their own redemption rules (sUSDai, reUSD, etrUSD, aHYPER) are tested by sale only.

### Is something wrong today?

`src/health.ts`, first in the dollar part of Risk assessment. Every position worth $1,000 or more of your own money gets one state.
It uses the answer of the exit check, so nothing is asked twice. The risk labels do not change.

| State | When |
| --- | --- |
| Impaired | The vault pays under `losses.frozenBelowPercent` (1%) of a coin's redemption, the lender can sell the collateral now, or the borrowers can't pay a deposit back in full. An issuer that stops paying reaches the coin on every network and inside every pool share |
| Weakened | Even a sale of about $1,000 brings 1% or more under DeFiMon's value; the whole amount is hard to sell; interest alone leads to a forced sale in under `daysToReact` (7) days if the loan's pool fills up and stays full; or a lending pool could pay out less than half of the deposit today |
| Can't be checked | The way out, or the distance to a forced sale, could not be read; or the loan has a thin cushion and the rate rule of its pool could not be read. A danger already found stays visible |
| Healthy | Nothing of the above |

A low price alone never makes a coin impaired, because one reading can be a short dip. When a sale of about $1,000 already loses
half, there is no market to take a price from, and only "hard to sell" is said. If impaired coins were found, the page shows what
net value would be if they were sold today; net value itself does not change. Not seen yet: whether a safety grade was cut.

### What could you lose?

`src/losses.ts`, shown on Risk assessment (`src/LossView.tsx`). Everything is worked out from the wallet snapshot, so it needs no
request of its own. Possible losses stand beside the risk labels and never enter the statement.

1. **Three numbers for every position.** *An average year*: chance of failure × share lost × your own money, for broken coins
   (`moves: stable`) and, when the money sits in a protocol, for hacks. *A bad case*: the larger of the coin breaking and a bad
   month for crypto. *The most*: your own money in the position, because a lender cannot take more than the collateral of that loan.
2. **A broken coin** loses 60% for a holder. A loan backed by it loses all of your own money once the fall is larger than your
   cushion. Bought yield (YT) loses everything.
3. **By issuer and protocol.** Your own money, loans taken off, grouped by `_issuer` in `config/token-matches.json`. Above
   `losses.limits.oneIssuerPercent` (25%) it is marked.
   Under it, **How each of them works, and how you get out** shows the three risk facts of the protocol descriptions for the
   names this wallet depends on (`src/protocol-risks.ts`).
4. **Price falls.** Collateral and debt fall by the chosen share and the health factor moves with them. Below 1 the
   lender's own rule is used (rule 94, `src/forced-sale.ts`): which part of the loan is closed, and at what penalty. Curve has
   no such line. It exchanges the collateral bit by bit between two prices, and the cost grows with the part that is exchanged.
   Only when a lender's rule could not be read, the loan counts as closed in full at `losses.forcedSalePercent` (5%, an
   estimate). A loan whose distance to a forced sale is not known is named, and *First forced sale* then says *Not known*
   instead of *None* (rule 93). A loan in a coin that moves is also tested for a rise of that coin (rule 67).
5. **Loan rates.** How far a rate can rise before the loan costs more than its coins earn, before rewards; the rate if its pool
   fills up, on that day and after 7 days; the days until a forced sale then; and the wallet's part of the pool's loans. Two
   events under *What if…* add up the extra interest: a bad month for loan rates, and all pools full for 7 days. An unknown rate
   or rule is shown as not known, never as zero.
6. **Lent money.** How much of each deposit its lending pool could pay out today. The rest waits until others repay.

Chances live in `config/risk-rates.json` with their date and sample. `.github/workflows/risk-rates.yml` measures them again on
the first of every month (`scripts/refresh-risk-rates.ts`, arithmetic in `server/risk-rates.ts`). A figure that moves by more than
half, or a sample that shrinks, is not stored: the job fails and a person looks first. A chance that rests on fewer than ten events is shown as a
range. They are averages for a type of coin, not a forecast for one coin. A coin whose backing is not known counts as not backed
by cash. `_crashFallPercent` marks stable coins that fell in crypto's worst month (November to December 2026).

Limits: the lender's price is assumed to fall with the coin, though many lenders use the issuer's own value; currencies other than
the dollar are treated as steady; the chance that a wrapped BTC or staked ETH coin breaks has not been measured.

### What your wallet really bets on

`src/bets.ts`, shown under *What could you lose?* (`src/BetsView.tsx`). Every coin is added up once over all places: held, lent out, pledged, inside pools, owed, and
traded long and short on every exchange.

1. **One coin, one row.** WBTC and cbBTC count as BTC, staked ETH as ETH. `_follows` in `config/token-matches.json` says it for the others: kHYPE follows HYPE, XAUt follows gold.
   A put that was sold and is in the money counts as its coins.
2. **Three figures:** everything added up, what is left when long and short of the *same* coin are set off, and the largest single bet. Different coins are never set off.
3. **A hedge is named with its weakness.** The exchange does not see the coin in the wallet, so the page says at which rise it closes the short.
4. **Is there money when a trade goes wrong?** Spare money of each account (equity less maintenance margin), the common move that costs half of the account, the move of its largest trade that does the same,
   and the dollar coins that could be sent at once: in the wallet, or on an account without trades. Savings coins do not count as ready.
5. **More events under *What if…*:** every trade goes wrong at once, the largest trade alone goes wrong, an exchange closes the hedge before prices fall, funding turns, a vault has its largest fall again.
   Their sizes are in `losses` of `config/config.json`.

A trading account that is at high risk (a forced close less than 9.1% away) is a warning of its own in *Tell me when a limit is crossed*, and a danger in Simple view from Watch on.

### A bad day, large trades and the price

`server/bad-day.ts`, `server/price-days.ts` and `src/bad-day.ts`, shown in the same part of the page. The limits are in `exchanges.markets` of `config/config.json`.

1. **A bad day** is worked out from the trades the account has now and the real prices of the last 365 days: the average loss on the worst 2.5% of these days, from close to close (UTC). Coins that back the trades count too.
   The worst day stands beside it with its date.
2. **Known, or no figure.** At least 90% of the size of the trades needs a price history of at least 90 days. Below that the page says for how much the past prices are known, and names no amount. A coin that joined later
   counts from its first day.
3. **In bad days.** Spare money divided by a bad day. Under 1 the page says "One bad day would be enough", and that is a warning of its own in *Tell me when a limit is crossed*.
4. **Two real days again,** under *What if…*: the worst day of the last year for these trades, and 10 October 2025 at the lowest prices of that day. They move everything the wallet has in these coins. A day on which the wallet
   would have gained is not listed.
5. **Large for this market.** A trade of more than 10% of what its market trades on an average day of the last month. Where no such record is read, the last 24 hours count.
6. **The price outside.** A mark price more than 1% away from the exchange's own index or oracle is named. More than 25% of net value on prices that only the exchange sets is said too: markets without an index, and shares,
   metals and fuels while their own markets are closed, from Friday 21:00 to Sunday 22:00 UTC.
7. **We check our own figure.** Once a month DeFiMon counts on how many days public test accounts lost more than the line where the worst 2.5% of the days begin
   ([how, and the first count](../derivatives/derivatives-specification.md#checking-our-own-warnings)). The page names the count. With more than twice as many days it says that the figure is being checked.

None of this changes a risk label or net value. When the past prices come late (8 seconds), the page says "Not known yet" and the next check has them.

### When can you have it?

`src/when.ts`, shown under *Can you get out today?* when a wallet has money where the exit test does not look. Your own money, loans taken off, by the longest time until you can use it: at once, within
a day, a week, a month, and later or not known. Coins on networks take the time that the exit test found. Exchanges, vaults, stakes and locks have a time of their own (`waitDays` and `freeOn` of a share).
More than `losses.limits.slowExitPercent` (15%) that cannot be had within 7 days is marked. What nobody tested is named and is in no group.

### What each transaction can lose

| Transaction | You can lose | Check before signing |
|---|---|---|
| Swap | The gap to the market price, or everything if the token is fake | The quote against the market price, the token's full address. Slippage limit between pegged coins: 0.001% |
| Approve a contract | The approved amount or your balance of that coin, whichever is smaller, even months later | Exact amount, known contract |
| Deposit in a new protocol | The deposit | Who can change the contract, how you get out, a small first amount |
| Borrow or loop | Your own money in the loan | The rate after the loan and its cost on everything you owe in that pool; the distance to a forced sale afterwards; the days left if the pool fills up |
| Bridge | The whole transfer | Size against net value. Split large ones |
| Sell an option | Locked collateral minus the premium | Distance to the strike |
| Open a trade with margin *(step 14)* | The margin of that trade, or everything in the account when trades share it | The price of the forced close in your direction, and what a month of funding costs |
| Deposit in a vault that trades *(step 14)* | The whole deposit | Its largest fall, the manager's part of the profit, the days until you can leave, and how much could be paid out today |
| Lock a coin for rewards *(step 14)* | The price of the coin for the whole time, and the cost of leaving early | The date you can leave, and whether the rewards are paid now or only under a condition |
| Send to an address | Everything. It can't be undone | The full address, because look-alike addresses are common |
| Switch a loan or its collateral to another coin | The whole amount × the slippage limit: 0.10% of $100,000 is $100 | The slippage limit in dollars. A small test first |
| Deposit in a lending pool | Nothing at once, but the money can be late | Free coins in the pool against your deposit, and how often the pool was full |

### Starting limits

They are in `losses.limits` of `config/config.json`, and the owner can change them.

| Limit | Value | Where it comes from |
|---|---|---|
| One issuer or one protocol, across all positions | 25% of net value | Banks' limit for one counterparty |
| Money that can't be out within 7 days, or whose exit time is unknown | 15% of net value | US rule for open-end funds |
| Loss in a bad month | 25% of net value | A suggestion |
| One bridge transfer | 10% of net value | A suggestion |
| Time to react | 7 days before a forced sale if the loan's pool fills up and stays full | Of the full spells measured, 99% ended within 4 days, and the longest lasted 12 days |
| Slippage on a swap between pegged coins | 0.001% of the amount | The owner's rule |
| How full a new loan may make its pool | Not past the point where the rate starts to climb steeply | The pools' own curves |
| The wallet's share of one pool's loans | 35% | Above it, the wallet's own steps set the rate |
| Highest rate of a suggested place to lend | 1200% a year | Owner's choice, 24 December 2026, raised from 120% the same day. 72 of the 73 markets above 100% were full, which leaves them out in any case |
| Smallest place to lend that is suggested | $10,000 lent and $1,000 free | Owner's choice, 24 December 2026. The plugins' market search keeps its own minimum of $100,000 for vaults |

### How often things really broke

| Event | Chance in a year | Sample |
|---|---|---|
| A stablecoin not backed by cash breaks | 8.9%, likely between 5% and 15% | 14 breaks among 92 coins of $10M or more, 157 coin-years |
| A cash-backed stablecoin breaks | 1.0% | 1 break among 57 coins, 97 coin-years |
| Money lost to DeFi hacks | 1.6% of deposits, from 0.6% (2025) to 2.9% (2022) | 2021 to 2026, after returned funds |
| A bad month for crypto (average of the worst 2.5%) | BTC −33%, ETH −41%, others −45% | Six years of daily prices |
| A bad month for loan rates (average of the worst 2.5%) | 5 points above the month before, likely between 3 and 6. The worst was 17 | 156 pools, 1,203 pool-months |
| A lending pool is fully lent out (99% or more) | Half of the times it ended within 2 hours, and 99 of 100 within 4 days | 726 times in 102 Morpho pools, read hour by hour for a year |

"Breaks" means priced under $0.80 for 30 days in a row. In those months the price averaged about $0.40, so a plain holder lost about 60%. The
present figures are in `config/risk-rates.json`; the table is the state of 22 and 23 December 2026. Sources:
[DefiLlama's stablecoins](https://defillama.com/stablecoins), [hacks](https://defillama.com/hacks) and prices, and Morpho's own data.

### What people see: Simple view

`src/simple-view.ts` works out the figures, `src/SimpleView.tsx` shows them. DeFiMon opens on this page. It answers
four questions in everyday words and links to the detailed page behind each answer. It adds no rule of its own: every figure
comes from the wallet snapshot, the saved History or `src/losses.ts`.

1. **You have.** Net value now, and why it changed over the last twelve finished months of History at most. The five lines are the
   statement's lines put together: earned after costs, prices and sales, moved in or out, moved where DeFiMon can't look, and not
   explained yet. They add up to closing minus opening. When large unexplained amounts cancel each other, both are shown.
2. **Is it earning?** Operating income, operating expenses and what is left. A pace for a year appears only after 28 days of
   History, also without rewards, beside the average yearly cost of hacks and failing coins. A wallet with no saved History gets
   the same three lines for a month, from today's rates, and the page says so.
3. **What could go wrong?** At most three dangers, largest first: crypto prices, one company, coins that are hard to sell, loans
   with little room. A danger is shown from 1% of net value and at least `losses.minimumUsd`. The dangers overlap, so they
   are never added up. What could not be tested is said in words, never shown as zero.
4. **What if prices fall?** What would be left after a fall of 10, 20, 30 or 50%, and whether a forced sale starts.

**Where is the money?** names positions by their coins, because market names mean nothing to most people. Positions under 1% of net
value share one line. The switch **Expert words** adds the exact terms, risk labels and health factors without changing a figure.

#### Rules for the screen

1. **Dollars first.** A percentage comes second. Ratios stay behind the Expert words switch.
2. **Three dangers at most,** largest first. Each one says what may happen, how much it could cost and what would help.
3. **A sentence instead of a score.** "Forced sale after a 47% fall" replaces "health factor 1.87".
4. **One switch for experts.** Expert words adds the exact term under each plain one, so the figures can be compared with other sites.
5. **Details open on request.** The list of positions stays closed until someone asks for it.
6. **Missing numbers are said in words,** such as "Not explained yet". A gap is never hidden and never shown as zero.
7. **Explain borrowing per $100.** "Of every $100 behind these loans, $88 is borrowed. A $2 fall comes out of your $12."
8. **Show the rate you will pay.** "3.4% now, 6.0% after your loan." If an older loan gets dearer too, say it in dollars.

#### Plain words

| Expert term | On the screen |
|---|---|
| Net value | You have |
| Operating income | Earned |
| Operating expenses | Paid in costs |
| Net operating income | You keep |
| Realized and unrealized result | Prices and sales |
| External capital | You moved in, or You moved out |
| Not classified | Not explained yet |
| Liquidation | Forced sale: the lender sells your coins to get its loan back |
| Health factor, liquidation threshold | Forced sale after a 47% fall |
| Collateral and debt, leverage, loop | Borrowed against |
| Equity in a position | Is yours |
| Expected loss | What hacks and failing coins would cost a year on average |
| Stress loss, expected shortfall | What you could lose in a bad month |
| Concentration risk | Too much with one company |
| Liquidity risk | Hard to sell in a hurry |
| Depeg | The coin loses value |
| Interest rate risk | Loan rates jump |
| Stress test | What if |
| MEV or sandwich attack | A bot traded around your swap and took the difference |
| Slippage limit | The most this swap may lose, in dollars |
| Impermanent loss | Worse than just holding the coins |
| Notional *(step 14)* | Size of the trade |
| Long, short *(step 14)* | You gain when the price rises, or when it falls |
| Margin *(step 14)* | Money behind the trades |
| Funding rate *(step 14)* | What one side pays the other while the trade is open |
| Auto-deleveraging *(step 14)* | The exchange closes a winning trade, because the losers cannot pay |
| Performance fee, profit share *(step 14)* | The manager's part of your profit |
| NAV, share price *(step 14)* | What one share of the vault is worth |
| Expected shortfall, one day *(step 14)* | A bad day |
| Free margin, margin call *(step 14)* | Spare money, and money you have to add |
| Time-weighted and money-weighted return *(step 14)* | How good the trading was, and what your money earned |
| Maximum drawdown *(step 14)* | Largest fall |
| P&L explain *(step 14)* | Where the day's result came from |
| Exit liquidity | You can take out today |
| Break-even loan rate | The loan rate at which this stops paying |
| Net operating income without incentives | You keep, without rewards |
| Utilization | How full the pool is |
| Interest rate model (IRM) | How the loan rate moves |
| Target or optimal utilization, kink | The point where the loan gets expensive |
| Marginal cost of borrowing | What the extra loan really costs |
| Available liquidity of a lending pool | Left to borrow, or free to take out |

## Protocol descriptions

One file per protocol: `config/protocols/<protocol>.json`. `npm run check:config` (part of the build and of every pull
request's checks) refuses a file that breaks the format. `server/protocol-descriptions.ts` reads them, and
`describeHolding()` answers one question for the whole app: *which block is this holding, and whose is it?*

```json
{
  "protocol": "frax-farm",
  "name": "Frax farm",
  "version": 1,
  "risk": {
    "behind": "Frax’s farm holds your lending shares. They are worth what the Fraxlend pair behind them can pay.",
    "loanPrice": null,
    "wayOut": "When the lock you chose ends (one day at least). Earlier only if Frax opens all locks.",
    "checked": "2026-12-22",
    "evidence": ["https://etherscan.io/address/0x73e1e624c6d3e027b8674e6c72f104f1429fc17e#readContract"]
  },
  "instruments": [
    {
      "id": "stake",
      "name": "Farm stake",
      "block": "deposit",
      "labels": ["locked"],
      "position": "held",
      "heldIn": {"ethereum": ["0x73e1e624c6d3e027b8674e6c72f104f1429fc17e"]},
      "holds": {"ethereum": ["0xdbe88dbac39263c47629ebba02b3ef4cf0752a72"]},
      "balance": {"read": "lockedLiquidityOf(address)", "args": ["wallet"], "take": [0], "values": 1},
      "evidence": "https://etherscan.io/address/0x73e1e624c6d3e027b8674e6c72f104f1429fc17e#readContract"
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `protocol`, `name`, `version` | The file's id (also its file name), the name people see, a number raised when the meaning changes |
| `overview` | The ids this protocol has in Wallet overview |
| `loanRates` | How the rate of a loan is set, one entry for each kind of rate contract: `family`, `how` in plain words, how `use` is counted, the numbers that are the same everywhere with the contracts they were checked on, and the functions that give the others. Every protocol with a loan must have it ([specification](../lending/interest-rate-models.md)) |
| `lending` | How a lender's loans and deposits are counted (rules 87 to 101): `family`, the `account` that is closed as one, `forcedSale` (what starts it, how much is closed, what it costs), `health` (the lender's own answer, or null), `rate` (the form, the days of its year, the counter for the last 30 days), `losses` (who pays when borrowers don't, and where that is read), `ownRewards`, `recourse`, `checked`, `evidence`. Null means "checked, there is none". Every protocol with a loan must have it. A lender that only History reads has `family` and `onlyHistory`, the reason |
| `pools` | For an exchange: one entry for each kind of pool, with its `family` of formula, where the pools are found, what is read for the coins, the fees and the rewards, and how a position leaves ([specification](../amms/liquidity-pools.md)) |
| `risk` | Three facts for the person whose money is there, in short plain sentences: `behind` (who can lose or block it), `loanPrice` (whose price decides when a loan is closed by force; `null` where nothing can be borrowed) and `wayOut`. `alsoNamed`: other names the app shows. `checked` is the day the facts were read, `evidence` the links |
| `block`, `labels` | One of the ten blocks; `locked` and `shared` |
| `position` | The kind of place History keeps it in: `wallet`, or a position family such as `aave3`, `morpho`, `euler`, `fluid-nft`, `held` |
| `core` | Only these contracts of the family. Spark runs Aave's code, Lido Lend and Lista run Morpho's, each at its own address |
| `side`, `kind` | Only what is owned or only what is owed; only Fluid vaults that hold pool shares (`smart-vault`) |
| `tokens`, `symbol`, `category`, `share` | For wallet coins: by address, by symbol pattern, by category in `token-matches.json`, or any coin with an exchange rate |
| `heldIn`, `holds`, `balance` | A contract that keeps the wallet's coins without giving a receipt coin, the coins it keeps, and the read that returns the wallet's amount |
| `payer` | For a contract that cannot say how much is the wallet's: the address that pays the coins back. History then counts what went in and what came back |
| `shareOf` | For a coin without a market price: the coin behind one share, the read that converts it (`perShare`) and, when it is not the share itself, the contract to ask (`at`) |
| `queue` | For an exit queue (`position` `redeem`, its contract in `core`, the one coin it keeps in `holds`): the events with which a wallet asks for its money and is paid, one for each version of the contract. `owner` and `shares` name the event's fields; `shares` is left out when the event only says how much was paid. `balance` is optional |
| `evidence` | A link to where the addresses and reads were checked |
| `claims` | The functions people call to collect the protocol's rewards: `call`, the contracts that pay (`paidBy`, left out when no other contract uses such a function) and `evidence`. What such a call pays is a Reward, not one half of a swap |

When several instruments fit, the most exact one wins: a named contract before a kind of position before the family; for
wallet coins a named address, then the symbol, the category, an exchange rate, and else a plain coin. A holding no file
covers is reported as not described. It is never guessed.

### Adding a protocol

1. Find what it is made of. If a user can lend and borrow, it is a Deposit and a Debt. If money waits, it is In transit.
2. Write the file, with a link that proves each address. One contract or coin belongs to one protocol only.
   Read the three `risk` facts from the contracts where you can: a waiting time or a price source often differs from what the
   documents say. Leave out figures that change; where one is needed, say "when checked".
3. If its money waits before it is paid out, give the `queue` its events: the shares then stay the wallet's until somebody else's transaction pays.
4. If the coins sit in a contract without a receipt coin, give `heldIn`, `holds` and `balance`: History then counts them on chain and follows every payment in and out, with no code.
5. If the protocol has its own events (a new lending core), teach `server/tx-history/interpret.ts` to read them and add a position family.
6. If it pays rewards through its own function, list it under `claims`.
7. Add it to `tests/manifest-protocols.test.ts`. A `heldIn` contract is tested automatically.
8. If people can borrow there, write the `lending` block. `tests/lenders.test.ts` then runs the same tests for it as for every other lender.

### The same tests for every protocol

`tests/manifest-protocols.test.ts` runs each protocol through the same six checks: a deposit; a part taken out and then all
of it with interest; a failed transaction; a coin without a price; a contract whose events changed; and its description.
It also fails when a position kind or a protocol in Wallet overview has no description.

## Described protocols

| Protocol | File | Built from |
|---|---|---|
| 3Jane | `3jane` | Savings coin (deposit); Staked savings coin (deposit, locked) |
| Aave safety module | `aave-safety-module` | Staked AAVE (deposit, locked); Rewards collected (reward) |
| Aave v1 | `aave-v1` | Loan (debt); what is lent there is a coin in the wallet |
| Aave v2 | `aave-v2` | Money lent or pledged (deposit); Loan (debt) |
| Aave v3 | `aave-v3` | Money lent or pledged (deposit); Loan (debt) |
| Aave v4 | `aave-v4` | Money lent or pledged (deposit); Loan (debt) |
| Aero | `aero` | Pool share: Slipstream and Basic, with gauges, read from `pools` |
| Aerodrome | `aerodrome` | Pool share: the older pools on Base, with gauges, read from `pools` |
| Arcus | `arcus` | Money in the trading account (cash); Open trading position (trade with margin); pToken, a share of an account that trades (pool share, shared) |
| GMX | `gmx` | Coins behind a position (cash); Open trading position (trade with margin); GM, a share of one market’s pool (pool share, shared); GLV, a share of many GM pools (pool share, shared); Staked GMX and esGMX (deposit, locked) |
| Boros | `boros` | Money behind the swaps (cash); Rate swap (trade with margin); Share of a rate pool (pool share, shared) |
| Veranta | `veranta` | Money behind a position (cash); Open trading position (trade with margin); avUSDC, a share of the pool (pool share, shared) |
| RISEx | `risex` | Coin on the exchange (cash); Open trading position (trade with margin) |
| Nado | `nado` | Coin on the exchange, less loans in dollars (cash); Open trading position (trade with margin); NLP, a share of the exchange’s pool (pool share, shared) |
| Polymarket Perps | `polymarket` | Coin on the exchange (cash); Open trading position (trade with margin) |
| Gains | `gains` | Share of a pool, such as gUSDC (pool share, shared); Locked deposit in a pool (pool share, shared, locked) |
| Ostium | `ostium` | OLP, a share of the pool (pool share, shared); Locked OLP deposit (pool share, shared, locked) |
| Aster | `aster` | Money in the trading account (cash); Open trading position (trade with margin); Staked ASTER (deposit, locked); ALP, a share of the pool on BNB Chain (pool share, shared) |
| Axis | `axis` | Savings coin (deposit); Early-access deposit (deposit, locked); Waiting to be paid out (in transit, locked) |
| Balancer | `balancer` | Pool share: v2 and v3 pools of the closed exchange, with gauges, read from `pools` |
| Bridges | `bridges` | On the way between networks (in transit) |
| Compound v3 | `compound-v3` | Money lent or pledged (deposit); Loan (debt); Rewards collected (reward) |
| Curve gauge | `curve-gauge` | Farm stake (deposit); Rewards collected (reward) |
| Curve | `curve` | Pool share, stable and moving-price pools, read from `pools` |
| Curve LlamaLend and crvUSD | `curve-lending` | Collateral traded in a band (pool share); Loan (debt); Rewards collected (reward) |
| ENS | `ens` | Rewards collected (reward) |
| Ethena | `ethena` | Staked coin (deposit); Locked coin (deposit, locked); Rewards collected (reward) |
| Euler | `euler` | Money lent or pledged (deposit); Loan (debt) |
| Fluid | `fluid` | Money lent or pledged (deposit); Loan (debt); Pool share pledged for a loan (pool share); Loan taken as a pool share (debt); Pool share outside a vault, read from `pools`; Rewards collected (reward) |
| Frax Ether | `frax-ether` | Waiting to be paid out (in transit, locked) |
| Frax farm | `frax-farm` | Farm stake (deposit, locked) |
| Fraxlend | `fraxlend` | Lending share (deposit); Money pledged (deposit); Loan (debt) |
| HyperSwap | `hyperswap` | Pool share: v2 and v3 on HyperEVM, read from `pools` |
| HyperLend | `hyperlend` | Money lent or pledged (deposit); Loan (debt) |
| Venus | `venus` | Money lent or pledged (deposit); Loan (debt) |
| BENQI | `benqi` | Money lent or pledged (deposit); Loan (debt) |
| Compound v2 | `compound-v2` | Money lent or pledged (deposit); Loan (debt) |
| Flux Finance | `flux` | Money lent or pledged (deposit); Loan (debt) |
| Moonwell | `moonwell` | Money lent or pledged (deposit); Loan (debt) |
| Morpho Midnight | `midnight` | Money lent until a fixed day, or pledged (deposit); Loan until a fixed day (debt) |
| Cooler Loans | `cooler` | Money pledged (deposit); Loan (debt) |
| Curvance | `curvance` | Money lent or pledged (deposit); Loan (debt) |
| Dolomite | `dolomite` | Money lent or behind a loan (deposit); Loan (debt) |
| Hyperliquid | `hyperliquid` | Money in the trading account (cash); Open trading position (trade with margin); Share of a trading vault (pool share, locked, shared); Staked HYPE (deposit, locked); Money lent (deposit); Loan (debt). History takes the whole account as one position |
| Lighter | `lighter` | Money in the trading account (cash); Open trading position (trade with margin); Share of a trading pool (pool share, shared); Staked LIT (deposit, locked) |
| Lido Lend | `lido-lend` | Money lent or pledged (deposit); Loan (debt) |
| LFJ | `lfj` | Pool share: bins on Avalanche and Arbitrum, read from `pools` |
| Lido | `lido` | Staked ETH (deposit) |
| Lista DAO | `lista` | Money lent or pledged (deposit); Loan (debt) |
| Locked FXS | `locked-fxs` | Locked coins (deposit, locked) |
| MakerDAO vaults | `maker` | Money pledged (deposit); Loan (debt) |
| Maple | `maple` | Savings coin (deposit); Waiting to be paid out (in transit, locked) |
| Merkl | `merkl` | Rewards not claimed yet (reward) |
| Metric | `metric` | Pool share: bins around an outside price, read from `pools` |
| Monad staking | `monad-staking` | Staked MON (deposit, locked) |
| Morpho | `morpho` | Money lent or pledged (deposit); Loan (debt) |
| nest | `nest` | Pool share: price ranges on HyperEVM, read from `pools` |
| Optimism | `optimism` | Rewards collected (reward) |
| PancakeSwap | `pancakeswap` | Pool share: v2, StableSwap, v3 and Infinity, read from `pools` |
| Pendle | `pendle` | Fixed-yield token (PT) (fixed claim); Bought yield (YT) (bought yield); Pendle pool share (pool share) |
| Pharaoh | `pharaoh` | Pool share: bins on Avalanche, read from `pools` |
| Project X | `project-x` | Pool share: price ranges on HyperEVM, read from `pools` |
| QuickSwap | `quickswap` | Pool share: v2, and v3 with its farm, on Polygon, read from `pools` |
| Re Protocol | `re-protocol` | Savings coin (deposit) |
| Exit queues | `redemptions` | Waiting to be paid out (in transit, locked) |
| Rysk | `rysk` | Money locked behind options (cash, locked); Sold option (option); Share of an option vault (option) |
| Sky | `sky` | Savings coin (deposit); USDS in a reward pool (deposit) |
| Spark | `spark` | Money lent or pledged (deposit); Loan (debt) |
| Stake DAO | `stake-dao` | Rewards collected (reward) |
| Synthetix | `synthetix` | Farm stake (deposit); Loan (debt); Stake (deposit, locked); Rewards collected (reward) |
| Uniswap | `uniswap` | Uniswap v4 pool share (pool share); Uniswap v3 pool share (pool share); Uniswap v2 pool share (pool share); Rewards collected (reward) |
| Usual | `usual` | Rewards collected (reward) |
| Velodrome | `velodrome` | Pool share: the older pools on Optimism, with gauges, read from `pools` |
| Wallet | `wallet` | Coin in the wallet (cash); Savings coin (deposit); Vault share (deposit) |

## Where the ideas come from

| Taken from | What the Manifest uses | Source |
|---|---|---|
| Investment funds | The order of the statement: income, expenses including interest, net investment income, then realized and unrealized results | [SEC Regulation S-X, Rule 6-07](https://www.law.cornell.edu/cfr/text/17/210.6-07) |
| Corporate accounts | Operating results kept apart from financing, with fixed subtotals | [IFRS 18, KPMG summary](https://kpmg.com/uk/en/home/insights/2024/03/upcoming-ifrs-accounting-standard.html) |
| US crypto accounting | Fair value each period, changes shown on their own, a roll-forward from opening to closing | [ASU 2023-08, BDO summary](https://arch.bdo.com/FASB-Issues-New-Accounting-Standard-for-Certain-Crypto-Assets) |
| Bond accounting | A discount earned evenly as yield until maturity | [HMRC effective-interest example](https://gov.uk/hmrc-internal-manuals/corporate-finance-manual/cfm21650) |
| Investment performance | Returns after costs, with outside cash flows handled by a fixed policy | [GIPS overview, CFA Institute](https://www.cfainstitute.org/insights/professional-learning/refresher-readings/2026/overview-of-the-global-investment-performance-standards) |
| Personal finance | Moving money between your own accounts is neither income nor spending | [Quicken on transfers](https://info.quicken.com/sim/understanding-transfers) |
| Banks | Loss split into the chance of failure, the share lost and the amount at stake | [Basel framework, CRE32](https://www.bis.org/committees/bcbs/basel-framework/81364/chapter-no-footnotes.pdf) |
| Banks | A bad case taken from the average of the worst 2.5% of periods, with more time allowed for what is slow to sell | [Basel framework, MAR33](https://www.bis.org/committees/bcbs/basel-framework/81327/chapter.pdf) |
| Trading desks *(step 14)* | The day's profit is taken apart into prices, interest, fees and new trades, and the rest is looked into | [EBA standard on profit and loss attribution](https://www.eba.europa.eu/sites/default/files/document_library//EBA-RTS-2020-02%20Final%20draft%20RTS%20on%20Backtesting%20and%20PLA%20requirements.pdf) |
| Trading desks *(step 14)* | The cost of closing, and trades too large for their market | [EU 2016/101, article 14](https://www.legislation.gov.uk/eur/2016/101/article/14) |
| Futures managers *(step 14)* | The worst fall stands beside every return | [17 CFR 4.35](https://www.ecfr.gov/current/title-17/chapter-I/part-4/subpart-D/section-4.35) |
| Funds that use derivatives *(step 14)* | Is there money for a margin call? | [Financial Stability Board, 2024](https://www.fsb.org/2024/12/liquidity-preparedness-for-margin-and-collateral-calls-final-report/) |
| Bank stress tests | Severe but plausible events, and working backwards from the event that would wipe you out | [Basel guidelines, RMA30](https://www.bis.org/committees/bcbs/basel-consolidated-guidelines/module/rma/30) |
| Banks | No more than 25% of core capital with one counterparty | [BIS summary of the large exposures rule](https://www.bis.org/fsi/fsisummaries/largeexpos.htm) |
| Regulators on crypto | A stablecoin must be redeemable at its peg at all times, even under extreme stress | [Basel framework, SCO60](https://www.bis.org/committees/bcbs/basel-framework/81562/chapter.pdf) |
| Accounting for loans | Three stages, from healthy to impaired | [BIS summary of IFRS 9](https://www.bis.org/fsi/fsisummaries/ifrs9.htm) |
| Rating agencies | One measure that joins the chance of failure with how much is lost | [Moody's rating definitions, 2004](https://kellogg.northwestern.edu/faculty/jagannathan/teaching/practicum/2005/files/papers/moody%27s%20rating%20definitions1.pdf) |
| Rating agencies | A stablecoin is judged first by its assets, then by governance, legal setup, redemption, technology and track record | [S&P stablecoin assessment](https://press.spglobal.com/2023-12-12-S-P-Global-Ratings-Launches-Stablecoin-Stability-Assessment) |
| Fund regulator | At most 15% in assets that can't be sold within 7 days | [SEC Rule 22e-4](https://www.law.cornell.edu/cfr/text/17/270.22e-4) |
| Auditors | Risk is placed on a scale by likelihood and size, and higher risk needs stronger evidence | [ICAEW on ISA 540](https://www.icaew.com/technical/audit-and-assurance/audit/auditing-accounting-estimates/the-spectrum-of-inherent-risk) |
| Investment funds | The same total shown by cause and by certainty | [SEC Regulation S-X, Rule 6-07](https://www.law.cornell.edu/cfr/text/17/210.6-07) |
| Financial reporting | The report says whose money it covers, and counts each asset and debt once | [IFRS Conceptual Framework](https://www.ifrs.org/issued-standards/list-of-standards/conceptual-framework/) |
| Company reporting from January 2027 | A figure of your own making is explained and tied to the official one, as with the old and the new Net income | [IFRS 18](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-18-presentation-and-disclosure-in-financial-statements/), [BDO on the tie](https://www.bdo.co.uk/en-gb/insights/audit-and-assurance/financial-reporting-solutions/ifrs-18-series-part-2-management-defined-performance-measures) |
| Cash flow reporting and budget software | Money received is shown apart from money earned. A transfer has two linked sides | [IAS 7](https://www.ifrs.org/issued-standards/list-of-standards/ias-7-statement-of-cash-flows/), [Actual Budget](https://actualbudget.org/docs/transactions/transfers/) |
| Fair value accounting | A coin is worth what a sale would bring that day, so the three prices are kept apart | [IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/) |
| Investment performance | A return that weighs money moved in and out by days | [GIPS answer on Modified Dietz](https://www.gipsstandards.org/?GIPSID=436) |
| Crypto tax software | A missing price or purchase is shown with a way to fix it, and the settings stand beside the result | [rotki](https://docs.rotki.com/usage-guides/history/pnl) |
| Token vault standard | How much can be redeemed now is a separate question from what a share is worth | [ERC-4626](https://eips.ethereum.org/EIPS/eip-4626) |
| Stablecoin regulators | The right to redeem on time is checked, not assumed | [FSB recommendation 9](https://www.fsb.org/2023/07/high-level-recommendations-for-the-regulation-supervision-and-oversight-of-global-stablecoin-arrangements-final-report/) |
| Auditors | Estimates are compared with later events and with a second calculation | [PCAOB AS 2501](https://pcaobus.org/oversight/standards/auditing-standards/details/AS2501) |
| Banks | Risks with one shared cause are added up across all positions | [BCBS 239](https://www.bis.org/publ/bcbs239.htm) |
| Banks | A test of higher rates uses jumps that really happened, measured apart for each currency. Here they are measured on lending pools, and each pool keeps its own curve | [Basel framework, SRP98](https://www.bis.org/committees/bcbs/basel-framework/81549/chapter.pdf) |
| Bank reports | A change in interest is split into a larger loan, a higher rate, and both together | [US rule 17 CFR 229.1402](https://www.law.cornell.edu/cfr/text/17/229.1402) |
| Research on DeFi lending | A pool near 100% use is a danger for lenders, because it holds up withdrawals | [Castro-Iragorri, Ramirez and Velez, 2021](https://arxiv.org/pdf/2107.14678) |
| Lending protocols | The curve, the target, the speed and the highest rate of each pool | [Morpho's rate model](https://docs.morpho.org/get-started/resources/contracts/irm/), and the others in the [specification](../lending/interest-rate-models.md) |

Two choices differ from common practice on purpose. Loan interest is an operating expense here, although companies usually report it under
financing, because in a leveraged loop the loan is part of the strategy. An option premium counts as income when received, because an option is
valued at its intrinsic outcome.
