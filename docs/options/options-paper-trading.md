# Options and Price Range paper trading

**DeFiMon · Technical specification v1.3 · 27 December 2026 · Implementation baseline**

**Correction of 28 December 2026.** This document describes the first method. A longer check found no real advantage in it and no support for the 30–50% target. See [section 2](#2-what-the-historical-evidence-supports) and the [improved method](improved-method.md), which is tested beside it.

See the [operating guide](README.md) for activation, storage format and implementation details. The forward record starts only after the worker is configured.

Build an unlisted research page at `https://app.sberex.com/options`. It should answer three questions in plain language. **What price range do options imply? Could we have bought it at that price? What happened to the simulated money?**

## 1. Product decision

Start with daily BTC and ETH **Price Range** events on Polymarket. The options market supplies a probability for each interval. The prediction market supplies the cost. Simulate buying YES or NO on one interval and holding to official resolution. There is no derivatives leg, real order, user balance, signing flow, private key or exchange account.

| Decision | Initial implementation |
|---|---|
| Discovery | Automatically list compatible contracts settling in the next seven days. Link each row to the exact Polymarket event. |
| Forecast | Produce all interval probabilities from a single distribution per asset, expiry, rule and model. Start with Deribit, add Derive and OKX as separately scored comparisons. |
| Eligibility | Scan every five minutes from 04:00 through 04:45 UTC daily. Allow at most one attempt per asset and settlement. Outside that window show forecasts and next check only. |
| Execution | Simulate ten shares for the primary account, require at least 5¢ of estimated gain per share after costs, recheck executable depth after ten seconds and record failed attempts. |
| Capital | A single worker runs the $1,000 primary account and $100, $10,000 and $100,000 comparisons with the browser closed. |
| Research target | **30–50% sustainable portfolio APR** after simulated trading costs. The history tests don't support it. Forward evidence is pending. Sections 16–18 define the comparison and evidence required. |
| Storage | Save market data, forecasts and paper-trading history as private JSON files in **Google Drive → DeFiMon Options**. Both API instances serve only the approved results. |
| Publication | Display the decision before its outcome, keep the original prediction and publish losses, skipped signals and downtime. |

**Scope of “hidden”.** The page has an address but no link leads to it. Anyone with the URL can read these aggregate research results. Exclude the route from navigation, SEO and plugin discovery. If restricted access is required, protect both the origin and the API with real authentication before enabling publication.

The [Prediction markets specification](../prediction-markets/prediction-markets.md) estimates price quantiles from market consensus. This page tests the reverse direction. Reuse settlement parsing, clocks and market identifiers. Keep the traded Polymarket price outside the primary probability estimate. Research results stay outside Wallet Overview, History, P&L, alerts, Cookbook and wallet history.

**Implementation pack.** [Frozen settings](strategy-v1.json) · [Synthetic inputs](example.json) · [Offline checks](check-example.mjs). Proposed defaults are experiment choices, subject to versioned review.

## 2. What the historical evidence supports

**Later check, 28 December 2026.** The results of this section don't show a real advantage:

- The replay covers Tuesday to Friday only. Chance alone gives a result this good about one time in five.
- The same rules on every day from 21 April to 28 December 2026, bought at real trades, gave **46 bets and −$4.52**. This repeat uses the next option expiry where the nearest has too few strikes. Without that help there were 21 bets and −$8.15.
- Mixing 30% of past price swings into the variance makes the chances worse. About 0.1 of each cent of gap to the market price showed up in results. With option prices alone it was about 1. This also answers the open question of the forecast check below.
- At 04:00 UTC the nearest expiry has too few strikes. The range around the present price can be checked on 19–44% of dates, so the live run will seldom find a bet.

The original text follows unchanged.

The original screen and the additional Tuesday/Thursday replay cover **285 distinct Price Range events** from 21 April to 25 December 2026. Both sets share 36 market weeks. Results below exclude the other contract types. They are historical diagnostics and never seed the paper account.

| Sample | Listed | Signals | P&L at earlier prices | Later matches | P&L at later prices |
|---|---:|---:|---:|---:|---:|
| Wednesday and Friday | 141 | 38 | +$17.61 | 0 | — |
| Tuesday and Thursday | 144 | 41 | +$20.53 | 2 | +$7.08 |
| Combined | 285 | 79 | +$38.14 | 2 | +$7.08 |

Earlier prices imply **+10.54% trading ROI** on $361.86 spent. On $1,000 over 249 days that is **+5.59% simple portfolio APR**. The later matches imply **+1.04% portfolio APR**. Both calculations are hypothetical. For 64 signals there was no qualifying later trade. Another 13 lost the required advantage. The two matches were BTC on [28 May](https://polymarket.com/event/bitcoin-price-on-may-28-2026) and [2 July](https://polymarket.com/event/bitcoin-price-on-july-2-2026). Both won. An exploratory resting-bid test lost **$7.56** on eight simulated matches. These small samples cannot establish an executable advantage.

**Historical method.** Fit implied variance from prior-hour Deribit marks observed at trades, blend 70% option and 30% trailing spot variance, refresh spot every five minutes and select the first qualifying opportunity. Use a last print up to 15 minutes old. For the stricter check require the first matching taker direction of at least ten shares from 10 to 600 seconds later, including equivalent complement sales. Recheck both forecasts and charge a cent plus fees. No historical order book was available. The forward rules below deliberately require fresh books.

**Forecast check.** Across 311 paired binary questions in 170 events at 04:00 UTC, event-weighted Brier scores were 0.18958 for Polymarket, 0.18867 for flat option volatility and 0.19110 for the blend. Lower is better. The flat model’s improvement of 0.00091 had a 95% four-week block interval of −0.00202 to +0.00398. Keep the original blend as the fixed trading hypothesis and flat volatility as a challenger. The sample does not identify a winner.

**Engineering implication.** Record every screen and rejected order. The useful test is whether an opportunity survives the wait and pays after costs. Forecast accuracy, quoted opportunities and simulated P&L each need a separate denominator.

## 3. Screen and route

Use the institutional layout with a persistent **Paper only** badge, **UTC** clock and **Data as of** timestamp. The page title is **Options · Price Range**. The first line describes the next action, for example “Watching 22 ranges. Next entry check at 04:05 UTC.” Show a plainly worded stale or paused banner above all values when applicable.

| Area | Required behavior |
|---|---|
| Summary | Simulated equity, settled profit, open amount at risk and settled trades. Show cash available, reserved cash and drawdown in the expanded explanation. Unknown values display a dash with a reason. |
| Performance | Select a paper balance. Show the six measures in section 16, days, settlements, target and evidence status. Keep the $1,000 result as the default. |
| Upcoming ranges | BTC/ETH switch, settlement-date selector, spot and rule source. Show a histogram of mutually exclusive bins with model probability and observed YES midpoint. Use the same scale and show gaps in quotes. Include both tails and an accessible table. |
| Next paper trade | Show interval, YES/NO, estimated chance, cost for the selected share count, required price, expected dollars, worst loss, next check and the most important reason to wait. A preview never promises a future fill. |
| Paper journal | Tabs for open, settled and skipped attempts. Show UTC time, asset, interval, side, forecast at decision, simulated cost, outcome and P&L. Link to the event and expand for quotes, latency, fees, rule and model version. |
| Results | Cumulative settled P&L by settlement date with zero line, drawdown and a funnel from elapsed events to resolved fills. Filter by asset, date and version. Compare models on a separate panel. |
| Data quality | Last successful read per source, fit coverage, missing books, downtime, skipped decisions and settlement conflicts. Include methodology, release date and downloadable public CSV. |

Explain a rejected trade in plain language. **“The price rose while we waited. We skipped this trade. No money was spent.”** Use “The market resolved outside this range” for a losing YES. Avoid presenting an expected gain as earned income.

On phones, stack the header cards, use one interval per row and expand details inline. Provide keyboard controls, text equivalents to color and an accessible loading state. Preserve selection on refresh. Poll only a visible overview every five minutes, every 30 seconds in the entry window and every five seconds during confirmation. Refresh on focus. See section 19. A visitor cannot start a scan or change the strategy.

For GitHub Pages, extend `hiddenPages()` in `vite.config.ts` to generate `dist/options/index.html` with `noindex,nofollow,noarchive` on that copy alone. Support `/options` and `/options/` under `import.meta.env.BASE_URL`. Handle this route first in `src/main.tsx` using lazy loading and `SectionBoundary`. Skip wallet initialization, tracking and transaction controls. Verify the static artifact and Express serving path.

## 4. Options feeds and venue policy

Use separate adapters. All calls are public market-data reads. **Deribit is primary.** Run Derive and OKX on the same schedule with their own input hashes, probabilities and scores. A missing primary feed skips an entry, even when a challenger has a favorable price. Never average raw premiums across currencies.

| Provider | Integration and use |
|---|---|
| [Deribit](https://docs.deribit.com/articles/options-data-collection-best-practices.md) | Discover active inverse BTC and ETH options with `public/get_instruments`. Bootstrap via `public/get_book_summary_by_currency`. Use `ticker.{instrument_name}.100ms` or fresh `public/ticker` for bid, ask, sizes, index, forward and implied volatilities. Divide IV percentages by 100. Store expiry from instrument metadata. |
| [Derive v3](https://docs.derive.xyz/api-reference/market-data/publicget_tickers.md) | HTTP POST to `https://api.derive.xyz/v3/public/` methods. Use `get_all_live_instruments` and `get_instrument`. Request `get_tickers` separately for each currency and `expiry_date` in YYYYMMDD format with `instrument_type=option`. Decode `a/b`, `A/B`, `I`, `t` and `option_pricing.{i,bi,ai,f,df}`. IV is decimal. Validate USDC quote units and convert expiry seconds to milliseconds. |
| [OKX](https://www.okx.com/docs-v5/en/) | Join `/api/v5/public/instruments`, `/api/v5/market/tickers` and `/api/v5/public/opt-summary` by `instId` for BTC-USD and ETH-USD options. Validate `expTime`, strike, multiplier, premium unit, `fwdPx` and decimal `bidVol/askVol/markVol`. |
| [Rysk](https://docs.rysk.finance/rysk-v12-earn/protocol-and-product/makers-how-to-integrate-in-the-rfq.md) | Request-for-quote activity is selective. DeFiMon’s [V12 reader](../derivatives/rysk-finance.md) identifies short positions and premiums. Neither supplies a full two-sided chain. Leave Rysk out of the curve. Later compare independently available, timestamped vanilla trades only after checking collateral, exercise type, fees, strike and settlement. Never send an RFQ. |

**Read-only checks on 27 December 2026.** Across the 28 and 29 December expiries, counts of contracts returning positive bid below ask were 68 BTC / 74 ETH on Deribit, 43 / 56 on Derive and 87 / 95 on OKX. These were separate snapshots, before quality screens. Counts do not establish synchronized liquidity or independence. The first two integrations to build are Deribit and Derive. Add OKX next. Require any proposed ensemble to beat its primary in a new paired evaluation.

## 5. Polymarket discovery and data integrity

1. Every 15 minutes page through [Gamma events](https://docs.polymarket.com/market-data/discover-markets) using `/events/keyset`, `closed=false`, series `10041` for BTC and `10065` for ETH. Review series IDs on schema changes. Validate market text, date, year, pair, candle, price source, operator and resolution convention. Exclude Up/Down, Above/Below, Hit Price, unrelated events and ambiguous language.
2. Require one mutually exclusive, exhaustive partition per reference close. Preserve the original rule text and digest. Parse lower tail, interior and upper tail, including comma separators and K notation. Use `[L,U)` only for rules awarding exact shared boundaries to the higher bin. Reject gaps, overlaps, duplicate conditions and unknown tails. Preserve integer identifiers as strings. Map YES and NO by labels and verify against CLOB metadata.
3. Resolve the contract’s civil time with `America/New_York`. A candle **ending** at noon closes at 16:00 UTC in summer or 17:00 UTC in winter. A candle **starting** at noon closes one minute later. Store event close, candle open, exclusive candle end and trading cutoff separately. Reject conflicting sources. Never group distinct candles as one outcome.
4. Use [CLOB market info](https://docs.polymarket.com/api-reference/markets/get-clob-market-info.md) for token mapping, fees, version, tick, minimum size and acceptance. Check active, unpaused and accepting orders at both decision and confirmation. Fetch [both order books](https://docs.polymarket.com/api-reference/market-data/get-order-books-request-body.md) with `POST https://clob.polymarket.com/books` and a list of `token_id` objects. Sort numerically, merge same-price levels and verify the returned condition and asset. Use each side’s own asks. Never substitute a chart price, a last trade or one minus the opposite ask.
5. Use [Binance spot](https://developers.binance.com/docs/binance-spot-api-docs/rest-api/market-data-endpoints) for BTCUSDT and ETHUSDT, with live best bid and ask midpoint and completed candles. Match the event’s exact close for diagnostics. An unavailable reference blocks the decision. Settlement uses the official market payout.

**Observation.** For 28 December, both events had 11 bins. Each returned all 22 outcome books and only 18 had bids and asks. Keep every model bin visible. A missing quote excludes that side from trading and paired scoring. It cannot change the probability distribution.

## 6. Computing the distribution

Run once per asset, reference close and model at each snapshot. Use only data received by the decision time. Store source and receive times, option premium currency, multiplier, strike, expiry, forward, index, IV, price, size and provider. Use ACT/365 years. Keep unrounded values for decisions.

**Build the two smiles.** Use the closest expiries bracketing the reference close, or its exact expiry. Take out-of-the-money puts below the forward and calls above it. Pick the narrowest valid IV spread per strike, breaking ties by instrument ID. Require positive, uncrossed two-sided quotes and size, finite decimal IV in [0.05, 2.50], IV spread ≤ 0.15, five distinct strikes with at least two on each side, positive forward and a valid index. Reject non-vanilla instruments and unverified units.

Use the bid/ask IV midpoint. Reprice with the venue’s forward and settlement convention for a sanity check. Compare like units and reject values outside the quote by over one tick. Fit each expiry using the following reproducible baseline. All calculations in this block are dimensionless.

```text
r = median IV of the five strikes nearest the forward by abs(log(K/F))
z = log(K/F) / (r sqrt(T))                  retain abs(z) <= 2.75
w = exp(-0.5 (z/1.5)^2)                     recheck minimum strike counts
fit b by minimizing sum(w [log(IV/r) - b0 - b1 z - b2 z²]²)
                    + 0.25 b0² + 2 b1² + 7 b2²
x = log(K/F)                                 u = 2.5 tanh(x / (2.5 r sqrt(T)))
sigma(x) = r exp(b0 + clamp(b1 u + b2 u², -0.4, 0.4))
Wj(x) = Tj sigma_j(x)²                       j = near or far
lambda = (T - Tnear) / (Tfar - Tnear)
Wopt(x) = (1 - lambda) Wnear(x) + lambda Wfar(x)
```

Interpolate total variance at common log-forward moneyness. Use the single smile for exact maturity. Reject a declining ATM total variance, unavailable bracket or negative variance. No extrapolation in tenor. Require every finite boundary of a tradable interval to lie within the fitted log-moneyness span in **each** bracketing expiry. The curve may estimate tail mass for display.

**Align the basis.** Interpolate log forward/index ratios over time and apply the result to the Binance midpoint. Use the implied carry while centering on the settlement feed. Reject if either index differs from Binance spot by over 1% after quote-currency normalization. Store the basis and skip unknown FX conversions.

## 7. From variance to a price interval

Use the last 43 completed hourly closes spaced 24 hours apart, ending at the latest completed UTC hour. Compute 42 daily log returns. Reject missing or duplicated observations. Equal-weight the means of squared returns over the latest 14 and 42 days. No future candle may enter the calculation.

```text
RV = 365 * (mean(r14²) + mean(r42²)) / 2
W(x) = 0.70 Wopt(x) + 0.30 T RV
k = K / F                                   x = log(k)
d1 = -x / sqrt(W(x)) + sqrt(W(x)) / 2       d2 = d1 - sqrt(W(x))
c(k) = Phi(d1) - k Phi(d2)                  normalized call
S(K) = -dc(k)/dk                            survival probability
pYes([L,U)) = S(L) - S(U)                   pNo = 1 - pYes
```

`Phi` is the standard normal CDF. Price calls on 701 equally spaced log-moneyness points from −7 to +7 ATM standard deviations. Differentiate with a three-point central formula on the actual strike grid, including changes in smile. Use one-sided endpoints. Project onto a non-increasing sequence in [0,1] by equal-weight isotonic regression. Reject a maximum absolute adjustment greater than 0.02. Interpolate in log moneyness, set `S(0)=1` and `S(+∞)=0`. Reject finite boundaries outside the grid, negative bins or total probability differing from one by more than 0.000001. Only clip floating-point noise under 1e−12.

Use a flat-volatility reference with `Wopt(0)` alone, a pure smile with `Wopt(x)` alone and a trailing-only reference with `T RV`. Evaluate alternative venues with the identical blend. Freeze each forecast before reading the settlement. A comparison failure never changes the primary decision.

**Interpretation.** Option prices imply risk-neutral probabilities. Blending realized variance is a forecasting assumption and does not remove all volatility risk premiums or jump risk. Display “Estimated chance” and “Calibration pending”. Do not multiply bin probabilities by Polymarket quotes, infer touch probabilities or treat correlated venue estimates as independent evidence.

**Future research.** Freeze a candidate calibration or venue combination as a separate version. Train only on previously resolved dates, with a fixed walk-forward schedule. Apply a single monotone transformation to the entire CDF so probabilities still sum to one. Compare on subsequent matched dates before any promotion.

## 8. Turning forecasts into paper orders

Generate previews every 15 minutes. At each configured entry slot scan that UTC date’s eligible noon events. Capture and freeze the initial decision within five seconds of the slot. Require its verified Drive commit before the ten-second recheck. If late, skip the attempt. Record misses without backfilling a decision. Use UTC server time. Reject clock offset over 500 ms, spot older than three seconds, option inputs older than 15 seconds, book reads older than three seconds or an observation skew over ten seconds. Validate provider timestamps, request time and receipt time. An unchanged book needs a fresh authoritative snapshot.

**Evaluate every eligible YES and NO separately.** Use that side’s live best bid and ascending asks. Reject missing, crossed or locked books, spread over 4¢, invalid ticks, a selected fill outside 5–95¢, or unknown fees. Apply half the displayed quantity at each level, rounded down to whole shares after aggregating duplicate levels. Choose the common signal by pricing ten shares. Repeat both pricing checks at each size in section 17. Insufficient depth means no trade. Enforce current venue limits and at least $1 of gross notional.

```text
gross = sum(quantity_i * ask_i)
fee_i = roundHalfUp(quantity_i * rate * ask_i * (1-ask_i), 5)
cost  = gross + sum(fee_i) + quantity * 0.01
edge  = probability_of_selected_side - cost / quantity
expectedDollars = quantity * edge           worstLoss = cost
```

Use decimal arithmetic and the current [fee schedule](https://docs.polymarket.com/trading/fees.md). This formula supports exponent 1 and a confirmed taker schedule. Accept zero only when explicitly verified. A new formula, token version, missing field or conflicting source blocks entry. The extra cent covers execution uncertainty. Keep it separate from fees.

1. At the first slot with an edge of at least 5¢, choose the largest eligible net edge. Break ties by lower cost, ascending condition ID then YES. Reserve $10 for the primary account if eligible and persist the forecast, both books, decision, deadline and limit. Permit one attempt per asset and reference close across duplicate listings.
2. Fetch new independent books, rules, spot and option inputs starting ten seconds after the recorded decision. Accept the **first** response set completed within the next two seconds. Measure that deadline at receipt. Publish only after saving the captured inputs and result to Drive. Require the same condition, side, rules and fees. Use the smaller of the original and updated side probabilities. The new worst price may rise at most one cent and the cost-adjusted edge must still reach 5¢. For the displayed entry limit, compute the highest uniform ask tick satisfying the 5¢ edge after costs. Label this a single-price estimate. Actual orders always use the depth calculation.
3. For each eligible account, fill its entire quantity at the second snapshot or release its reserve with a reason. No later retry, substitution, partial fill, standing order or synthetic fill at the midpoint. A depth simulation cannot prove a real order would have filled.

## 9. Cash, risk and settlement

Keep BTC and ETH in one ledger per account. The amounts below describe the primary account. Apply the same rules with section 17 limits to each isolated comparison. Only primary results enter the headline. Use simulated USD at a stated $1 per payout unit. No leverage, compounding of order size, deposits, borrowing, options exposure or short sales.

**Hard limits.** Process account changes one at a time. Require available cash ≥ $10, outstanding cost plus all reserves including the proposed one ≤ $50 and that UTC day’s gross spend plus same-day reservations ≤ $20. Limit BTC and ETH to one attempt each per reference close. Stop new entries when cumulative settled P&L reaches −$100 or lower. Continue marking and settling. Require an audited operator review to resume. This pause cannot prevent losses already committed.

| Event | Accounting |
|---|---|
| Reserve | Move $10 from available to reserved. Total cash is unchanged. |
| Fill | Release the reserve, debit the all-in cost once and open ten outcome shares. |
| Expire or reject | Release the full reserve. P&L remains unchanged. |
| Mark | Value at obtainable bid proceeds after fees and execution allowance, floored at zero, using the same depth haircut. Show unknown if incomplete. |
| Settle | Credit quantity × official per-share payout once. Realized P&L equals payout less original cost. Never deduct entry fees twice. |

**Reconcile on every write.** Cash equals starting cash plus settled P&L less open cost. Available cash equals cash less reserved funds. Equity equals cash plus open exit value. With missing marks, show cash, known subtotal and unpriced count. Leave total equity and drawdown unknown for that observation. Returns on cost use settled P&L divided by settled entry costs. Return on starting capital is separate.

**Finality.** Stop trading at the earlier of venue cutoff or the observation boundary. Poll [resolution state](https://docs.polymarket.com/api-reference/markets/get-resolution-state.md) by condition every minute, or every 15 minutes with scheduled runs. Require matching IDs, terminal status and no active review. Map final `payouts` by outcome index and divide micro-units by 1,000,000 when documented. For older resolved rows missing payouts, require one unambiguous closed CLOB winning token with matching closed, resolved Gamma labels and binary outcome prices. Never convert a raw proposal price, a spot candle or a near-$1 quote into a payout.

A split or refund needs explicit final entitlements. Freeze disputed, inconsistent or unknown results as pending. Record the provider evidence, resolution and receipt timestamps. Flag 24-hour delays. Handle later corrections with linked compensating ledger entries and an audit note. Never overwrite a published settlement.

## 10. Google Drive files

Use **DeFiMon Options**, a private folder in the owner’s Google Drive. Reuse `driveCredentials()` and `createDriveClient(credentials, fetch, 'DeFiMon Options')` from `server/google-drive.ts` with the existing `drive.file` permission. Keep these files separate from wallet history and `/api/data`. Drive is the sole durable store. If credentials are missing, disable new entries. Never fall back to GitHub, local disk or a browser.

**One writer.** Run the Node 24 worker either as scheduled GitHub Actions runs (`scripts/options-tick.mjs`, one at a time) or always on (`scripts/options-worker.ts`), never both. See the [operating guide](README.md#run-on-github-actions). Keep storage in `server/options/` and the read-only UI in `src/OptionsPage.tsx`. Disable overlapping deployments and other scheduled copies. Stop the old worker before takeover. Serialize every account change. Drive permits duplicate file names and cannot lock the account across writers. If exclusivity is uncertain, pause. Both Render APIs receive a reader exposing only `download(id)`. They must never create folders or update files on a GET.

| Private JSON files | Contents and lifetime |
|---|---|
| `head-R.json` | A small, pinned file for run R. It points to the last verified batch, results and monthly index. Only the worker updates it. |
| `data-R-D-rN.json` | One immutable batch per snapshot or transition, grouped across assets. Include normalized inputs, rules, quotes used, forecasts, decisions, skips, fills, postings, settlements, balances and a link to the preceding batch. |
| `history-R-M-pK.json` | Closed UTC month M, part K. Preserve chronological journal rows, data references, opening and closing balances, unresolved positions and corrections. |
| `view-R-rN.json` | An immutable, redacted projection for revision N. The API serves its approved fields only. Keep public journal pages separate from private evidence. |
| `status-R.json` | A small heartbeat updated in place. It carries no balances and cannot advance a revision. |

Use `YYYY-MM-DD` for D and `YYYY-MM` for M. Use UTC timestamps, string IDs, decimal money strings and a schema version. Pin the head and status file IDs during explicit setup. Keep hashes and exact Drive IDs in internal references. Set R to the run ID and N to the increasing revision. An operator must investigate a missing or duplicate head before resuming.

**File size and history.** Save only data needed for replay. Batch the 15-minute previews and the five-minute checks. Write order and settlement transitions immediately. Split payloads before 4 MiB. Keep committed evidence and monthly history for all four accounts. Discard unrelated ticks. Section 15 defines recovery and rollover.

## 11. Read-only API and publication

Mount `/api/options/v1` in `server/app.ts`. Reuse `apiUrl()` and `src/api-failover.ts` from the browser. Both Render services read the pinned Drive head and verify the referenced view before caching it by run and revision. Share in-flight reads across requests. Never forward Drive IDs, raw JSON or credentials. A GET request must never invoke a trade, market scan or wallet lookup.

| GET resource | Response |
|---|---|
| `/overview` | Run, model, publication time, revision, next scan, current phase, balances, performance, funnel and source health. |
| `/events?asset=BTC` | Upcoming dates, rules, source link, spot, bins, estimates, quotes, available size and eligibility reasons by side. |
| `/journal?status=settled&limit=50` | Cursor-paginated attempts with public IDs, elapsed slots, outcomes and open risk. Add `/journal/{id}` for the decision trace. |
| `/performance` | Daily equity, realized curve, six metrics, sample counts, target, evidence status, coverage and uncertainty by account. |
| `/journal.csv` | Same scoped public fields, filters and revision. Escape spreadsheet formulas. No raw order feeds or credentials. |

All JSON responses use `schemaVersion`, `runId`, `revision`, `asOfUtc`, `stale` and `data`. Use RFC 3339 UTC, numeric probabilities in [0,1], exact decimal strings for money and prices, explicit nulls for unavailable values. An illustrative journal record follows.

```json
{
  "schemaVersion": 1, "runId": "demo", "revision": "42",
  "asOfUtc": "2027-01-11T04:00:14Z", "stale": false,
  "data": {
    "id": "example-1", "accountId": "primary-1000", "mode": "paper", "state": "open",
    "asset": "BTC", "eventId": "demo-btc-2027-01-11",
    "lower": "78000", "upper": "80000", "side": "YES",
    "decisionProbability": 0.32, "confirmationProbability": 0.31,
    "shares": 10, "cost": "2.45793", "settledPnl": null
  }
}
```

Scope performance, journals and CSV by configured `accountId`, defaulting to the primary. Pin details, CSV and subsequent pages to the overview revision. Use stable ordering by decision time and ID. Use conditional GET and the cache limits in section 19. Ignore regressing revisions during failover. Reject unknown parameters, cap pages at 100, validate assets, version, cursor and UTC dates. Return 400 for invalid filters, 404 for disabled or missing resources, 409 for expired revisions, 429 with retry advice for throttling and 503 when there is no readable snapshot. Retry a 409 from the newest overview.

Publish only verified revisions. Use section 19’s adaptive Drive heartbeat. On expiry flag the last snapshot as delayed and suppress actionable previews. Distinguish stale inputs from an idle schedule. Allowlist outbound hosts. Verify redistribution rights before showing any provider data. Do not expose raw market feeds, account identities or operational controls.

## 12. Worked example and checks

The following numbers are synthetic and deliberately exercise a multi-level fill. Check the [example](example.json) and [size comparison](example-quotes.mjs) offline from the repository root.

```sh
node docs/options/check-example.mjs
```

**BTC between $78,000 and $80,000.** At decision, the probability of finishing at or above the lower bound is 72%. At the upper bound it is 40%. The model gives this interval 32% and its complement 68%. A NO ask of 79¢ immediately fails. YES has a 21¢ bid and 12 shares at each of 22¢ and 23¢. After the depth haircut we can consume six at 22¢ and four at 23¢.

| Ten simulated shares | Decision | Confirmation |
|---|---:|---:|
| Probability used | 32% | 31% |
| Prices used | 6 × 22¢ + 4 × 23¢ | 6 × 23¢ + 4 × 24¢ |
| Gross cost | $2.24000 | $2.34000 |
| Taker fees at rate 0.01 | $0.01738 | $0.01793 |
| Additional cost | $0.10000 | $0.10000 |
| All-in cost | $2.35738 | $2.45793 |
| Expected gain per share | 8.4262¢ | 6.4207¢ |
| Expected gain across ten | $0.84262 | $0.64207 |

The confirmation arrives 11 seconds after the decision. The highest ask increased by one cent. The new edge still exceeds five cents. Open the simulated position with **$997.54207 cash remaining**. If YES pays $1, settled profit is **$7.54207**. If YES pays zero, the loss is **$2.45793**. The expected gain never enters the ledger.

**Required outcomes for the same order**

| Change | Decision code and effect |
|---|---|
| New probability falls to 28% | `EDGE_GONE`. Release the reservation. |
| Only 19 shares displayed at a single ask | `THIN_BOOK`. The haircut leaves nine shares. |
| Cheapest new ask is 25¢ | `PRICE_LIMIT`. The worst allowed price was 24¢. |
| Bid and ask coincide | `INVALID_BOOK`. No fill. |
| No new response within the deadline | `CONFIRM_TIMEOUT`. Skip and retain the original evidence. |
| Final sources disagree | `SETTLEMENT_REVIEW`. Preserve the open cost. |

The offline checker covers the arithmetic and price filters. Integration tests must exercise timeouts, official resolutions, recovery and UI behavior.

## 13. Measuring the experiment

**Publish counts first.** Report listed events, valid rules, complete forecasts, tradable books, signals, confirmations, fills, open, disputed and settled positions. Show excluded counts and one primary reason per exclusion. Separate upcoming dates from elapsed events. Each filter displays its observation period, strategy version and sample size.

**Financial results.** Show payout, gross purchase cost, fees, assumed execution allowance, realized P&L, return on settled cost, win fraction, largest loss, maximum simultaneous exposure, missing marks and drawdown. Use sections 16–18 for returns, drawdown, size comparisons and target tests. Mark incomplete periods. Keep the true forward record separate from historical replays, immediate-fill estimates and hypothetical cost stresses.

**Forecast results.** At 04:00 UTC take one complete forecast per event, even without a trade. Compare each YES estimate with its same-time two-sided midpoint on the identical subset. Compute binary Brier loss `(p−outcome)²`, average first within each event and then across events. Include counts, calibration by ten fixed probability bins and empty buckets. For full partitions also report multiclass Brier loss. Compare to the market on full partitions only with all midpoints present and total mass in [0.90,1.10], normalized to one. Never use normalized midpoints as executable prices.

**Uncertainty.** Keep BTC, ETH, all bins and dates within each UTC week together. Draw consecutive four-week circular blocks with replacement until the original week count is reached, then truncate. Use 10,000 draws, seed 27 and percentile 95% intervals for total P&L and paired mean Brier improvement. Retain inactive weeks. Suppress intervals before 12 weeks and flag sparse fills. Report results by asset, month, side and time to expiry. Show sensitivity to an extra cent of cost and removing the best week.

**Decision gate.** Review after 90 calendar days. Continue collecting until there are at least 300 settled fills, at least 50 per asset and 150 distinct settlement dates. With two daily events, even perfect coverage takes at least 150 days. There is no guarantee of reaching the threshold. Do not loosen filters to meet a target.

Only describe an advantage as supported if the lower bounds of net P&L, portfolio APR and paired score improvement exceed zero, the cost and concentration stresses remain profitable and there are no unresolved accounting or coverage faults. Report exploratory comparisons separately. A new model, venue policy or entry threshold starts a new experiment. No research milestone enables real trading.

## 14. Delivery and acceptance

| Stage | Scope | Exit condition |
|---|---|---|
| 1 · Observe | Provision the private Drive folder and single worker. Observe Binance, both Polymarket books and Deribit for seven days. | Reconstruct a full decision from saved observations. Report actual quote ages, source failures and coverage by expiry. |
| 2 · Simulate | Enable the frozen rules on a private run. Add Derive in comparison mode. Exercise Drive outages, recovery and writer handover. | Every reservation, fill and payout reconciles. Replay produces identical decisions and cash to five decimals. |
| 3 · Publish | Register read-only endpoints on both API origins, add the static route and publish an unlisted research view after review. | Mobile, desktop, cold-start, failover and direct-link tests pass. No public raw feed, trading controls or private account data. |
| 4 · Compare | Run OKX alongside the primary model. Assess additional venue information and Rysk licensing separately. | Compare matched forecasts and report coverage, fees and confidence bounds. Keep the original experiment immutable. |

**Operations.** Start with `OPTIONS_WORKER_ENABLED=false`, `OPTIONS_PUBLISH_ENABLED=false` and `OPTIONS_ENTRY_PAUSED=true`. Configure `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` and `GDRIVE_REFRESH_TOKEN` on the server only. Pin `OPTIONS_DRIVE_HEAD_ID` and `OPTIONS_DRIVE_STATUS_ID` on the worker and both APIs. Keep settlement independent of entry pauses. Monitor quota, missed slots, storage failures, heartbeat, cash reconciliation and pending payouts.

**Before release**

- **Markets and math.** Test exact ties, both tails, changing daylight saving time, swapped labels, unknown rules, conflicting strike units, 60% vs 0.60 IV, expiry bracketing, non-monotone curves, missing spot and probabilities summing to one.
- **Execution.** Check the synthetic example, worsening books, stale confirmation, sub-minimum orders, duplicate listings and competing signals. Change future prices and outcomes in a replay. Earlier decisions must remain identical.
- **Reliability.** Kill the worker before and after every ledger write. Submit a duplicate settlement, repeat provider messages, simulate a payout correction, exhaust the risk budget and switch API servers mid-page. No duplicate spending or missing audit records.
- **Interface.** Extend `scripts/check-pages.ts` and Playwright tests. Verify direct visits under root and repository base paths, 320 px through desktop, no horizontal scrolling, a visible stale state, no wallet requests, no navigation entry and no impact on existing pages.
- **Definition of done.** Run all offline checks, new unit and replay suites, `npm test`, `npm run build` and `npm run test:browser`. Confirm both API origins return the same committed paper record while the page is closed.

## 15. Drive commits and recovery

Use the [read-only replay check](../skills/options-replay/SKILL.md) to verify saved decisions before publishing a run. Each new entry records whether the worker was eligible to simulate trades at that slot.

**Bootstrap.** Create the folder and initial files once with the owner’s application. Record the IDs privately. At each restart load the pinned head by ID and validate run, schema, revision and file digests. A missing head or broken chain never authorizes a fresh balance. Confirm the previous worker has stopped before starting a replacement.

**Each change has one commit point.**

1. Check a stable operation ID against the committed history. Key scans by run, UTC slot and event. Key shared signals by run, asset and reference close. Key ledger actions by signal, account ID, action and unique correction ID when applicable. A duplicate returns the existing result. Conflicting content for a key stops writing.
2. Stage the immutable data and redacted view with the same revision. Verify the stored UTF-8 bytes by downloading each file. Link the previous batch by file ID and SHA-256. Never infer ordering from file names or Drive modification times.
3. Check that the pinned head is unchanged, update that one file last, then read it back. Only the verified head makes the files visible. The content check detects conflicts but cannot guarantee exclusive writes. An unreferenced upload never counts as a fill.
4. After an uncertain write, reread the head. If the intended revision is present, count it once. Otherwise pause for reconciliation. Respect Drive retry guidance on rate limits. Never extend the market observation deadline. A late reservation expires without a bet. Keep the ten-second recheck clock anchored to the recorded decision time.

**Recovery.** Rebuild each account from the latest verified checkpoint and subsequent batches. Reconcile cash, pending reservations, open positions, settled P&L and unique operation IDs. Mark missed slots. Never refill from later quotes. On Drive failure, show the last verified results with a delay notice, block new entries and recover outstanding settlements first.

**Month end.** Follow committed references to assemble the month’s history. Verify part counts, totals and continuity before linking the monthly index in the next head. Carry open positions forward once. A later resolution references the original attempt. Keep corrections in the month posted. Keep a daily recovery copy of the verified head in Drive and rehearse restoration. Separate historical study files prefixed `research-` from the forward account.

**Checks.** Run `node docs/options/check-drive.mjs` to test the [Drive example](drive-files.mjs) offline. Verify a private write, read and restore before activating the worker.

**Historical study.** The [importer](save-research.mjs) validates nine monthly research files and their index offline. Only `--upload` writes to Drive. It skips identical files and stops on conflicts.

## 16. What the paper account earns

**Research target · 30–50% sustainable portfolio APR.** The history tests don't support it ([section 2](#2-what-the-historical-evidence-supports)). Show this beside the measured return, with a separate evidence status. Start at “Collecting evidence”. The target applies to the whole primary balance, including idle cash. No target value may affect screening, sizing or entry. Return figures exclude personal taxes and infrastructure overhead. Disclose these exclusions next to the fees.

Use a common launch at 00:00 UTC. Compute since inception through the last complete UTC day. Include every idle, paused and missed day. Let `B` be opening cash, `D` elapsed days, `C` the cumulative all-in entry cost of settled positions and `P` their final payouts less `C`. Post corrections once. Deduct fees and the execution allowance once per fill.

| Measure | Calculation and display |
|---|---|
| Trading ROI | `P / C`. How much did each dollar spent earn? Leave blank when no trade has settled. |
| Portfolio APR | `(P / B) × 365 / D`. Simple annualization without compounding. Show the period return `P / B`, net dollars, days and open cost beside it. |
| Capital turnover | `C / B` over the period and `(C / B) × 365 / D` per year. A dollar counts again when redeployed. |
| Capital utilization | Sum each fill’s cost × milliseconds from entry to resolution or cutoff, divided by `B × elapsed milliseconds`. Include open fills. Unused reservations stay separate. |
| Maximum drawdown | Largest `1 − closing equity / running peak` across UTC closes, including `B` as the first peak. Show missing if any required closing mark is unknown. Intraday losses may be larger. |
| Strategy capacity | Largest tested starting balance with supported profitability after costs. Show the largest size supporting the 30% floor separately. Follow section 17. |

**Reconciliation.** Trading ROI × annualized turnover equals portfolio APR whenever `C > 0`. For a complete empty period report zero realized APR and turnover. Before day one or with an incomplete journal suppress dependent values. Keep unsettled gains and losses visible in marked equity. Label APR “settled” and expose unresolved downside. Pause any sustainability claim while positions remain unresolved at the cutoff.

Keep the target comparison on the full account and complete run. For positive trading ROI show the annual spending needed at each end of the band. Otherwise mark the required volume unavailable. Label any filtered view as a contribution. Never annualize only the winning weeks or add BTC and ETH percentage returns together.

## 17. Four balances and strategy capacity

Run the same signal at four fixed order sizes. Preserve the original $1,000 account as the headline even when a comparison earns more. The dollar limits below apply separately to each account.

| Initial cash | Shares | Reserve | Daily cost | Open cost | Pause at loss |
|---:|---:|---:|---:|---:|---:|
| $100 | 5 | $5 | $10 | $10 | $10 |
| **$1,000** | **10** | **$10** | **$20** | **$50** | **$100** |
| $10,000 | 100 | $100 | $200 | $500 | $1,000 |
| $100,000 | 1,000 | $1,000 | $2,000 | $5,000 | $10,000 |

**Minimum order.** A proportional one-share order cannot clear the $1 gross minimum at a price below $1. The $100 account tests five shares, the example’s minimum, with a 5% reserve per attempt versus 1% elsewhere. Flag this higher relative exposure. Always enforce current venue limits. Skip undersized orders without increasing quantity.

1. Select one interval and side using the ten-share quote before checking any account balance. Freeze that signal even if the primary account is paused. Each account gets at most one attempt. Order simultaneous BTC and ETH decisions by asset symbol.
2. Independently apply section 8 at each size to the same two snapshots. Enforce each account’s own worst price plus **at most 1¢** worsening, budget and 5¢ net edge. Keep the full-size depth check. Do not scale a small fill into a large one.
3. Save shared inputs once. Commit the four decisions together under one Drive revision with separate `accountId` postings, reservations and skip reasons. Preserve daily closes and fill times for replay. Never sum balances, fills or available depth across scenarios.

**Synthetic result.** Section 12 has twelve usable shares. Five cost $1.20886 and ten cost $2.45793. The larger orders both fail depth. This illustrates a single book’s limit. Long-run capacity remains unknown.

**Capacity report.** Compare on identical dates. Show the largest tested balance passing section 13 and the largest passing section 18. Return null if none qualify. Display each size’s fill rate, thin-book skips, cost and net edge. Flag gaps between passing sizes and give no estimate beyond the largest test. These comparisons are exploratory.

## 18. Testing the 30–50% research target

**How far away is the goal?** With $1,000 the target requires $300–$500 settled profit per year. Over the study’s 249 days the earlier-price assumption returned 3.81% on the full balance. The two later matches returned 0.71%. Neither series establishes executable returns. The study sampled four weekdays and lacks historical order books.

| $1,000 illustration | Earlier prices | Later trades |
|---|---:|---:|
| Observations used | 79 | 2 |
| All-in spending | $361.86 | $12.92 |
| Net profit | $38.14 | $7.08 |
| Trading ROI | 10.54% | 54.85% |
| Annualized turnover | 0.530× | 0.019× |
| Simple portfolio APR | **5.59%** | **1.04%** |

**Volume required.** If the earlier ROI repeated, divide target APR by that ROI. The result is 2.85–4.74 turns per year, or about $2,846–$4,743 in annual spend. At 79 signals per 249 days this requires $24.58–$40.96 per signal, beyond the $10 reserve. At the original mean profit per signal the targets require 1.70 and 2.84 fills a day. The daily engine allows at most two. Even filling both every day at that assumed profit yields only 35.25% APR. Larger orders can lose their edge. Use unrounded inputs.

**Evidence policy.** Label measured APR below, within or above the inclusive band. Show “Collecting evidence” until the section 13 sample and data requirements are met and 365 full forward days have elapsed. Use the weekly block method to resample net dollars and elapsed days together. Divide each draw’s profit by initial cash and annualize using its own day count. Retain zero days and partial Monday-based weeks.

Require section 13’s profitability and forecast tests plus a 95% interval lower bound of at least 30% for portfolio APR before reporting “30% floor supported in paper test”. Otherwise show “Floor unproven” once reviewable. Recheck daily. A point estimate over 50% still needs the same review. The interval describes sampling uncertainty under the observed conditions. Future liquidity and returns can change.

**Reproduce.** Run [the performance checks](check-performance.mjs) against [the offline calculations](performance.mjs). In the review pack run `node docs/options/check-performance.mjs Google-Drive` to verify the historical numbers as well.

## 19. Render traffic budget

**Planning estimates.** They apply to a worker on Render. On GitHub Actions the worker sends nothing from Render, which leaves the visits only. [Render](https://render.com/docs/outbound-bandwidth) counts outgoing public requests, Drive uploads and API responses. Incoming market data and Drive downloads are free of inbound bandwidth charges. Google Drive uses the public API. The same-region Google Cloud Storage exemption does not cover it. Keep static files on GitHub Pages.

| 30 days of outbound traffic | Previous worker | Optimized worker |
|---|---:|---:|
| Worker alone | 1.118 GB | 0.891 GB |
| Worker plus 100 visits daily | 1.208 GB | 0.981 GB |
| Worker plus 1,000 visits daily | 2.018 GB | 1.791 GB |

**Worker.** Use one shared snapshot for all sizes. Batch compatible requests and reuse unchanged instrument metadata. Always fetch fresh entry and confirmation inputs. Poll settlement only for unresolved conditions after cutoff. Deduplicate revisions and reference unchanged evidence. Keep immutable records and Drive verification intact.

**Liveness.** From 03:55 inclusive to 04:55 exclusive UTC write a heartbeat every 30 seconds with 90-second expiry. Otherwise the expiry is 1,200 seconds. An always-on worker writes every 300 seconds, a scheduled run once every 15 minutes when it has finished. Write at both boundaries. Require a fresh active heartbeat before showing entry previews. A stale active heartbeat stays stale until a successful update. Apply quote age and trade deadlines independently.

**Dashboard.** Follow the heartbeat cadence for visible overview polling, waking at boundaries. During confirmation poll every five seconds through the deadline. Stop in hidden tabs. An unpublished overview (404) pauses automatic checks until a refresh or page change. Revalidate with ETags, including status changes. Share Drive head and status checks per origin for up to 60 seconds idle or five seconds active, expiring at boundaries or staleness. Reuse verified views by revision. Fetch details only on demand. Compress JSON. Contact the fallback only on failure.

### Measurements and assumptions

A live public feed sample covered 14 BTC and ETH events in both runs. Cold HTTP calls fell from 511 to 349. Immediate repeats used 40 calls, 29,146 HTTP body bytes and 5,892 WebSocket message bytes. The optimized in-memory Drive simulation wrote about 97–130 kB per preview including evidence. Market conditions and shadow quote availability vary. These measurements exclude transport overhead and production billing.

Use [the calculator](render-traffic.mjs) with daily visits, combined older compressed journal and score size in decimal kB, and minutes awaiting resolution daily. For example, run `node docs/options/render-traffic.mjs 100 100 60`. The table assumes no accumulated history and 60 minutes pending. A 100 kB archive adds about 0.474 GB monthly with full uploads or 0.006 GB at two changes daily.

- Budget 92 full previews, ten entry slots, two confirmations, 52 marks and two settlements daily. Allow 130 kB per preview, 45 kB per entry or confirmation and 15 kB per mark or settlement plus twelve Drive requests per revision. Budget 1.5 kB per request and 2 kB per heartbeat.
- Allow 45 routine requests per preview plus metadata refreshes. Preview rules expire after six hours or a rules hash change. Entries and confirmations always request fresh metadata and books. Two partitions of eleven bins and two overlapping positions require two batched resolution requests per minute instead of 24 individual calls.
- A ten-minute quiet visit uses an estimated 30 kB including Drive checks, overview and event responses. Active windows, extra detail pages, CSV exports, retries, HTTP fallback and transport overhead can increase usage. Shared caches may reduce it. Compare seven days of Render outbound metrics against these assumptions before budgeting.
