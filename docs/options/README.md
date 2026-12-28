# DeFiMon Options · operating guide

Two paper tests run side by side. This guide describes the first method unless it says otherwise. For the second see [Improved options method](improved-method.md) and [its run](#second-paper-run-improved-method).

[Specification v1.3](options-paper-trading.md) · [Frozen settings](strategy-v1.json) · [Operations skill](../skills/options-operations/SKILL.md) · [Research skill](../skills/options-performance/SKILL.md)

Open `/options/` on the app host. The page is unlisted. Anyone with the link can see published research. The 30–50% research target is unproven, and [the history tests](improved-method.md#history-test) don't support it. With publication disabled, only the historical illustration and calculator are available. The illustration uses the 249-day study and never initializes a forward balance.

## First start

Use Node 24 and `npm ci`. No exchange account, wallet, API signing key, SQL database or browser storage is needed. These public reads and local tests do not enable trading.

```sh
npm run test:options
npm run options:check
npm run build
npm run test:browser -- e2e/options.spec.ts
node docs/options/render-traffic.mjs 100
```

1. Use the same private Google OAuth application as the server. Provide `GDRIVE_CLIENT_ID`, `GDRIVE_CLIENT_SECRET` and `GDRIVE_REFRESH_TOKEN` through the server secret store. Use the existing `drive.file` permission. Keep these and all file IDs out of Git, Vite variables, screenshots and support messages.
2. Follow [Run on GitHub Actions](#run-on-github-actions), or run the worker on a server of your own as described below it. Use one of the two, never both. Drive cannot enforce mutual exclusion.
3. Keep `OPTIONS_ENTRY_PAUSED` at `true` for seven days of observation. Check readback, timings, missed slots, provider coverage, Drive quota and restoration. Initial accounting starts on the next UTC day. Use a separate run for a clean forward test after observation.
4. When ready set `OPTIONS_ENTRY_PAUSED=false`. Entries remain paper simulations. The loss pause is sticky. Review a paused experiment before starting a separate run.
5. Leave `OPTIONS_COVERAGE_VERIFIED` unset until an independent audit has verified coverage and pending settlements. Never set it to meet a return target.
6. After reviewing the public projection and provider redistribution rights, set `OPTIONS_PUBLISH_ENABLED=true` on both APIs. Confirm identical revisions and account balances with the same head. Turning this flag off disables reads. It does not stop the worker. Restart the affected service after environment changes.

## Run on GitHub Actions

[`options-forward.yml`](../../.github/workflows/options-forward.yml) runs the worker without a paid server. The [alerts workflow](../alerts/external-alert-scheduler.md) is started every five minutes by cron-job.org, and each start of it also starts this one. No second cron job is needed. If that job stops or its token expires, alerts and options both stop.

- **Most runs** look at the heartbeat file and finish: nothing is due. The first run of each quarter hour settles, marks, saves one preview and finishes.
- **The run that starts from 03:30 UTC** stays until 04:55 UTC. All ten entry slots, the five-second deadline and the ten-second recheck are timed inside this one process. If it breaks off, the next waiting run takes over. Slots in between are counted as missed and never filled in later.
- **One writer.** The `options-forward` concurrency group allows one run at a time. Do not start another worker beside it.
- **Settlement** is read every 15 minutes instead of every minute, except during the trading window. The closing value of a UTC day comes from the first run after midnight, at most 30 minutes late (`closingMarkMaxDelaySeconds`). After that it stays unknown.

**Setup**, in GitHub under Settings → Secrets and variables → Actions:

1. The three `GDRIVE_*` secrets are the ones the alerts already use.
2. Under Actions → *Options forward trading (paper)* choose **Run workflow** with *Create the empty head and status files* ticked. It creates `head-range-v1.json` and `status-range-v1.json` in the Drive folder **DeFiMon Options** and refuses to replace existing files.
3. In Google Drive open the sharing link of each file (do not share it). The ID is the part between `/d/` and the next `/`. Save them as the **secrets** `OPTIONS_DRIVE_HEAD_ID` and `OPTIONS_DRIVE_STATUS_ID`.
4. Add the **variable** `OPTIONS_WORKER_ENABLED` with the value `true`. Without it every run is skipped. Trading stays paused until the variable `OPTIONS_ENTRY_PAUSED` is `false`.
5. Give both web services the same two IDs, the run ID and the Drive secrets before publishing results.

The logs of a public repository are public. They show times, counts and error messages, never prices, balances or file IDs. For each entry slot the log says how long prices and the save took. The save must stay below 10,000 ms, or every order of that slot is skipped. A save is about eight Drive calls in a row, so it needs answers within about a second each.

**Run it on a server instead.** `npm run options:init` creates the files and prints their IDs, `npm run options:worker` runs all day. Set `OPTIONS_WORKER_ENABLED=true` there and remove the GitHub variable first. An [optional Render blueprint](render-worker.yaml) documents a paid worker with one replica and manual deploys.

## Second paper run (improved method)

[`options-improved.yml`](../../.github/workflows/options-improved.yml) runs the [improved method](improved-method.md). It is started together with the alerts workflow, like the first run, and has its own files. It needs no setup:

- **Files.** The first run creates `head-improved-v2.json` and `status-improved-v2.json` in the Drive folder **DeFiMon Options v2**. Later runs find them by name. If two files have the same name, the run stops: remove the copy, never the original.
- **Start.** Checks begin with the next run after that. Bets begin on the next UTC day.
- **Most runs** find nothing to do. The first run of each quarter hour does the check, which takes a few seconds, or about 15 seconds with a second look.
- **Page.** The web services show it when `OPTIONS_PUBLISH_ENABLED=true` and the three `GDRIVE_*` settings are present, as for the first run. The API is `/api/options/v2/` with the same requests as [v1](#read-only-api). It answers 404 until the files exist.

| Repository variable | Effect |
|---|---|
| `OPTIONS_IMPROVED_ENABLED=false` | Switches the whole run off |
| `OPTIONS_IMPROVED_ENTRY_PAUSED=true` | Stops new bets. Forecasts, order books and results are still saved |

A check that breaks off is repeated by the next run. A bet that was waiting for its second look is then marked as not bought. Missed quarter hours are counted and never filled in later. The page shows *delayed* when the last check is more than 40 minutes old.

## Data and failure handling

`server/options/markets.mjs` normalizes Gamma rules, checks both CLOB sides and reads the settlement feed. Spot prices come from `data-api.binance.vision`, Binance's host for public market data, because `api.binance.com` refuses US servers (HTTP 451). Preview metadata can be cached for up to six hours while the event rules remain unchanged. Both decision reads bypass it. `venues.mjs` limits the strike strip and uses a short Deribit subscription, with fresh HTTP tickers as a fallback. Derive and OKX are independent comparisons. Public requests can fail by region, provider quota or clock skew. Do not bypass restrictions. Missing coverage can legitimately mean zero attempts.

`model.mjs` rejects finite boundaries outside the grid. Probability in the uncovered tails is retained only in the normalization check. Individual unidentifiable bins have null probabilities. Nearby identifiable bins keep their original mass. No position can use a boundary outside either fitted strike span. Paired scores omit missing bins. Full-partition scores require a complete event.

`worker.mjs` groups the four hypothetical ledgers under a single decision. `engine.mjs` executes fixed-size simulated orders, checks fees and depth with integer arithmetic, and publishes a projection. `scoring.mjs` evaluates forecasts. `performance.mjs` supplies portfolio statistics. A pending or disputed result carries its original open cost. Missing marks make equity unknown. A new strategy configuration requires a new run. Historical research exports use the separate `research-` prefix. The optional importer expects the owner's original research pack. It defaults to offline checks.

`storage.mjs` writes JSON envelopes containing gzip-compressed, base64-encoded data in verified parts below 4 MiB. The pinned head identifies the latest ledger checkpoint, immutable evidence batch, published view and monthly history. Each part has a digest. Batches link backward. The first write after UTC midnight saves the previous head. Month rollover references the closing journal and preceding checkpoint. Read the pinned files by ID, never by newest name. The earlier `drive-files.mjs` example illustrates the commit protocol. Its simplified test format cannot replace the production store.

On an outage, leave entry paused. Verify the pinned run, digests, last committed ledger, unique attempts and open cost. Restore from the last known verified head only after checking subsequent records. A restart cancels interrupted reservations and reconciles unresolved results before scanning. Never backfill an earlier decision from a later quote. Missing data, conflicts or a changed strategy stop the writer. Settlement corrections and manual restoration require operator review. No public write endpoint exists.

## Read-only API

Use `GET /api/options/v1/overview` to capture the run and revision. Pass `revision` to `events`, `performance`, `journal`, `journal/{id}` and `journal.csv` under the same prefix. Select `accountId` from the overview. Journal filters include `asset`, `status`, `cursor` and `limit` up to 100. On HTTP 409 fetch the latest overview. HTTP 404 means publication is disabled or a resource is absent. HTTP 503 means no verified view could be served. HTTP 429 calls for backoff. Use conditional GETs. Never expose raw feeds, OAuth data or private Drive identifiers.

The traffic calculator is a planning model. Measure actual Render egress, especially on cold starts, many expiries and HTTP fallback, before relying on its assumed request and upload counts. Monitor Drive write duration against the ten-second recheck. Late commits, stale quotes and missing confirmations leave the ledger unfilled.

### Traffic and archive compatibility

See the [monthly traffic budget](options-paper-trading.md#19-render-traffic-budget). Deploy the updated readers on both origins before enabling the updated worker. Small checkpoints and prior runs use flat part lists. At 32 journal rows or 32 score records the worker can reference separate verified live and archive parts. Private scores and older journal rows are reused by digest while recent marks change. Public views have their own redacted archive. Preserve referenced parts when backing up or restoring a run. Older readers cannot open split checkpoints.

### Verify saved decisions

Run `npm run options:replay -- 12` from a trusted server shell with the private Drive variables. This reads the last 12 committed revisions, including previews. Choose 1–1000 revisions. Use the [replay skill](../skills/options-replay/SKILL.md) to interpret counts. The script needs only download access and never requests a live quote. It prints counts or the first failed revision without exposing Drive IDs.

The check reconstructs decisions from saved forecasts, books, entry eligibility and the preceding ledger. It verifies the journal and independently sums payouts less costs for each account in hundred-thousandths of a dollar. It does not refit option curves or independently validate the upstream result. Older entry records without the eligibility flag cannot be certified. Keep those records unchanged.
