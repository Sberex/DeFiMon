# Risk levels

Which health factor gets which label, and what can make a label stricter. Limits: `riskLevels` in `config/config.json`. How they were measured: [Risk limits from past prices](risk-thresholds-study.md). These are display conventions and no forecast.

## The labels

| Label | Meaning |
| --- | --- |
| Liquidatable | Health factor 1 or below. The lender may sell the collateral now |
| High risk | In about 1 of 10 past weeks, prices moved far enough to close such a loan |
| Watch closely | In about 1 of 100 past weeks |
| Lower risk | Less often than that. It is not "no risk" |

## Limits for each kind of loan

| Kind (`riskLevels`) | Which loans | High risk below | Watch closely below |
| --- | --- | --- | --- |
| `pegged` | All coins follow the same price: dollar, ETH, BTC, or the same other currency | 1.01 | 1.02 |
| `peggedCoins` | All coins follow one coin of the list `alsoPegged`, such as slisBNB against WBNB | 1.01 | 1.03 |
| `currencies` | Two currencies, such as euro coins against dollar coins | 1.02 | 1.05 |
| `gold` | Gold coins against a currency | 1.05 | 1.12 |
| `bitcoinEther` | BTC, ETH and BNB against each other | 1.1 | 1.22 |
| `bitcoin` | BTC against a currency or gold | 1.13 | 1.35 |
| `coinPairs` | Another known coin against BTC, ETH or BNB | 1.15 | 1.4 |
| `ether` | ETH or BNB against a currency or gold | 1.18 | 1.4 |
| `standard` | Everything else, and loans with a coin that is not in the token list | 1.2 | 1.5 |
| `trading` | Trading accounts on exchanges ([details](../derivatives/derivatives-specification.md)) | 1.1 | 1.3 |
| `curve` | Curve LlamaLend, which has its own health in percent | 10% | 30% |

The table shows the values of 31 December 2026. `config/config.json` decides.

- **How a loan finds its kind** (`server/risk.ts`). Every supplied asset (the pledged collateral when any is pledged) and every borrowed asset is looked up by exact chain and contract in `config/token-matches.json`. A Stablecoin or Savings stablecoin follows its currency, the dollar when no peg is named. Another coin follows its `_peg` (`Savings BTC` counts as BTC) or its `_follows`. A network's own coin, such as plain ETH in a Fluid loan, counts as its wrapped form. Pendle tokens inherit their underlying asset's class.
- **Several coins in one loan:** the one that moves most decides. BTC and ETH together against dollars get the limits of `ether`, and one other coin beside them brings the `standard` limits.
- **Which coins belong to gold, bitcoin and ether** is the setting `riskLevels.coinGroups`.
- **Loans within one coin of `alsoPegged`** (BNB, HYPE, AVAX, SOL, POL, MON, LINK, gold) get the limits of `peggedCoins` only while at least 180 days of past prices are known for all coins of the loan, because these prices can still raise the label. Without them the `standard` limits stay.
- A loan with one of these kinds of its own carries `riskBands` (and `pegFamily` when it is pegged). Without `riskBands` the `standard` limits count.

## What makes a label stricter

Interest and past prices can make a label stricter, never milder (`src/risk-outlook.ts`, `server/risk-outlook.ts`, Manifest rule 101, limits in `riskLevels.stricter`).

- **Interest:** `365 × ln(health factor) ÷ (loan rate before rewards − growth of the collateral)` days until interest alone closes the loan. Within `losses.limits.daysToReact` (7) days is high, within 30 days is watch. A growth that is not known counts as none, and an unknown loan rate as no statement.
- **Past prices:** a loan like this one, with today's health factor and coins, is started on each day of the last two years. When it would have been closed within a week in at least 10% of these weeks the label is high, from 1% it is watch. Daily prices come from DefiLlama (coin addresses only, never a wallet), once a day for each coin. Coins that stand for BTC or ETH follow BTC and ETH, and fewer than 180 days of prices say nothing. A check waits at most 6 seconds for them.
- **Prices between two days** (`betweenDaysPercent`, 20): one price a day misses the worst hours, so each measured move counts 20% more.
- **Dollar coins that move** (`dollarMovesPercent`, 10): dollar coins count as steady. One that is not backed by cash and lost at least 10% in 1 of 100 past weeks counts with its own prices, and so does a Pendle token made of it. Examples are sUSDat and apyUSD, whose reserves move with BTC.
- Past prices are not asked for loans pegged to ETH, BTC or another currency: they can't tell these coins apart. A break of such a coin is a danger of its own (Manifest rule 27).

Both facts are stored on the position as `riskOutlook`, with the health factors under which the labels of this loan start. So the plugins' `riskThresholds`, "Try a step" and the labels of other lenders for the same loan use the same limits. Use `limitsOf(position)`, never the bands alone, when you name a label for a loan. The page says why a label is stricter and shows both facts under "What could close this loan".

## Saved loans

The Cookbook shows loans as they were on the day they were saved. Their labels are worked out again with today's limits when the server reads the file (`relabelled` in `server/risk-outlook.ts`, `server/cookbook-labels.ts`), so a changed limit needs no new wallet check. The health factor and past prices stay those of the saved day.

Curve LlamaLend loans have no health factor and keep their own limits. Protocol rounding, interest, changing prices and special liquidation rules can affect execution.
