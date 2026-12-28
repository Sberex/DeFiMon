# Yieldbasis: specification

How DeFiMon reads [Yieldbasis](https://docs.yieldbasis.com/), what a position there is worth, and how its profit is worked out. Written on
24 December 2026, and reviewed a second time the same day. **The owner chose the accounting and approved building it, both on 24 December.** [Building it](#building-it) says what is built.

The accounting rules are the [Manifest](../accounting/defimon-manifest.md#the-rules)'s. Rules 40 to 47 (pools) apply, and rules 54 to 57 came with this page.
All figures were read on Ethereum at block 26,699,747 (24 December 2026, 10:49 UTC). The wallets are public addresses, found on chain by the size of their holdings.

## Summary

- **Before this, DeFiMon did not see Yieldbasis.** A wallet with $955,000 in it showed $160 of YB coins and nothing else.
- **Net value is what the share pays out:** its coins in the pool, less its part of the pool's loan. Yieldbasis shows a "Fundamental Value" first,
  and that is a book value. For cbBTC it is $1.35 for every $1.00 that the share holds.
- **The difference is large today,** because BTC fell 19% in 30 days and the pools have not caught up. All markets together hold $57.4M by DeFiMon's
  method and $69.0M by the book value. [DefiLlama](https://defillama.com/protocol/yield-basis), which also subtracts the loans, shows $57.3M.
- **Profit is measured against keeping the coin** that was deposited. A cbBTC share had 9.6% a year of book growth over 30 days, while its owner
  lost 18% against simply keeping cbBTC.
- **The method was tested on real owners.** In 13 of 13 acted-out withdrawals the coins that arrived matched the formula. Nothing was signed or sent.
- **Compared with Uniswap v2,** a Yieldbasis pool in balance does better in slow rises, slow falls and swings when the same part of the money is in the coin. It does worse when the price jumps
  and stays there. In any fall it loses more dollars, because all of it is in the coin and Uniswap v2 is half in dollars ([comparison](#compared-with-uniswap)).
- **Yieldbasis gets its own card, logo and filter** in DeFiMon. It is not shown as a part of Curve.

## What the owner decided

All four on 24 December 2026.

| Question | Decided | Not chosen |
| --- | --- | --- |
| Which value counts in Net value? | The share's coins less its part of the loan. It does not depend on the size of the position | What a normal withdrawal pays: 2 to 3% less for a small BTC position, much less for a large one, and no answer for the largest. The book value |
| What is profit compared with? | The deposited coin, simply kept | The mix of coins and loan inside. This hides the loss of a pool that lags |
| Which figure is turned into a yearly rate? | Book growth and YB rewards. The exit gap is shown in dollars for the period | Everything. A gap of one month would then read as "−226% a year" |
| How does locked YB (veYB) count? | At the price of YB, with the label Locked and its end date, like other locked coins | Outside Net value |

## What Yieldbasis is

A person deposits one coin (WBTC, cbBTC, tBTC or WETH). The market borrows the same worth of crvUSD, puts both into a Curve pool, and keeps the loan
near half of the pool share's value. A normal pool falls behind when the price moves; with this loan the share should follow the coin one to one and
earn trading fees on top. Traders keep the loan at the right size, because the market offers them a small gain for it.

| Thing a wallet can hold | What it is | What it earns |
| --- | --- | --- |
| yb share (`yb-cbBTC`) | A part of one market | Trading fees, inside the share |
| Staked share (`g(yb-cbBTC)`) | The same share in the market's gauge | YB coins. Most fee growth goes to the others, but losses are shared |
| Hybrid Vault | The owner's own contract, with yb shares and crvUSD in a savings vault | Both of the above, and the savings rate |
| veYB | YB coins locked for up to 4 years, or without an end | A part of the protocol's fees, paid in yb shares |

There are 11 markets on Ethereum. Markets 7 to 10 are active; 0 to 6 are closed for new deposits but still hold money. 2,598 addresses hold shares.

### How the pool follows the price, and what goes wrong in a fast fall

A pool trades best around one price, its **middle price**. When the market moves, the pool has to move its middle price too, and each step costs money: it books a part of
the loss that the move has caused. It pays from its **reserve**, the part of the trading fees that is set aside for this, and from the loan interest, which goes back
into the pool. When the reserve is empty the middle price stays where it is.

| How far the middle price is off | Cost of one step of 0.3% |
| --- | --- |
| 1% | 0.004% of the pool |
| 10% | 0.033% |
| 25% | 0.059% |
| 50% | 0.075% |

So a pool that has fallen behind pays up to 20 times more for each step, and it falls behind further. That happened to the cbBTC pool. BTC fell from $77,100 on 30 October to $48,300, but
the pool still works around $73,600. It bought cbBTC all the way down, and the loan did not shrink with it. One yb-cbBTC share now holds 1.93 cbBTC and owes 56,661 crvUSD. Its book
value uses the pool's old price.

| Market | Book value of one share | Its coins less its loan | Gap | Moves with the coin | Money inside |
| --- | --- | --- | --- | --- | --- |
| 7 WBTC | 1.0314 WBTC | 0.8992 WBTC | −12.8% | 2.0 times | $13.2M |
| 8 cbBTC | 1.0186 cbBTC | 0.7560 cbBTC | −25.8% | 2.5 times | $17.1M |
| 9 tBTC | 1.0225 tBTC | 0.8727 tBTC | −14.6% | 2.1 times | $8.1M |
| 10 WETH | 1.0727 WETH | 1.0757 WETH | +0.3% | 1.0 times | $15.4M |
| 4 cbBTC (closed) | 1.1077 cbBTC | 0.6566 cbBTC | −40.7% | 3.4 times | $3.3M |

"Moves with the coin" is the worth of the coins in a share divided by the share's net value, at this moment. At 2.5 times, a further fall of 1% costs about
2.5%. The gap can close again when the price recovers or when fees pay for it. Yieldbasis gives [no time for that](https://docs.yieldbasis.com/user/concepts/trd-and-pricing). At today's
price, moving the cbBTC pool's middle price all the way down would cost about 7% of the pool, which is about seven months of what it can spend at the pace since 22 November. That
is an estimate, and those weeks were unusually busy. Until then a part of the book growth will be used up, so book growth is not a promise.

## Net value

```math
\text{Net value} = c \cdot p_{coin} + s \cdot p_{crvUSD} + \text{waiting YB} \cdot p_{YB}
```

`c` is the number of coins the share takes out and `s` the crvUSD that comes with them. `s` is negative when the loan is larger than the crvUSD in the pool.
Both come from one read of the market, `preview_emergency_withdraw(shares)`. Despite its name, any owner can use this withdrawal at any time for shares
that are not staked. It pays every coin in its share and charges no fee.

| Step | Read |
| --- | --- |
| Shares in the wallet | `LT.balanceOf(wallet)` |
| Staked shares | `gauge.previewRedeem(gauge.balanceOf(wallet))`. One gauge share is not one yb share: today it is 0.93 to 0.98 in the active markets |
| Coins and crvUSD behind them | `LT.preview_emergency_withdraw(shares)`. It already counts changes that the market has not written down yet |
| Waiting YB | `gauge.preview_claim(YB, wallet)`, and the same for every other coin in `reward_tokens` |

**Why this value**

- It is rule 40, as for every other pool in DeFiMon: the coins the owner would take out, never the exchange's own figure.
- It does not depend on the size of the position. [IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/), the international
  accounting standard for fair value, treats a large holding in the same way: no discount for its size (paragraph 69, discussed [here](https://www.afme.eu/globalassets/downloads/consultation-responses/GFMA-joint-response-bcbs-consultation-on-revised-good-practice-principles-for-supervisory-colleges.pdf)).
  Taking a fund's own loan off its assets is how a fund's net asset value is worked out.
- Yieldbasis' [own oracle for lenders](https://docs.yieldbasis.com/dev/integration/lending-oracles) gives nearly the same: 0.7482 cbBTC for a share, against 0.7560 here and 1.0186 in the book.

**The loan is not the wallet's debt.** The market owes it, and nobody can ask the owner for more than the share. So it is taken off inside the position and
is never added to Borrowed, the health factor or loan interest. The card names it as a fact about the position.

### Two ways out, both shown

| Way | What happens | cbBTC share today |
| --- | --- | --- |
| Normal withdrawal | The market sells coins in the pool to repay the loan part. The owner gets one coin | 0.7327 for 1 share, 0.7174 each for 10, 0.3727 each for 100 |
| Balanced withdrawal | The owner brings the missing crvUSD and gets all coins | 1.9261 cbBTC for 56,661 crvUSD: 0.7560 at any size |

The normal withdrawal answers "Can you get out today?" (rule 33). It is asked with the wallet's whole amount, and once with about $1,000. When it is refused, the
card says so and names the crvUSD that a balanced withdrawal needs. The state of the position follows the Manifest's existing table: a small withdrawal that
pays over 1% less than net value means **Weakened**, which is the case for all BTC markets today.

### Other holdings

- **Hybrid Vault.** `HybridVaultFactory.user_to_vault(wallet)` names it. It is the owner's own account (rule 21), so its shares are read like the wallet's. The
  crvUSD in its savings vault is a separate deposit, `convertToAssets(balanceOf(vault))`. The part that open positions need, `required_crvusd()`, has the label Locked.
- **veYB.** `locked(wallet)` gives the YB and the end date; a very large number means "no end". Turning that off still takes 4 years. It has the label Locked.
- **Fees for veYB.** `FeeDistributor.preview_claim(wallet)` names yb shares. Each is opened like any other share, and counted as a reward.
- **Coins of a vesting plan.** What can be claimed is a reward. What is not yet earned is listed and not counted.
- **Counted once.** The yb share, the gauge share and the savings vault's share are receipts (rule 41), so they never appear as wallet coins as well. The Curve pool behind
  a market belongs to Yieldbasis' own contract, so Curve positions do not hold it twice. A yb share pledged to a lender is counted with that loan; no such case above about $1,000 exists today.

## Profit

### The last 30 days

The share is read twice, now and 30 days ago, and its worth is written in the deposited coin at each moment:

```math
w = c + s \cdot \frac{p_{crvUSD}}{p_{coin}} \qquad \text{Result} = (w_{now} - w_{then}) \cdot p_{coin,\,now}
```

The old reading needs the coin's price of that day once, from Chainlink in the same request. No event logs are needed. The number of shares is today's, as for every pool.

| Line on the card | How | What it means |
| --- | --- | --- |
| **Result against keeping the coin** | the formula above, plus rewards | First line, in dollars and percent of the period |
| Trading fees, after costs | growth of the book value: shares × `pricePerShare()` at both moments | What Yieldbasis calls FT APY. Interest and the cost of moving the loan are already off |
| Change of the exit gap | result − book growth | Takes the place of "impermanent loss". It can come back |
| YB rewards | growth of the gauge's counter × gauge shares × today's price | Only for staked shares |

- **A staked share is multiplied by yb shares per gauge share at each moment.** Without this it would show the growth that goes to others.
- **The reward counter** is worked out from the gauge's stored values as its `_checkpoint` does. For four owners it gave exactly what the gauge had credited to them over the 30 days.
- **Yearly rates** are given for book growth and for YB, each on its own. The change of the gap is not made yearly (rule 57). None of them enters the wallet's APR or
  monthly NPL, as with other pools.
- **A younger market** is read over 7 days or 1 day, with the days shown (rule 47).

### Since the deposit, in History

| What happens | Line of the statement |
| --- | --- |
| Deposit, also through a helper contract | None. The coin becomes a share. What the share is worth less a moment later is part of the pool result |
| Stake, unstake, put into a Hybrid Vault | None. The same share |
| Move from an old market to a new one | None, except for its cost, which is swap cost |
| Month end | **Pool result** = (worth in coins now − worth in coins before − coins added + coins taken out) × price. The coin's own price move is the unrealized change |
| YB becomes claimable | **Rewards**, at that day's price, once. Claiming only moves it (rule 7) |
| Fees for veYB become claimable | **Rewards** |
| Withdrawal | The gap that is still open becomes final. The coin's gain or loss stays with the coin, because it was not sold |
| Balanced withdrawal | The crvUSD brought in pays the share's part of the loan. It is not a cost |
| Shares received from or sent to somebody else | Money in or money out, at what the shares are worth then |
| crvUSD in a Hybrid Vault | A deposit. What it grows by is deposit interest |

All shares of one market are one position in History, wherever they are: in the wallet, staked, or in the Hybrid Vault. A period ends at each month end, today, and when the last share leaves.
Several months give the same total as one long period, but the parts differ: the pool result of each month is counted at that month's last price, and the next month starts with the coins the
share is worth then. History uses the price of the hour, so its dollars differ a little from a table made with the exact price of a block.

### Two owners worked out by hand

| | cbBTC, not staked (`0xb867…a747`) | WETH, half of it staked (`0xb016…55a8`) |
| --- | --- | --- |
| Put in | 24.6643 cbBTC, $1,490,886, on 22 and 23 November | 1,000 WETH, $2,239,619, on 30 October |
| Worth now | 19.7839 cbBTC, $954,976 | 1,011.71 WETH, $1,588,472 |
| Pool result | **−$235,581** | **+$18,385** |
| Price of the coin | −$300,329 | −$669,532 |
| Change in total | −$535,910 | −$651,147 |
| YB rewards beside it | none | $5,932 when claimed, and $2,569 waiting |
| Book value now | 26.65 cbBTC, a "gain" of 8% | 1,008.88 WETH |

The first owner's book value rose above the deposit at once, from 17.68 to 19.04 cbBTC, because the pool's old price was too high. The share could pay out 17.27.
That "gain" is a gap and not income (rules 8 and 56).

### Why the first one lost and the second one gained

It was not the coin: ETH fell more after the deposit (−30%) than BTC (−20%). It was not the staking either. The WETH owner's unstaked half gained 2.8% in WETH, and the staked half
lost 0.4% and earned YB instead. The difference is that one pool followed the price and the other did not.

| | cbBTC pool | WETH pool |
| --- | --- | --- |
| Middle price against the market on the day of the deposit | 26 to 29% too high | equal |
| Since then | up to 75% too high, now 52% | within 2% of the market almost all the time |
| Reserve on the day of the deposit | 0.04% of the pool | 1.17% |
| Fees earned since 30 October | 2.6% of the pool | 5.7% |
| Rules that follow outside prices | since 21 November, when it was already 29% behind | since 29 October, before the fall |

- **The WETH pool had savings by chance.** On the evening of 29 October somebody bought WETH there with $5.8M of crvUSD in one trade and paid $2,530 each, far above the market price of about $2,340. Others traded the
  price back. In six hours the pool earned about $378,000 in fees, and its reserve grew from 0.31% to 1.13%. The owner deposited the next day.
- **The cbBTC pool's reserve was used up on 5 November** and never held more than 0.14% again. It could pay for only a few small steps while BTC fell from $80,000 to $59,000. When BTC
  lost 27% more between 3 and 5 December, the share held so much borrowed money that it lost 34% against cbBTC in three days.
- **The WETH pool is less safe today than its result suggests.** Its reserve fell from 1.27% on 22 November to 0.22%. Since 5 December a new setting keeps all its fees for the owners, so
  only loan interest fills the reserve. At the pace of the last week it is empty within days, and after that a fast fall would hit it as well.

## Compared with Uniswap

Uniswap v2 is the simplest pool: half coin, half dollars, over all prices, and no loan. Uniswap v3 lets the owner choose a price range. Inside it the same money earns more fees; outside it
earns nothing. Yieldbasis holds the coin only, because the loan pays for the dollar half.

| Before fees, when the price is multiplied by `h` | $100 becomes |
| --- | --- |
| Keep the coin | 100 × h |
| Uniswap v2 | 100 × √h |
| Yieldbasis, as long as the pool keeps up | 100 × h |
| Yieldbasis, when it does not | less, because of the loan |

### In a fast fall

Both start in balance, and the price falls so fast that Yieldbasis cannot move its middle price at all.

| Price falls by | Keep the coin | Uniswap v2 | Yieldbasis | Yieldbasis moves with the coin after that |
| --- | --- | --- | --- | --- |
| 5% | −5% | −2.4% | −5.1% | 1.15 times |
| 9% | −9% | −4.7% | −10.4% | 1.3 times |
| 17% | −17% | −8.7% | −21.0% | 1.6 times |
| 23% | −23% | −12.3% | −31.2% | 1.9 times |
| 33% | −33% | −18.4% | −49.4% | 2.4 times |

**Yieldbasis loses more, for three reasons:**

1. **All the money is in the coin.** In Uniswap v2 half is in dollars, which do not fall.
2. **The loan stays.** The pool behind a $100 share is worth about $200, and about $100 of it is borrowed. When the coin falls by 23%, even a Uniswap v2 pool loses 12%. On $200 that is $24, and all of it comes out of the owner's $100.
3. **It buys more on the way down.** Its money is packed around the middle price, so it takes in the falling coin faster than Uniswap v2 does.

Uniswap v2 cannot get stuck. It has no middle price to move and no loan, so it is back where it was when the price is back. It can't reach zero before the coin does.

### What really happened

$100 put in, by the real pools' own counters, with fees and without YB rewards. Uniswap v3 is the 0.3% pool with a range of 25% on both sides of the first price.

| Period | Price | Keep the coin | Keep half in dollars | Uniswap v2 | Uniswap v3 | Yieldbasis |
| --- | --- | --- | --- | --- | --- | --- |
| Rise, 16 to 23 September | BTC +14% | 114.2 | 107.1 | 106.9 | 105.2 | 114.1 |
| | ETH +15% | 115.4 | 107.7 | 107.5 | 105.6 | **115.4** |
| Sideways, 23 September to 21 October | BTC −2% | 97.6 | 98.8 | 98.9 | **99.5** | 97.7 |
| Fast fall, 3 to 5 December | BTC −27% | 72.9 | 86.5 | 85.6 | 82.4 | **48.2** |
| | ETH −20% | 79.6 | 89.8 | 89.8 | **90.7** | 81.7 |
| The cbBTC owner's time, from 22 November | BTC −18% | 81.8 | 90.9 | 90.9 | **93.5** | **68.3** |
| The WETH owner's time, from 30 October | ETH −30% | 70.1 | **85.1** | 85.0 | 76.1 | 72.1 |

Yieldbasis is cbBTC market 8 and WETH market 10, not staked. In the WBTC market $100 became 57.1 in the fast fall and 75.7 in the cbBTC owner's time.
The Uniswap v2 pool for BTC holds only $78,000; the one for ETH holds $16M.

**Even the good result needs the right comparison.** The WETH owner did 2.8% better than keeping WETH, but still ended with fewer dollars than in Uniswap v2, because ETH fell and
Uniswap v2 was half in dollars. With the same part of the money in the coin, half in Yieldbasis and half kept in dollars, $100 became 86.0, against 85.0 in Uniswap v2. For the cbBTC
owner it became 84.1 against 90.9.

### Market scenarios

The same $100 for 60 days in a model of the Yieldbasis contracts. The second Yieldbasis column starts with a middle price 26% too high, as the cbBTC pool had on 22 November.

| Scenario | Keep the coin | Uniswap v2 | Uniswap v3, 25% range | Yieldbasis, in balance | Yieldbasis, already behind |
| --- | --- | --- | --- | --- | --- |
| Calm, same price | 100.0 | 100.1 | **101.0** | 100.2 | 100.6 |
| Swings of 15%, same price at the end | 100.0 | 100.9 | **109.3** | 102.6 | 111.5 |
| Slow rise of 43% | 142.9 | 120.6 | 111.8 | **146.4** | 159.2 |
| Jump of 43% in 6 hours, stays | **142.9** | 120.9 | 108.3 | 135.8 | 159.7 |
| Slow fall of 30% | 70.0 | **84.4** | 79.7 | 71.8 | 44.7 |
| The real fall of 3 to 5 December, then flat | 73.9 | **87.1** | 81.7 | 75.7 | 54.4 |
| Crash of 30% in 6 hours, stays | 70.0 | **84.6** | 76.6 | 62.4 | 45.3 |
| Crash of 30% in 6 hours, back after 20 days | 100.0 | 101.1 | **108.8** | 102.3 | 106.7 |

Bold is the best result for somebody who enters today, without the last column. In the last scenario the balanced pool was 15% below the coin on the way, and the lagging one 37%.

With the same part of the money in the coin, half in Yieldbasis and half in dollars, only the skill of the pool is left:

| Scenario | Uniswap v2 | Half Yieldbasis in balance, half dollars | Better |
| --- | --- | --- | --- |
| Calm | 100.1 | 100.1 | equal |
| Swings | 100.9 | 101.3 | Yieldbasis |
| Slow rise | 120.6 | 123.2 | Yieldbasis |
| Jump up | 120.9 | 117.9 | Uniswap v2 |
| Slow fall | 84.4 | 85.9 | Yieldbasis |
| The real December fall | 87.1 | 87.8 | Yieldbasis |
| Crash, stays | 84.6 | 81.2 | Uniswap v2 |
| Crash, comes back | 101.1 | 101.1 | equal |

### When which one is better

| | Yieldbasis | Uniswap v2 | Uniswap v3 with a range |
| --- | --- | --- | --- |
| **Best when** | the price rises, or moves without sudden jumps, and the pool is in balance | the price falls, or jumps in one day | the price swings inside the range |
| **Worst when** | the price moves faster than the pool can follow, above all when the reserve is empty or the pool is already behind | the price rises a lot: half of the coins are sold on the way | the price leaves the range and does not come back |
| **Suits somebody who** | wants to keep all of the coin and earn on it | is content with half coin, half dollars, and does not want to watch it | watches the range and moves it |
| **Can it go to zero before the coin?** | yes | no | no |

So Yieldbasis is not simply better. It solves the impermanent loss of Uniswap v2 in slow markets, and takes on the risk of a loan in fast ones. **What decides is the state of the pool on the day
of the deposit:** the middle price against the market, and the reserve. DeFiMon shows both on the card.

A pool that is far behind is a bet with a loan. It gains more than the coin when the price comes back (111.5 and 159.2 above) and loses much more when it falls again (44.7).

### How the model was made, and its limits

- It follows the contracts' source: the pool's curve, the cost and the limits of each step of the middle price, the loan and its cap of 53.1% of the book value, and the interest that goes back.
  Its curve gives today's `virtual_price` of all four pools exactly.
- **Checked on real prices since 24 November:** the worth of a share was off by 0.4% on average for cbBTC, 1.3% for WBTC and 1.9% for WETH. The end was 0.820 against 0.810 for cbBTC.
- Fees are not known in advance. The model lets them grow with the size of the price movement, at the rates measured in the real pools of Yieldbasis and of Uniswap over the same days.
- Each scenario is the middle of 16 random paths. YB rewards, gas and the split between staked and unstaked shares are left out.
- It uses today's settings. Under the older ones the cbBTC pool did worse: from 30 October it lost 25% against cbBTC, while the model with today's settings and
  the reserve of that day (0.055%) ends between 0% and +1%.
- **With an almost empty reserve the result is a matter of luck.** The same run with a reserve of 0.02% loses 19 to 23%. So the scenarios show which way each product leans, and are not a forecast.
- A crash of 30% in 6 hours is harsher than anything in these 110 days, when the largest fall in 6 hours was 11.5%.

## Risk

| Fact for the protocol file | Text |
| --- | --- |
| Behind it | The coin, crvUSD, a Curve pool and Yieldbasis' contracts. All owners of a market share one loan. |
| Loan price | The pool's own middle price, which can be far behind the market after a fast move. |
| Way out | At any time in one coin, at a cost when the pool is out of balance. Staked shares leave the gauge first. |

- **The most to lose** is the whole share. There is no liquidation price of one's own.
- **When the price falls,** the loss is worked out on the pool's own curve, with the loan and the middle price as they are now. The pool buys more of the coin on the way down, so the loss is larger than
  the coins of today suggest. The first version of this page used `c × new price + s`, which is too kind: for a fall of 30% it gave −29% for WETH, and the curve gives −41%.

| Price falls at once by | cbBTC share | WBTC share | WETH share |
| --- | --- | --- | --- |
| 10% | −26% | −21% | −11% |
| 20% | −53% | −43% | −25% |
| 30% | −82% | −66% | −41% |
| The share is worth zero at | $30,800 (−36%) | $27,100 (−44%) | $590 (−62%) |

- **This is the case without any catching up.** In a slow fall a healthy pool follows and loses about as much as the coin. The page calls it a possible loss and never a forecast.
- **An early sign:** the pool's reserve, `virtual_price − lp_xcp_profit`, and how far `price_scale` is from the market price. The card shows both, and step 4 can alert on them.
- **Seen in the last 30 days:** BTC fell 19%, and a cbBTC share lost 33% of its dollar value.
- **Net position** shows the whole amount of the coin behind the share and the crvUSD as a minus, so 1 cbBTC of net value counts as 2.5 cbBTC of exposure today.
- **A closed or stopped market.** Closed markets say "Closed for new deposits: move or withdraw". When a market is stopped (`is_killed`), only the balanced withdrawal works and
  the position is Impaired. When the market's own price fails, the read fails too, and the value is Not known, never zero.

## How it looks in DeFiMon

- **Its own protocol:** "Yieldbasis · Ethereum" with its logo, on the start page, in the protocol list, in the positions table and its filter, and in History. The amounts count in Net value.
- **One row for each market,** and one each for staked and not staked. Name: `cbBTC market 8`. The two are not joined, because they earn different things.
- **The same card as every other exchange** (`PoolCard` in `src/Pools.tsx`), under its own heading: the logo, "Checked", the net value, and one table over the whole width. Its columns: position (staked or not, labels, what the owner should know first), balance (the coins that the share pays out after the loan), unclaimed fees and rewards, net value, what a normal withdrawal pays with "Yieldbasis shows" (book value) under it, and the result against holding with its lines.
- **Position details** open under the row: coins inside, part of the loan, exit gap, how strongly it moves with the coin, the pool's middle price against the market, its reserve, and the pool's address. In the table of positions an opened row shows the same figures in the form of an opened loan.
- **The result** shows the percent and the dollars of the 30 days. Other pools show a yearly rate there. Here only trading fees and YB rewards have one, because the exit gap can close again (Manifest rule 57).
- **Words:** "exit gap" and not TRD, "book value" and not Fundamental Value, "part of the loan" and not debt. Simple view says: "You have 19.78 cbBTC there. You put in a coin, and the pool borrows to trade with it."
- **Example of a row:**

| Position | Balance | Unclaimed fees and rewards | Net value (USD) | A normal withdrawal pays | Against holding |
| --- | --- | --- | --- | --- | --- |
| cbBTC market 8 · Not staked · Weakened | 19.783887 cbBTC, $954,976.23 | — | $954,976.23 | $865,804.71. Yieldbasis shows: $1,286,284.33 | −17.72%, −$205,655.25 in 30 days. Trading fees after costs: +$10,115.47, 9.61% a year. Change of the exit gap: −$215,770.72 |

## Test wallets

Chosen from the largest holders so that every kind of holding occurs. Net value has the shares and the waiting YB of the wallet and its Hybrid Vault. The crvUSD backing, veYB and its
fees are listed apart. Prices: BTC $48,270.41, ETH $1,570.09 and crvUSD $0.99665 from Chainlink, YB $0.05436 from DefiLlama.

| # | Wallet | What it tests | Shares, waiting YB | Book value |
| --- | --- | --- | --- | --- |
| 1 | `0xa79a356b01ef805b3089b4fe67447b96c7e6dd4c` | The largest owner: tBTC staked and not staked, veYB with fees, small rests in other markets | $4,991,713 | $5,819,829 |
| 2 | `0x63e328e7808c34a2edbda15a2b4ff68afd89d8e7` | Two markets, almost all staked, much waiting YB | $4,745,244 | $5,785,299 |
| 3 | `0xeabd4a433d9bd08ddbb086503b18bbe2dd51a414` | Owns most of closed market 4. A normal withdrawal is refused | $2,902,172 | $4,890,901 |
| 4 | `0xb016f77cdc7874da1cddf28605010fd2d19b55a8` | WETH, half staked, a market without a gap, an empty Hybrid Vault, moved from older markets | $1,591,041 | $1,584,032 |
| 5 | `0xf791da446d04282f921f38fbf954ad5caee899a3` | Staked WETH and WBTC, veYB without an end ($76,594), an empty Hybrid Vault | $1,193,830 | $1,229,639 |
| 6 | `0xb867416a190c0d9050e941d4c19c7ac77cefa747` | The simplest case: one market, not staked, nothing else | $954,976 | $1,286,284 |
| 7 | `0xdbe2d6cec8a1b449471bdfedcfb0f8418bb978f7` | A shared wallet (Safe), staked only, many YB claims | $695,791 | $932,679 |
| 8 | `0x7a759a170c3aea65b3b373299d33bf5221785c48` | A Hybrid Vault in use: WETH shares, and $104,816 of crvUSD of which about $72,400 is needed | $353,578 | $390,796 |
| 9 | `0xddfe74f671f6546f49a6d20909999cfe5f09ad78` | Three markets, nothing staked | $374,244 | $435,327 |
| 10 | `0x9cb95f0fa3db70eb15d1505d3c73a55766a1ec89` | veYB with an end date (31 January 2030, $166,300), small rests in old markets | $337,633 | $340,465 |
| 11 | `0x5bae743ccb9e5c432be66798fffc78c2c9b870e2` | A Safe with five markets. Its stakes are younger than 30 days | $327,732 | $390,674 |
| 12 | `0xb4d502361a3c6f823eeb9a99af09e110382206ee` | The first markets (0 and 2), whose contracts are older | $8,958 | $12,892 |
| 13 | `0xb75bb762e5d62ca8f23fabc87b1f651d0171d521` | A vesting contract with the largest veYB lock ($1,528,818, no end date). Its fee claim refuses to answer | none | none |

Rests under $5 are left out. The exact numbers of the ten positions that decide most:

| Wallet | Position | Units held | Coins taken out | crvUSD | Net value | Result, 30 days | Book growth | Change of gap | YB earned |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 9, not staked | 37.0747 | 67.249376 tBTC | −1,682,878.63 | $1,568,921 | −$173,778 | +$32,098 | −$205,876 | |
| 1 | 9, staked | 82.8943 | 146.631413 tBTC | −3,669,370.45 | $3,420,896 | −$454,142 | −$7,623 | −$446,519 | $15,299 |
| 2 | 7, staked | 70.8554 | 123.534024 WBTC | −3,001,458.06 | $2,971,648 | −$348,096 | −$6,784 | −$341,312 | $16,772 |
| 2 | 8, staked | 49.1637 | 92.683593 cbBTC | −2,726,499.75 | $1,756,521 | −$396,975 | −$1,963 | −$395,012 | $11,336 |
| 3 | 4, not staked | 46.3075 | 102.666926 cbBTC | −3,499,064.34 | $1,468,448 | −$570,245 | +$61,300 | −$631,545 | |
| 3 | 4, staked | 50.1279 | 100.130375 cbBTC | −3,412,614.36 | $1,432,167 | −$606,525 | +$125 | −$606,651 | $15,868 |
| 4 | 10, not staked | 477.6260 | 501.022232 WETH | +20,110.06 | $806,691 | +$20,908 | +$20,791 | +$116 | |
| 5 | 10, staked | 596.0000 | 579.544177 WETH | +23,261.78 | $933,118 | +$1,182 | +$1,110 | +$72 | $5,469 |
| 6 | 8, not staked | 26.1614 | 50.389735 cbBTC | −1,482,329.25 | $954,976 | −$205,655 | +$10,115 | −$215,771 | |
| 7 | 8, staked | 19.3811 | 36.537381 cbBTC | −1,074,830.59 | $692,449 | −$156,494 | −$774 | −$155,720 | $4,469 |

The result here is without YB. "Then" is block 26,484,527. Wallet 5 took out one gauge share within the 30 days, so its YB is $5,469 in its own record and slightly less by the counter.

The 13 wallets are in both of DeFiMon's lists: in the wallet history, where they were checked on 24 December 2026, and in the test cases, through `analysis/test-cases.json`. After the merge the monitor
job joins that file with the full private list and removes it from the repository, as it does with every copy there.

### What was tested

| Test | Result |
| --- | --- |
| Balanced withdrawal of the whole position, 13 positions in 7 markets, 8 of them staked | 13 of 13 paid the formula's coins and crvUSD, within 0.000004% |
| Normal withdrawal of the same positions | 10 paid what `preview_withdraw` says. 3 were refused because the position is too large for the pool |
| Claiming YB | Paid the formula, plus the seconds until the next block |
| Reward counter against the owners' own records | 4 of 4 equal |
| All markets together against DefiLlama | $57.40M and $57.34M |

**Not tested yet:** a Hybrid Vault's own withdrawal, a stopped market (there is none), and a claim of veYB fees. The value of a share is not known to be right while the pool's middle price
is so far off that the market's price read fails; that state was not seen.

### Acceptance tests

1. At block 26,699,747 the ten positions give the coins and crvUSD of the table to six digits, and the dollars within 0.1% with the prices above.
2. Net value of each test wallet equals the table, with every share counted once. veYB, crvUSD backing and fees are separate rows.
3. Result = book growth + change of the gap, to the cent, for each position.
4. The two owners worked out by hand give the same lines in History, and the statement adds up within $1.
5. Staking, unstaking and moving to a Hybrid Vault change net value by nothing but gas.
6. A failed read of one market leaves the others visible, and the total is marked partial. A refused normal withdrawal does not make the value unknown.
7. No loan of Yieldbasis appears in Borrowed, in Health factor or in loan alerts.
8. The website shows Yieldbasis as its own protocol on a computer and on a phone, with the words above.
9. A pool in balance gives the table "In a fast fall", and today's pools give the table of possible losses, each within 0.2 points.
10. For the two owners' periods, DeFiMon's own pool code gives the Uniswap v2 results of the comparison (90.9 and 85.0) within 0.1.
11. The live site is checked with wallets 3, 4, 6 and 8, using the header for test scripts.

## Building it

| Step | What | Covers | State |
| --- | --- | --- | --- |
| 1 | Shares and staked shares in all 11 markets: net value, waiting YB, 30-day result, normal withdrawal, own card and logo, protocol file `config/protocols/yieldbasis.json` | almost all money | built |
| 2 | Hybrid Vaults, veYB with its fees, vesting plans | the rest a wallet can hold | built |
| 3 | History: deposits, stakes, moves, withdrawals and claims on the statement's lines | profit since the deposit | built |
| 4 | Possible losses with the real exposure, Net position, Simple view, and an alert when the exit gap passes a limit | risk | built |

- **Finding positions.** `Factory.market_count()` and `markets(i)` name every market and gauge, so new markets appear by themselves. All 11 are read whatever their size.
- **Weight.** One request asks for all balances of a wallet. A wallet with positions needs a few more, for now and for 30 days ago.
- **What is reused.** The two-readings calculation and the past-block search of `server/liquidity/`, and the table of pools. New is one reader, a coin amount that can be
  negative, and the comparison with one coin.
- **Contracts** come from Yieldbasis' [address list](https://docs.yieldbasis.com/user/reference/contract-addresses): Factory `0x370a449FeBb9411c95bf897021377fe0B7D100c0`, HybridVaultFactory
  `0xBdC32268851C324c6185809271dfe6d8dab8dC5b`, veYB `0x8235c179E9e84688FBd8B12295EfC26834dAC211`, FeeDistributor `0xD11b416573EbC59b6B2387DA0D2c0D1b3b1F7A90`, YB `0x01791F726B4103694969820be083196cC7c045fF`.

### Where it is in the code

| Part | Place |
| --- | --- |
| Reading a wallet, and the last 30 days | `server/liquidity/yieldbasis.ts` |
| What a sudden fall leaves, on the pool's own curve | `server/liquidity/yieldbasis-curve.ts`. The newer pools follow Curve's stablecoin formula, the older ones Curve's formula for two unlike coins. A pool that fits neither gets no such figure |
| State, exit gap and warnings | `src/yieldbasis.ts` |
| The card | `src/Yieldbasis.tsx`. Rests under $5 are folded away |
| History | `server/tx-history/yieldbasis.ts`: what one transaction did, what was there at each month start, and the periods of the pool result. [How the replay uses it](../history/wallet-history-rebuild-algorithm.md#85-yieldbasis) |
| Limits of the warnings | `pooledLoans` in `config/config.json` |

- **The warning** uses the wallet's switch "Tell me when a limit is crossed or a position weakens" on Alerts, once a day. It comes when a share pays out 10% less than Yieldbasis shows. Before
  there is such a gap, it comes when the pool's middle price is 10% away from the market, or when its reserve is under 0.1%.
- **YB that somebody sends** to many owners at once, as on 6 November, is money in: nothing on the chain says that it is a reward of Yieldbasis.
- **In History** a vesting plan with a waiting time is not followed, because its YB sits in a contract of its own. It is listed under "not rebuilt", with its value today.
- **To check a wallet** from the command line: `npm run check:yieldbasis -- 0xWallet`. With `--spec` it reads the blocks and prices of this page, to compare with its tables.
- **A small withdrawal** is asked for about $1,000. DeFiMon's own prices are used, so its cost also has the difference between them and the price in the pool.

### Traps

- `pricePerShare`, Yieldbasis' "Fundamental" figures and its FT APY are book values. Never use them for net value or for the profit.
- FT APY and Token APR are never added: a share earns one or the other.
- In markets 0 to 2 the function `updated_balances` does not exist, and their book value can be far too high (2.77 against 1.00 in market 1). The balanced withdrawal is right there too.
- Dividing the market's money by `totalSupply` is wrong while a change waits to be written down. In market 1 it would be 30% too low.
- `preview_withdraw` fails when a position is too large. That means "refused", not "no value".
- `FeeDistributor.preview_claim` refuses some contracts that hold vesting coins ("Might be a vest"). It then has to be asked for their owner.
- Most coins of a wallet are in 8 decimals and shares in 18.

### Not covered

- About $0.4M to $0.5M of staked shares sit in strategy contracts made by one factory (`0x52941De3eDE234ae6B8608597440Ac3394C64Ae8`). Who owns what inside is not readable from Yieldbasis.
- YB locked through other projects' coins is priced as those coins.
- Yieldbasis is not suggested in Recommendations, and there is no deposit or withdrawal button.

## Changes to the Manifest

The owner approved them on 24 December 2026, together with building this page. They put the four decisions above into words. They sit in the
building block Pool share with the label Shared:

| Rule | Words |
| --- | --- |
| 54 | A loan inside a product is taken off inside it. It lowers what the share is worth, and it is not the owner's debt when nobody can ask the owner for more. |
| 55 | A product that takes one coin is compared with keeping that coin, also when it holds other coins and loans inside. |
| 56 | A book value is shown beside net value and never counted. A gain that comes only from the gap between them is not income. |
| 57 | A gap that can close again is not made into a yearly rate. |

## Sources

- Yieldbasis: [positions and yield](https://docs.yieldbasis.com/user/concepts/positions-and-yield), [TRD and pricing](https://docs.yieldbasis.com/user/concepts/trd-and-pricing), [vault and AMM](https://docs.yieldbasis.com/dev/contracts/core-vault-and-amm),
  [gauges and veYB](https://docs.yieldbasis.com/dev/contracts/dao), [Hybrid Vaults](https://docs.yieldbasis.com/dev/contracts/hybrid-vaults), [risks and audits](https://docs.yieldbasis.com/user/reference/risks-and-audits)
- The contracts' source, on Sourcify: [market](https://repo.sourcify.dev/1/0x722FC3640BA007C3E9867CCdB0dCa59F2e2F29F9), [gauge](https://repo.sourcify.dev/1/0xF8764cBcdb15a9E4c7CA1b0b8a578d9ebEEC1b6f), [fee distributor](https://repo.sourcify.dev/1/0xD11b416573EbC59b6B2387DA0D2c0D1b3b1F7A90)
- Amounts in the protocol: [DefiLlama](https://defillama.com/protocol/yield-basis)
- Fair value: [IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/)
