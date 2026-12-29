# Prediction markets

What Bitcoin and Ethereum may cost at noon in New York on each of the next seven days, how sure that is, and how good past forecasts were. The page is public, reads only and needs no wallet: **Research → Prediction markets**. Forecasts never enter wallet values, health factors or profit and loss.

[What the page shows](#what-the-page-shows) · [How a forecast is made](#how-a-forecast-is-made) · [Saved forecasts and accuracy](#saved-forecasts-and-accuracy) · [Long averages](#price-against-its-long-averages) · [Stop signs and good signs](#stop-signs-and-good-signs) · [Run it](#run-the-page) · [API](#api) · [Research archive](research.md)

## What the page shows

1. **The forecast in one sentence** for the selected date, and for the next day too when the first date is selected: "Bitcoin tomorrow: most likely 45,928 to 51,492, middle 48,711". The two numbers are the 90% range.
2. **Chart** of the market consensus. The model can be added on top.
3. **Price against its long averages**: how far BTC and ETH are above or below their 200-day and 200-week averages, with a chart of five years. See [below](#price-against-its-long-averages).
4. **Signs for the months ahead**: five stop signs and four good signs with their present values. See [below](#stop-signs-and-good-signs).
5. **Seven-day price predictions** for both coins. A switch changes between the model and the market. The model is shown first. Once both coins have 30 results for all seven dates, the one that missed less comes first.
6. **Past forecasts and accuracy**: see [below](#saved-forecasts-and-accuracy).
7. **Levels the price may reach**: the three nearest levels above and below the current price with the chance of touching each. A level counts once, with its soonest date. All other contracts are under *All levels*. `priceTouches.levelsEachSide` in `config/config.json` sets the number.
8. **Details**, closed by default: order books, model inputs, quality checks and settlement rules of the selected date.

**Reading it.** The median, or middle, splits the odds in half. A 90% range should hold the real price on about 9 of 10 days. It is about one moment, noon in New York: the price can leave the range earlier and come back. The chance of *touching* a level is a different question and is always at least as high as the chance of ending beyond it. A dash means that there is no trustworthy value. It is never a zero.

## How a forecast is made

- **Market consensus** comes only from Polymarket's daily "Above" contracts for the same Binance noon price. Quotes that are too old, too thin or too wide are left out, and nothing is guessed beyond the last usable level. [Steps and limits](research.md#from-quotes-to-price-ranges).
- **The model** (`blend-1.1`, experimental) mixes the current price, the volatility of the last 42 days and four kinds of Polymarket contracts. Where the market has no value, the cell says *Model fallback*. [Formulas](research.md#quantitative-forecast-calculation).
- In a replay of 36 past weeks, 722 of 827 closes (87.3%) fell inside the model's 90% range when both market ranges were available. [Study](research.md#new-replay-and-model-decision).

A change of the method needs a new version name, so that old and new forecasts are never mixed in one accuracy number.

## Saved forecasts and accuracy

Once a day the forecasts for both coins are saved to Google Drive, and the real price is added after settlement. No paid server and no second cron job are needed.

| When (UTC) | What happens |
|:--|:--|
| 03:00 | Saves BTC and ETH forecasts for the next seven settlements: median, 90% and 95% range of every method, the spot price, and the raw order books behind them |
| 16:01–16:20 (New York summer time) and 17:01–17:30 | Adds the real price: the Binance one-minute close at noon in New York. A price that could not be read is tried again with the next run |

**How it runs.** [`prediction-history.yml`](../../.github/workflows/prediction-history.yml) starts together with the alerts workflow, which cron-job.org calls every five minutes. Outside the hours above it stops after a few seconds. A run that starts from 02:15 installs the program and waits for 03:00. The forecast must be taken in the first minute after 03:00, with up to three attempts. If no run was there in time, the day is recorded as missed. A later price is never put in its place. It uses the GitHub secrets `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` and `GDRIVE_REFRESH_TOKEN` that wallet history already has. Set the repository variable `PREDICTION_HISTORY_ENABLED=false` to stop saving. Run one writer only: do not start `npm run predictions:worker` elsewhere at the same time.

**Files** in the Drive folder **DeFiMon Prediction Markets**, each name starting with `noon-ny-v1-blend-1.1`:

| File | Content |
|:--|:--|
| `…-YYYY-MM-DD-forecast.json` | The forecasts of one day with all inputs, about 1.5 MB. Never changed |
| `…-BTC-YYYY-MM-DD-close.json`, `…-ETH-…` | The real price, its source and when it was read. Never changed |
| `…-index.json` | Two years of forecasts and real prices in one working file |
| `…-history.json` | What the page shows. The only file the API reads by itself |
| `…-reliability.json` | The [weekly study](#optional-weekly-study) |

**Methods.** The page names on the left, the saved names on the right.

| On the page | Saved as | Meaning |
|:--|:--|:--|
| Model | `blend-1.1` | The experimental blend of the seven-day table |
| Market consensus | `direct` (`refreshed` is the same at 03:00) | Polymarket Above quotes only |
| No change | `spot` | The price stays where it is, with ranges from past volatility. The yardstick for all others |
| Price-range markets | `bins` | Polymarket price ranges only. Often missing |
| Adaptive mix | `adaptive` | Learns weights from past misses. Test only |
| Model with wider ranges | `widened` | Widens the model's ranges after 60 results. Test only |

**On the page.** *Past forecasts and accuracy* shows one coin. Choose how many days ahead the forecast was made and the method. After 30 results the method that misses least is shown first, compared with "no change" on its own dates. If none beats "no change", the page says so. The chart draws the saved median and ranges against the real price. The table lists every date, and *Compare all methods* sets the methods side by side.

- **Average miss** is the mean of `abs(median − real price) / real price`. Beside it stands the same number for "no change" on the same dates. A method helps only when its miss is smaller.
- **Inside the 90% range** counts real prices inside the range, endpoints included. About 90% is right. Far more means that the range is too wide, far fewer that it is too narrow.
- Days ahead are never mixed, because seven forecasts of the same settlement are not seven independent results. Accuracy covers everything saved, up to two years. The chart and the table show the last 90 days.
- Below 30 results the page says that it is too early to judge. A missed day, a missing range and a price that is not known yet are left out and never counted as zero.
- `daysShown`, `minimumResults` and `reuseMinutes` are in `config/config.json` under `predictionHistory`.

**API.** `GET /api/prediction-markets/history?asset=BTC` returns `status` (`ok` or `empty`), `firstDay`, `rows[]` (`date`, `madeUtc`, `settleUtc`, `days`, `spot`, `close`, `missed`, `prices` by method) and `accuracy[]` (`method`, `days`, `settled`, `miss`, `spotMiss`, `in90`, `of90`, `in95`, `of95`, `width90`). The API service needs the same three Drive settings. It finds the file by name, never creates or changes anything, and reuses it for ten minutes. During a Drive outage it serves the last good copy, or 503 without one. The live forecasts do not depend on it.

**Check it.** Open the latest run of the workflow after 03:00 UTC: the log ends with "Forecasts and settled prices are saved." The page then shows new rows within ten minutes. A run started by hand outside the first minute only adds real prices.

## Price against its long averages

Where the present price stands against the average closing price of the last 200 days and of the last 200 weeks, for both coins. Prices come from Binance.

- **Only finished days and weeks count** in the averages. A week ends on Sunday at midnight UTC. Other sites often include the running day or week, so their averages can differ by a little.
- **200-day average**: below it the trend of the last months is down, above it the trend is up. The good sign for BTC uses the same average.
- **200-week average**: almost four years of prices. The shaded parts of the chart are weeks that ended below it.
- **"Below it in 21% of the weeks, and further below in 3%"** compares the present gap with the end of every week on the chart.
- The settings are `weeks` and `chartYears` under `longAverages` in `config/config.json`. The days are `trendAverageDays` under `outlookSigns`, so the card and the sign always agree.

**What past prices say** (daily prices up to 28 December 2026, tested once and not updated by the page). Since 2015 BTC was higher 12 months after every day that closed below its 200-week average, but these days belong to only four finished periods, and in 2022 the price first fell by another 29%. For ETH the first day below was followed by a lower price a year later in one of five periods. As a forecast of the price after 12 months, a return to the usual gap missed more than the long-term growth curve for BTC, and not less for ETH. So the card shows how low or high the price is, not when it turns.

## Stop signs and good signs

These signs are about the next months and years, not about the seven-day prices. When a stop sign is on, stop buying and look again. Each good sign that is on makes the outlook better. All limits are in `config/config.json` under `outlookSigns`.

| Stop sign | On when | Source |
|:--|:--|:--|
| A private key is calculated from the public key | The bet that Bitcoin's or Ethereum's protection is broken stands at 95% or more | Polymarket |
| The bet on broken Bitcoin protection stays high | All its prices of the last 7 days are above 25% | Polymarket |
| Strategy sold bitcoin, or BitMine sold ETH | A sale is reported in the last 30 days | BGeometrics (Strategy), CoinGecko (BitMine) |
| The US Bitcoin funds lose money | More than $5 billion left in 30 days | BGeometrics |
| ETH is weak against BTC | One ETH costs less than 0.025 BTC | Binance |

| Good sign | On when | Source |
|:--|:--|:--|
| BTC is above its long average | 7 closed days in a row above the 200-day average of their own day | Binance |
| The US Bitcoin funds take in money | More came in than left in each of the last 3 finished months | BGeometrics |
| Calmer prices are expected | The yearly swing in 12-month Deribit options at the current price is below 45% | Deribit |
| A quantum-safe upgrade starts | The bet on an active upgrade of either network stands at 95% or more | Polymarket |

**What the page can't see.**

- Nobody publishes "a key was broken" as data, so the bets stand in for the news. News can be faster.
- The sources do not say why a company sold, so every sale counts, not only one that pays dividends.
- The four bets end on 31 December 2027. Before that day put the names of later bets into `bets` in `server/prediction-markets/signs.ts`, and change the year in `Signs.tsx`.
- The fund flows are the bitcoin that came in each day at the closing price of that day. They can differ from other sites by a few percent, and come one or two trading days late.
- Strategy's sales are days on which its number of bitcoin fell. Changes below `smallestReport` coins are corrections.

**Not known is never off.** Each source is read by itself. During an outage its last good value stays for up to 24 hours (`keepHours`), fund flows and reports for up to 7 days with their own dates (`slowKeepHours`). After that the sign says *Not known*. When one company sold, the sign is on, even if the other one is not known.

**How often.** The API reads the prices, bets and options at most once an hour (`reuseMinutes`), only when somebody opens the page. Fund flows and company reports are read every 6 hours (`slowReuseHours`), because `bitcoin-data.com` (BGeometrics) allows 15 requests a day. A source that turned the server away is asked again after 2 minutes, then after 4, 8 and so on, even if nobody opens the page (`retryMinutes`). CoinGecko does that often, because many servers share one address there.

**API.** `GET /api/prediction-markets/signs` takes no settings. It returns `asOfUtc` and `facts`: `broken`, `brokenBet`, `sales`, `funds`, `ethInBtc`, `trend`, `swing` and `upgrade`, each `null` when it is not known. `btcAverages` and `ethAverages` are not signs. They hold the present `price`, the averages `day` and `week`, and under `weeks` one value of each for every finished week, oldest first, up to the date `through`. `judge` in `src/prediction-markets/signs.ts` turns the facts into on, off or not known.

## Optional weekly study

The worker also writes a stricter statistical study that compares only the same weekday and the same hours to settlement. It needs about 36 weeks before it can support a conclusion, so the page leaves it out by default. To show it as **Forecast reliability**, set `PREDICTION_MARKETS_RESULTS_ID` on the API services to the Drive ID of `…-reliability.json` and restart. It adds this study to every live response. Reports from the future or older than 48 hours are ignored. Unmatched live leads remain uncalibrated.

## Run the page

1. Use Node 24, run `npm ci` and `npm run dev`, then choose **Research → Prediction markets**. For a production build run `npm run build` followed by `npm start`. Open `/?section=prediction-markets&asset=ETH` to start with Ethereum. A valid `date` selects the corresponding settlement.
2. Verify `GET /api/prediction-markets?asset=BTC` and the equivalent ETH endpoint on each API instance. The live page needs outbound HTTPS access to `gamma-api.polymarket.com`, `clob.polymarket.com` and `data-api.binance.vision`. The signs also need `data-api.polymarket.com`, `bitcoin-data.com`, `api.coingecko.com` and `www.deribit.com`. The live forecasts work without wallet credentials, Google Drive or a background process. Past forecasts need [Google Drive](#saved-forecasts-and-accuracy). The API caches each asset in memory per instance. Visible tabs poll once per minute and recheck when an input expires or noon passes.
3. GitHub Pages uses the existing `VITE_API_BASE_URL` list. Deploy the API before the website. The page is enabled by default. To hide it, set the GitHub Actions variable `VITE_PREDICTION_MARKETS_ENABLED=false` and rebuild Pages. Set the same environment variable on API instances and restart them to disable the endpoint. Saving forecasts has its own switch.

## API

| Address | Answer |
|:--|:--|
| `GET /api/prediction-markets?asset=BTC` | The live forecast: spot, seven `dates[]` with market values, `forecast`, quotes and reasons, and `touches[]`. [All fields and rules](research.md#api-interface) |
| `GET /api/prediction-markets/history?asset=BTC` | [Saved forecasts and accuracy](#saved-forecasts-and-accuracy) |
| `GET /api/prediction-markets/signs` | [Stop signs and good signs](#stop-signs-and-good-signs), and the [long averages](#price-against-its-long-averages) |

The first two accept only `asset=BTC` or `asset=ETH`. Anything else answers 400. Without sources the answer is 503 with `Retry-After`, and unknown values are `null`.

## Where the code is

| Part | Place |
|:--|:--|
| Page | `src/prediction-markets/`: `PredictionMarkets.tsx`, `LongAverages.tsx`, `Signs.tsx`, `History.tsx`, `Chart.tsx`, `useMarkets.ts`, and shared types and clock in `shared.ts` |
| Reading and checking quotes | `server/prediction-markets/`: `sources.ts`, `catalog.ts`, `curves.ts` |
| Model and live answer | `model.ts`, `snapshot.ts`, `api.ts` |
| Stop signs and good signs | `server/prediction-markets/signs.ts` reads the sources, `src/prediction-markets/signs.ts` decides what is on |
| Long averages | `server/prediction-markets/averages.ts` |
| Saving and accuracy | `archive.ts`, `history.ts`, `schedule.ts`, `scoring.ts`, `scripts/prediction-markets.ts` |

## Tests

Run `node docs/prediction-markets/check-example.mjs`, `npx vitest run tests/prediction-markets.test.ts tests/prediction-signs.test.ts` and, after building, `npx playwright test e2e/prediction-markets.spec.ts`. The archive and history tests use an in-memory store. Browser tests simulate outages and the noon rollover.
