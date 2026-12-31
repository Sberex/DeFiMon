# Risk limits from past prices

How the health factor limits of each kind of loan were measured on 31 December 2026. The limits in use are in `riskLevels` in `config/config.json`, the rules around them in [Risk levels](risk-levels.md).

**In short:** one pair of limits, 1.1 and 1.3, stood for every loan whose coins do not follow the same price. It was about right for BTC, too mild for ETH and all smaller coins, and too strict for gold. For loans within one price, 1.03 was stricter than needed. Each kind of loan now has limits that mean the same thing: **High risk** is where about 1 of 10 past weeks would have closed the loan, **Watch closely** where 1 of 100 would.

## The new limits

| Kind of loan | Before: High risk, Watch closely below | Now | What was measured (1 in 10, 1 in 100 weeks) |
| --- | --- | --- | --- |
| Same price: dollar, ETH, BTC, one other currency | 1.01, 1.03 | **1.01, 1.02** | Up to 1.02 in 1 of 100 weeks, at the lenders' own prices |
| Staked or wrapped coin against its own coin (BNB, HYPE, AVAX, and new: SOL, POL, MON, LINK, gold) | 1.01, 1.03 | **1.01, 1.03** | Interest and small price gaps closed loans up to 1.03 |
| Two currencies *(new)* | 1.1, 1.3 | **1.02, 1.05** | 1.016 to 1.019, 1.036 to 1.045 |
| Gold against a currency *(new)* | 1.1, 1.3 | **1.05, 1.12** | 1.045, 1.104. Last two years 1.052, 1.122 |
| BTC, ETH and BNB against each other *(new)* | 1.1, 1.3 | **1.1, 1.22** | 1.092, 1.217 for BTC and ETH |
| BTC against a currency *(new)* | 1.1, 1.3 | **1.13, 1.35** | 1.126, 1.340 |
| Another coin against BTC, ETH or BNB *(new)* | 1.1, 1.3 | **1.15, 1.4** | 1.154, 1.397 |
| ETH or BNB against a currency *(new)* | 1.1, 1.3 | **1.18, 1.4** | 1.184, 1.412 for ETH; 1.151, 1.402 for BNB |
| All others | 1.1, 1.3 | **1.2, 1.5** | 1.255, 1.555 as an average of 20 coins, 1.226, 1.533 for the calmest quarter of them |

The last kind has limits a little below the average on purpose. The past prices of each coin still raise the label of its own loan, so a coin that moves more than 1.2 and 1.5 stand for gets stricter limits by itself. An unknown coin has no past prices, and keeps these.

Trading accounts on exchanges and Curve LlamaLend keep the limits they had. They were not measured again.

## 1. How far prices move in a week

For every hour, the lowest price of the next seven days was compared with the price of that hour. The result is the health factor a loan needed at the start of the week to stay open. Seven days is `losses.limits.daysToReact`, the time to react.

- **Prices:** hourly closing prices of Binance from 2020 on (for younger coins from their first day). Currencies were compared with the daily rates of the European Central Bank since 2006, which gave nearly the same.
- **Two periods:** all years and the last two years. The table above uses the middle of both, because the years before 2023 were wilder and the last two calmer. For BTC the two are 1.134, 1.377 and 1.118, 1.303.
- **At the old limits of 1.1 and 1.3**, the last two years would have closed a loan in 13.7% and 1.0% of the weeks for BTC, and in 26.5% and 2.5% for ETH. At the new limits it is 8.4% and 0.7% for BTC, 10.3% and 0.5% for ETH, and 15.6% and 1.0% for the other coins.
- **Borrowed coins that rise** (a loan of BTC against dollars) need about the same or slightly less. They use the same limits.

## 2. One price a day is not enough

DeFiMon reads one price a day for the past-price test of a single loan. Hourly prices show moves that are 19% larger at the 1 in 10 level and 25% larger at the 1 in 100 level. So each move now counts 20% more (`betweenDaysPercent`).

This was tested without knowing the future: limits from the two years before, checked on the week after, from 2023 on.

| Coin | Weeks that passed the 1 in 10 limit, with the 20% | Weeks that passed the 1 in 100 limit, with the 20% |
| --- | --- | --- |
| BTC | 9.3% | 1.95% |
| ETH | 10.2% | 1.43% |
| Other coins | 9.0% | 1.12% |
| Gold | 12.6% | 2.46% |
| EUR | 7.7% | 1.27% |

Without the 20%, about 13% of the weeks passed the first limit and 2% to 3% the second.

## 3. The lenders' own prices

A lender sells at its own price, not at the price of an exchange. The hourly prices of about 210 Morpho markets were read for this.

- **Staked ETH and savings dollars** are mostly priced by their exchange rate, which never fell. Those priced at the market stayed within 1.02 in 99 of 100 weeks. That is why Watch closely now starts at 1.02.
- **Dollar coins that move with BTC** are the exception: sUSDat, apyUSD, apxUSD and the Pendle tokens made of them needed 1.11 to 1.20 in 1 of 100 weeks. DeFiMon now finds such coins by their own past prices (`dollarMovesPercent`), and each of their loans gets limits from these prices.
- **BTC, ETH and gold** moved at the lenders as at Binance.

## 4. Loans that were really closed

About 900,000 transactions of 41 Morpho markets from 2024 to 2026 were replayed. The health factor of each loan was read twice a week, together with the question whether it was sold by force within the next 7 days.

| Health factor | BTC loans sold within 7 days |  | Health factor | ETH loans sold within 7 days |
| --- | --- | --- | --- | --- |
| 1.075 to 1.1 | 12.8% |  | 1.1 to 1.15 | 15.7% |
| 1.1 to 1.15 | 6.2% |  | 1.15 to 1.2 | 8.7% |
| 1.2 to 1.25 | 1.6% |  | 1.25 to 1.3 | 1.9% |
| 1.25 to 1.3 | 0.8% |  | 1.3 to 1.4 | 0.7% |
| 1.4 to 1.5 | 0.2% |  |  |  |

Real sales are a little rarer than the prices alone suggest, because many people add collateral or pay back in time. Loans within one price were practically never sold above 1.02: among 24,115 readings of ETH loans between 1.02 and 1.03 there was no sale within 30 days. For staked HYPE against HYPE it was 3.3% in 7 days between 1.01 and 1.02, and 1.1% in 30 days between 1.02 and 1.03, mostly from interest.

## 5. Old and new labels on the same loans

The labels were worked out for the loans of part 4 with the old limits (with the past-price test of that time) and with the new ones. A good label warns before a sale and does not warn when there is no danger.

| Loans against | Share of loans sold within 7 days that carried a warning, old → new | Loans labelled Lower risk that were sold within 7 days, old → new | Loans with a warning, old → new |
| --- | --- | --- | --- |
| BTC | 89% → 92% | 0.12% → 0.08% | 18% → 24% |
| ETH | 92% → 98% | 0.19% → 0.05% | 14% → 22% |
| SOL | 95% → 98% | 0.16% → 0.07% | 23% → 39% |
| DOGE | 97% → 99% | 0.11% → 0.04% | 27% → 42% |
| ADA | 94% → 99% | 0.19% → 0.05% | 26% → 37% |
| XRP | 87% → 97% | 0.31% → 0.08% | 21% → 37% |
| HYPE | 78% → 93% | 0.30% → 0.11% | 13% → 24% |
| AERO | 81% → 88% | 0.76% → 0.51% | 23% → 31% |
| Gold | 95% → 84% | 0.02% → 0.06% | 31% → 6% |
| Same price, ETH | 85% → 85% | 0.00% → 0.00% | 15% → 3% |
| Same price, dollar | 90% → 90% | 0.01% → 0.01% | 24% → 15% |
| Same price, BTC | 100% → 100% | 0.00% → 0.00% | 6% → 5% |

Gold is the one kind where fewer sales had a warning before. In exchange, five times fewer loans carry one.

## What this can't tell

- Past prices are no forecast. A worse week than all measured ones is possible.
- The readings overlap and hang on a few large falls, so the last digits mean little.
- The Morpho markets were chosen because they are large today. Markets that failed are under-represented.
- The break of a pegged coin goes through every limit at once. No health factor limit warns of it. That danger has its own test (`coinBreaks`, Manifest rule 27).
- **Stocks** are in no kind of their own yet, because the token list does not mark stock tokens. Measured on daily prices, index funds would need about 1.05 and 1.10, single stocks about 1.12 and 1.25. Today they get the `standard` limits, which are stricter.

## Measuring again

Once a year, or after a very large fall, repeat parts 1 and 5 and change `riskLevels`. A limit changes when the new middle value is more than about 0.03 away from it for High risk, or 0.05 for Watch closely.
