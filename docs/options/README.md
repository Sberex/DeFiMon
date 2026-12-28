# DeFiMon Options · operating guide

[Specification v1.3](../options-paper-trading.md) · [Frozen settings](strategy-v1.json) · [Operations skill](../skills/options-operations/SKILL.md) · [Research skill](../skills/options-performance/SKILL.md)

Open `/options/` on the app host. The page is unlisted. Anyone with the link can see published research. The 30–50% research target is unproven. With publication disabled, only the historical illustration and calculator are available. The illustration uses the 249-day study and never initializes a forward balance.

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
2. From one trusted application shell with those variables set, run `npm run options:init` once. The initializer creates a verified empty head and heartbeat in **DeFiMon Options**. It refuses to replace existing files. Save the two output variables privately. The default run ID is `range-v1`. A separate test run needs its own ID and files.
3. Pin `OPTIONS_DRIVE_HEAD_ID`, `OPTIONS_DRIVE_STATUS_ID` and the same `OPTIONS_RUN_ID` on the worker and both web services. An [optional Render blueprint](render-worker.yaml) documents a separate paid worker. The root deployment does not provision paid infrastructure. Configure one replica with manual deploys. Stop the previous writer before starting a replacement. Drive cannot enforce mutual exclusion.
4. Set `OPTIONS_WORKER_ENABLED=true` and `OPTIONS_ENTRY_PAUSED=true` on that worker only. Start `npm run options:worker`. Expect the first snapshot at the next scheduled scan. Check readback, timings, missed slots, provider coverage, Drive quota and restoration during seven days of observation. Initial accounting starts on the next UTC day. Use a separate run for a clean forward test after observation.
5. When ready set `OPTIONS_ENTRY_PAUSED=false` on the single worker. Entries remain paper simulations. The loss pause is sticky. Review a paused experiment before starting a separate run. Leave `OPTIONS_COVERAGE_VERIFIED` unset until an independent audit has verified coverage and pending settlements. Never set it to meet a return target.
6. After reviewing the public projection and provider redistribution rights, set `OPTIONS_PUBLISH_ENABLED=true` on both APIs. Confirm identical revisions and account balances with the same head. Turning this flag off disables reads. It does not stop the worker. Restart the affected service after environment changes.

## Data and failure handling

`server/options/markets.mjs` normalizes Gamma rules, checks both CLOB sides and reads the settlement feed. Preview metadata can be cached for up to six hours while the event rules remain unchanged. Both decision reads bypass it. `venues.mjs` limits the strike strip and uses a short Deribit subscription, with fresh HTTP tickers as a fallback. Derive and OKX are independent comparisons. Public requests can fail by region, provider quota or clock skew. Do not bypass restrictions. Missing coverage can legitimately mean zero attempts.

`model.mjs` rejects finite boundaries outside the grid. Probability in the uncovered tails is retained only in the normalization check. Individual unidentifiable bins have null probabilities. Nearby identifiable bins keep their original mass. No position can use a boundary outside either fitted strike span. Paired scores omit missing bins. Full-partition scores require a complete event.

`worker.mjs` groups the four hypothetical ledgers under a single decision. `engine.mjs` executes fixed-size simulated orders, checks fees and depth with integer arithmetic, and publishes a projection. `scoring.mjs` evaluates forecasts. `performance.mjs` supplies portfolio statistics. A pending or disputed result carries its original open cost. Missing marks make equity unknown. A new strategy configuration requires a new run. Historical research exports use the separate `research-` prefix. The optional importer expects the owner's original research pack. It defaults to offline checks.

`storage.mjs` writes JSON envelopes containing gzip-compressed, base64-encoded data in verified parts below 4 MiB. The pinned head identifies the latest ledger checkpoint, immutable evidence batch, published view and monthly history. Each part has a digest. Batches link backward. The first write after UTC midnight saves the previous head. Month rollover references the closing journal and preceding checkpoint. Read the pinned files by ID, never by newest name. The earlier `drive-files.mjs` example illustrates the commit protocol. Its simplified test format cannot replace the production store.

On an outage, leave entry paused. Verify the pinned run, digests, last committed ledger, unique attempts and open cost. Restore from the last known verified head only after checking subsequent records. A restart cancels interrupted reservations and reconciles unresolved results before scanning. Never backfill an earlier decision from a later quote. Missing data, conflicts or a changed strategy stop the writer. Settlement corrections and manual restoration require operator review. No public write endpoint exists.

## Read-only API

Use `GET /api/options/v1/overview` to capture the run and revision. Pass `revision` to `events`, `performance`, `journal`, `journal/{id}` and `journal.csv` under the same prefix. Select `accountId` from the overview. Journal filters include `asset`, `status`, `cursor` and `limit` up to 100. On HTTP 409 fetch the latest overview. HTTP 404 means publication is disabled or a resource is absent. HTTP 503 means no verified view could be served. HTTP 429 calls for backoff. Use conditional GETs. Never expose raw feeds, OAuth data or private Drive identifiers.

The traffic calculator is a planning model. Measure actual Render egress, especially on cold starts, many expiries and HTTP fallback, before relying on its assumed request and upload counts. Monitor Drive write duration against the ten-second recheck. Late commits, stale quotes and missing confirmations leave the ledger unfilled.

### Traffic and archive compatibility

See the [monthly traffic budget](../options-paper-trading.md#19-render-traffic-budget). Deploy the updated readers on both origins before enabling the updated worker. Small checkpoints and prior runs use flat part lists. At 32 journal rows or 32 score records the worker can reference separate verified live and archive parts. Private scores and older journal rows are reused by digest while recent marks change. Public views have their own redacted archive. Preserve referenced parts when backing up or restoring a run. Older readers cannot open split checkpoints.

### Verify saved decisions

Run `npm run options:replay -- 12` from a trusted server shell with the private Drive variables. This reads the last 12 committed revisions, including previews. Choose 1–1000 revisions. Use the [replay skill](../skills/options-replay/SKILL.md) to interpret counts. The script needs only download access and never requests a live quote. It prints counts or the first failed revision without exposing Drive IDs.

The check reconstructs decisions from saved forecasts, books, entry eligibility and the preceding ledger. It verifies the journal and independently sums payouts less costs for each account in hundred-thousandths of a dollar. It does not refit option curves or independently validate the upstream result. Older entry records without the eligibility flag cannot be certified. Keep those records unchanged.
