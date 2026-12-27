# Prediction markets

**DeFiMon · Product and engineering specification · v1.1 · 27 December 2026**

What price do traders expect for BTC or ETH on a specific date? How much uncertainty do their quotes imply?

> **Launch with BTC and ETH.** Put a public, read-only page under Research. Default to **Market consensus** with the median and central 90% and 95% ranges. Offer **Quantitative forecast** as an experimental comparison and show **Forecast reliability** for the selected estimate. Give price touches their own view. Keep all forecasts separate from wallet valuations, health factors and P&L.

**What changed in v1.1.** Updating spot explained about 92% of the reduction in median error near Friday settlement. Combining four market types did not consistently improve forecasts a week ahead. Keep direct weekly ranges as the default and preserve gaps in the market data. See [study results](#improving-btc-and-eth-predictions-with-quantitative-methods) and [model calculation](#quantitative-forecast-calculation).

## What the markets support

At **07:30:41 UTC on 27 December 2026**, Polymarket listed seven daily noon settlements for each asset through 2 January 2027. The charts and dated tables below show **market consensus** at that cutoff. The later model example uses a separate snapshot.

| Asset | Medians | 90% ranges | 95% ranges | Same median bracket in price bins |
|:--|--:|--:|--:|--:|
| BTC | 7 of 7 | 7 of 7 | 6 of 7 | 3 of 7 |
| ETH | 6 of 7 | 6 of 7 | 4 of 7 | 2 of 6 |

**A useful first comparison.** For the 28 December settlement, the [BTC market](https://polymarket.com/event/bitcoin-above-on-december-28-2026) implied a median of **49,459 USDT** and a 90% range of **46,146–53,243**. The [ETH market](https://polymarket.com/event/ethereum-above-on-december-28-2026) implied **1,581 USDT** and **1,460–1,697**. The estimated BTC median barely moved across dates while the range widened substantially.

## Why the example market needs its own view

The [Bitcoin price-touch event](https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027) asks whether a level was ever reached. The bid and ask for reaching 55,000 were 13.5¢ and 13.6¢. The midpoint implies **13.55%** for that touch. BTC could touch that level, immediately reverse and still finish below 55,000.

Use the labels **90% market-implied range** and **95% market-implied range**. They describe the distribution of possible prices at one settlement. Statistical confidence intervals quantify uncertainty about an estimated parameter. Polymarket prices alone cannot establish statistical confidence or guarantee future coverage.

---

# Bitcoin

**BTC/USDT · Binance · 12:00 New York · 17:00 UTC on these dates**

![Bitcoin median and central ranges at seven daily settlements](prediction-markets/btc.svg)

**Blue line** · Median  **Green area** · Central 90%  **Pale blue area** · Central 95%

| Date | Median | 90% range | 95% range | Passed | Polymarket |
|:--|--:|--:|--:|--:|:--|
| 27 Dec | **49,249** | 48,080–51,581 | 48,016–51,828 | 6/11 | [Above](https://polymarket.com/event/bitcoin-above-on-december-27-2026) · [Bins](https://polymarket.com/event/bitcoin-price-on-december-27-2026) |
| 28 Dec | **49,459** | 46,146–53,243 | 44,943–53,808 | 8/11 | [Above](https://polymarket.com/event/bitcoin-above-on-december-28-2026) · [Bins](https://polymarket.com/event/bitcoin-price-on-december-28-2026) |
| 29 Dec | **49,471** | 44,969–54,047 | 43,800–55,224 | 11/11 | [Above](https://polymarket.com/event/bitcoin-above-on-december-29-2026) · [Bins](https://polymarket.com/event/bitcoin-price-on-december-29-2026) |
| 30 Dec | **49,483** | 44,250–55,036 | — | 11/11 | [Above](https://polymarket.com/event/bitcoin-above-on-december-30-2026) · [Bins](https://polymarket.com/event/bitcoin-price-on-december-30-2026) |
| 31 Dec | **49,462** | 43,630–55,702 | 41,368–57,500 | 10/11 | [Above](https://polymarket.com/event/bitcoin-above-on-december-31-2026) · [Bins](https://polymarket.com/event/bitcoin-price-on-december-31-2026) |
| 1 Jan | **49,435** | 42,961–56,222 | 40,632–58,250 | 11/11 | [Above](https://polymarket.com/event/bitcoin-above-on-january-1-2027) · [Bins](https://polymarket.com/event/bitcoin-price-on-january-1-2027) |
| 2 Jan | **49,409** | 42,652–56,789 | 40,800–58,308 | 11/11 | [Above](https://polymarket.com/event/bitcoin-above-on-january-2-2027) · [Bins](https://polymarket.com/event/bitcoin-price-on-january-2-2027) |

**How to read the table.** Each row links to the dated events. Use Above for threshold quotes and Bins for a separate check. Prices are rounded to the nearest USDT. A dash means the range cannot be measured with the available quotes.

**30 December.** The [highest strike](https://polymarket.com/event/bitcoin-above-on-december-30-2026/bitcoin-above-56k-on-december-30-2026) was 56,000. Its implied probability of finishing above that price was 3.0%. We need 2.5% for the upper end of a 95% range. Show only the 90% band for this date. Extending the curve beyond the last quote would invent the answer.

**31 December.** In the first sample the 50,000 strike had 32 shares on the thinner side. In the second sample it had 174. The median appeared once depth passed the 100-share rule. The chart must recalculate eligibility on refresh.

[Bitcoin price touches in 2026](https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027) · [December price touches](https://polymarket.com/event/what-price-will-bitcoin-hit-in-december-2026)

---

# Ethereum

**ETH/USDT · Binance · 12:00 New York · 17:00 UTC on these dates**

![Ethereum median and central ranges with a missing date](prediction-markets/eth.svg)

**Blue line** · Median  **Green area** · Central 90%  **Pale blue area** · Central 95%

| Date | Median | 90% range | 95% range | Passed | Polymarket |
|:--|--:|--:|--:|--:|:--|
| 27 Dec | **1,566** | 1,506–1,681 | 1,503–1,692 | 3/11 | [Above](https://polymarket.com/event/ethereum-above-on-december-27-2026) · [Bins](https://polymarket.com/event/ethereum-price-on-december-27-2026) |
| 28 Dec | **1,581** | 1,460–1,697 | 1,420–1,741 | 10/11 | [Above](https://polymarket.com/event/ethereum-above-on-december-28-2026) · [Bins](https://polymarket.com/event/ethereum-price-on-december-28-2026) |
| 29 Dec | **1,584** | 1,426–1,751 | 1,394–1,782 | 9/11 | [Above](https://polymarket.com/event/ethereum-above-on-december-29-2026) · [Bins](https://polymarket.com/event/ethereum-price-on-december-29-2026) |
| 30 Dec | **1,584** | 1,409–1,774 | 1,338–1,811 | 10/11 | [Above](https://polymarket.com/event/ethereum-above-on-december-30-2026) · [Bins](https://polymarket.com/event/ethereum-price-on-december-30-2026) |
| 31 Dec | **—** | — | — | 10/11 | [Above](https://polymarket.com/event/ethereum-above-on-december-31-2026) · [Bins](https://polymarket.com/event/ethereum-price-on-december-31-2026) |
| 1 Jan | **1,586** | 1,384–1,791 | — | 9/11 | [Above](https://polymarket.com/event/ethereum-above-on-january-1-2027) · [Bins](https://polymarket.com/event/ethereum-price-on-january-1-2027) |
| 2 Jan | **1,587** | 1,385–1,795 | — | 10/11 | [Above](https://polymarket.com/event/ethereum-above-on-january-2-2027) · [Bins](https://polymarket.com/event/ethereum-price-on-january-2-2027) |

**31 December.** Ten of eleven levels passed. The missing one mattered most. At [1,600 USDT](https://polymarket.com/event/ethereum-above-on-december-31-2026/ethereum-above-1600-on-december-31-2026) the best YES prices were 43¢ and 45¢, but only 65 shares were available near the thinner side. Keep the date and source links visible. Break the chart there instead of joining the 30 December and 1 January estimates.

**1 and 2 January.** The quoted 1,900 level failed the freshness test on 1 January and the depth test on 2 January. Both 95% ranges are unavailable. The 1 January threshold event reported about $11 of trading in 24 hours. Mark that point as low activity.

**Precision matters.** For 27 December only three levels qualified. The jump in odds between 1,500 and 1,600 was about 75 percentage points. The median is a rough interpolation inside that bracket. The final digit is for reproducing the calculation.

[Ethereum price touches in 2026](https://polymarket.com/event/what-price-will-ethereum-hit-before-2027) · [December price touches](https://polymarket.com/event/what-price-will-ethereum-hit-in-december-2026)

---

# Which other assets qualify?

**SOL is the next asset to monitor.** XRP also has dated markets. Neither produced a sustained curve under the proposed liquidity checks. UNI offers touch contracts. The two Aave events found describe protocol activity.

| Asset and example | Dated ladders | Usable medians | 90% / 95% dates | Reported 24h volume |
|:--|--:|--:|--:|--:|
| [BTC](https://polymarket.com/event/bitcoin-above-on-december-28-2026) | 7 | 7 | 7 / 6 | $236,234 |
| [ETH](https://polymarket.com/event/ethereum-above-on-december-28-2026) | 7 | 6 | 6 / 4 | $53,853 |
| [SOL](https://polymarket.com/event/solana-above-on-december-28-2026) | 7 | 2 | 0 / 0 | $3,903 |
| [XRP](https://polymarket.com/event/xrp-above-on-december-29-2026) | 7 | 1 | 1 / 1 | $3,915 |
| [UNI](https://polymarket.com/event/what-price-will-uniswap-hit-before-2027) | 0 | — | — | — |
| [AAVE](https://polymarket.com/event/will-the-aave-tvl-go-below-10b-in-2026) | 0 | — | — | — |

*Sum of available Gamma 24-hour volume fields across daily above events only. One SOL value was missing. A dash means no matching event. Reported liquidity measures the event as a whole. A usable price requires bids and asks close to the relevant threshold.*

## Watchlist decisions

- **SOL** supplied a median near 60.49 on 28 December and 60.00 on [1 January](https://polymarket.com/event/solana-above-on-january-1-2027). Those two events reported only $170 and $12 in daily volume. **XRP** supplied one median near 0.8112 with about $12 traded. Keep both in an experimental view.
- **UNI** had about $46,355 in [event liquidity](https://polymarket.com/event/what-price-will-uniswap-hit-before-2027). Three of six open touch contracts passed. The 3 USDT downside contract had only 60 shares on the thinner side. The 2 USDT book was too old. No closing-price ladder was found.
- **AAVE** had [TVL below $10 billion](https://polymarket.com/event/will-the-aave-tvl-go-below-10b-in-2026) and [USDC lending yield](https://polymarket.com/event/will-the-aave-usdc-yield-hit-in-2026) with roughly $2,541 and $355 in event liquidity. Neither measures AAVE's token price.

## Other readable touch markets

[December SOL](https://polymarket.com/event/what-price-will-solana-hit-in-december-2026) had 15 of 15 open levels pass, $12,076 traded in 24 hours and a 10.5% midpoint for touching 70. Annual [HYPE](https://polymarket.com/event/what-price-will-hyperliquid-hit-before-2027) and [BNB](https://polymarket.com/event/what-price-will-bnb-hit-before-2027) had about $556,157 and $114,998 of event liquidity. Seven of 14 and four of 11 levels passed, respectively. All passing levels for both had odds below 5%. They offer limited evidence about a typical ending price.

---

# Improving BTC and ETH predictions with quantitative methods

## What the study tested

For each asset, replay 72 Friday and 72 Wednesday settlements at seven lead times. That gives **2,016 forecast opportunities** across 144 settlement dates, including missing forecasts. Use the first 36 dates of each weekday for initial calibration. Score the next 36 in order, updating only after a result is known. This leaves 504 test opportunities per weekday across both assets. Lead times share outcomes, and the two weekdays share price movements.

The primary Friday test ran from 24 April through 25 December 2026. The **blend** combines threshold, range, direction and touch markets with spot and historical volatility. After reviewing Friday results, we defined an **adaptive** model and checked it on Wednesday settlements from 22 April through 23 December. This second test checks sensitivity to weekday and method. It shares the same market history.

Archive prices are stamped 00:00 UTC. We allowed the full three-hour bucket to close before making the 03:00 UTC decision. **Original** uses the archived Above curve. **Refreshed** multiplies each supported original price by `spot at 03:00 / spot at 00:00`. This control isolates the benefit of fresher spot information. Compare forecasts on the same dates, separately for each metric. Weekly here means **157–158 hours remaining**. The study did not test a full 168-hour lead.

## Median accuracy

Mean absolute error is expressed as a percentage of decision-time spot. Lower is better. Gain is the relative error reduction from the original estimate, calculated before rounding.

| Settlement and lead | Asset | Pairs | Original | Refreshed | Model | Gain |
|:--|:--|--:|--:|--:|--:|--:|
| Friday · 13–14 h · blend | BTC | 35 | 1.601% | 1.411% | 1.410% | +11.9% |
| Friday · 13–14 h · blend | ETH | 36 | 2.118% | 1.926% | 1.896% | +10.5% |
| Friday · weekly · blend | BTC | 32 | 3.765% | 3.873% | 3.868% | −2.8% |
| Friday · weekly · blend | ETH | 31 | 4.144% | 4.160% | 4.170% | −0.6% |
| Wednesday · weekly · adaptive | BTC | 33 | 5.155% | 4.871% | 4.870% | +5.5% |
| Wednesday · weekly · adaptive | ETH | 33 | 6.215% | 5.970% | 5.932% | +4.6% |

- **Near Friday settlement**, pooled error fell from 1.863% to 1.656%. Refreshing spot alone reached 1.672%. The extra reduction from the blend was 0.016 percentage points, with a 95% confidence interval of −0.016 to +0.043.
- **Weekly Wednesday forecasts** improved by 5.0% against the original and 0.36% against the refreshed estimate. The latter reduction was 0.019 percentage points, with a 95% confidence interval of −0.001 to +0.044. Both comparisons against refreshed spot allow for zero improvement.
- **Spot is a useful benchmark.** Across all 72 weekly Wednesday cases, including six without an original median, predicting unchanged spot gave 5.31% error versus 5.34% for the adaptive model.
- **Missing forecasts matter.** On nine weekly Friday cases without an original median, the blend averaged 8.49% error. On the 63 cases with both forecasts it averaged 4.02%. Report fallback performance separately.

## Range accuracy and coverage

The table compares the first blend with the original Friday forecast across BTC and ETH. A positive gain means lower error or a lower [interval score](#measuring-forecast-reliability). Each score penalises both wide ranges and the distance of a miss.

| Hours left | Median error reduction | 90% score gain | 95% score gain | Pairs for median / 90% / 95% |
|:--|--:|--:|--:|--:|
| 13–14 | +11.1% | +11.7% | +9.6% | 71 / 69 / 67 |
| 37–38 | +9.3% | +1.5% | −4.8% | 72 / 69 / 68 |
| 61–62 | +1.5% | +1.1% | −1.4% | 68 / 65 / 63 |
| 85–86 | +1.1% | −5.3% | −10.4% | 68 / 66 / 62 |
| 109–110 | −3.9% | −4.1% | −16.9% | 66 / 62 / 55 |
| 133–134 | −0.6% | −9.7% | −10.4% | 66 / 63 / 54 |
| 157–158 | −1.7% | −6.5% | −10.2% | 63 / 60 / 54 |

**Check actual coverage alongside the score.** At 13–14 hours, the mean 90% width fell from 9.43% to 7.06% of spot. Coverage fell from 64/69 to **57/69 (82.6%)**. The refreshed control covered 66/69. At the weekly lead, the original and blend each covered 53/60 at 90% and 51/54 at 95%. The weekly 90% misses were all below the lower bound. A range that scores well on average can still understate downside risk.

At the shortest Friday lead, refreshing spot alone improved the 90% and 95% scores by 10.8% and 12.3%. On Wednesdays at the same lead those scores worsened by 5.3% and 1.7%. Test each weekday separately before changing a default.

## Contribution by market type

Removing one family at a time and repeating calibration showed how much each improved the joint score. Across all 504 Friday test opportunities, Above/Below contributed **+1.23%**, Price Range **+0.50%**, Hit Price **+0.50%** and Up/Down **−0.02%**. These effects overlap. All four signals were available in 377 Friday cases. In four cases none were available and the replay relied entirely on spot and historical volatility. Keep daily direction experimental. The study establishes no reliable weekly advantage or expected options profit.

---

# The user experience

**Navigation** · Research → Prediction markets · Proposed URL `?section=prediction-markets&asset=BTC`

## 1. Price at noon

Start with BTC. Provide a single BTC / ETH switch, quote currency, exchange, settlement zone, last successful update in UTC and number of available dates. Preserve the asset and selected future date when refreshing. If the date expires, select the next available date and announce the change.

- **Market consensus** opens by default. Use only the eligible threshold curve for the selected settlement. Show the matching price-bin check separately.
- **Quantitative forecast · Experimental** adds the blend as a labelled comparison. Show both medians and ranges side by side for the same cutoff, with separate chart toggles. Identify the spot price, its age, the signals used and any missing inputs. Mark each model value without a direct counterpart **Model fallback**. Leave the corresponding market cell blank with a reason.
- **Forecast reliability** shows how often past closes fell inside each range, including the numerator, denominator, sample dates, average width, downside misses and median forecast error. Match the asset, method, weekday and time left. Compare with spot and the refreshed estimate. Separate historical replay, prospective observations and fallback cases. If no matching observations exist, say “No results for this time frame yet.” Never borrow another weekday’s accuracy label.
- **Chart.** Plot settlement time on the horizontal axis and USDT per coin on a linear vertical axis. Use a blue median with dots, a dark inner 90% band and a lighter dashed outer 95% band. Each band has its own toggle. Keep the scale fixed when toggling ranges. Show isolated dates as vertical ranges.
- **Selection.** Tap, hover or use the keyboard to inspect a date. The details panel shows median, both endpoints per range, quoted strike bracket, number of levels passing, 24-hour trading volume, warnings and source links. Distinguish unreported volume from zero.
- **Evidence.** A table repeats all dates, values and links. Expand a date for bid, ask, midpoint, fitted probability, depth, age, rule, exact time, order-book source and rejection reason at each strike. Show the comparison with range markets when available.
- **Honest gaps.** Connect adjacent daily dates for visual continuity only. Break each series at a missing input or unlisted day. Keep the labelled date and explain the reason. Stop at the last qualifying date. Hide unsupported week, month or year selectors.
- **Mobile.** Stack the detail panel below the chart. Use labelled rows instead of horizontal scrolling. All values and source links remain available without a hover gesture or reliance on colour. Announce date changes to screen readers.

> **Market consensus help** · “The middle line shows where market odds split roughly 50/50. The wider band leaves about 2.5% on each side at that time. Prices can move outside the band before then.”
>
> **Quantitative forecast help** · “This estimate combines the latest price, past price changes and available market odds. Check how often similar forecasts missed. A model fallback means the market lacked enough quotes for that estimate.”

## 2. Price touches

Group by asset, deadline and observation window. Show direction, threshold, start, end, YES bid and ask, implied probability, liquidity checks and the contract link. Keep unqualified rows in an expandable list with their reasons. The [BTC 55,000](https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027/will-bitcoin-reach-55000-by-december-31-2026-from-december-9) and [ETH 1,750](https://polymarket.com/event/what-price-will-ethereum-hit-before-2027/will-ethereum-reach-1750-by-december-31-2026-from-december-9) upside contracts opened on 9 December UTC. Their YES midpoints were **13.55%** and **14.50%**. The contract rules use one-minute Binance highs or lows through 11:59 pm New York time on 31 December. Several can win. Never add their probabilities.

---

# From quotes to price ranges

**Market consensus** · Construct a separate curve for each combination of asset, trading pair, source, exact observation time and settlement rule. The model can consume this curve. Model outputs never feed back into it.

## Step 1 · Select the markets

Read the event and every child contract. Require a strict “above” rule using the final close of the one-minute Binance candle **closing** at noon New York time. Match the date and year to the rules and metadata. Convert with `America/New_York` for daylight saving. USDT can differ from USD. Keep this unit visible.

Exclude touches, intraday highs and lows, up/down contracts, highest-ever prices, implied volatility, milestones, TVL and APY from this curve. A Below outcome can supply the complementary price only if its rule includes equality at the strike. Invert its book to `[1 − ask, 1 − bid]`, swap depth sides and use the observation once. Keep other hours or feeds in separate groups. Quarantine conflicting or unrecognised rules. Deduplicate by condition ID. At an identical strike prefer the tighter eligible spread, then greater depth, then the more recent book. Flag irreconcilable quotes.

## Step 2 · Filter before calculating

These are proposed DeFiMon defaults. Tune them using observed coverage and settlement results. They do not come from Polymarket.

| Check | Initial rule |
|:--|:--|
| Event | Active, open, future observation, at least $10,000 reported liquidity |
| Contract | Accepting orders, matching YES token and condition, order book enabled |
| Quote | Both sides present, 0 < bid < ask < 1, spread ≤ 0.04 |
| Depth | At least 100 YES shares **on each side** within 0.01 of its own best quote |
| Age | Book age ≤ 300 seconds at the batch cutoff. Reject invalid or future times |
| Date | At least three qualified strikes. Require adjacent support for each crossing |
| Caution | Fewer than four strikes, less than $1,000 in 24h volume, missing activity or a range endpoint supported by a spread over 0.02 |

One hundred shares measure quantity. For a quote of 2¢ the same 100 shares can cost just $2. Show bid/ask notional as well as depth in the production detail view. Treat distant tails cautiously.

## Step 3 · Build a consistent curve

For each strike K use `p(K) = (best YES bid + best YES ask) / 2`. This estimates the market price of the event `S(T) > K`. Sort by numeric strike. Probabilities must stay flat or fall as K increases. Fit the closest non-increasing sequence by equal-weight least squares, bounded by each bid and ask. Pool violating neighbours and clip each pooled mean to their shared quote interval. Withhold the date if a feasible fit is impossible or any adjustment exceeds two percentage points. Keep the original quotes for inspection.

---

# Quantiles and verification

## Where each line comes from

A price quantile q corresponds to an “above” probability of `1 − q`. Invert the fitted curve. These are pointwise prediction ranges. The chance of staying inside every future band is a different question.

| Display | Price quantile | Target YES probability |
|:--|:--|:--|
| Median | 50th percentile | 50% |
| Central 90% | 5th and 95th | 95% and 5% |
| Central 95% | 2.5th and 97.5th | 97.5% and 2.5% |

Between adjacent listed strikes K1 and K2 with fitted odds p1 above the target and p2 below it, assume a straight line in price. First retain the bracket, then estimate the point.

```text
target = 1 − q
price  = K1 + (K2 − K1) × (p1 − target) / (p1 − p2)
```

An exact unique hit returns that strike. A plateau exactly on the target is ambiguous. Show its bracket and withhold the point. Never jump across a failed strike, extend a tail or use a missing quote as zero. Require a median for the date and both endpoints for each displayed range. Require the 95% range to contain the 90% range and both to contain the median. Check before rounding.

## Worked example · BTC on 28 December

[48,000](https://polymarket.com/event/bitcoin-above-on-december-28-2026/bitcoin-above-48k-on-december-28-2026) quoted **80–82¢** and [50,000](https://polymarket.com/event/bitcoin-above-on-december-28-2026/bitcoin-above-50k-on-december-28-2026) quoted **38–39¢**. The midpoints were 81% and 38.5%. The market brackets the median between these strikes.

```text
48,000 + 2,000 × (0.81 − 0.50) / (0.81 − 0.385) = 49,458.82 USDT
```

The exact location inside that bracket depends on interpolation. Show **49,459** alongside **48,000–50,000**. Small differences between adjacent dates can arise purely from the quoted spreads.

## Check the price bins separately

Validate one complete partition with matching time, pair and feed. A tie goes to the higher bin. For a cut K use the probability strictly below K. Each eligible bin gets its bid and ask as lower and upper bounds. An ineligible bin gets [0, 1]. Require all bin probabilities to sum to one.

For bins below K, take the larger of their summed lower bounds and one minus all remaining upper bounds. For the maximum, take the smaller of their summed upper bounds and one minus all remaining lower bounds. For [28 December BTC](https://polymarket.com/event/bitcoin-price-on-december-28-2026), the resulting bounds were 17.1–21.6% below 48,000 and 59.1–63.6% below 50,000. These confirm the same price bracket. Flag conflicts. Mark broad or missing bounds inconclusive. Never count the two market families as independent votes.

---

# Quantitative forecast calculation

Launch the **blend** as an opt-in comparison. Run the **adaptive** version in evaluation only. Keep the current spot and source timestamp visible even when the model is off. The calculations below specify the research versions so future changes can be tested against them.

## Align prices and times

Use Binance BTC/USDT or ETH/USDT. Let `S₀` be spot at the market observation and `S` the latest spot known at the decision cutoff. For a synchronised live snapshot they are the same. Record actual timestamps. Use fractional days for `T` from decision to settlement and `Tₐ` from observation to settlement. Compute daily volatility `σ` from the last 42 completed daily log returns ending at the observation time. Let `z(p)` be the standard normal quantile.

```text
σ = sqrt(0.5 × mean(last 14 squared returns) + 0.5 × mean(last 42 squared returns))
```

Apply the quote, depth, event and freshness checks to each live signal, using the correct outcome token. The three-strike rule applies to threshold curves. For auxiliary markets use these rules.

| Input | Eligibility and use |
|:--|:--|
| **Above/Below** | Use the [direct curve](#step-3--build-a-consistent-curve) at the target settlement. Its median is `Mₐ`. |
| **Price Range** | Require at least three contiguous, mutually exclusive bins covering zero through the open upper tail. Match the settlement, pair and candle. Every bin must pass. If the midpoint sum lies in [0.70, 1.35], divide by the sum and subtract cumulative mass from one at each internal boundary. Invert this curve to obtain `Mᵣ`. Partial bins remain useful only for the [bracket check](#check-the-price-bins-separately). |
| **Up/Down** | Use one daily contract with known starting level `Kᵤ`, time left `0 < Tᵤ ≤ 26/24` days and Up midpoint in [0.01, 0.99]. Record Binance or Chainlink and the exact rule. The signal can affect direction only. Never substitute its reference for the settlement price. |
| **Hit Price** | Use only weekly barriers whose observation window has started. Verify highs and lows from the start through the cutoff. Exclude crossed levels, incomplete paths and probabilities outside [0.025, 0.85]. Use each barrier’s own remaining time `Tₕ` and direction for volatility only. |

## Estimate the median

Calculate each log-price shift, cap its magnitude at half a standard deviation over the indicated time, and use zero for a missing shift. The unused weight stays on spot.

```text
dₐ = ln(Mₐ / S₀)                          cap = 0.5 σ √T
dᵣ = ln(Mᵣ / S₀)                          cap = 0.5 σ √T
dᵤ = ln(Kᵤ / S₀) + σ √Tᵤ × z(pUp)        cap = 0.5 σ √min(T, Tᵤ)
M  = S × exp(0.30 dₐ + 0.20 dᵣ + 0.05 dᵤ)  using capped shifts
```

## Estimate the central ranges

1. Estimate downside and upside volatility separately. For Above and Range, use strikes `K` below the family median `m` with fitted tail probability `p > 0.5` for downside, and the opposite for upside. Require `0.10 ≤ abs(p − 0.5) ≤ 0.48`. Take the median of `abs(ln(K / m)) / (√Tₐ × abs(z(p)))` on each side for each family.
2. For each untouched barrier estimate `abs(ln(K / S₀)) / (√Tₕ × z(1 − pHit / 2))`. Take the median per direction. This first-passage approximation assumes driftless log prices and constant volatility. A touch probability never becomes a closing probability.
3. Clip each market volatility to `[0.5σ, 2σ]` and use `σ` for a missing estimate. On each side set `v = 0.35σ + 0.30vAbove + 0.20vRange + 0.15vHit`.
4. Calibrate separately by asset, settlement weekday and lead time. For each earlier settled case calculate `e = abs(ln(close / M)) / (v × √T)` using that forecast’s volatility on the side where the close fell. For central coverage `c` of 0.90 or 0.95 use the following multiplier and limits. Use linear interpolation for the empirical quantile.

```text
k(c)  = 0.60 × z((1 + c) / 2) + 0.40 × quantile(previous e, c)
lower = M × exp(−k(c) × vDown × √T)
upper = M × exp(+k(c) × vUp   × √T)
```

Before 36 settled observations use the normal multiplier alone and label the estimate **Uncalibrated**. Log the calibration sample and cutoff. The research snapshot used the nearest Friday lead for all dates. Show that choice on the example. In production, identify unmatched leads and weekdays as untested. Withhold the model if spot is stale, price history is incomplete, volatility is invalid or the settlement has passed. If no market signal survives, show only the spot benchmark. Keep independently valid market quotes visible.

## Adaptive comparison for evaluation

Start with 55% refreshed Above, 15% refreshed Range, 20% blend and 10% spot with calibrated historical volatility. Refresh the two direct curves by multiplying their price quantiles by `S / S₀`. Use the blend for a missing direct median or range inside this calculation only.

Learn weights separately for the median and each band within each asset, weekday and lead. Use prior settled absolute error for the median and interval score for each pair of endpoints. Multiply each starting weight by `exp(−2 × mean past loss / mean past blend loss)` and normalise. Keep starting weights if there is no history or the denominator is zero. Take the weighted geometric mean for each price. Expand the inner bounds to include the median and the outer bounds to include the inner range if needed.

## Separate snapshot for the model comparison

At **12:00:49 UTC on 27 December 2026** spot was 50,021.32 USDT for BTC and 1,599.01 USDT for ETH. The table uses the Friday calibration and the **1 January 2027** noon New York settlement. All prices are in USDT, rounded after calculation.

| Asset and estimate | Median | 90% range | 95% range |
|:--|--:|--:|--:|
| [BTC consensus](https://polymarket.com/event/bitcoin-above-on-january-1-2027) | 49,913 | 43,697–56,899 | 42,182–59,143 |
| BTC blend | 50,001 | 43,433–57,335 | 42,210–58,948 |
| [ETH consensus](https://polymarket.com/event/ethereum-above-on-january-1-2027) | 1,597 | 1,400–1,835 | 1,307–1,899 |
| ETH blend | 1,599 | 1,400–1,827 | 1,359–1,881 |

None of the 14 daily range ladders passed the complete-bin screen. Allowing an eight-cent spread on bins alone moved the lower ETH 90% estimate from 1,399.54 to 1,374.99. Retain the four-cent limit. The ETH median on 31 December and BTC median on 2 January were missing from consensus. Show 1,599 and 50,034 respectively only as model fallbacks. The 27 December estimate had about five hours left, outside the tested leads.

---

# Data and implementation

**Architecture** · A shared server-side Polymarket reader prepares one snapshot per asset. The existing React interface renders the result. No wallet connection, account, private key or order placement is needed.

## Discovery and pricing

1. Use the [Gamma events catalog](https://docs.polymarket.com/api-reference/events/list-events-keyset-pagination) with active and open filters. Follow every `next_cursor` via `after_cursor`. Resolve crypto and price tags on refresh. Supplement with [public search](https://gamma-api.polymarket.com/public-search?q=Uniswap) for names and ticker aliases. Check [event details by slug](https://gamma-api.polymarket.com/events/slug/what-price-will-bitcoin-hit-before-2027). Slugs help discovery. The rules determine eligibility.
2. Parse JSON or encoded arrays for `outcomes` and `clobTokenIds`. Locate YES or Up by name. Preserve token IDs as strings. Batch [POST /books](https://docs.polymarket.com/api-reference/market-data/get-order-books-request-body) in groups of up to 80. Join by `asset_id` and verify the condition in `market`. Take the maximum bid and minimum ask regardless of array order. Neither the last trade nor Gamma's display price fills a missing side.
3. Refresh metadata every 10 minutes and books every 60 seconds while the page is active. Share in-flight calls across visitors. Retry transient errors with backoff and jitter, respect Retry-After and enforce a 15-second batch deadline. Timestamp the snapshot and each book. Publish a complete batch atomically with explicit missing legs. Never carry a single old quote into a new curve.
4. Retain the last coherent snapshot on a provider outage. Mark it delayed after two missed polls. Suppress estimates older than five minutes or with expired inputs. Remove settled dates regardless of cache status. Keep links and state why prices are unavailable. Show separate states for no listings, weak quotes, stale data and provider failure.
5. Obtain [Binance spot and candles](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints) independently of the Polymarket book request. Record price, pair and exchange time. Apply the same five-minute age ceiling to live spot. Use completed candles for historical returns, barrier checks and settlement. A spot outage disables the quantitative forecast without removing valid market consensus.
6. At each scheduled evaluation cutoff save an immutable record of inputs, rejections, forecasts, benchmarks, settings and versions, including missing forecasts. Key it by asset, settlement rule and time, decision time and method version. Append the realised price and its source when available. Keep corrections versioned and exclude unresolved cases from scores. Never revise a past prediction using later quotes, volume or outcomes.

## Proposed interface

Register `prediction-markets` in `src/components/institutional/AppShell.tsx`, `src/wallet-route.ts` and the lazy section loader in `src/main.tsx`. Add a small market-data module with pure parsing, filtering and quantile functions. Register this public endpoint in `server/app.ts`.

```text
GET /api/prediction-markets?asset=BTC
snapshot   schemaVersion, methodVersion, asset, pair, asOfUtc, status
           spot, spotAsOfUtc, spotSource, spotStatus
dates[]    settleUtc, rule, median, range90, range95, quality, reasons[]
           aboveUrl, binUrl, binCheck, volume24h, liquidity, quotes[]
           forecast, reliability[]
quotes[]   conditionId, yesTokenId, strike, bid, ask, depthBid, depthAsk
           bookUtc, rawProbability, fittedProbability, reasons[], url
touches[]  direction, level, startUtc, endUtc, rule, quote, url
forecast   methodVersion, status, leadHours, calibrationThroughUtc, calibrationCount
           median, range90, range95, fallbackFields[], inputs[], reasons[]
inputs[]   family, outcome, tokenId, source, observedUtc, url, used, reasons[]
reliability[]  methodVersion, sampleType, weekday, leadHours, firstDate, lastDate
               metric, eligible, issued, settled, matched, meanLoss, meanWidth
               hits, missesBelow, missesAbove, benchmark, gain, deltaCI95
```

Keep `dates[].median`, `range90` and `range95` exclusively for market consensus. Each missing value stays `null` with a reason. Under `dates[].forecast` use `estimated`, `fallback` or `unavailable`. List exactly which model fields lack a market counterpart in `fallbackFields`. A missing market band alone does not invalidate a valid market median. Distinguish omitted inputs from absent market counterparts. Return reliability for each method and metric, with separate samples for replay, prospective tests and fallback cases.

Use numeric prices, decimal probabilities, UTC timestamps and explicit nulls. Return both endpoint brackets and supporting quote IDs for direct ranges. Allowlist assets and source hosts. Open validated links without a referrer so wallet details stay private. Changes to this page have no effect on DeFiMon financial calculations.

---

# Release and validation

## Measuring forecast reliability

Record a forecast before each outcome is known, even when nobody has the page open. Reuse the seven 03:00 UTC decision times relative to the settlement date, from six days before through the same day. Measure hours to the exact settlement. Track any additional horizons separately. Maintain one record per forecast, regardless of how often the page refreshes.

For each asset, weekday, lead and model version, score the direct forecast, refreshed forecast, blend, adaptive model and a spot benchmark with calibrated historical volatility. In a synchronous snapshot the refreshed and direct estimates coincide. Show availability over all eligible dates, coverage over issued and resolved ranges, and comparisons on matching dates for each metric. Keep missing, unresolved and fallback counts visible. Never treat several leads for the same close as independent outcomes.

Let `Y` be the settlement price, `S` decision spot, `M` the predicted median and `[L, U]` a central range with nominal coverage `c`. Average the per-forecast losses below. Lower is better. Coverage is the fraction with `L ≤ Y ≤ U`. Track each side’s miss count and average distance outside separately.

```text
absolute error = 100 × abs(Y − M) / S
width          = 100 × (U − L) / S
IS(c)          = width + (100 / S) × 2 / (1 − c) × max(L − Y, 0, Y − U)
joint score    = (0.5 × absolute error + 0.05 × IS(0.90) + 0.025 × IS(0.95)) / 2.5
delta          = mean benchmark loss − mean model loss
gain (%)       = 100 × delta / mean benchmark loss
```

Report mean absolute error for the median. Calculate the [weighted interval score](https://doi.org/10.1371/journal.pcbi.1008618) only where both ranges and the median exist. Leave gain undefined for zero benchmark loss. For the study’s 95% confidence intervals on **delta**, resample 10,000 sets of circular four-week blocks within the 36 test dates of each weekday. Keep coins and leads together, recalculate the paired mean difference, then take the 2.5th and 97.5th percentiles. These exploratory intervals have no correction for multiple comparisons. They describe uncertainty in measured performance.

**Decision rule.** Keep the direct default. Before changing a median or range default, freeze a new version and test it prospectively against both refreshed consensus and spot. Require a positive lower confidence bound for the relevant loss reduction in the intended asset and lead, examine coverage and downside misses, and publish availability and fallback results. Do not promote a narrower range on score alone. A closing-price range gives no protection against liquidation before settlement. An options application needs separate expiry, index, premium and execution tests.

## Acceptance tests

- **Reproduce the 07:30:41 UTC snapshot.** Using the same quotes and method, recover the 28 December BTC and ETH medians within one USDT and both sets of endpoints. Verify the two independently constrained median brackets. A 30 December BTC 95% band or a 31 December ETH median in market consensus fails this test.
- **Reproduce the 12:00:49 UTC comparison.** Recover all four 1 January rows within one USDT. Keep the two missing direct medians empty, label the corresponding model fallbacks and reject all incomplete bin sets. Stale spot removes model values alone.
- **Protect the semantics.** A touch followed by a reversal never changes direct consensus. An untouched barrier can affect only model volatility. Check a crossed barrier, an unknown starting level, swapped Up/Down tokens and duplicate complementary outcomes. Match candle close, time zone, year rollover and exact-strike ties. Test both daylight-saving changes. Unknown or conflicting rules stay visible in diagnostics only.
- **Protect the replay.** Confirm 504 test opportunities per weekday. At 13–14 hours on Fridays verify 71 matched medians, 69 matched 90% ranges and 57 blend hits. At the weekly Friday lead verify 63 matched medians and nine missing originals. Mutating later quotes, outcomes or activity must leave earlier forecasts unchanged.
- **Protect the numbers.** Test one-sided, crossed, stale, duplicated and shuffled books, missing YES labels, mixed feeds, narrow and wide spreads, non-monotone sequences, plateaus and missing tails. Assert ordered endpoints, bounded fits and no extrapolation.
- **Protect the interface.** Check tablet and mobile layouts, keyboard date selection, independent toggles, gap rendering and direct source links. Verify no wallet data leaves DeFiMon. A new catalog date should appear without a release. Simulate partial batches, rate limits, offline recovery and settlement during an outage.

## When to expand

Start with BTC and ETH. Consider promoting another asset when at least three daily dates have a usable median, a 90% band and at least $1,000 of reported 24-hour volume per event on five of the prior seven daily checks. Continue to gate each estimate separately. No candidate beyond BTC and ETH met even the single-snapshot test in this sample.

Collect prospective results for each new asset before displaying any accuracy claim. Recheck its settlement feed, trading hours and liquidity independently.

## Research record

On 27 December 2026 the [open crypto scan](https://gamma-api.polymarket.com/events/keyset?active=true&closed=false&tag_id=21&limit=50&order=id&ascending=false&exclude_tag_id=102127) returned 421 events after excluding the short up/down tag. Cross-checks used price tags and searches for Bitcoin, Ethereum, Uniswap, UNI and AAVE. The selected 77 events comprised 28 dated threshold ladders, 28 dated bin events, 19 touch events and two Aave metrics. All 77 event links responded to HTTP checks. Listings change continually.

The [Gamma](https://docs.polymarket.com/market-data/discover-markets) metadata preceded the book reads. We captured **884 open YES order books twice**, at 07:27:23 and 07:30:41 UTC. The second capture is the reference for all charts. Polymarket's [pricing guide](https://docs.polymarket.com/market-data/prices-order-books) and [resolution guide](https://docs.polymarket.com/concepts/resolution) explain the source mechanics. Filters, interpolation and rollout thresholds are DeFiMon design choices.

The companion CSV has one row per contract per capture. `b` and `a` are YES bid and ask. `db` and `da` count shares within one cent of each best price. `d` is their minimum. `why` explains exclusion. `fit` applies only to accepted above quotes. Event liquidity and volume repeat across rows. Count each event once per capture.

**Quantitative study.** The historical replay used [Polymarket events](https://gamma-api.polymarket.com/events/keyset?series_id=45&limit=5) and `data-api.polymarket.com/v2/prices-history`. The BTC/ETH series IDs were 45/42 for Above, 10041/10065 for Range, 41/40 for daily direction and 10151/10152 for weekly touches. Some daily direction contracts used a [Chainlink reference](https://data.chain.link/streams/btc-usd-twap-60s-streams). Verify each rule on discovery.

Across the two samples, 3,101 threshold and 3,002 bin outcomes matched the specified Binance print. Six bin events with conflicting times and one mixed-asset threshold event were excluded. Historical contracts distinguished the minute starting at noon from the minute ending at noon. Match each original rule in replay. Accept only observations after listing with a positive bucket duration of at most 10,800 seconds. Ignore synthetic settlement records. The archive provided price points without historical depth. Replay used a monotone fit with a two-percentage-point correction limit. Full bid, ask and depth checks apply to the live snapshots. Validate future performance using archived live books.
