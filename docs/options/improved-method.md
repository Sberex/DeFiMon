# Improved options method

A second paper test beside the [first method](options-paper-trading.md). It turns option prices into chances, compares them with Polymarket and buys with simulated money where Polymarket is cheaper. It has its own settings, its own Google Drive folder and its own $1,000. It changes nothing in the first run, and no real money is involved.

**State.** Built on 28 December 2026. It is a test, not a proven way to earn: in the history test it earned 1.4% on the money spent, which can be luck.

[Settings](strategy-v2.json) · [Code](../../server/options/v2) · [Operating guide](README.md#second-paper-run-improved-method) · Page: `/options/`, button **Improved method**

## Why the first method was changed

The first method was checked against 21 April to 28 December 2026.

| Finding | What it means |
|---|---|
| Its chance is 70% option prices and 30% past price swings. The past swings make the chances worse. | Its gaps to the Polymarket price are mostly its own error: about 0.1 of each cent of gap showed up in results (0.09 ± 0.22). |
| With option prices alone the share is about 1 (1.04 ± 0.28). | The gap to the market price carries real information. Without taking out the move of the coin itself the share is 0.47 ± 0.25. |
| At 04:00 UTC the nearest option expiry has few strikes. The range around the present price can be checked on 19–44% of dates. | The first run will seldom find a bet. |
| The replay of [section 2](options-paper-trading.md#2-what-the-historical-evidence-supports) used Tuesday to Friday only. | A result as good as its $38.14 appears about one time in five by luck. The same rules on all days of the test period gave 46 bets and −$4.52, with the next expiry where the nearest had too few strikes. Without that help there were 21 bets and −$8.15. |

## The method

1. **Read.** One Deribit call for each coin gives the volatility of every listed option. Polymarket gives the contracts that settle within seven days with their order books: **Above a price** and **Price ranges**. Binance gives the coin price, because Polymarket settles on it.
2. **Fit.** For each option expiry a curve of volatility by strike is fitted, as in [section 6](options-paper-trading.md#6-computing-the-distribution).
3. **Weight the hours.** The coins move more in US trading hours than at night and on weekends. The time between two expiries is therefore counted in *active hours*: each hour of the week has a weight, 168 of them for an average week. The variance up to the settlement is the variance of the expiry before it plus the matching share of the hours to the next expiry.
4. **Chance.** The chance of closing above a price comes from the slope of the option price curve at that price. A range is the difference of two such chances.
5. **Compare.** A share is bought when it costs at least **2¢** less than its chance is worth, after the fee and a 1¢ allowance.

**Weights.** Sum the squared five-minute price changes of each hour. Divide them by the average hour of the seven days around it and cap the result at 10, so that one wild week can't change the picture. Average two years for each of the 72 cells (weekday, Saturday, Sunday × hour in New York), smooth neighbouring hours with ¼, ½, ¼ and scale the week to 168. The weights in the settings use prices up to 28 December 2026. Update them only with a new run ID.

## Bets

| Rule | Value |
|---|---|
| When | Every 15 minutes, every day of the week |
| Above a price | 8 to 150 hours before the close |
| Price ranges | 48 to 150 hours before the close |
| Size | 10 shares, from at most half of the shares on offer |
| Price of a share | 5¢ to 95¢, buying and selling price at most 4¢ apart |
| Second look | After 10 to 60 seconds: at most 1¢ worse and still 2¢ of gain, otherwise nothing is bought |
| Repeats | One bet for each contract and side per UTC day |
| Together | At most 5 bets for one coin and settlement date, $200 a day, $400 open |
| Stop | No new bets after a loss of $250 |

The decision is saved before the second look. Bets are held to the official result. Bets may be rare: at the first live look on 28 December 2026 the best contract missed the 2¢ by 2.4¢. That is a possible result of the test, not a fault. Never lower the limit to get more bets.

## History test

Rules were chosen on data up to 20 April 2026 and then run on 21 April to 28 December 2026.

| | Improved method | First method |
|---|---:|---:|
| Bets | 1,258 | 46 |
| Money spent | $6,608.58 | — |
| Profit | +$91.42 | −$4.52 |
| Return on money spent | +1.4% | — |
| Profit per share | 0.7¢ ± 1.6¢ | — |
| Yearly return on $1,000 | 13%, likely range −43% to +65% | — |
| Largest fall | 16.2% | — |

What limits this test:

- **It can be luck.** The likely range of the profit includes a loss.
- **Trades, not offers.** No past order books exist. A bet was counted when somebody really traded at that price. Live offers can be worse or gone, which is why the paper test reads real order books.
- **The hour weights were made steadier after the test period had been opened.** They were chosen on the earlier data only. With the first weights the result was nearly the same: 1,255 bets, +$80.75, +1.3%.
- **Neither method supports 30–50% a year.**

## What the page shows

**Forecasts.** *Our forecast* is the average of the chance from options and the Polymarket price. In the history test its error was 0.3% smaller than that of the market alone, a difference that disappears when only fresh market prices are used. Bets use the chance from options alone.

**Above and below a price.** Polymarket has one contract for each price. YES pays when the coin closes above it, NO pays when it closes at or below it. *Below a price* shows the NO side: 100% minus the chance above. The bets already use both sides, so this view adds no new contracts.

**Is the advantage real?** For every settled contract the gap between our chance and the market price is compared with the result. The move of the coin after the forecast is taken out first, because it is luck and hides the answer. 1 means that the whole gap shows up in results, 0 means that the market was right. It is shown after 12 weeks, with a range that counts each week as one observation. This gives an answer earlier than the profit does, because it uses every contract and not only the bets.

**Accuracy.** Average squared error of the options, the average, the first method and the market on the same contracts. Forecasts are saved 96, 48, 24 and 12 hours before each close, before the result is known.

**Review.** The page shows a review date half a year after the start. If the range of *Is the advantage real?* still includes 0, or the profit per share is not above zero, the bets should stop. An advantage of 1¢ per share cannot be proven in a reasonable time.

## Files and code

| File | What it does |
|---|---|
| [`v2/markets.mjs`](../../server/options/v2/markets.mjs) | Finds and checks contracts, reads order books, options and coin prices |
| [`v2/model.mjs`](../../server/options/v2/model.mjs) | Active hours, volatility fit and chances; also the first method's chance for comparison |
| [`v2/engine.mjs`](../../server/options/v2/engine.mjs) | Bets, limits, second look and value of open bets |
| [`v2/results.mjs`](../../server/options/v2/results.mjs) | Profit, accuracy and the share of the advantage that is real |
| [`v2/worker.mjs`](../../server/options/v2/worker.mjs) | One check from settlement to saving |
| [`v2/run.mjs`](../../server/options/v2/run.mjs) | Name of the run, its files and what the page may show |
| [`v2/improved.test.mjs`](../../server/options/v2/improved.test.mjs) | Tests, part of `npm run test:options` |

Every check saves the volatility curves, the chances and the five best offers on each side of every contract between 2¢ and 98¢. This is the order book history that did not exist for the test above. One check is about 36 KB, 3.4 MB a day, 1.2 GB a year.

`strategy-v2.json` is part of the run's identity. A changed file stops the run. For new settings use a new `OPTIONS_IMPROVED_RUN_ID` in the workflow and on the servers.
