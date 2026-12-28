---
name: options-performance
description: Review DeFiMon Options forecast skill, simulated execution and the 30–50% portfolio APR research target using the four isolated paper balances.
---

# Review paper performance

Use [sections 13 and 16–18](../../options/options-paper-trading.md) and [the frozen config](../../options/strategy-v1.json). Keep the original $1,000 account as the primary result.

For the improved method use [its document](../../options/improved-method.md) and `/api/options/v2/performance`. It has one $1,000 account. Look first at `forecast.advantage` (share of the gap to the market that is real, shown after 12 weeks), then at accuracy, and only then at profit. Report each value with its range. If a range includes zero, say that the result can be luck. Never add the two runs together. The history tests don't support 30–50% a year for either method.

1. Record the exact run, account, revision, first day and last complete UTC day. Check delays, open costs, missing marks, excluded events and coverage. Keep the historical replay and forward ledger separate.
2. Reconcile each payout once against the official outcome. Sum all-in settled entry costs and net settled profit. Divide profit by cost to obtain trading ROI. Divide by initial capital and multiply by 365 over all elapsed days for simple portfolio APR. Check that trading ROI times annual turnover matches APR.
3. Report utilization, drawdown, unresolved exposure, counts by asset, blocked orders and capacity. Compare $100, $1,000, $10,000 and $100,000 only on matched dates. The five-share minimum-lot test carries higher relative risk. Never combine the four profits.
4. Compare event-weighted Brier losses on the same priced bins. Inspect calibration, coverage, the paired four-week block interval, a one-cent extra cost per share and exclusion of the strongest week. Call out small samples. Never infer executable advantage from last trades.
5. Run `npm run test:options`. Verify the forward sample gates, 365 complete days, independent coverage review and lower 95% bound before describing evidence for the 30% floor. Report the measured APR, uncertainty and the goal separately.

A research result never authorizes a transfer, exchange connection or live trade.
