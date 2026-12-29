# Private daily market archive

Use this archive to repeat a strategy test using observations available on a given day. The collector reads public market data without wallet identifiers. Only private research tools should read the resulting files. There is no web endpoint. Keep Deribit data out of commits, CI output, public charts, chat responses and shared folders. Review [Deribit’s terms](https://support.deribit.com/hc/en-us/articles/25944471089437-Terms-of-Service-DRB-Panama-Inc) before any redistribution.

## Start and monitor

Use Node 24 and `npm ci`. Supply `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` and `GDRIVE_REFRESH_TOKEN` through the private environment or GitHub Actions secrets. Use a separate test account for acceptance. Check that the automatically created **DeFiMon market archive** folder has restricted sharing. The existing Drive client uses app file access. Optional network RPC secrets are listed in [the workflow](../../.github/workflows/market-archive.yml). Historical calls require nodes that retain past state.

On main, the existing five-minute alerts workflow triggers the archive. The job starts capture during minutes 00–09 of 12, 14, 18 and 22 UTC. Set the repository variable `MARKET_ARCHIVE_ENABLED=false` to suspend it. Manual dispatch without a start date bypasses the window. A run before noon UTC only repairs past days, so that a morning reading never takes the place of the one at noon. Do not run a local writer against the scheduled folder at the same time.

```sh
npm run archive:save
npm run archive:check
npm run archive:get -- loans 2027-01-05
npm run archive:get -- options 2027-01-05 --out /private/research/books.json
npm run archive:fill -- --from 2025-01-01 --every 7
```

Choose an existing private directory outside the repository and a fresh filename. Options exports require a local file, with owner-only permissions. The check reports states, counts, compressed sizes and consecutive days from metadata. Reading an individual file verifies its contents.

The daily job retries missing parts of the current day and the preceding seven days, excluding past option books. Unresolved gaps at 22 UTC fail the job. For older dates use manual dispatch with `from` and `every` as above. Weekly sampling intentionally leaves gaps. Repeat the same command after a timeout to skip completed files. Backfill jobs have their own queue and a limit of 330 minutes, so they never hold up the reading at noon. Provider history, throttling and current market listings can limit backfills. A lender that started later, or whose reading contract is newer than the day (Fluid), stays `missing` on older days, so such days stay `partial`. Rewards of a past day come from the list of campaigns that ran then, with those that have ended since. A missing historical record gives no evidence of zero yield.

## What each day contains

One gzip JSON Lines file per kind, named `kind-YYYY-MM-DD.jsonl.gz`. The first line gives the format, planned noon UTC time and per-part status, attempts, observation time and block where applicable. Repairs retain saved rows. The writer downloads the upload, verifies its SHA-256 and retries once before allowing completion. A failed verification needs investigation. Avoid deleting the only copy of a partial day.

A request that fails is sent again, and a loan request that fails as a whole is an error and never a list of unknown markets. A part is refused and read again when it has fewer than 90% of the answers of the last saved day. Only rows with an answer count: an order book, a counter or a value. Options, Pendle markets and rewards that ended in between are not expected any more. Options also need 90% of the books on the exchange's own list. In the last window (22 UTC), or on the fourth try for a past day, the part is saved with what came and carries `short`.

| Kind | Parts | Measurement |
| --- | --- | --- |
| options | BTC and ETH | Deribit books first, plus futures and index observations. Each book has its own timestamp and exchange changeId when available. Match both when checking a REST snapshot, since quotes can change within one second. Reconnection requests only unseen books. A book that did not come has `bids` and `asks` null and the flag `noBook`. An empty list is a book without offers. |
| loans | Network and lender | Last block at or before noon. Preserve raw contract amounts as integer strings. Interest counters carry the lender's own accrual times. `price` divided by 10^`priceScale` is the price of one collateral coin in lent coins, or the lender’s own price of the coin (mostly in dollars) for shared pools. Fluid baskets have no scale, because their price is for a share. A cap of null means no cap or not known. `limit` is null for Compound, Aave v4, Euler, Dolomite and Curvance, where it depends on the pair. |
| yields | Network and Pendle | Configured redemption sources, optional DefiLlama USD quotes with timestamps and Pendle markets meeting the size threshold. |
| rewards | Merkl | Live opportunities with campaign targets. Past days use Merkl's dated records, added up over all campaigns of the programme. |

See [types](../../server/market-archive/types.ts) for fields and [configuration](../../config/config.json) for `marketArchive`. Defaults include five book levels, 60 seconds per connection, a 30-minute late threshold, 90% minimum row coverage and a $100,000 Pendle threshold (all money in the market, live and past). Times are Unix seconds, addresses lowercase and annual rates fractions. A complete part can contain null fields. Some venues expose only shared pool totals or basket positions. Avoid attributing shared amounts to an individual asset. Check flags for unlisted markets, anomalous counters and crossed books. Later-day repairs carry `filled`. A late live observation cannot establish what was tradable at noon.

## Repeat a calculation

Import [read.ts](../../server/market-archive/read.ts) in a private script. Use UTC calendar dates. Inspect `archiveDays(kind)` and `readDay(kind, day)` before selecting matching rows.

- `loanCost` and `depositYield` take `{net, lender, id}`, start and end. They annualize log counter growth using actual elapsed seconds. An unchanged timestamp can extend the end to a later observation. Reject `extended` results in a strict as-of test.
- `coinYield` takes `{net, coin, source}` and two dates. It computes simple annualized redemption growth. USD gaps require a compatible underlying quote. Reject ambiguity between sources.
- `rewardRate` takes `{net, id}` and inclusive dates. `rate` is the average of the `days` that paid. `saved` counts all days with a file, so multiply by `days / saved` for the average over the whole time. Verify campaign eligibility and avoid adding mutually exclusive incentives.
- `optionPrice(id, day, size, side)` walks asks for buy and bids for sell. It returns null on insufficient depth. Apply fees and settlement rules separately.

Import the functions once and keep them: the archive is opened once and the last 30 files stay in memory.

The file of 29 December 2026 was written before some corrections. There Aave writes 0 for no cap, and Fluid has no `priceScale` (27 + decimals of the lent coin - decimals of the collateral, with 18 for the network's own coin).

## Acceptance before relying on results

Run `npm run build`, `npm test` and `npm run test:options`. The automated loop replay is synthetic. In a private account verify three timed days and compare 20 random books with independent same-second data. Reconcile 20 lending rates within 0.01 percentage points, 20 coin yields and all live Merkl opportunities. Check ten known historical loans after weekly fill and repeat a real 2026 loop, recording any difference. Verify automatic repair of a missed loan day in isolation. Require 30 consecutive complete days, under 1 MB compressed per day across all kinds and under five minutes per daily collection. These are acceptance targets. Measure actual node use, GitHub Actions minutes and storage before scaling.
