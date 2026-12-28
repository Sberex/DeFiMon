---
name: options-operations
description: Deploy, inspect or recover the unlisted DeFiMon BTC and ETH paper worker, API and private Google Drive ledger. Use for stale or missing results, failed confirmations, bandwidth and failover.
---

# Operate the Options experiment

Read [the runbook](../../options/README.md) and [the specification](../../options/options-paper-trading.md). Identify the run ID and whether the request concerns the page, public API or single worker. Keep account identifiers, file IDs and secrets private.

The writer normally runs on GitHub Actions (`options-forward.yml`), started with the alerts workflow every five minutes. A stale page outside 03:55–04:55 UTC usually means missing runs: check the alerts workflow, cron-job.org, its token and the variable `OPTIONS_WORKER_ENABLED` first. Never start a second writer to repair a stale page.

There are two separate runs. The steps below are for the first method (`range-v1`, API `/api/options/v1`). The improved method (`improved-v2`, API `/api/options/v2`, `options-improved.yml`, Drive folder *DeFiMon Options v2*) checks every 15 minutes on all days and finds its files by name. Its page is stale after 40 minutes. Few or no bets are a normal result. See [its guide](../../options/README.md#second-paper-run-improved-method). Never edit `strategy-v1.json` or `strategy-v2.json` for a started run.

1. Check `/options/` under the configured base path. Verify the robots directive, absence of wallet requests and disabled publication behavior. Run `npm run test:options` and `npm run test:browser -- e2e/options.spec.ts` after a build.
2. Query the overview on both origins. Compare the same run and revision. A 404 can indicate disabled publication. If stale, check the writer heartbeat, age of the most recent verified view and next expected slot in UTC. A healthy API can serve an old snapshot.
3. Use `npm run options:check` to count verified markets, quotes and in-span intervals. Treat missing curves separately from insufficient edge, depth, minimum lot or cash. Preserve timestamps, rules and both snapshots. Never relax thresholds to force a fill.
4. Follow the [replay skill](../options-replay/SKILL.md) to verify saved decisions. Before any repair, stop competing writers. Check the pinned head, revision, strategy digest and ledger links. Reconcile available cash, reserved amount, open cost and settlement IDs for each size. Use an approved private recovery copy for restoration. Never initialize over an existing run, write into wallet history or commit private exports.
5. Compare `node docs/options/render-traffic.mjs 100` with seven days of measured Render egress. Break down public responses, provider requests, heartbeat writes and compressed Drive parts. Preserve time-sensitive confirmations. Report what was measured and what remains an estimate.

Record the incident, affected period, checks passed and remaining uncertainty. Obtain explicit approval before purchasing infrastructure, overwriting a head or changing the published experiment.
