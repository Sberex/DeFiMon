# Pendle PT borrower scan

Run `npm run analyse:pendle-borrowers` to analyse supported lending markets whose collateral is an unexpired Pendle PT from `analysis/pendle-assets.json`. The initial registry selection is recorded in the scan report. Newly discovered registry identities can be appended as an explicit registry extension and their affected catalogs rechecked.

The scan uses every configured lending protocol/network reader, including Aave Horizon. Protocol integrations without collateralized borrowing markets (Sky, Ethena, Uniswap and Pendle) are outside borrower ranking. No liquidity minimum applies.

## Eligibility and ranking

- Match collateral by exact chain/address, never by a PT-like ticker.
- Confirm the PT's own `expiry()` agrees with the registry and is later than both the native snapshot timestamp and analysis time.
- Count a physical market once. Shared Spark/Morpho markets use one identity.
- Reconcile current native debt totals before accepting an account index as complete. Historical account addresses are hints only; their previous balances, prices and APRs are never reused.
- Select the top three distinct owners per fully verified physical market, aggregating distinct debt claims once. Multi-debt pools use verified USD prices; same-token markets use exact integer debt amounts.
- Withhold the top three when the route inventory, debt reconciliation or price conversion is incomplete. Failed rankings are reported separately.

The Morpho and Lista Borrow event definition includes the indexed receiver address. Omitting it changes the event signature and prevents the native borrower history from being discovered.

## Wallet analysis and persistence

Each selected owner is checked once across all supported networks with the Wallet Overview loaders, current prices, live PT implied APY, protocol interest and verified Merkl incentives. A scan-specific network budget and a bounded reward/campaign lookup keep unavailable services from blocking all wallet results. Incomplete networks, protocols, rates, reward checks and valuations are retained as unknown; unverified incentives are excluded.

All qualifying Wallet Overview positions are considered, including positions outside the original PT market. Cookbook requires APR strictly above 14%, health factor above 1, positive net value and no configured bad-debt condition. Existing position identities are refreshed rather than duplicated. Wallet history preserves existing manual liquidation prices and alert settings. Test cases use the configured minimum of three verified borrowing positions, rather than counting token rows or deposit-only holdings.

The batch checkpoints discovery, maturity checks, rankings, selections, wallet summaries and persistence counts. Temporary full wallet snapshots live in `/tmp/defimon-pendle-pt-borrowers`; the repository stores the compact report and normal Cookbook/history/test-case records. A process lock prevents concurrent writers for the same scan. Snapshots captured during this run can be resumed; older saved balances are never substituted for a new analysis.

## Reports and coverage

- [Cross-file audit](../analysis/pendle-pt-borrower-scan-audit.json), reproduced with `npx tsx scripts/audit-pendle-pt-borrowers.ts`
- [Human-readable report](../analysis/pendle-pt-borrower-scan-report.md)
- [Market rankings, wallet results and counters](../analysis/pendle-pt-borrower-scan.json)
- [Native market identity inventory](../analysis/pendle-pt-morpho-registry.json)
- [Wallet lookup identity inventory](../analysis/pendle-pt-wallet-morpho-registry.json)

An active Morpho API Retry-After window is honoured. Native CreateMarket logs can provide a full catalog; where RPC history fails, previously verified market identities are checked against current on-chain params and the catalog stays partial. Native debt-share reconciliation can still establish a complete borrower ranking for an individually discovered market. Morpho vault and additional-market wallet discovery remain incomplete during the API outage. The report never equates a zero-result or failed lookup with proof of no holdings.

## Resume and diagnostics

```sh
npm run analyse:pendle-borrowers -- --catalog-only
npm run analyse:pendle-borrowers -- --rank-only
npm run analyse:pendle-borrowers -- --retry-failed
npm run analyse:pendle-borrowers -- --retry-failed --retry-protocol=Morpho
SAVINGS_PREFETCH_WORKERS=3 npx tsx scripts/cache-savings-borrower-wallets.ts --pendle-pt
npm run analyse:pendle-borrowers -- --cached-only
```

`--known-morpho` skips retrying unavailable catalog log providers and explicitly limits Morpho discovery to the recorded identity inventory. `--hints-only` attempts debt reconciliation using available account identities and withholds a ranking on failure, instead of repeating unavailable historical log scans. Neither flag relaxes the completeness requirement for a reported top three. `PT_WALLET_NETWORK_BUDGET_MS` controls the batch's per-network lookup budget (default 180,000 ms); incomplete results can be retried with a working provider and a larger budget.
