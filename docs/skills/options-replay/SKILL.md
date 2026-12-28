---
name: options-replay
description: Verify saved DeFiMon Options paper decisions and cash from a pinned private Drive run. Use before publication or after a restart or suspected discrepancy.
---

# Audit a paper run

Read the [operating guide](../../options/README.md) and the [execution rules](../../options/options-paper-trading.md). Work in a private shell. Keep raw evidence, Drive identifiers and credentials out of reports and Git.

1. Run `npm run test:options` offline. The synthetic win should close the $1,000 account at $1,007.54207. The altered-profit fixture must fail verification.
2. With the intended run and head configured, run `npm run options:replay -- 12`. The default checks twelve revisions. A check can span a UTC day boundary. Increase the count gradually if the sample covers only previews. A larger audit reads more Drive files.
3. Record the pinned revision, number of verified revisions and counts of entry, confirmation and settlement batches. Zero confirmations means this sample gives no evidence about actual fills. A skipped entry can be correct. A settlement batch can contain marks alone.
4. On mismatch, report the revision privately, keep new entries paused and compare the preceding ledger with that batch's saved evidence. An older entry lacking recorded eligibility cannot be verified. Never infer missing data, edit a checkpoint or reprice a past order using current quotes.
5. Before publication, separately verify feed coverage, the seven-day observation period, public redaction and matching API revisions. Follow the [performance guide](../options-performance/SKILL.md) for statistical conclusions.
