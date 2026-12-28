# Prediction markets

**DeFiMon · Product and engineering specification · v1.2 · 28 December 2026 · Implemented**

Which price divides the odds in half for each of the next seven days? How wide is the range of plausible closes, and how often have comparable forecasts missed?

**Launch decision.** Add a public, read-only **Research → Prediction markets** page. Open the chart on **Market consensus**. Directly below it, show **Seven-day price predictions** for Bitcoin and Ethereum with a clearly labelled experimental estimate, matching market values and links. Keep price touches in their own view. Keep forecasts out of wallet valuations, health factors, P&L and trading decisions.

[Seven-day tables](#seven-day-price-predictions) · [Historical comparison](#new-replay-and-model-decision) · [Page interactions](#the-user-experience) · [Saved forecasts and accuracy](#saved-forecasts-and-accuracy) · [API](#api-interface) · [Acceptance tests](#acceptance-tests)

## Seven-day price predictions

**Example captured 28 December 2026 at 09:47:24 UTC** · Binance close at 12:00 New York (17:00 UTC on these dates) · USDT per coin · 28 December 2026 through 3 January 2027.

Each row predicts **one closing price**. Half the model probability lies on either side of the median. The two intervals contain the middle 90% and 95% of the model distribution. Actual coverage can be lower. A price can leave the interval during the day and close inside it. The probability of staying inside the bands for the entire week is a separate question.

These are frozen **experimental blend** estimates. The snapshot used 338 Polymarket books across 32 events, Binance spot and completed candles. A direct median was available for all 14 dates across the two assets. Each asset had six direct 90% and six direct 95% intervals. No complete price-bin set passed. The blend used Above, Up/Down and untouched weekly barriers with historical volatility. The 09:47 decision time has no matching calibration history. These examples use the **uncalibrated** normal multipliers, including the first row with only 7.21 hours remaining.

Click a date for the corresponding Polymarket Above event. **†** identifies an interval available only from the model. January 1 illustrates selection. Prices are rounded to the nearest USDT for display.

### Bitcoin · BTC/USDT · Spot 48,382.85

| Date | Median | 90% prediction interval | 95% prediction interval |
|:--|--:|--:|--:|
| [Dec 28](https://polymarket.com/event/bitcoin-above-on-december-28-2026) | 48,428 | 46,744–49,907 | 46,428–50,195 |
| [Dec 29](https://polymarket.com/event/bitcoin-above-on-december-29-2026) | 48,399 | 45,351–51,456 | 44,789–52,064 |
| [Dec 30](https://polymarket.com/event/bitcoin-above-on-december-30-2026) | 48,408 | 44,323–52,461 | 43,580–53,275 |
| [Dec 31](https://polymarket.com/event/bitcoin-above-on-december-31-2026) | 48,403 | 43,402–53,378 | 42,504–54,388 |
| **[Jan 1](https://polymarket.com/event/bitcoin-above-on-january-1-2027)** | **48,407** | **42,816–54,056** | **41,821–55,212** |
| [Jan 2](https://polymarket.com/event/bitcoin-above-on-january-2-2027) | 48,397 | 42,378–54,750 | 41,313–56,059 |
| [Jan 3](https://polymarket.com/event/bitcoin-above-on-january-3-2027) | 48,400 | 41,968–55,285† | 40,838–56,712† |

### Ethereum · ETH/USDT · Spot 1,537.96

| Date | Median | 90% prediction interval | 95% prediction interval |
|:--|--:|--:|--:|
| [Dec 28](https://polymarket.com/event/ethereum-above-on-december-28-2026) | 1,540 | 1,488–1,587 | 1,478–1,596 |
| [Dec 29](https://polymarket.com/event/ethereum-above-on-december-29-2026) | 1,539 | 1,438–1,635 | 1,420–1,654 |
| [Dec 30](https://polymarket.com/event/ethereum-above-on-december-30-2026) | 1,539 | 1,410–1,670 | 1,387–1,697 |
| [Dec 31](https://polymarket.com/event/ethereum-above-on-december-31-2026) | 1,539 | 1,389–1,694 | 1,362–1,725 |
| **[Jan 1](https://polymarket.com/event/ethereum-above-on-january-1-2027)** | **1,539** | **1,365–1,717** | **1,334–1,754** |
| [Jan 2](https://polymarket.com/event/ethereum-above-on-january-2-2027) | 1,539 | 1,354–1,738† | 1,321–1,779† |
| [Jan 3](https://polymarket.com/event/ethereum-above-on-january-3-2027) | 1,539 | 1,335–1,757 | 1,299–1,802 |

The BTC quotes at 56,000 and 58,000 on January 3 and the ETH quote at 1,300 on January 2 failed the quality screen. Neither curve can bridge the gap to recover both endpoints. The ETH events on December 31 and January 2 also had under $1,000 of reported daily volume. Flag low volume and wide spreads in the row details.

<details>
<summary><strong>Reference layout · 27 December capture, including January 1 selection</strong></summary>

These are the archived `combined` rows from the v1.1 research package at **12:00:49 UTC on 27 December 2026**. That study used the nearest Friday calibration for every weekday. Retain this proxy only to reproduce the example. The first observation had less than five hours remaining. A dagger on the median also means there was no direct market median.

### Archived Bitcoin · BTC/USDT · Spot 50,021.32

| Date | Median | 90% prediction interval | 95% prediction interval |
|:--|--:|--:|--:|
| [Dec 27](https://polymarket.com/event/bitcoin-above-on-december-27-2026) | 50,037 | 48,561–51,511 | 48,392–51,686 |
| [Dec 28](https://polymarket.com/event/bitcoin-above-on-december-28-2026) | 50,020 | 46,620–53,641 | 45,908–54,467 |
| [Dec 29](https://polymarket.com/event/bitcoin-above-on-december-29-2026) | 50,000 | 45,723–54,718 | 44,781–55,879 |
| [Dec 30](https://polymarket.com/event/bitcoin-above-on-december-30-2026) | 49,996 | 44,920–55,439 | 43,744–56,878† |
| [Dec 31](https://polymarket.com/event/bitcoin-above-on-december-31-2026) | 50,004 | 44,331–56,106† | 43,040–57,713† |
| **[Jan 1](https://polymarket.com/event/bitcoin-above-on-january-1-2027)** | **50,001** | **43,433–57,335** | **42,210–58,948** |
| [Jan 2](https://polymarket.com/event/bitcoin-above-on-january-2-2027) | 50,034† | 42,670–58,394† | 40,883–60,870† |

### Archived Ethereum · ETH/USDT · Spot 1,599.01

| Date | Median | 90% prediction interval | 95% prediction interval |
|:--|--:|--:|--:|
| [Dec 27](https://polymarket.com/event/ethereum-above-on-december-27-2026) | 1,598 | 1,552–1,645 | 1,542–1,656 |
| [Dec 28](https://polymarket.com/event/ethereum-above-on-december-28-2026) | 1,599 | 1,497–1,709 | 1,479–1,730 |
| [Dec 29](https://polymarket.com/event/ethereum-above-on-december-29-2026) | 1,598 | 1,465–1,758† | 1,449–1,780 |
| [Dec 30](https://polymarket.com/event/ethereum-above-on-december-30-2026) | 1,598 | 1,445–1,771 | 1,417–1,806 |
| [Dec 31](https://polymarket.com/event/ethereum-above-on-december-31-2026) | 1,599† | 1,429–1,791† | 1,396–1,834† |
| **[Jan 1](https://polymarket.com/event/ethereum-above-on-january-1-2027)** | **1,599** | **1,400–1,827** | **1,359–1,881** |
| [Jan 2](https://polymarket.com/event/ethereum-above-on-january-2-2027) | 1,599 | 1,388–1,840† | 1,346–1,897† |

</details>

**Implementation assets** · [Interactive preview source](prediction-markets/preview.html) · [Both captures with numeric values](prediction-markets/seven-day.json) · [Offline checks](prediction-markets/check-example.mjs). Load the dated fixtures only in examples and tests. Generate the seven calendar dates and all prices from fresh data in production.

---

From the repository root, build the standalone preview and open the resulting HTML in a browser. It uses the two dated examples without API access. Choose the December 27 snapshot to reproduce the reference table.

```sh
node docs/prediction-markets/check-example.mjs --html > prediction-markets-preview.html
```

## Earlier market consensus snapshot

The two SVG charts and their market tables use an earlier cutoff. Compare forecasts with market quotes captured at the same time.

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

# Bitcoin · Market consensus at 07:30 UTC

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

# Ethereum · Market consensus at 07:30 UTC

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

## New replay and model decision

**Which method should the page lead with?** Updating an old curve for the latest spot deserves its own benchmark. On dates with a complete ladder it had the best combined score in this comparison. The median from simply holding spot constant was very hard to beat. Keep the current direct market curve as the default. Show the blend alongside it with its own track record. Never roll forward an expired book to manufacture a live market estimate.

We re-scored the v1.1 forecasts and two new variants on the same **1,008 held-out asset × date × lead combinations**. These represent 72 settlement dates across **36 shared weeks**. This is exploratory reuse of a holdout. It gives no independent forward result. The figures below use the **same 827 complete cases** (383 BTC, 444 ETH) for every loss, including the median. The original study below uses the larger eligible sample available separately for each metric.

| Method | Median MAE, % of spot | Joint score ↓ | Inside 90% | Inside 95% | Mean 90% width, % of spot |
|:--|--:|--:|--:|--:|--:|
| Original Above | 3.496 | 1.474 | 745/827 | 780/827 | 15.59 |
| Refreshed Above | 3.434 | **1.455** | 752/827 | 780/827 | 15.58 |
| Spot with volatility | **3.424** | 1.543 | 712/827 | 747/827 | 13.96 |
| Four-family blend | 3.429 | 1.494 | 722/827 | 758/827 | 14.31 |
| Adaptive combination | 3.433 | 1.471 | 750/827 | 778/827 | 15.51 |
| Half shift | 3.425 | 1.493 | 723/827 | 758/827 | 14.31 |
| Half shift with asymmetric tails | 3.425 | 1.512 | 721/827 | 756/827 | 14.10 |

- **Freshness matters.** Refreshing reduced original mean absolute error by 0.0621 percentage points (95% block interval 0.0042 to 0.1209), or 1.78% relative. The joint score improved 1.28%. A synchronised live observation already has `S₀ = S`. Only a lagged benchmark benefits from this correction.
- **Results differ by asset.** Refreshed versus blend median error was 2.977% versus 2.978% for BTC and 3.828% versus 3.818% for ETH. The refreshed 95% interval covered 91.9% of BTC closes and 96.4% of ETH closes. Report each coin separately. Across both assets, 65 closes fell below the blend’s 90% interval and 40 rose above it. The refreshed counts were 45 and 30.
- **Day seven remains uncertain.** On 109 complete pairs at 157–158 hours, refreshed, spot and blend median errors were 4.726%, 4.701% and 4.708%. The blend advantage over refreshed was 0.018 points (95% interval −0.014 to +0.055). Demand further evidence before choosing a different day-seven median.
- **Gaps are informative.** Of 1,008 opportunities, 948 had a direct median, 121 of those lacked at least one complete interval, 49 had another signal but no direct median and 11 had no market signal. On the 49 fallback cases the blend's MAE was **6.875%**, and just 36/49 and 41/49 closes were inside the nominal 90% and 95% ranges. Show a visible warning on fallbacks. Suppress the model on the 11 signal-free records.
- **A qualified improvement.** Across all 997 observations with a signal, the blend improved the joint score over spot with volatility from 1.670 to 1.625 (paired reduction 0.045, 95% interval 0.011 to 0.083). Its median error was slightly higher, 3.636% versus 3.629%. This is a distribution benefit versus that particular control. The complete-case comparison above is the relevant one when the market supplies all quantiles.

### Two additional models tested offline

Let `B(q)` be the original blend price for quantile `q`. **Half shift** keeps the blend's log widths and shrinks its median move halfway toward spot. **Asymmetric tails** adds historical, sign-specific price moves to that same centre. Neither variant qualifies for the public default. The half-shift median gain over refreshed was 0.0081 points (95% interval −0.0037 to +0.0198). The tail variant worsened the joint score and coverage.

```text
H(q)   = B(q) × sqrt(S / B(0.5))
r_i    = ln(Y_i / S_i) / (σ_i × sqrt(T_i))
λ      = n / (n + 100)
u(q)   = (1 − λ) × z(q) + λ × empiricalQuantile(r, q)
R(q)   = H(0.5) × exp(σ × sqrt(T) × u(q))
Tail(q) = sqrt(H(q) × R(q))
```

Use each asset and lead separately, pooling Wednesday and Friday **only for this tail experiment**. Include earlier closes strictly available before the decision, including the initial calibration period. Wait the extra minute for a candle starting at noon. Use linear empirical quantiles, at least 36 observations, `u(0.5) = 0` and clip the two lower quantiles to at most zero and the two upper ones to at least zero. The 100-observation weight is a fixed shrinkage assumption. Avoid tuning it on these results.

**Reproduction.** Run [replay.py](prediction-markets/replay.py) with Python 3.11+ and NumPy 2.x against the v1.1 release ZIP or its nested data ZIP. It reads only the two `calendar.csv` and two `reference/*/heldout.csv` files. The [result CSV](prediction-markets/replay-results.csv) contains both assets, each individual asset and all seven lead times. `matched` requires all five direct quantiles. `signal` includes all cases with a signal, including `matched` and `noMedian`. Never sum these overlapping cuts. `noSignal` reports the spot control only. `below` and `above` are counts. Empty confidence limits indicate fewer than 12 distinct observed weeks. The resampling unit is the **whole calendar week** across both weekdays, coins and leads, using 10,000 circular draws of nine four-week blocks with seed 20261228. Recompute each paired mean with its own eligible denominator.

```sh
python3 docs/prediction-markets/replay.py "DeFiMon-Prediction-Markets-v1.1 (1).zip" > results.csv
```

### What to test next

1. **Separate the median and uncertainty decisions.** Predict five ordered quantiles. Track per-quantile pinball loss `(q − 1{Y < Qq}) × (Y − Qq) / S` and the joint score below. A better centre never authorises a narrower band. Show the 90% and 95% hit fractions, width and downside misses together. A fitted crossing between two strikes is sensitive to spread. Also invert the feasible envelope below.
2. **Run a prospective interval calibration trial.** In shadow mode, freeze a base version. For coverage `c` save `aᵢ = max(ln(Lᵢ/Yᵢ), ln(Yᵢ/Uᵢ)) / (σᵢ√Tᵢ)` using only the original, unadjusted forecasts. Within each asset, scheduled lead, rule, method and direct-availability class, take the last 180 already settled daily observations. Require at least 60. Sort the scores and use the one-based rank `ceil((n+1)c)` with no interpolation. Skip if the rank is unavailable. Set `b = max(0, score[rank]) × σ√T`, publish the candidate internally as `[L exp(−b), U exp(b)]` and expand the outer endpoints if necessary for nesting. Do not move the median. Monitor failure by side and weekday. Keep sparse cases uncalibrated.
3. **Treat dependence explicitly.** This widening trial adapts [conformal interval calibration](https://arxiv.org/abs/1905.03222). Prices cluster and leads overlap. Exchangeability is doubtful, so nominal levels carry no guaranteed conditional coverage. Assess rolling drift and a separately versioned [adaptive challenger](https://arxiv.org/abs/2106.00170) only after enough outcomes. See also [conformal prediction beyond exchangeability](https://arxiv.org/abs/2202.13415).
4. **Keep the options test independent.** In the [options study](options-paper-trading.md), 311 binary questions across 170 events gave event-weighted Brier scores of 0.18958 for Polymarket, 0.18867 for flat option volatility and 0.19110 for the volatility blend. The improvement for flat volatility had a 95% interval of −0.00202 to +0.00398. Those scores test events, not closing-price intervals. An option-implied curve may enter a future comparison only after expiry, index, forward and strike support checks. Treat its risk-neutral distribution separately. Never feed a Polymarket-derived forecast into a system claiming independent evidence against that same contract.

## Original v1.1 study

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

**Navigation** · Research → Prediction markets · `?section=prediction-markets&asset=BTC&date=2027-01-01`. The date is an optional New York calendar date. Default to BTC and the earliest future noon. Preserve the selection when switching assets or refreshing. A date outside the next seven dates returns to the first row with an accessible notice.

## 1. Price at noon

**Layout.** Show the selected asset, current spot, quote unit, settlement source, observation time, freshness and count of available market dates first. Then show the chart, the two seven-day tables, past forecasts and accuracy, selected-day evidence and the separate touch view. Do not require a wallet or hide the tables inside a disclosure.

- **Market consensus** opens by default on the chart. Only use the direct curve. Compare the matching price-bin bounds separately.
- **Quantitative forecast · Experimental** adds the blend to the chart on request. The tables always show model estimates initially. A clearly labelled selector can switch both tables to market values with “market-implied range” headings. The method, date and units remain visible. Toggling an overlay never replaces any direct value.
- **Chart.** Use a linear price axis in USDT, seven settlement instants, blue median with dots, dark inner 90% band and a lighter dashed outer 95% band. Use a different stroke and explicit legend for the model. Toggle bands independently without changing the scale. Join only consecutive available observations of the same method. Draw isolated dates as vertical ranges. Break the median and each band independently at gaps. Keep all seven labels.
- **Selection.** Clicking a chart point or date button selects the matching coin and date everywhere. Hover is a preview only. Keep focus and selection during refresh. Provide keyboard navigation, a visible focus ring, `aria-pressed` on the current date button and a polite status announcement on selection or expiry. Do not announce every poll.
- **Details.** Show market and model side by side for one identical cutoff. Include the exact observation and settlement times, pair, prices, quote brackets, sensitivity to spread, market family inputs, calibration size and last outcome used, passing/listed strikes, liquidity, reported 24-hour volume, warnings and trusted Above and Range links. Distinguish zero from unreported volume. Expand quotes for original/fitted probability, bid, ask, share and notional depth, age, source and rejection reason.

### Seven-day table contract

1. Render **Bitcoin** followed by **Ethereum** on desktop. Keep both available on mobile. Use the four headings **Date | Median | 90% prediction interval | 95% prediction interval**. Right-align tabular numerals and retain the header rule, subtle row dividers, blue selected date and bold selected numbers. Match the site's theme and contrast requirements. Include the years in the caption across New Year and full date and time in accessible labels.
2. Generate **exactly seven** consecutive calendar dates, starting at the next strictly future 12:00 in `America/New_York`. Today qualifies only before noon. Construct each local noon separately, then convert to UTC. Across daylight-saving changes adjacent timestamps can differ by 23 or 25 hours. Use the actual fractional horizon. A seven-date strip is different from a forecast exactly 168 hours out.
3. Read the three numeric fields from `dates[i].forecast` for prediction mode and from `dates[i]` for market mode. Never mix methods inside a row. Round once for display to the nearest USDT with thousands separators and an en dash. Keep raw values for selection, comparison and scoring.
4. Put **Model fallback** on each affected cell, including a single missing band. State why in the details. If no quote curve survives, show “No direct median. Historical misses were more frequent in similar gaps.” Keep a model value only when eligibility passes. If both are unavailable show an em dash and an explicit reason. Never substitute zero or yesterday’s estimate. Only show “Calibrated” for a matching sample. Show “Untested lead” separately for unmatched horizons.
5. Keep the selected row legible at 320 CSS pixels. Stack the two interval labels and values beneath the date and median as needed. Use a semantic table with row and column headers or an equivalent labelled list. No horizontal page scroll, clipped endpoints, colour-only distinctions or hover-only links.
6. **Forecast reliability** matches coin, settlement rule, method version, direct/fallback class, weekday and lead. Show hits/settled, date range, width, misses on each side, MAE, interval score and spot/refreshed comparisons. Keep replay and prospective results separate. Leave the card out without results. Everyday accuracy is in [Past forecasts and accuracy](#saved-forecasts-and-accuracy). An aggregate research result must never appear as measured accuracy for a particular day.

> **Market consensus help** · “The middle price is where market odds split roughly 50/50. The ranges describe the price at noon. Prices can move outside them before then.”
>
> **Prediction help** · “The model combines spot, past price moves and market odds. A model fallback means there were too few valid quotes to estimate this value directly. Check how often past estimates missed.”

## 2. Price touches

Examples in this subsection use the earlier 27 December 07:30 UTC capture. Group by asset, deadline and observation window. Show direction, threshold, start, end, YES bid and ask, implied probability, liquidity checks and the contract link. Keep unqualified rows in an expandable list with their reasons. The [BTC 55,000](https://polymarket.com/event/what-price-will-bitcoin-hit-before-2027/will-bitcoin-reach-55000-by-december-31-2026-from-december-9) and [ETH 1,750](https://polymarket.com/event/what-price-will-ethereum-hit-before-2027/will-ethereum-reach-1750-by-december-31-2026-from-december-9) upside contracts opened on 9 December UTC. Their YES midpoints were **13.55%** and **14.50%**. The contract rules use one-minute Binance highs or lows through 11:59 pm New York time on 31 December. Several can win. Never add their probabilities.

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

For each strike K use `p(K) = (best YES bid + best YES ask) / 2`. This estimates the market price of the event `S(T) > K`. Sort by numeric strike. Probabilities must stay flat or fall as K increases. Fit the closest non-increasing sequence by equal-weight least squares, bounded by each bid and ask. Pool violating neighbours and clip each pooled mean to their shared quote interval. Withhold the direct curve if a feasible fit is impossible or any adjustment exceeds two percentage points. Keep the original quotes for inspection.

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

**Sensitivity to spread.** On qualified strikes in ascending order the tight lower bound on each fitted survival probability is the largest bid at that strike or higher. The tight upper bound is the smallest ask at that strike or lower. Reject if the bounds cross. Invert each extremal non-increasing sequence under the same adjacency and plateau rules. Show the two resulting median prices as a quote-sensitivity range only if both are identified. This describes feasible changes within the book, a different quantity from future price uncertainty.

## Worked example · BTC on 28 December from the 07:30 UTC capture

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

Show the **blend** in the experimental tables and as an opt-in chart overlay. Run the **adaptive** version in evaluation only. Keep the current spot and source timestamp visible even when the model is off. The calculations below specify the research versions so future changes can be tested against them.

## Align prices and times

Use Binance BTC/USDT or ETH/USDT. Let `S₀` be spot at the market observation and `S` the latest spot known at the decision cutoff. For a synchronised live snapshot they are the same. Record actual timestamps. Use fractional days for `T` from decision to settlement and `Tₐ` from observation to settlement. Compute daily volatility `σ` from the last 42 completed daily log returns ending at the last complete UTC midnight at or before observation. Require 43 consecutive daily closes for those 42 returns. Let `z(p)` be the standard normal quantile.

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

## Run the page

1. Use Node 24, run `npm ci` and `npm run dev`, then choose **Research → Prediction markets**. For a production build run `npm run build` followed by `npm start`. Open `/?section=prediction-markets&asset=ETH` to start with Ethereum. A valid `date` selects the corresponding settlement.
2. Verify `GET /api/prediction-markets?asset=BTC` and the equivalent ETH endpoint on each API instance. The live page needs outbound HTTPS access to `gamma-api.polymarket.com`, `clob.polymarket.com` and `data-api.binance.vision`. The live forecasts work without wallet credentials, Google Drive or a background process. Past forecasts need [Google Drive](#saved-forecasts-and-accuracy). The API caches each asset in memory per instance. Visible tabs poll once per minute and recheck when an input expires or noon passes.
3. GitHub Pages uses the existing `VITE_API_BASE_URL` list. Deploy the API before the website. The page is enabled by default. To hide it, set the GitHub Actions variable `VITE_PREDICTION_MARKETS_ENABLED=false` and rebuild Pages. Set the same environment variable on API instances and restart them to disable the endpoint. Saving forecasts has its own switch.

### Saved forecasts and accuracy

Once a day the forecasts for both coins are saved to Google Drive, and the real price is added after settlement. No paid server and no second cron job are needed.

| When (UTC) | What happens |
|:--|:--|
| 03:00 | Saves BTC and ETH forecasts for the next seven settlements: median, 90% and 95% range of every method, the spot price, and the raw order books behind them |
| 16:01–16:20 (New York summer time) and 17:01–17:30 | Adds the real price: the Binance one-minute close at noon in New York. A price that could not be read is tried again with the next run |

**How it runs.** [`prediction-history.yml`](../.github/workflows/prediction-history.yml) starts together with the alerts workflow, which cron-job.org calls every five minutes. Outside the hours above it stops after a few seconds. A run that starts from 02:15 installs the program and waits for 03:00. The forecast must be taken in the first minute after 03:00, with up to three attempts. If no run was there in time, the day is recorded as missed. A later price is never put in its place. It uses the GitHub secrets `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` and `GDRIVE_REFRESH_TOKEN` that wallet history already has. Set the repository variable `PREDICTION_HISTORY_ENABLED=false` to stop saving. Run one writer only: do not start `npm run predictions:worker` elsewhere at the same time.

**Files** in the Drive folder **DeFiMon Prediction Markets**, each name starting with `noon-ny-v1-blend-1.1`:

| File | Content |
|:--|:--|
| `…-YYYY-MM-DD-forecast.json` | The forecasts of one day with all inputs, about 1.5 MB. Never changed |
| `…-BTC-YYYY-MM-DD-close.json`, `…-ETH-…` | The real price, its source and when it was read. Never changed |
| `…-index.json` | Two years of forecasts and real prices in one working file |
| `…-history.json` | What the page shows. The only file the API reads by itself |
| `…-reliability.json` | The weekly study described below |

**Methods.** The page names on the left, the saved names on the right.

| On the page | Saved as | Meaning |
|:--|:--|:--|
| Model | `blend-1.1` | The experimental blend of the seven-day table |
| Market consensus | `direct` (`refreshed` is the same at 03:00) | Polymarket Above quotes only |
| No change | `spot` | The price stays where it is, with ranges from past volatility. The yardstick for all others |
| Price-range markets | `bins` | Polymarket price ranges only. Often missing |
| Adaptive mix | `adaptive` | Learns weights from past misses. Test only |
| Model with wider ranges | `widened` | Widens the model's ranges after 60 results. Test only |

**On the page.** *Past forecasts and accuracy* shows one coin. Choose how many days ahead the forecast was made and the method. The chart draws the saved median and ranges against the real price. The table lists every date, and *Compare all methods* sets the methods side by side.

- **Average miss** is the mean of `abs(median − real price) / real price`. Beside it stands the same number for "no change" on the same dates. A method helps only when its miss is smaller.
- **Inside the 90% range** counts real prices inside the range, endpoints included. About 90% is right. Far more means that the range is too wide, far fewer that it is too narrow.
- Days ahead are never mixed, because seven forecasts of the same settlement are not seven independent results. Accuracy covers everything saved, up to two years. The chart and the table show the last 90 days.
- Below 30 results the page says that it is too early to judge. A missed day, a missing range and a price that is not known yet are left out and never counted as zero.
- `daysShown`, `minimumResults` and `reuseMinutes` are in `config/config.json` under `predictionHistory`.

**API.** `GET /api/prediction-markets/history?asset=BTC` returns `status` (`ok` or `empty`), `firstDay`, `rows[]` (`date`, `madeUtc`, `settleUtc`, `days`, `spot`, `close`, `missed`, `prices` by method) and `accuracy[]` (`method`, `days`, `settled`, `miss`, `spotMiss`, `in90`, `of90`, `in95`, `of95`, `width90`). The API service needs the same three Drive settings. It finds the file by name, never creates or changes anything, and reuses it for ten minutes. During a Drive outage it serves the last good copy, or 503 without one. The live forecasts do not depend on it.

**Check it.** Open the latest run of the workflow after 03:00 UTC: the log ends with "Forecasts and settled prices are saved." The page then shows new rows within ten minutes. A run started by hand outside the first minute only adds real prices.

### Optional weekly study

The worker also writes a stricter statistical study that compares only the same weekday and the same hours to settlement. It needs about 36 weeks before it can support a conclusion, so the page leaves it out by default. To show it as **Forecast reliability**, set `PREDICTION_MARKETS_RESULTS_ID` on the API services to the Drive ID of `…-reliability.json` and restart. It adds this study to every live response. Reports from the future or older than 48 hours are ignored. Unmatched live leads remain uncalibrated.

### Verification

Run `node docs/prediction-markets/check-example.mjs`, `npx vitest run tests/prediction-markets.test.ts` and, after building, `npx playwright test e2e/prediction-markets.spec.ts`. The archive and history tests use an in-memory store. Browser tests simulate outages and the noon rollover.

## Discovery and pricing

1. Use the [Gamma events catalog](https://docs.polymarket.com/api-reference/events/list-events-keyset-pagination) with active and open filters. Follow every `next_cursor` via `after_cursor`. Resolve crypto and price tags on refresh. Supplement with [public search](https://gamma-api.polymarket.com/public-search?q=Uniswap) for names and ticker aliases. Check [event details by slug](https://gamma-api.polymarket.com/events/slug/what-price-will-bitcoin-hit-before-2027). Slugs help discovery. The rules determine eligibility.
2. Parse JSON or encoded arrays for `outcomes` and `clobTokenIds`. Locate YES or Up by name. Preserve token IDs as strings. Batch [POST /books](https://docs.polymarket.com/api-reference/market-data/get-order-books-request-body) in groups of up to 80. Join by `asset_id` and verify the condition in `market`. Take the maximum bid and minimum ask regardless of array order. Neither the last trade nor Gamma's display price fills a missing side.
3. Refresh metadata every 10 minutes and books every 60 seconds while the page is active. Share in-flight calls across visitors. Retry transient errors with backoff and jitter, respect Retry-After and enforce a 15-second batch deadline. Timestamp the snapshot and each book. Publish a complete batch atomically with explicit missing legs. Never carry a single old quote into a new curve.
4. Retain the last coherent snapshot on a provider outage. Mark it delayed after two missed polls. Suppress estimates older than five minutes or with expired inputs. Remove settled dates regardless of cache status. Keep links and state why prices are unavailable. Show separate states for no listings, weak quotes, stale data and provider failure.
5. Obtain [Binance spot and candles](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints) independently of the Polymarket book request. Record price, pair and exchange time. Apply the same five-minute age ceiling to live spot. Use completed candles for historical returns, barrier checks and settlement. A spot outage disables the quantitative forecast without removing valid market consensus.
6. At each scheduled evaluation cutoff save an immutable record of inputs, rejections, forecasts, benchmarks, settings and versions, including missing forecasts. Key it by asset, settlement rule and time, decision time and method version. Append the realised price and its source when available. Keep corrections versioned and exclude unresolved cases from scores. Never revise a past prediction using later quotes, volume or outcomes.

## API interface

Register `prediction-markets` in `src/components/institutional/AppShell.tsx`, `src/wallet-route.ts` and the lazy section loader in `src/main.tsx`. Add a small market-data module with pure parsing, filtering and quantile functions. Register this public endpoint in `server/app.ts`.

```text
GET /api/prediction-markets?asset=BTC
snapshot   schemaVersion, snapshotId, methodVersion, asset, pair, timezone
           asOfUtc, servedUtc, status
           spot, spotAsOfUtc, spotSource, spotStatus
dates[]    date, settleUtc, rule, median, range90, range95, quality, reasons[]
           aboveUrl, binUrl, binCheck, volume24h, liquidity, quotes[]
           forecast, reliability[]
quotes[]   conditionId, yesTokenId, strike, bid, ask, depthBid, depthAsk
           bookUtc, rawProbability, fittedProbability, reasons[], url
touches[]  direction, level, startUtc, endUtc, rule, quote, url
forecast   methodVersion, status, leadHours, calibrationStatus, calibrationCount, calibrationThroughUtc
           median, range90, range95, fallbackFields[], inputs[], reasons[]
inputs[]   family, outcome, tokenId, source, observedUtc, url, used, reasons[]
reliability[]  methodVersion, sampleType, weekday, leadHours, firstDate, lastDate
               metric, eligible, issued, settled, matched, meanLoss, meanWidth
               hits, missesBelow, missesAbove, benchmark, gain, deltaCI95
```

Keep `dates[].median`, `range90` and `range95` exclusively for market consensus. Each missing value stays `null` with a reason. Under `dates[].forecast` use `estimated`, `fallback` or `unavailable`. List exactly which model fields lack a market counterpart in `fallbackFields`. A missing market band alone does not invalidate a valid market median. Distinguish omitted inputs from absent market counterparts. Return reliability for each method and metric, with separate samples for replay, prospective tests and fallback cases.

Use numeric prices, decimal probabilities, UTC timestamps and explicit nulls. Return both endpoint brackets and supporting quote IDs for direct ranges. Allowlist assets and source hosts. Open validated links without a referrer so wallet details stay private. Changes to this page have no effect on DeFiMon financial calculations.

### Rules for the seven-date response

- Accept one allowlisted `asset=BTC` or `asset=ETH`. Unknown, duplicate or missing values return 400. No external URL, wallet, date override or credentials in the query. On the page request the two assets concurrently. Validate and render them separately, with independent cutoffs. Returning BTC late must never overwrite ETH. Share books and cache keys with the collector at the same cutoff only.
- `schemaVersion = "1.2"`. Use RFC 3339 UTC timestamps ending in `Z`. Each snapshot carries `snapshotId`, `asOfUtc`, `servedUtc`, `status` (`ok | partial | delayed | unavailable`), `pair`, `timezone = "America/New_York"` and **seven** `dates` sorted by unique `date` (`YYYY-MM-DD`). Use `rule = "binance-1m-close-noon-ny-v1"`. `settleUtc` is the exclusive end of the one-minute observation. For a 17:00 UTC observation read the candle opening 16:59:00 UTC. Confirm finality. Store the exact print and retrieval time separately.
- `median` is a finite positive number or `null`. Each range is `[low, high]` or a single `null`. Suppress an incomplete pair. Validate containment and positivity independently for market and model before rounding. Reject an invalid ordering with `INVALID_QUANTILES`. Never sort endpoints into apparent validity. `quality` is `ok | caution | unavailable` for the direct curve. `reasons` identify the affected field, source and code. Example codes include `NOT_LISTED`, `QUOTE_GAP`, `TAIL_UNBRACKETED`, `INFEASIBLE_BOOK`, `LOW_VOLUME`, `WIDE_TAIL`, `STALE_SPOT`, `NO_SIGNAL`, `UNTESTED_LEAD` and `SOURCE_DOWN`.
- `forecast.status` is `unavailable` when the model is suppressed (three nulls and no fallback fields), `fallback` when at least one numeric prediction lacks its direct counterpart and `estimated` otherwise. `fallbackFields` is the exact subset of `median | range90 | range95`. This status is independent of `calibrationStatus = matched | uncalibrated | untested`. Log the actual horizon, model inputs, result timestamps and sample size. An unmatched time uses the normal-only version under the untested label. The Friday proxy is archive-only.
- Serve partial or delayed but still usable snapshots with 200. Send 503 with `Retry-After` and seven explicit unavailable rows during total loss of sources. Discard expired rows even during an outage. Recalculate the seven slots at response time using the server clock. At settlement, remove the elapsed date, add the new seventh date as unavailable until fetched and immediately request a refresh. Use a response generation ID to drop stale responses. Respect a five-minute maximum age locally even if browser timers were suspended.
- [seven-day.json](prediction-markets/seven-day.json) is a **test projection**, with `captures[]` grouping BTC and ETH for the preview. Production returns one asset and includes the full provenance, evidence and health fields above. The 27 December archive lacks an independent spot timestamp and cannot qualify as a live response.

### Order of implementation

1. Extract shared, side-effect-free clock, pair and settlement checks from `server/options/markets.mjs`. Keep its existing Range rules and tests working. It also recognises candles **starting** at noon. The new live curve accepts only the **ending** rule. Give Above, Range, direction and touch events separate parsers. Never import the options worker, paper accounts or trade policy into the page.
2. In `server/prediction-markets/` build pure `nextSettlements`, `screenBooks`, `fitSurvival`, `invertQuantiles`, `checkBins`, `estimateBlend`, `scoreForecast` and `assembleSnapshot`. Inject a clock and source readers. Validate inputs, align timestamps, fit the grid, produce each method, attach quality, then serialize. Add the two cache keys and endpoint before any wallet-specific middleware.
3. Add the section to the navigation, route whitelist and lazy panel. Preserve public `asset` and `date` query parameters through page refresh and browser Back. Do not trigger a portfolio lookup or include existing wallet query parameters in outgoing links, telemetry or requests. Reuse the app's table and chart styles. Test with both archived captures, then a simulated clock and real network failures.
4. Run collection and scoring once per scheduled cutoff independently of page traffic. Use one writer and versioned private JSON in a separate Google Drive folder, e.g. `DeFiMon Prediction Markets/YYYY-MM/DD/`, consistent with the [Options setup](options/README.md). Keep immutable input, forecast and settlement records, with corrections linked by ID. Publish aggregates only. Log a missed cutoff explicitly. Never backfill it with later books. The read-only API must work with scoring disabled.
5. Release consensus and experimental tables behind one feature flag after the offline, integration and browser checks pass. Keep all research challengers in shadow evaluation. Monitor request failures, expiry lag, percentage of rows with complete bands and share of fallbacks by asset. Roll back the feature independently of the existing Options service.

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

**Decision rule.** Keep the direct default. Before changing a median or range default, freeze a new version and test it prospectively against both refreshed consensus and spot. Require a positive lower confidence bound for the relevant loss reduction in the intended asset and lead, examine coverage and downside misses, and publish availability and fallback results. Do not promote a narrower range on score alone. Pre-register the tested method, primary horizon, loss and both controls before collection. For a first review require 36 complete prospective weeks, at least 200 matched settled observations in each promoted asset/lead group across daily cutoffs and no lower issuance rate than the incumbent. Use whole-week paired blocks with both coins and all leads kept together. For multiple candidates or cells control family-wise error at 5% with Holm-adjusted one-sided paired tests in addition to the confidence limits. A candidate range fails if its coverage falls more than two percentage points below nominal or its lower-tail miss rate exceeds `(1 − c)/2` by more than two points. Show uncertainty around coverage and require more data on inconclusive results. These thresholds are release choices. A closing-price range gives no protection against liquidation before settlement. An options application needs separate expiry, index, premium and execution tests.

## Acceptance tests

- **Run the example contract.** `node docs/prediction-markets/check-example.mjs` checks the dates, printed values, ranges and fallback metadata in both captures. The downloadable preview is a snapshot. Production must never load it on a failed request.
- **Verify the 28 December capture.** At 09:47:24 UTC ensure both assets have seven medians, six direct intervals of each size and seven experimental intervals. BTC on January 3 and ETH on January 2 are fallback **bands only**. Check 48,428 / 46,744–49,907 / 46,428–50,195 for the first BTC prediction and 1,540 / 1,488–1,587 / 1,478–1,596 for ETH.
- **Roll over correctly.** At 16:59:59 UTC on 28 December 2026 start with December 28. At 17:00:00 start with December 29 and end with January 4. Leave a missing second day in place. On March 14 and November 7, 2027 New York noon is 16:00 and 17:00 UTC respectively. A delayed refresh, a stale tab and an old network response cannot bring back an elapsed date.
- **Separate the model from the market.** Simulate one eligible median with a missing 90% interval but an intact 95% interval, one missing ladder with only a direction signal, no valid signals, a stopped spot feed and an ETH-only outage. No synthetic market quotes, guessed bin probabilities or cross-asset values may appear.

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

**28 December update.** The [dated example data](prediction-markets/seven-day.json) come from open Gamma events for the eight series listed below, CLOB books collected at 09:47 UTC and the [Binance public market-data host](https://data-api.binance.vision/api/v3/time). The cutoff was 09:47:24.014 UTC with spot updates at 09:47:23.001 (BTC) and 09:47:23.012 (ETH). Daily volatility was 3.571% and 3.468%. Verify previously touched levels using completed one-minute candles beginning at 05:00 UTC on December 28. Range, direction and barrier event links are in the fixture. The earlier 12:00:49 capture uses `forward.csv` and `reference/fri/outlook.csv` in the v1.1 research archive, matching on key and method. The two examples are separate vintages. Neither is a forward score.

On 27 December 2026 the [open crypto scan](https://gamma-api.polymarket.com/events/keyset?active=true&closed=false&tag_id=21&limit=50&order=id&ascending=false&exclude_tag_id=102127) returned 421 events after excluding the short up/down tag. Cross-checks used price tags and searches for Bitcoin, Ethereum, Uniswap, UNI and AAVE. The selected 77 events comprised 28 dated threshold ladders, 28 dated bin events, 19 touch events and two Aave metrics. All 77 event links responded to HTTP checks. Listings change continually.

The [Gamma](https://docs.polymarket.com/market-data/discover-markets) metadata preceded the book reads. We captured **884 open YES order books twice**, at 07:27:23 and 07:30:41 UTC. The second capture is the reference for the two archived SVG charts. Polymarket's [pricing guide](https://docs.polymarket.com/market-data/prices-order-books) and [resolution guide](https://docs.polymarket.com/concepts/resolution) explain the source mechanics. Filters, interpolation and rollout thresholds are DeFiMon design choices.

The companion CSV has one row per contract per capture. `b` and `a` are YES bid and ask. `db` and `da` count shares within one cent of each best price. `d` is their minimum. `why` explains exclusion. `fit` applies only to accepted above quotes. Event liquidity and volume repeat across rows. Count each event once per capture.

**Quantitative study.** The historical replay used [Polymarket events](https://gamma-api.polymarket.com/events/keyset?series_id=45&limit=5) and `data-api.polymarket.com/v2/prices-history`. The BTC/ETH series IDs were 45/42 for Above, 10041/10065 for Range, 41/40 for daily direction and 10151/10152 for weekly touches. Some daily direction contracts used a [Chainlink reference](https://data.chain.link/streams/btc-usd-twap-60s-streams). Verify each rule on discovery.

Across the two samples, 3,101 threshold and 3,002 bin outcomes matched the specified Binance print. Six bin events with conflicting times and one mixed-asset threshold event were excluded. Historical contracts distinguished the minute starting at noon from the minute ending at noon. Match each original rule in replay. Accept only observations after listing with a positive bucket duration of at most 10,800 seconds. Ignore synthetic settlement records. The archive provided price points without historical depth. Replay used a monotone fit with a two-percentage-point correction limit. Full bid, ask and depth checks apply to the live snapshots. Validate future performance using archived live books.
