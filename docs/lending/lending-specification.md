# Lending protocols: one specification

How DeFiMon reads a deposit or a loan at any lender: what it is worth, what it earns and what it can lose. One method for every lender, so that a loan at
Aave and the same loan at Morpho, Fluid or Venus give figures that can be compared. Written on 25 December 2026. **It is in work:** the owner
chose on the same day to fix the two faults first ([steps 1 and 2](#building-it)), and approved the other steps on 26 December. Steps 1 to 9 are built, and the first two lenders of step 10.

The accounting is the [Manifest](../accounting/defimon-manifest.md)'s. Rules 87 to 101 there come with this page, and each one says whether it is built. How a loan's rate moves is in
[interest rate models](interest-rate-models.md). Figures were read on 25 December 2026 between 18:00 and 20:00 UTC. All wallets are public addresses, taken from the lenders' largest users.

## Summary

- **One method is possible.** Every lender on DefiLlama's list fits one of [nine families](#nine-families-of-lenders). A family says what one account is, what starts a forced sale and how a rate is
  turned into a yearly one. Net value, profit and risk are then worked out in the same way.
- **The lenders that DeFiMon has are mostly right.** Balances and health factors agree with the lenders' own figures. The differences are in what is done with them, and [this table](#what-differs-today) lists them.
- **Fault 1: a deposit in a failed market counted in full or not at all, and both were wrong** (fixed in step 2). Four Morpho markets owe their lenders $1.48 billion on paper. A sale of the coins behind these loans brings about $0.2M. When the
  market's price source still answered, DeFiMon counted the whole claim with its interest of 800% a year: one public wallet showed a net value of $10.0M and $6.5M of Monthly NPL, and almost nothing of it can be paid back. When the price source
  was silent, the claim counted as zero, although a part of it is covered.
- **Fault 2: some loans were never tested for a forced sale** (fixed in step 1). For loans in Aave's and Spark's efficiency mode, and for Curve, the possible-loss tests always answered "no forced sale". That was so for all 30 Aave v3
  and Spark loans in the saved public positions, $854M of debt.
- **The yearly rate mixed periods** (fixed in step 3). The loan is counted at today's rate, a savings coin at its last 30 days, a Pendle PT at a rate with compounding. For a large ETH loan the result is 12.4% a year. With 30 days
  for every part it is 9.3%.
- **The price that decides a forced sale is not compared with the market.** Of 304 public loans, 34 use a price that is more than 1% away from the market, and 6 are healthy only at the lender's price.
- **Added:** HyperLend, Venus, BENQI, Compound v2, Flux, Moonwell, Morpho Midnight, Cooler Loans, Curvance and Dolomite. [The full list](#lending-protocols-worth-adding) also names two for later.

## What the owner decided

All of these were approved on 26 December 2026. The owner added that the value of collateral comes from what exchanges pay for the whole amount, not from a price source, that Fluid's trading income is shown on a line of its own, and that both sets of health factor bands stay.

| Question | Decision | Why |
| --- | --- | --- |
| How does a deposit count when its market cannot pay it back? | **Only the covered part is net value.** The claim on paper stands beside it, and its interest is not income | Rule 48 already calls such interest "only a number on paper". Banks do the same: a loan that will not be paid back is written down, and interest counts on what is left. Approved on 25 December 2026 |
| Does Bad debt still take the whole position out of the totals? | **Only the loan and its collateral.** Free deposits in the same account count again, and a deposit in a failed market counts with its covered part | The rules for Bad debt are the owner's. They stay for loans. Approved on 25 December 2026 |
| Does a Pendle PT keep its Implied APY as the yearly rate? | **Turn it into a simple yearly rate, like all others.** The Implied APY stays visible beside it | Before, the Implied APY counted directly, at the owner's request. A PT loop then looked better than it is: 38.8% instead of 34.2% for the middle one of 56 saved positions, and 6 of the 56 fall below the Cookbook's 14% |
| Which period does the yearly rate use? | **Two figures side by side:** at today's rates, and what the last 30 days paid | One moment's rate is not a forecast (rule 39). Pools and Yieldbasis already use two readings |
| What is a fixed-rate claim or loan with an end date worth? | **The amount due, less the interest until that day.** The amount due and the date stand beside it | The interest is earned day by day at the rate that was locked in, as for a bond |
| Can the label use more than the health factor? | **Past prices and interest can raise it, never lower it.** High risk from 1 in 10 past weeks or 7 days of interest, Watch closely from 1 in 100 weeks or 30 days | The same health factor is far more dangerous for a coin that moves a lot, and a loan at a very high rate runs into its limit by itself |
| Do pegged and other loans keep limits of their own? | **Yes:** 1.01 and 1.03 where all coins follow the same price, 1.1 and 1.3 for all others. Since 31 December 2026 each kind of loan has limits measured for it ([Risk levels](../risk/risk-levels.md)) | Pegged pairs almost never move to 1.03 |
| Do staked BNB, HYPE and AVAX count as pegged to their own coin? | **Yes, and past prices can still raise the label.** Without 180 days of prices the usual limits stay | Most of them move as little as staked ETH ([figures](#staked-bnb-hype-and-avax)) |
| Which lenders are added, and in which order? | **HyperLend, Venus and its family, Morpho Midnight,** then Cooler Loans and Curvance | By money, by how much of a reader exists, and by how many DeFiMon users could have a position there |

Decisions from before that stay as they are: the formula of Monthly NPL and APR, Merkl rewards inside the rates, and a Curve loan with the bands of Curve's own health.

## Nine families of lenders

| Family | One account is | What starts a forced sale | Lenders in DeFiMon | Lenders to add |
| --- | --- | --- | --- | --- |
| **Shared pool** | Everything the wallet has in that pool: many coins, one health factor | The value of the collateral falls to the lender's limit | Aave v3, Horizon, Aave v4, SparkLend, Compound v3, HyperLend, Venus, BENQI, Compound v2, Flux, Moonwell | |
| **Separate market** | One pair of coins | The same, for that pair only | Morpho, Lista, Lido Lend, Spark's isolated markets, Curvance, Fraxlend (History only) | |
| **Vaults that lend to each other** | One sub-account, 256 for a wallet | The same, for that sub-account | Euler v2 | |
| **Position as an NFT** | One NFT. Its coins can be shares of a trading pool | The rate between the two sides, not a dollar price | Fluid | |
| **Sale in steps** | One loan. Its collateral is changed into the borrowed coin, and back, while the price moves | Reaching the price band starts the exchange. Curve's own health of zero ends the loan | Curve LlamaLend v1 and v2 | |
| **Fixed term** | One market with an end date. The debt is a fixed number of coins on that day | The price, **or the date** | Morpho Midnight | Fira's fixed markets |
| **Loan from a treasury** | One loan | The debt grows past a limit set by the protocol. No market price is used | Cooler Loans | |
| **Margin account** | A numbered account with coins on both sides | Everything owned falls below a set part above everything owed | Dolomite | |
| **Deposit only** | A share of a vault or a fund | None. The danger is the borrowers behind it | Morpho vaults, Fluid lending, Spark savings, Hyperliquid Earn, Maple | |

## Net value

**Net value of an account = coins supplied × price + rewards that can be claimed − coins owed × price.** Interest is included on both sides up to the block that was read. Five points make it the same everywhere:

1. **What is sold together is counted together (rule 87).** The unit is the account that the lender itself closes, from the table above. A wallet with three Fluid NFTs has three positions, and a wallet with ten coins at Aave has one.
2. **A deposit is worth what its borrowers can pay back (rule 88).**
   - `covered part = min(1, (free coins + Σ min(loan, what a sale of its collateral brings × (1 − cost of the forced sale))) ÷ all deposits)`
   - `net value of the deposit = claim × covered part`
   - **What a sale brings is asked on the exchanges, not at a price source (the owner's rule of 26 December 2026).** A price source often shows far more than anybody pays. First a sale of about $1,000 is asked (`exits.smallSaleUsd`), in the coin that is owed. Its price decides whether the loans are covered. Then all collateral of the loans that it does not cover is asked as one sale, with the price drop that this sale causes, and that is what they count with. Pendle PTs are asked at Pendle, and coins of a vault that pays out are also asked as a redemption.
   - The other loans count in full. Their borrowers still have something to lose, so their collateral is not sold all at once. Asking the whole sale for every market would write off sound deposits: sold at once, the $226M market cbBTC / USDC would bring 25.5% of its loans and wstETH / WETH 93.9%, although every one of these loans is covered.
   - Nobody buys the coin: the loan counts as zero. When a price list still names a price that would cover it, the value is Unknown. On the lender's own list of markets the known price counts, because the issuer of such a coin buys it back (rule 51).
   - Whoever can take the whole claim out now has lost nothing. The covered part is therefore at least `free coins ÷ claim`.
   - The test runs only where something is wrong: the market is full (less than 0.1% free, `lending.fullBelowPercent`), the lender's price source is silent, or its price is so far above the market's that a loan at its limit would not be covered. Everywhere else the covered part is 100%. From 99% on (`lending.paidBackFromPercent`) it counts as all.
   - The loans are read one by one from the lender's list. The books can name more collateral than the contract still holds, so never more coins are sold than the contract holds. Where no list exists (Lista, Lido Lend), those coins alone give an upper limit: under 99% it is used, above it a silent price source makes the value Unknown.
   - When the exchanges do not answer, the last answer of the same day is used. Without one, or when another reading fails, the value is Unknown and stays out of the totals.
   - A vault is opened, and each of its markets is tested (rule 52). Money that the vault still names in its total and that is in no market and not idle is lost, and counts as zero.
   - In a shared pool the lender keeps its own count of losses: the deficit at Aave, reserves below zero at Compound. `loss = that count ÷ all deposits`. While the free coins are enough for the whole deposit, it counts in full and the loss is said beside it. When they are not, `covered part = max(1 − loss, free coins ÷ deposit)`. SparkLend, Fluid and Curve keep no such count, and their descriptions say so.
3. **A loan can take the collateral, and nothing else (rule 90).** When a debt is larger than its collateral, the pair counts as zero, because nobody can ask the owner for more. Free deposits of the same wallet still count. Both amounts stay visible, with the label Bad debt.
4. **One coin has one price at one moment (rule 91).** All lenders in one wallet check use the same price for net value: Chainlink where DeFiMon has it configured, then the market, then the lender with the most of the coin. The lender's own price
   is used only for the distance to a forced sale. A coin's own growth rate is not used as its price: for reUSDe, apyUSD and strUSD it stood 1% to 4% away from what the market paid.
5. **A claim with an end date is worth less than the amount due (rule 97).** `value today = amount due ÷ (1 + r × days left ÷ 365)`, with the rate `r` that the market pays now for that date. When no such rate can be read, `r` is the rate that was locked in, and the value is marked Estimated.

**Example for point 2.** The RLP / USDC market on Morpho owes $537.7M to its lenders. Nothing is free. Morpho's books name 1,478,387 RLP behind all loans, but its contract holds only 12,372 of them. The market's price source still says $1.29 for one. A sale of $1,000 is paid at $0.0456, and a sale of all these coins at $0.031, so they bring about $370. The covered part is about 0.0001%. The claim of the wallet 0x8f25…2062 in this market is $9.90M on paper, and about $7 of it can be paid back.

| Market on Morpho, Ethereum | Owed to lenders | Free | Collateral at a price list | All of it sold at once | Covered part | Its price source | DeFiMon counted before step 2 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| msY / USDC | $862.0M | 0 | $18.9M | $0.2M | 0.02% | Silent | Nothing (Bad debt) |
| RLP / USDC | $537.7M | 0 | $600 | $400 | 0.0001% | Still answers | The whole claim |
| USR / USDC | $76.9M | 0 | $12,000 | $2,200 | 0.003% | Still answers | The whole claim |
| csUSDL / USDC | $0.3M | 0 | none | none | 0% | Answers zero | Nothing (Bad debt) |

These four are examples. Of Morpho's 1,954 markets on Ethereum, 160 have loans and less than 0.1% free, most of them old or tiny. 54 of them have more than $50 lent. Tested with real sales on 26 December, 52 were left: 40 can't pay their lenders back in full, 6 can, and for 6 it is not known. With a price list alone it was not known for 19, and msY counted with 2.1% instead of 0.02%.

**Shared pools with an open loss.** Read on 26 December 2026 from all pools of Aave v3 and v4 and from all Compound markets that DeFiMon reads. Compound's reserves are above zero everywhere, and at Aave v4 only dust is missing. At Aave v3 these pools miss more than 1%:

| Pool at Aave v3 | Never paid back | Part of all deposits | Free now |
| --- | --- | --- | --- |
| WETH on Arbitrum | 29,835 WETH ($46.5M) | 29.5% | 14,729 WETH |
| WETH on Ethereum | 52,964 WETH ($82.5M) | 2.3% | 368,255 WETH |
| wstETH on Arbitrum | 821 wstETH ($1.6M) | 3.8% | 20,976 wstETH |
| EURA, jEUR on Polygon, GHO on Avalanche | under $6,000 each | 7.0%, 2.4%, 1.0% | |

The first three come from the rsETH incident of 18 April 2026. Aave's token holders were [asked on 17 December](https://governance.aave.com/t/direct-to-aip-closing-the-weth-deficit-on-aave-v3-ethereum-core/26798) to pay for the Ethereum pool by the end of the year. For Arbitrum the money waits for a court in New York. One test wallet lends $2.6M of WETH in the Arbitrum pool: it can take all of it out today, so all of it counts, and the page now says what stands behind it.

**Venus on Ethereum and Moonwell.** Venus names its unpaid loans itself: 84% of its USDC market on Ethereum and 1% of its USDT market. Moonwell on Base names none, although about $11 million was taken there on 27 August 2026 with a coin whose price was false. So DeFiMon counted: 62,954 wallets borrowed there ever, 23,966 still owe, and what they owe adds up to exactly what the markets say they lent. Of $14.9M in loans, $9.8M has no collateral left. A deposit in a market that lost money can itself be collateral for a loan elsewhere at Moonwell, so the loss is passed on until nothing changes any more:

| Moonwell market | Lent | Never paid back |
| --- | --- | --- |
| cbBTC | $2.82M | 100% |
| cbETH | $1.22M | 100% |
| wstETH | $0.89M | 99.1% |
| WETH | $1.96M | 95.4% |
| USDC | $5.94M | 84.6% |
| AERO | $0.54M | 14.2% |
| rETH | $0.84M | 1.8% |
| LBTC | $2.14M | 0.3% |

Nobody can borrow there since, so the list of borrowers can't grow, and one count is enough until Moonwell changes something. One test wallet has a claim of $901,000 in the USDC market, for which the market shows 16% a year. $138,800 of it counts, and the interest is 0.

**Vaults.** 165 vaults on Ethereum and Base were opened on the same day. Most are sound. A few still name money in their total that is lost or lies in failed markets: Gauntlet USDC Frontier, Resolv USDC and Re7 USDC Core on Ethereum all of it, Clearstar USDC Reactor on Base 26%.

Almost all of it is interest at up to 800% a year that nobody will pay. On paper, one dollar lent at the start is now $42 in the msY market, $263 in the RLP market and $298 in the USR market.

**Example for point 5.** A public wallet lent USDC on Morpho Midnight and will get 25,319,471 USDC on 29 January 2027. It locked in 4.04% a year, which is 4.11% with compounding. Today the claim is worth about $25.22M. The order book would pay the same price, but only for the first 14.4M, so the page also says how much can be sold now.

## Profit

### Every rate in one form (rule 95)

A lender may give a rate per second, per block, with or without compounding. DeFiMon turns each one into a **simple yearly rate**, which is what one more month at the same rate pays, times 12.

| What the lender gives | Turned into a simple yearly rate |
| --- | --- |
| Rate per second `s` | `s × 31,536,000` (365 days, for every lender. Euler counts 365.2425 days, so its rate is multiplied by 365 ÷ 365.2425) |
| Rate per block | `rate × blocks in a year`, with the blocks that **the network really makes**, measured over its last 100,000 blocks. Compound v2's contracts still count one block in 15 seconds, and Ethereum makes one in 12, so its loans cost a quarter more than the contract's own yearly figure says |
| Yearly rate with compounding `y` (APY), also Pendle's Implied APY | `((1 + y)^(30 ÷ 365) − 1) × 365 ÷ 30` |
| A counter that grows: debt index, share price, exchange rate | `(now ÷ before − 1) × 365 ÷ days` |
| A price paid now and an amount due later | `(amount due ÷ price − 1) × 365 ÷ days left` |

A PT with an Implied APY of 15.34% then counts with 14.36%. With six times leverage that is almost 6 points of APR.

### Two yearly figures (rules 95 and 96)

`Monthly NPL = Σ supplied × price × rate ÷ 12 − Σ borrowed × price × rate ÷ 12`, and `APR = Monthly NPL × 12 ÷ net value`. Both formulas stay. What changes is that each figure takes **all** its rates from one period:

| Figure | Lending and loan rate | Growth of a savings coin | PT | Rewards |
| --- | --- | --- | --- | --- |
| **At today's rates** | Now | Now where the issuer publishes a rate for now, else the last 30 days, and the page says so | Today's Implied APY, as a simple rate | Today's campaigns |
| **Last 30 days** | From the lender's own counters, 30 days ago and now | Last 30 days | The rate at which it was bought when History knows it, else Not known | Not known, until History has them |

**Example.** The wallet 0xf34d…a6da holds $232.9M of weETH and owes $214.8M of WETH at Aave, with $18.1M of its own. weETH grew by 2.72% a year over 30 days. The loan costs 1.91% today and cost 2.17% on average over the same 30 days.

| | Earned a year | Paid a year | APR on own money |
| --- | --- | --- | --- |
| Shown now: 30 days for the coin, today for the loan | $6.35M | $4.09M | **12.4%** |
| Last 30 days for both | $6.35M | $4.66M | **9.3%** |

Other loans differ far more. On 26 December 2026 a wallet that borrows GHO against reUSD at Fluid had 11.8% at that day's rates and 2.0% over the last 30 days, because the loan cost 6.40% that day and 8.03% on average.

### What is and is not income

- **Interest is measured from the balance (rule 4).** The rate only spreads it over days. That is unchanged for History.
- **Interest that cannot be paid is not income (rule 89).** When the covered part is under 100%, the interest on that deposit is left out of Monthly NPL, of APR and of the statement. When the covered part falls, the loss is booked once, on the day it was found, on the line for liquidations and losses.
- **A lender's own rewards count (rule 99),** from the moment they can be claimed: COMP at Compound v3, CRV for staked LlamaLend shares, XVS at Venus. Merkl is counted already. **Owed is not the same as paid out.** On 26 December 2026 Compound's reward contracts were empty on all five networks that DeFiMon reads, and none of its markets there pays new COMP. The largest lender is owed 817 COMP, about $8,200, and the claim fails. So every claim is tried in a simulation, and only what would arrive is in net value. The rest stands beside it, like an uncovered deposit.
- **A price move is never interest.** A fixed-rate claim earns its locked rate every day. When the market's rate changes, its value moves, and that is a price result.
- **Interest paid in advance is spread over the term.** Who borrows on Midnight gets less than the amount due. The difference is the cost of the loan, day by day until the end.
- **No yearly rate on almost no own money.** When net value is less than 1% of what is supplied, APR shows "Not meaningful", and Monthly NPL stays.

## Risk

The label starts with the health factor and its bands. Interest and past prices can make it stricter, never milder ([below](#when-the-label-gets-stricter)). Beside it, every loan at every lender answers **the same six questions**. What cannot be read is Unknown, never "no danger" (rules 17 and 93).

| Question | How it is worked out | Warning |
| --- | --- | --- |
| **1. How far until a forced sale?** | Collateral falls: `1 − 1 ÷ health factor`. The borrowed coin rises: `health factor − 1`. Both are shown when the coin moves (rule 67) | The bands of the health factor |
| **2. Is it still safe at the market's price?** | `health factor × market price ÷ lender's price`. Shown beside the first figure, the label does not change | The lender's price is more than 1% higher, or the loan is healthy at only one of the two |
| **3. What does a forced sale cost?** | `part that is closed × penalty of that lender` ([table](#what-a-forced-sale-costs)) | |
| **4. When does time alone close it?** | Days until the health factor is 1 from interest alone, today and while the pool is full: `365 × ln(health factor) ÷ (loan rate − growth of the collateral)`. For a loan with an end date: the days left (rule 98) | Within 7 days (`losses.limits.daysToReact`) High risk, within 30 days Watch closely |
| **5. Can the money come out?** | Free coins of the market ÷ the wallet's deposit there, and whether a sale of the collateral at its real size pays the loan back | Less than the whole deposit |
| **6. Who can change the rules?** | The three facts in the protocol's description: who stands behind it, whose price decides, the way out | |

For a **deposit without a loan**, questions 1 to 4 are asked about the borrowers: the covered part, the price that the lender uses for their collateral, and what the sale of it would bring.

### When the label gets stricter

The same health factor means a different danger for every coin. Two years of daily prices, up to 26 December 2026, show how often a loan was closed within a week when it started at the limit of a band:

| Collateral of a dollar loan | From 1.1, where High risk ends | From 1.3, where Watch closely ends |
| --- | --- | --- |
| Gold | 1.8% of the weeks | 0% |
| BTC | 9.1% | 0.7% |
| ETH | 20.3% | 1.2% |
| SOL | 25.4% | 1.4% |
| UNI | 34.2% | 2.8% |
| AERO | 43.0% | 6.3% |

This was measured with one price a day and the limits of that time, 1.1 and 1.3. A study with hourly prices followed on 31 December 2026 and gave each kind of loan its own limits ([Risk limits from past prices](../risk/risk-thresholds-study.md)). The questions below stay.

The two limits fit BTC and ETH and are too mild for coins that move more. So the label now asks two more questions (rule 101). It becomes **High risk** when at least 1 in 10 past weeks, or 7 days of interest, would close the loan, and **Watch closely** from 1 in 100 weeks, or 30 days of interest. The bands themselves stay, and nothing gets a milder label.

- Coins that follow the dollar, ETH or BTC together are judged by interest only. Their prices almost never moved to 1.03 apart, and those that broke went through every band at once. That danger has its own test (rule 27).
- In 161 loans of the test wallets, two labels changed: loans against HYPE at a health factor of 1.15 went from Watch closely to High risk, because 12% and 16% of the past weeks would have closed them.
- Past prices are no forecast. In a test on the second of the two years with limits from the first, the 1% limit was passed in 0% to 4% of the weeks, and in 8% for gold.

### Staked BNB, HYPE and AVAX

A loan of WBNB against slisBNB was High risk below a health factor of 1.1, although both coins follow BNB, while the same kind of loan in ETH is High risk only below 1.01. The owner decided on 26 December 2026 that such loans get the limits of pegged pairs, and that their past prices can still make the label stricter. The table shows how often a staked coin fell against its own coin within a week. A fall of 2.9% closes a loan that starts at 1.03.

| Staked coin | Days of prices | Weeks with a fall of 2.9% or more | Worst week |
| --- | --- | --- | --- |
| weETH, for comparison | 730 | 0% | 1.7% |
| wstETH, for comparison | 730 | 0% | 2.0% |
| beHYPE | 181 | 0% | 1.9% |
| slisBNB | 727 | 0% | 2.9% |
| kHYPE | 529 | 0.2% | 2.9% |
| sAVAX | 730 | 1.0% | 4.4% |
| asBNB | 666 | 2.3% | 33.1% |
| wstHYPE | 661 | 2.3% | 8.6% |

The limits change only when at least 180 days of prices are known for every coin of the loan. Past prices keep asBNB and wstHYPE on stricter limits than the others. Four of 181 loans in the test wallets are of this kind. The largest owes $70.9M at a health factor of 1.023 and goes from High risk to Watch closely.

### The distance in every family

| Family | Health factor used | Checked against |
| --- | --- | --- |
| Shared pool, separate market, Euler, Fluid | `Σ collateral × lender's price × limit ÷ debt` | The lender's own function. A difference over 0.5% is Unknown |
| Efficiency mode (Aave, Spark) | The same, with the limit of the mode for the coins that belong to it | The same. It agreed within 0.1% in all 12 such loans of the test wallets, so the liquidation price can be shown |
| Sale in steps (Curve) | Two distances: until the price band, where the exchange starts, and until Curve's health is zero. The label keeps Curve's bands | `user_prices` and `health` of the contract |
| Fixed term | The first of the two: price, or date. The debt counts with the full amount due, as the contract does | The contract's own check |
| Loan from a treasury | Time, not price: `ln(limit ÷ debt) ÷ rate`. The usual bands do not apply | The contract's limit |
| Margin account | `owned ÷ (owed × required ratio)`, with the extra margin of each coin | The contract's account values |

**Why a treasury loan needs its own reading.** Every large borrower at Cooler Loans has a health factor of 1.01, which would be High risk everywhere else. The market price of the collateral plays no part. Interest of 0.50% a year needs about two years to close that gap. So the label counts those days, with the limits of rule 101: Watch closely from 30 days, High risk from 7. The first test wallet has 718 days left and shows Lower risk.

### What a forced sale costs

DeFiMon reads these figures on chain together with the position (`src/forced-sale.ts`). Until step 1 it used the real figure for Morpho and Lista only, and 5% of the whole debt for everyone else. The 5% stays for a lender whose rule could not be read:

| Lender | Penalty | What is closed |
| --- | --- | --- |
| Aave v3 | 4.5% to 10% by coin, 1% to 7.5% in efficiency mode (middle 2.1%) | Half. All of it when the health factor is 0.95 or less, or for loans under $2,000 |
| SparkLend | 4.5% to 10%, 1% to 2% in efficiency mode | Half, or all |
| HyperLend | 8% to 20% by coin, 5% in efficiency mode | As at Aave v3 |
| Compound v3 | 0% to 25% by coin. WETH 7%, wstETH 9%, COMP 25%. In the ETH market mostly 2.5% to 5% | Everything: the protocol takes all collateral and gives back the rest in the borrowed coin |
| Fluid | 0.1% to 5% (middle 2.5%) | Only what is needed |
| Euler v2 | Grows with how late the sale is, up to 15% off the collateral | Up to all |
| Aave v4 | 0.9 to 1 times the highest penalty of the coin, more the later the sale is | What brings the health factor back to 1.24 in the main market, about 1.01 to 1.03 in the others |
| Lido Lend | 0.6%, Morpho's formula at a limit of 98% | Up to all |
| Curve LlamaLend | The discount of the loan (`liquidation_discounts`) | Exchanged bit by bit between two prices of the loan (`user_prices`). A loan that has less than nothing left is closed |
| Morpho, Lista | `min(1.15, 1 ÷ (0.3 × limit + 0.7)) − 1`: 2.6% at a limit of 91.5%, 4.4% at 86% | Up to all |
| Venus | 10%, and 4% for coins of the BNB group. Read for each wallet and coin | Half at a time, however low the health factor is |
| BENQI, Moonwell | 10% | Half at a time |
| Compound v2 | 8% | Half at a time. A loan from a market that was closed for good: all of it, at any time and at any health factor |
| Flux | 5% | Half at a time, only by wallets that may hold OUSG |
| Morpho Midnight | `1 ÷ (1 − 0.3 × (1 − limit)) − 1`: 4.4% at a limit of 86%. After the last day it grows from 0 to that in one hour | What brings the loan back to its limit, or all of it when little would be left. After the last day all of it, whatever the health factor is |
| Curvance | Grows the later the sale is, by coin: 1.3% to 1.5% for wsrUSD, 2.5% to 3.0% for earnAUSD, 3.5% to 4.0% for MON, 6% to 7% for WBTC | 40% right at the limit, more the further the health factor falls, and all of it from 0.5% to 4% under the limit down |
| Dolomite | 5% × (1 + extra of the coin behind the loan) × (1 + extra of the coin owed). On Ethereum an account can have its own: 4% for dollars against dollars, 7% for BTCcx, 15% for WLFIcx | Half down to a health factor of 0.95, all of it below. Loans against GM and GLV always as a whole. Only by bots that Dolomite let in |
| Cooler Loans | Everything behind the loan: the treasury keeps all gOHM, and the debt is gone. With gOHM at $3,740 that costs about 17% of the collateral | All of it, once the debt passes the limit |

For the ETH loan in the example above, the flat 5% gave a cost of $10.7M. The real rule is 1% of half the loan: $1.1M.

## One form for every lender

The method becomes a block in the lender's description file, `config/protocols/<lender>.json`. The build refuses a lender with a loan and without this block. A new lender of a known family then needs a description and test wallets, and no new accounting.

```json
"lending": {
  "family": "shared-pool",
  "account": "Everything the wallet has in one pool: many coins, one health factor.",
  "forcedSale": {"by": ["price"], "closes": "Half. All of it from a health factor of 0.95, or when the loan or its collateral is under $2,000.", "penalty": "getReserveConfigurationData(address) for each coin, or its category in efficiency mode."},
  "health": {"own": "getUserAccountData(address)", "how": "The lender’s own figure is used. Without it the health factor is Unknown."},
  "rate": {"given": "per year, simple", "yearDays": 365, "counter": "getReserveNormalizedVariableDebt(address)"},
  "losses": {"read": "getReserveDeficit(address)", "how": "Loans that nobody pays back become the deficit of that coin. It is spread over nobody until Aave makes up for it, so whoever leaves first gets everything."},
  "ownRewards": null,
  "recourse": false,
  "checked": "2026-12-26",
  "evidence": ["https://github.com/aave-dao/aave-v3-origin/blob/main/src/contracts/interfaces/IPool.sol", "https://aave.com/docs/aave-v3/smart-contracts/pool"]
}
```

`ownRewards: null` means "checked, there are none". A missing field stops the build. A lender that only History reads (Aave v1 and v2, Fraxlend, Maker, Synthetix) has only its family and the reason (`onlyHistory`), because no risk is shown for it. **Built in step 6,** together with `tests/lenders.test.ts`, which runs the tests 7 to 9 and 15 to 17 for every lender with such a block. Limits go to `config/config.json` under `lending`: the 1% gap between prices, the 0.5% tolerance of the health factor, the 1% of own money under which APR is not shown, and the covered part under which a deposit is marked.

## What differs today

Checked in the code and with the live figures of the test wallets. "Yes" means it already follows this page. "Covered part" means that rules 88 and 89 are followed.

| Lender | Balances and health | Forced sale tested | Real penalty | Deposits in failed markets | 30 days for both sides | Own rewards |
| --- | --- | --- | --- | --- | --- | --- |
| Aave v3, Horizon | Yes | Yes, since step 1 also in efficiency mode | Yes | Deficit of the pool, since step 6 | Yes, since step 3 | Merkl |
| Aave v4 | Yes | Yes | Yes | Deficit of the hub, since step 6 | Yes, since step 3 | Merkl |
| SparkLend, Spark savings | Yes | Yes, since step 1 also in efficiency mode | Yes | The pool keeps no count | Yes, since step 3 | Merkl |
| HyperLend | Yes, with HyperLoop positions, since step 7 | Yes | Yes | Deficit of the pool, since step 7 | Yes, since step 7 | Merkl. The rebate for staked HPL is named and not counted |
| Venus | Yes, with groups of similar coins and VAI loans, since step 8 | Yes | Yes | Ethereum and Arbitrum: `badDebt` of the market. BNB Chain keeps no count | Yes, since step 8 | XVS and Prime, since step 8 |
| BENQI | Yes, since step 8 | Yes | Yes | The markets keep no count | Yes, since step 8 | QI and AVAX, since step 8 |
| Compound v2, Flux | Yes, since step 8 | Yes | Yes | The markets keep no count | Yes, since step 8 | COMP, since step 8. Flux has none |
| Moonwell | Yes, since step 8 | Yes | Yes | Covered part, counted by DeFiMon from every borrower's account, since step 8 | Yes, since step 8 | WELL and USDC, since step 8 |
| Morpho Midnight | Yes, with today's value beside the amount due, since step 9 | Yes, and the last day too | Yes | Covered part, since step 9. A loss that was taken already is in the balance | Yes, the rate is locked | None |
| Cooler Loans | Yes, since step 10a | Not by price. Days of interest until the limit | Yes, all that is behind the loan | No wallet lends there | Yes, the rate is fixed | None |
| Curvance | Yes, since step 10b. Both coins of a market can be lent and pledged | Yes, with the part that its auctions take off the limit | Yes | Covered part, since step 10b, also when the deposit is pledged. A loss that was taken already is in the balance | Yes, since step 10b | Merkl |
| Dolomite | Yes, since step 10c, with borrow positions and vaults | Yes, with the limits that Dolomite gives single accounts | Yes | Covered part, since step 10c. Its books name no loss | Yes, since step 10c | Merkl |
| Morpho markets and vaults | Yes | Yes | Yes | Covered part, since step 2 | Yes, since step 3 | Merkl |
| Compound v3 | Yes | Yes | Yes | Reserves below zero, since step 6 | Yes, since step 3 | COMP, since step 5b |
| Fluid | Yes | Yes | Yes | Not read | Yes, since step 3 | Merkl |
| Euler v2 | Yes, since step 5b also deposits in sub-accounts that back no loan | Yes | Yes | Yes, also where the claim is pledged for a loan. Euler's public index lists the loans, the contracts confirm them | Yes, since step 3 | Merkl |
| Lista | Yes | Yes | Yes | Upper limit of the covered part, since step 2 | Yes, since step 3 | Not checked |
| Lido Lend | Yes | Yes | Yes | Covered part, since step 2 | Yes, since step 3 | Not checked |
| Curve LlamaLend | Yes, with Curve's own health | Yes, since step 1, with Curve's two prices | Yes | Not read | Yes, since step 3 | CRV, since step 5b |

### The differences, and what to do

Ordered by how much they change what a person sees.

| # | Difference | Measured | Proposal |
| --- | --- | --- | --- |
| 1 | **Fixed in step 2,** and at Euler on 30 December 2026. A deposit in a failed market counted in full while the market's price source answered, with its unpaid interest as Monthly NPL, and as zero when it was silent. New deposits there are not suggested (rules 48 to 51), but old ones looked excellent | $1.48 billion of claims in four markets, a sale of what is behind them brings $0.2M. One wallet showed a net value of $10.0M and an APR of 782%, and $11 can be paid back. Another: $1.99M counted as zero, $42,000 of it is covered | Rules 88 and 89 |
| 2 | **Fixed in step 1.** In efficiency mode the limit of the collateral was not passed on, so the tests saw no way to a forced sale. Curve has no health factor, so it was skipped. The page then said that nothing is sold by force | 30 of 30 Aave v3 and Spark loans in Cookbook, $854M of debt. A test wallet with $18.1M of its own: ETH staked at ether.fi falls 10% against ETH, and the answer is still "no forced sale" | Use the verified limit that is already read (`lltv`). For Curve use its own prices. Show the liquidation price in efficiency mode too |
| 3 | One APR from different periods | 12.4% against 9.3% in the example | Rules 95 and 96 |
| 4 | PT yield counts with compounding, all other yields without | 56 leveraged PT positions: 38.8% shown, 34.2% on the same basis, up to 15.6 points apart | Rule 95, if the owner agrees |
| 5 | The lender's price is described per protocol and not compared per loan | 304 loans: 52 over 0.5% apart, 34 over 1%, 4 over 3%. Six have a health factor over 1 only at the lender's price. **Fixed in step 4** | Rule 92 |
| 6 | **Fixed in step 1.** A forced sale cost 5% of the whole loan everywhere except at Morpho and Lista | Real figures from 0.1% to 25% | Rule 94 |
| 7 | **First half fixed in step 2.** With bad debt the whole position disappeared from the totals, also deposits that back nothing. At Aave, Compound and Fluid a broken price source does not count as bad debt, elsewhere it does | From the code | Rule 90. **Kept in step 6:** many coins stand behind such an account, so one silent price source makes the position Unknown and the totals partial, but it proves no bad debt |
| 8 | **Fixed in step 1.** The test "a month of fast rising prices" appeared only for wallets with trades on margin, not for a loan in a coin that moves | From the code | Rule 67 for loans too |
| 9 | COMP, CRV and other rewards of the lender itself are missing, while pools do count their gauge rewards | $8,200 owed to the largest Compound lender, which its contract can't pay out. A Curve depositor had 3,116 CRV waiting, and these can be claimed. **Fixed in step 5b** | Rule 99 |
| 10 | Each lender brings its own dollar price, so one coin can have two prices in one wallet | 41 cases in Cookbook, the largest 0.40% (sUSDai at Fluid and Morpho), the others under 0.1%. **Fixed in step 4** | Rule 91 |
| 11 | Fluid positions that hold shares of a trading pool do not show the trading income, while the same share in a wallet does | From the code. **Fixed in step 5a** | Two readings of the share, as rules 42 and 43 |
| 12 | A deposit in an Euler sub-account that backs no loan is not found | Found in 3 sub-accounts of 2 test wallets, all small. **Fixed in step 5b** | Read all known vaults for each sub-account that ever had a loan or collateral |
| 14 | Four Compound markets on Ethereum were not read: USDT, USDS, wstETH and WBTC | $148.4M lent in the USDT market. One lender there has $10.0M. **Fixed in step 5b** | Read every market of a lender on a network, or name what is left out |
| 15 | Staked HYPE and staked AVAX counted without what they gain on the coin behind them, so a loop looked like a loss | kHYPE 1.95%, wstHYPE 1.82%, beHYPE 2.01% and sAVAX 4.43% a year. **Fixed in step 7** | Read the growth of every staked coin that lenders take |
| 16 | savETH's growth had the wrong sign, because the price feed named savETH / avETH answers how much savETH one avETH is | −4.3% a year instead of +4.4%. Found with a test wallet at Dolomite: its loop of $2.8M looked like a loss. **Fixed with step 10c** | A growth rate is read from the coin's own vault where there is one. All 60 feeds of this kind were checked, and this was the only one the wrong way round |
| 13 | Euler's year has 365.2425 days. The 30-day average of a loan uses a logarithm, a savings coin does not | 0.07% of the rate, and 0.04 points at 10% | The conversion table |

## Lending protocols worth adding

[DefiLlama's list](https://defillama.com/protocols/lending) on 25 December 2026, deposits with the lent part included. On DeFiMon's 12 networks lenders hold $51.5 billion. DeFiMon already reads the largest: Aave v3 $21.6 billion, Morpho $12.0 billion,
SparkLend $4.6 billion, Hyperliquid Earn $2.0 billion, Maple $1.7 billion, Aave v4 $1.6 billion, Compound v3 $1.4 billion, Fluid $1.0 billion, Lista $0.9 billion.

| Order | Protocol | Deposits | Network | Family | Why | Work |
| --- | --- | --- | --- | --- | --- | --- |
| **1, built** | **HyperLend** | $378M | HyperEVM | Shared pool | It is a copy of Aave v3. Aave's account function gave the figures of both test wallets | Small: addresses, coins, description |
| **2, built** | **Venus** | $969M | BNB Chain, Ethereum, Arbitrum | Shared pool | The largest lender that DeFiMon does not read. 55 markets in one contract | Medium: a new reader for Compound v2's code |
| **3, built** | **BENQI, Flux, Compound v2, Moonwell** | $97M, $78M, $69M, $13M | Avalanche, Ethereum, Base | Shared pool | Served by the Venus reader. Compound v2 and its many copies are the oldest family of lenders | Small after Venus |
| **4, built** | **Morpho Midnight** | $213M, of which $101M was due on 25 December | Ethereum, Base | Fixed term | Fixed rate and end date, from the company behind Morpho, and through the same data service. It started in July 2026. It gives DeFiMon the fixed-term family | Medium: a new kind of claim and loan |
| **5, built** | **Cooler Loans** | $298M | Ethereum | Loan from a treasury | One contract, one coin each way, 0.50% a year. Without its own reading the risk would be wrong | Small |
| **6, built** | **Curvance** | $223M on 28 December, with $80M lent out | Monad | Separate market | Loops of savings dollars such as wsrUSD against AUSD, which is what most DeFiMon wallets do | Medium: a new reader |
| **7, built** | **Dolomite** | $241M on 28 December, with $90M lent out | Ethereum, Arbitrum | Margin account | Many small accounts per wallet, 78 coins on Arbitrum. $137M of the deposits are the collateral of two large accounts on Ethereum | Medium: a new reader |
| Later | Fira | $445M | Ethereum | Fixed term | Most of it, about $409M, is one market with one lender, Usual's own treasury. The fixed-rate markets for users are still small | After Midnight |
| Later | Tydro | $639M | Ink | Shared pool | It runs Aave v3's code, but DeFiMon does not read the network Ink yet | Small, together with the network |

**Not recommended now:** the lending market of EtherFi ($379M, accounts of its payment card), Arkis ($89M) and cap ($122M), which lend to companies and funds under contracts outside the chain, and Aave v2 ($89M), which is being closed. JustLend, Kamino and Jupiter Lend are large but run on Tron and Solana, which DeFiMon does not read.

## Test wallets

Mostly the largest users of each lender whose accounts are normal wallets, not contracts, and two wallets for the failed markets. "Lender's own figure" was read on chain with the lender's functions, not with DeFiMon.

| Lender | Wallet | What it tests | Lender's own figure | Positions seen today |
| --- | --- | --- | --- | --- |
| Aave v3 | `0x7cd0b7ed790f626ef1bd42db63b5ebeb5970c912` | Many coins in one account | collateral $634.01M, debt $279.79M, health 1.9261 | 1 |
| Aave v3 | `0xf34d97c680803358a468e3c56337defaf85ca6da` | Efficiency mode for ETH: weETH against WETH | collateral $233.15M, debt $214.80M, health 1.0311 | 1 |
| Aave v3 | `0x68e7e72938db36a5cbbca7b52c71dbbaadfb8264` | Efficiency mode on Ethereum and Plasma, with eight Morpho markets beside it |  | 13 |
| Aave Horizon | `0xd7583e3cf08bbcab66f1242195227bbf9f865fda` | A fund as collateral, and loans in efficiency mode on Plasma and Monad |  | 17 |
| Aave v4 | `0xa33e1f748754d2d624638ab335100d92fcbe62a2` | The same kind of loan on Ethereum and Arc |  | 7 |
| Aave v4 | `0x6cc60a0b57bc882a0471980d0e2d4ad7ddf3c4bd` | Three kinds of ETH as collateral, and a deposit without a loan |  | 11 |
| SparkLend | `0x5ffcdb28b8cc958afe052947d43cb6af04833c37` | Largest account | collateral $305.22M, debt $113.82M, health 2.2679 | 1 |
| SparkLend | `0xee2826453a4fd5afeb7ceffeef3ffa2320081268` | A smaller loan, with savings beside it | collateral $33.43M, debt $15.09M, health 1.8612 | 5 |
| Morpho | `0x55fa9aac40af97faab697cc74d4da452abf0272c` | 15 markets, 9 Fluid positions |  | 25 |
| Morpho | `0xaa34d20be3f9623ccf5bff53ef4dfa765c3f5dd5` | Three loans under 1 at the market price, healthy at the lender's. Almost no own money |  | 19 |
| Morpho | `0x086eb9c2b14dd657ae77d07df9115a2f946ce327` | Funds as collateral on Robinhood Chain |  | 10 |
| Fluid | `0x52a871f831b29a7dadd460d6fcc6a045b38cd777` | Seven position NFTs |  | 7 |
| Fluid | `0x4cf145831395732a147f23dbd1ecdac0572662fe` | Loans against one coin and against pool shares, and lending deposits |  | 10 |
| Compound v3 | `0xc1d45a5c1acf5705ae7427aa334e44b1cca955da` | Borrower | debt $6.02M | 1 |
| Compound v3 | `0x7f714b13249bed8fde2ef3fbdfb18ed525544b03` | Lender with 817 COMP to claim | lent $80.10M | 1 |
| Compound v3 | `0x910c62c9e662b266e7a2fad9d4802aa78d3acb81` | A small loan |  | 3 |
| Euler v2 | `0x4352cc849b33a936ad93bb109afdec1c89653b4f` | Sub-accounts on several networks, one loan of $10.4M |  | 15 |
| Euler v2 | `0xdf81987465681d0515058fe0a47a3bd174012730` | Six lenders in one wallet |  | 21 |
| Curve LlamaLend | `0x1da3dd644dceab11e08e0b31b2eeafea59cddaa4` | sreUSD against crvUSD |  | 4 |
| Curve LlamaLend | `0x2a691723fa94b2e38c1cda37dc64c7298f73378d` | Two loans, one marked High risk |  | 15 |
| Lista | `0x7c6211ab60fda17eecb0f7f5d3d252dcb84924c8` | Two loans on BNB Chain |  | 6 |
| Lido Lend | `0x0c883bacaf927076c702fd580505275be44fb63e` | One loan, with Aave v3 and v4 beside it |  | 6 |
| Failed markets at Morpho | `0x8f25818ff64be1abee91abca70c306b33b602062` | Deposit in the RLP / USDC market | claim $9.90M, about $7 can be paid back | 7 |
| Failed markets at Morpho | `0x5321d7296fe0e7cae533a090dcda6e00f0499df0` | Deposit in the msY / USDC market, whose price source is silent | claim $2.01M, about $430 can be paid back | 13 |
| Vaults with losses at Morpho | `0xca1cc5f323d3b8f7f4dd852eb437307c237ff550` | One sound vault and one that has lost everything | Usual Boosted USDC $106,500 counts in full, Gauntlet USDC Frontier $53,600 on paper counts as zero | 6 |
| Vaults with losses at Morpho | `0xe9f5c6a8cb558a697a501f12a9245646d30999bf` | The same with two others | Yearn USDC $5,260 counts in full, Re7 USDC Core $5,200 on paper counts as zero | 3 |
| **HyperLend** | `0x6adbdaae3f9fa8761b83aef4aeb0bf1352a451be` | A loan with a wide margin | collateral $2.38M, debt $1.38M, health 1.2746 | 3 |
| **HyperLend** | `0xc853e78877c758cc43ad152726cb593f03d23030` | A loan closer to its limit | collateral $1.69M, debt $1.08M, health 1.1177 | 5 |
| **HyperLend** | `0xc6b13838597d8ccb0441b6aa85ca9b394b646505` | The largest HyperLoop position, held by a contract of its own | collateral $187,291, debt $156,128, health 1.0800 | 1 |
| **Venus** | `0x751d833e461a1a4d7c3431d512ac4245df7f0a03` | asBNB against BNB in the BNB group: limit 92%, penalty 4% | health 1.1094 | 6 |
| **Venus** | `0x7b5f21e7ae2ca5c299f5e68cc667366b98b841f0` | Shares of Venus's own USDT vault as collateral, unpaid Prime rewards |  | 1 |
| **Venus**, Ethereum | `0x4c12e6d788645d0267f2bbfb9d41fa4dac6d7ac1` | Deposit in the USDC market, of which 84% is lost |  | 3 |
| **Venus**, Arbitrum | `0x6e55545472296325a726b9f3fd5a349e212cf082` | A loan far from its limit | health 2.835 | 6 |
| **Flux** | `0x001f1d6bc2ef18658b54db5c5d09812816eee3f8` | OUSG as collateral, 96% of all loans at Flux | collateral $39.37M, debt $34.84M, health 1.0397 | 1 |
| **Moonwell** | `0x403de9b413c03263501f8aae978955a26c99fe6d` | Deposit of USDC in a market with losses and no free coins | claim about $901,000 | 1 |
| **Moonwell** | `0xbb9e3a2728ac4a17432b22558f1895aac83987ff` | A loan under 1 that nobody closes | health 0.785 | 2 |
| **Venus** | `0x3e8734ec146c981e3ed1f6b582d447dde701d90c` | 13 markets in one account | supplied $32.64M, debt $9.60M, $14.47M more could be borrowed | 9 |
| **Venus** | `0xe88ab6fa7f02c3ed96985de5e50cca7ceea54d4e` | A loan at about half of its limit | supplied $17.72M, debt $7.97M, $6.20M more could be borrowed | 1 |
| **Venus** | `0x4c3d4ea508c54009c198eef099ea7331ce845dc8` | Deposit that is not collateral | supplied $113.45M, no debt, nothing can be borrowed | 1 |
| **Venus** | `0xcad8375d6fdfbb558121efe0f0d7b48f4caaeca3` | A large account in the core pool on BNB Chain |  | 1 |
| **Venus**, Ethereum | `0x7852f22cefa8bd0d6a38a6dc3f76e6e88c091a7c` | A loan in the core pool, with many other lenders beside it |  | 15 |
| **Venus**, Ethereum | `0x2f1932594797bae5c9c376d6d73226ffcc4ec73b` | A second loan in the core pool |  | 11 |
| **Flux** | `0x31c53b7f347659fda9714345789174ac2ff1dacd` | A second OUSG loan close to its limit | health 1.0276 | 1 |
| **Moonwell** | `0xb641c79ac444c68ab29ea2435f7912c289f9d5de` | A loan just under 1 | health 0.963 | 1 |
| **Benqi** | `0xf47a93ba9d9cdc028a45840dd70eb189b0170e17` | A loan far from its limit | supplied about $622,000, debt about $198,000 | 2 |
| **Benqi** | `0x71b9e20a2ddb80eb3b2f7a800cb7b039948283df` | A loan closer to its limit | supplied about $140,000, debt about $70,000 | 1 |
| **Compound v2** | `0x6217c008da6ea46b6db500695287d77d03f79a42` | A loan far from its limit | supplied $1.14M, debt $0.23M | 1 |
| **Compound v2** | `0x73dc936eb57cc024f2a21c2ba3549e7328baa3f1` | A loan closer to its limit | supplied $1.77M, debt $1.11M | 1 |
| **Morpho Midnight** | `0x2bf5d9a2326ad3c5ef8208f91af79c3ca1f0f67c` | Lender at a fixed 4.04% a year. Others would buy a part of the claim today | 25,319,471 USDC due on 29 January 2027 | 26 |
| **Morpho Midnight** | `0xb561b1e79e448bc3a7ac4dc377eeecbc99505f60` | Borrower of the same market, against cbBTC | 25,097,562 USDC owed on the same day, health 1.4496 | 4 |
| **Morpho Midnight** | `0xad8bf9037834a6987ceab4763710971a8cfd11b7` | A loan closer to its limit, against wstETH | 1.4M USDC owed, health 1.335 | 5 |
| **Morpho Midnight**, Base | `0xa998d6416846218547d4bd6660f053a763846778` | A small loan against cbBTC | $102,000 owed, health 2.043 | 1 |
| **Cooler Loans** | `0x0430c0cd447397d5411aea19933165bd96c46fe3` | A large loan 1% under its limit | 477.3 gOHM, debt $1,490,748, limit $1,505,472 | 1 |
| **Cooler Loans** | `0x2a6bf8a714acdbe9d6e9dd1753ca09b8e7d95328` | A second loan, also 1% under its limit | 796 days of interest until the limit | 1 |
| **Curvance** | `0xf27732351024f7d9a9da128311e13bfa183bde8e` | A loop of savings dollars, earnAUSD against AUSD | collateral $21,184, debt $19,360, health 1.0460 | 3 |
| **Curvance** | `0x7a608ae1d67a085f8d93b01fc32a29677639c9b1` | Three loans in three markets, against MON twice and against ezETH | health 1.2415, 1.2312 and 1.0436 | 15 |
| **Curvance** | `0xcf7e7c56614b6e22b0043895a37e3858971ec904` | The largest of the 120 accounts looked at | collateral $2.39M, debt $1.45M, health 1.5071 | 16 |
| **Curvance** | `0x47a4a2a1382cfa2c45749372bc3c1f2fa870398a` | A loan close to its limit | health 1.0179 | 5 |
| **Curvance** | `0x289c204b35859bfb924b9c0759a4fe80f610671c` | The largest lender, in three markets that are 91% to 98% lent out | lent $69.8M | 4 |
| **Curvance** | `0x4bef092cd5391ac4c45f4e8b6d7d6ebfea93f506` | A pledged deposit in the failed eBTC / WBTC market | 5.2834 WBTC on paper, about 0.05% can be paid back | 7 |
| **Curvance** | `0x19d024a2efc236524224d5c2d89d973f816d3e6d` | A loan against such a deposit: healthy for the lender, a bad debt at real prices | health 2.866, 1 eBTC owed | 1 |
| **Dolomite** | `0x310766f4cd537eea2ee789c595b004ae70500c1f` | Bitcoin in custody against USD1 and USDC, with limits of its own | collateral $102.5M, debt $49.0M, health 1.6717 | 1 |
| **Dolomite** | `0xdc388af5d78f49a4bfe5cd9af4e4a25105c00d4e` | A loan past its limit that is still open | collateral $34.4M, debt $26.0M, health 0.7938 | 1 |
| **Dolomite** | `0x37e1bf9ab62e523f358dafaca86151519f0a2f8d` | The largest lender of USD1, a coin that is lent out completely | claim 51.67M USD1, about 66% can be paid back | 1 |
| **Dolomite** | `0x5be9a4959308a0d0c7bc0870e319314d8d957dbb` | Dollars against dollars, with limits of its own | collateral $5.40M, debt $3.82M, health 1.2717 | 2 |
| **Dolomite** | `0x3d461625dc02f1d4c8b14601439357be2ec07904` | Savings ETH against WETH in a vault of the wallet | collateral $2.61M, debt $2.00M, health 1.0436 | 3 |
| **Dolomite** | `0xc0bb26dce66f9befd500eb75842506025956d584` | The balance beside a loan with three coins behind it | lent $2.09M, collateral $1.49M, debt $0.22M, health 5.12 | 3 |
| **Dolomite** | `0x2d83d947e46d1baba92db00f40eadc4bb2a32966` | Eight accounts, five of them loans against GM and GLV, each in a vault | health 1.2253, 1.1328, 1.1521, 1.1246 and 1.1365 | 9 |
| **Dolomite** | `0x47346c16a52e2f6b654daf69835b0186aca11bb9` | Staked GMX and WBTC against USDC in a vault | health 1.2415 | 2 |

Names in bold are the lenders added with this specification. DeFiMon reads all of them now. The last column counts the lending positions that DeFiMon found in the wallet at all lenders it reads.

**Where they are saved.** All 69 wallets were checked on the live site between 25 and 28 December 2026 and are in wallet-history. 41 of them have at least 3 lending positions, which is the rule for test-cases (`testCases.minimumPositions`), and are saved there too. The other 28 are not in test-cases: the largest accounts at a lender are often a single position.

## Acceptance tests

Each lender passes the same tests before it is shown. Numbers 1 to 5 run on the test wallets at one block, the others on made-up accounts with results worked out on paper.

1. **Balances:** every deposit and debt equals the lender's own function, to the smallest unit.
2. **Net value:** within 0.1% of the lender's own total when the lender's prices are used, and within the difference of prices otherwise.
3. **Health factor:** within 0.5% of the lender's own. Otherwise it is Unknown.
4. **Rates:** a counter read now and a day ago gives the rate that is shown, within 0.1 points when the rate did not move.
5. **30 days:** the average agrees with the lender's page or DefiLlama within 0.1 points.
6. **Efficiency mode:** weETH worth $233.15M at Aave's price against a WETH debt of $214.80M, limit 95%, is sold by force after a fall of 3.0%.
7. **A debt coin that rises:** $1,000 USDC with a limit of 80% against $500 of ETH closes when ETH rises 60%.
8. **Failed market:** a claim of $1,000 with a covered part of 2% adds $20 to net value and nothing to Monthly NPL. When the covered part is not known, the value is Unknown and the claim is shown.
9. **Bad debt:** collateral $80, debt $100, and a free deposit of $50 in the same account give $50, not −$20, not $30 and not zero.
10. **Fixed term:** 1,000 USDC due in 73 days at 5% are worth 990.10 USDC. A debt with the same terms is the same amount with a minus. After 73 days both are 1,000.
11. **End date:** a healthy loan that ends in 6 days has a warning. A day after the end it is Liquidatable.
12. **One form of rate:** 12% with compounding becomes 11.39%.
13. **Penalty:** a loan of $1,000 at 1% that is closed by half costs $5.
14. **Treasury loan:** a health factor of 1.01 without a market price does not give High risk.
15. **No own money:** supplied $1,000, owed $995 shows no APR.
16. **One price:** the same coin at two lenders in one wallet check has the same dollar price.
17. **Unknown:** when one reading fails, the figure is Unknown and the total says that it is partial. It is never zero.

## Building it

Each step is a pull request of its own and is useful without the next one. The owner approved steps 1 and 2 on 25 December 2026, and all others with the open decisions on 26 December.

| Step | What | Changes a figure people see |
| --- | --- | --- |
| 1, **built** | Loans in efficiency mode and at Curve are tested for a forced sale. Liquidation price in efficiency mode. Real penalties for every lender. Loans in a coin that moves are tested for a rise | Possible losses, liquidation price |
| 2, **built** | Deposits in failed markets of Morpho, Lista and Lido Lend, and in vaults that lent there, count with their covered part, and their interest is not income. The claim on paper stands beside it. Bad debt no longer hides free deposits. History leaves such a direct deposit out by name, because its balance grows on paper only | Net value, Monthly NPL, APR |
| 2b, **built** | A failed market counts with what exchanges pay for its collateral, price drop included, and no longer with a price list | Net value of such deposits |
| 3, **built** | One form of rate and the 30-day figure beside today's. Rewards of the last 30 days are not known yet, so the second figure is without them | APR, a second figure |
| 3b, **built** | Interest and past prices can make a risk label stricter | Risk label |
| 3c, **built** | Pegged limits for loans within BNB, HYPE and AVAX, with past prices able to raise the label (`riskLevels.alsoPegged`) | Risk label of loans within one of these coins |
| 4, **built** | One price for one coin, the health factor at the market's price beside the lender's, and what a sale of all collateral of a loan brings today | Net value of coins without a Chainlink price, by 0.2% to 5% in 21 of 142 loans, and a new line in the details |
| 5a, **built** | Trading income of Fluid's pool shares on a line of its own, and in the yearly rate of the last 30 days | The second yearly figure, which was Not known for these positions |
| 5b, **built** | COMP and CRV that can be claimed, tried and not assumed. Deposits in Euler sub-accounts that back no loan. Compound's USDT, USDS, wstETH and WBTC markets on Ethereum. The yearly rate of CRV for staked shares is not in APR yet | Net value |
| 6, **built** | The `lending` block in every lender's description, and the same tests for each. The open losses of shared pools. No APR on almost no own money | A notice beside deposits in such a pool. Aave's WETH on Arbitrum and Ethereum is no longer suggested for lending |
| 7, **built** | HyperLend: core pool and HyperLoop positions. One table of all pools with Aave v3's code, so the next copy needs one line. What staked HYPE and staked AVAX earn | New protocol. Supply APR and Monthly NPL of positions with kHYPE, wstHYPE, beHYPE and sAVAX |
| 8, **built** | Venus on BNB Chain, Ethereum and Arbitrum, BENQI, Compound v2, Flux and Moonwell with one reader. The losses of Moonwell and of Venus on Ethereum. What OUSG, slisBNB, asBNB and Venus's own vault shares earn | New protocols. Supply APR and Monthly NPL of positions with those coins |
| 9, **built** | Morpho Midnight on Ethereum, Base, Arbitrum, Arc and Robinhood Chain, and with it the fixed-term family: today's value, the end date as a second way to a forced sale, what can be sold before it. History names such a position and does not replay it | New protocol |
| 10a, **built** | Cooler Loans, and with it the loan from a treasury: the days until interest reaches the limit take the place of the health factor in the label. History names such a loan and does not replay it | New protocol |
| 10b, **built** | Curvance: every market of two coins, its forced sale that grows step by step, its moving loan rate, and the covered part of deposits in its failed eBTC market, also when they are pledged. History names such a position and does not replay it | New protocol |
| 10c, **built** | Dolomite on Ethereum and Arbitrum, and with it the margin account: every borrow position and vault of a wallet, limits of single accounts, and the covered part of a coin that is lent out completely. History names its contract and does not replay it | New protocol |

For each new lender: balances and risk first, then the rate after a loan ([interest rate models](interest-rate-models.md)), History, and Recommendations last, after the tests of rules 48 to 53.

## Traps

- **A position can belong to a contract instead of the wallet.** HyperLoop opens a contract for each of its loops, 296 of them held money on 26 December 2026. The contract can be handed to somebody else, and HyperLoop's list keeps naming the first owner, so the contract itself has to be asked who owns it.
- **A lender's price of a staked coin can follow its exchange rate.** HyperLend counts kHYPE and wstHYPE so. When exchanges pay less, no loan is closed, but the collateral brings less in a sale (rule 92).
- **A rate per block needs the blocks of today.** The yearly number of blocks inside a contract can be years old (see [the table of rates](#every-rate-in-one-form-rule-95)), and networks change their pace: BNB Chain made one block in 3 seconds when Venus started and makes more than two in a second now.
- **A loan can be closed at any time, at any health factor.** Compound v2 calls a market deprecated when its limit is 0, borrowing is closed and all interest is kept. Then anybody may close any loan from it as a whole and take 8% more collateral. Venus has a switch for the same. Such a loan is Liquidatable now, whatever its health factor says.
- **A market's books can be silent about a loss.** Moonwell's markets still count the stolen $11 million as loans, with interest that nobody pays, so they promise lenders 16% a year and more. Only the accounts of the borrowers show it.
- **A deposit is not always collateral.** At Venus and Compound v2 a coin backs a loan only after the wallet has "entered" its market. One test wallet has $113M of BNB at Venus and could borrow nothing. The same is true for Aave's switch per coin.
- **Compound v2's prices have different units.** The price has `36 − decimals of the coin` digits. Interest is added only when somebody uses the market, so the stored debt is behind. `getAccountSnapshot` has the same delay, minutes at Venus and longer at Compound v2.
- **Venus has two kinds of limit:** a separate, higher one for groups of similar coins, and one per coin. The account's own function already uses the right one.
- **`total supplied` minus `total borrowed` is not always free money.** Fluid and Aave v4 also limit how fast coins can leave.
- **A market's collateral cannot be read in one step at Morpho.** One contract holds the collateral of all markets, so its balance is only the most that can stand behind one of them. For the second msY market that limit says 44%, and the single loans say 5.6%.
- **The books of a market can name collateral that is gone.** Morpho's RLP / USDC market names 119 times the RLP that the contract holds. Both have to be read.
- **A vault can hide a failed market.** Its share price stays high until the vault's manager writes the loss off. Morpho's vaults of version 1.1 keep lost money in their total for good, also after the failed market has left their list. The markets and the idle money have to be added up and compared with that total.
- **Midnight's debt has no interest that grows.** The whole amount is owed from the first day, so the health factor counts all of it. Its order book can be thin: a claim of 25.3M USDC met offers for 14.4M. Nobody offered to sell claims, so the borrower of 25.1M USDC could not buy the debt back early that day.
- **A fixed-rate loan can move by itself.** On Midnight a borrower can arrange that the loan goes to a normal Morpho market in a window before the last day. Somebody has to start the move, and DeFiMon does not see the arrangement, so it keeps warning about the date.
- **The last day comes for a whole market at once.** $100.8M was due on 25 December 2026 at 15:00 UTC. A lender who does not take the money out earns nothing from then on.
- **Fira's largest market looks like a lending market and is not one for users.** One lender, one coin turned into another form of itself, a limit of 99.99% and a price fixed at 1.
- **Cooler Loans' limit rises over time,** because the protocol lifts it slowly. It has to be read, not remembered. On 26 December 2026 it was 3,154.42 USDS for each gOHM, while exchanges paid about $3,740.
- **Curvance's answers are as old as the last use of a market.** One of its markets was last used 223 days before it was read. The open interest has to be added first, in the same request, which changes nothing on chain. A node gives such a large request too little gas unless it is told how much, and then the contract seems to refuse the answer.
- **A deposit can be pledged and lost at the same time.** At Curvance both coins of a market are lent out, also those behind a loan. In its eBTC / WBTC market all 32 WBTC ($1.57M) are lent against eBTC. A thief printed 1,000 eBTC [on 18 May 2026](https://www.theblock.co/news/ecosystems/2026-05-18-echo-protocol-monad-exploit-401771), and exchanges now pay $844 for any amount of it. Curvance still counts eBTC at $48,200, shows its lenders 9.2% a year, and calls loans against their deposits healthy.
- **A loan past its limit can stay open.** Dolomite lets only chosen bots close loans. On 28 December 2026 a loan of 26.0M USD1 against 5.5 billion WLFI had a health factor of 0.79 and was still open. It is 34% of all USD1 loans there, everything in USD1 is lent out, and exchanges would pay about $382,000 for this collateral, which the lender counts at $34.4M. So a USD1 deposit counts with 66% of its claim.
- **Accounts with random numbers are in no list on chain.** A wallet's borrow positions at Dolomite can only be found through its index. DeFiMon loads the list of all accounts instead of asking about one wallet.
- **DefiLlama's TVL leaves out the lent part.** Compare lenders by TVL plus borrowed.

## Not covered

- A price for one borrower's risk (credit score), and a forecast of rates.
- Tax: which profit is taxed, and when.
- Loans made outside the chain (Maple's borrowers, 3Jane, Arkis, cap): DeFiMon shows the fund's share and what the fund publishes.
- Losses from the step-by-step exchange at Curve as a line of their own. They are inside the price result today.
- Lenders on Solana, Tron, Sui and other networks that DeFiMon does not read.
- Test wallets for Fira. They are looked for when the reader is built.
- Dolomite on Berachain, Mantle, X Layer and Ink. End dates of its loans (122 accounts on Arbitrum have one, none with more than $5), orders, what GMX's pool shares earn, and the rewards of staked GMX in a vault. Alerts and Recommendations.
- Small deployments of the same code: Venus on Base ($42,000) and Optimism ($3,000), Moonwell on Optimism ($384,000). Venus's closed isolated pools and fixed-rate vaults, BENQI's isolated markets, staked XVS, QI and WELL.
- Curvance's Earn vaults that spread one coin over several markets (a share still counts in Wallet tokens), its locked CVE and its Universal balance. Alerts about free coins in its markets, and Recommendations. The eBTC deposits in its failed market count at the lender's own price, because no market price is known for this coin.
- History for lenders with Compound v2's code, for Morpho Midnight, Cooler Loans, Curvance and Dolomite. It names such a position and leaves it out of the statement.
- Cooler Loans of the first version. Each is a contract of its own with a fixed end, and new ones stopped in 2025.
- Midnight on Monad, whose code is not verified. Offers that nobody took yet. The rate of a Morpho vault that lends on Midnight.
- A loss at Venus on BNB Chain, BENQI, Compound v2 and Flux, because their markets name none.

## Changes to the Manifest

Rules 87 to 101 are added as **proposed**, with step 15 in its table. No older rule changes. Rule 63 (an account is not worth less than zero) and rule 67 (prices are tested both ways) were written for trades with margin and now hold for loans too, through rules 90 and 93.

| Rule | In short | Comes from |
| --- | --- | --- |
| 87 | What is sold together is one position | IFRS 13, unit of account |
| 88 | A deposit is worth what its borrowers can pay back | IFRS 9, expected credit loss |
| 89 | Interest that cannot be paid is not income | IFRS 9, interest on what is left after the loss |
| 90 | A loan can take the collateral, and nothing else | Rule 63 |
| 91 | One coin, one price at one moment | IFRS 13, price of a sale |
| 92 | The lender's price is compared with the market's | Rule 83 |
| 93 | Every loan shows how far it is from a forced sale, or Unknown | Rules 13 and 17 |
| 94 | A forced sale costs what the lender's own rules say | The lenders' contracts |
| 95 | All rates in one form, all from one period | Measured, see above |
| 96 | Today's yearly figure and the last 30 days stand side by side | Rules 39 and 42 |
| 97 | A fixed rate is earned day by day, and a claim with an end date is worth less than the amount due | IFRS 9, effective interest |
| 98 | A date can close a loan too | Morpho Midnight |
| 99 | A lender's own rewards count when they can be claimed | Rule 7 |
| 100 | A lender is added when DeFiMon's figures equal the lender's own | Rule 59 |
| 101 | Interest and past prices can make a risk label stricter, never milder | Measured, see [above](#when-the-label-gets-stricter) |

## Sources

- **Accounting.** [IFRS 9](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-9-financial-instruments/): interest on a loan that is not expected to be paid back is counted [on the amount after the loss](https://www.ifrs.org/content/dam/ifrs/supporting-implementation/agenda-decisions/2019/ifrs9-curing-of-a-credit-impaired-financial-asset-mar-19.pdf).
  [IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/): fair value is the price a sale would bring ([explained by ACCA](https://www.accaglobal.com/gb/en/student/exam-support-resources/professional-exams-study-resources/strategic-business-reporting/technical-articles/ifrs-13.html)). DeFiMon uses these ideas. It does not claim to follow the standards.
- **Lenders.** [Aave: liquidations](https://aave.com/help/borrowing/liquidations), [HyperLend](https://docs.hyperlend.finance), [Venus](https://docs-v4.venus.io), [Curvance](https://docs.curvance.com), [Cooler Loans](https://docs.olympusdao.finance/main/overview/cooler-loans),
  [Fira](https://docs.fira.money), [Dolomite](https://docs.dolomite.io), [Morpho Midnight's code](https://github.com/morpho-org/midnight), [Morpho's data service](https://docs.morpho.org/api/).
- **Sizes.** [DefiLlama, lending](https://defillama.com/protocols/lending), read on 25 December 2026.
- **Measurements.** `analysis/cookbook.json` (388 saved public positions of 244 wallets), the lenders' contracts through public nodes, Morpho's data service, Fluid's list of vaults.
