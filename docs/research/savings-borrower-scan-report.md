# Savings-collateral borrower scan

Started: 2026-12-11T11:11:25.437Z. Last checkpoint: 2026-12-11T13:38:10.911Z. Wallet processing: finished.

Top three distinct owners per verified collateral/debt market route, plus the top three aggregate-debt owners where every route in a physical market could be verified. A partial physical-pool check never invalidates a fully verified pair ranking. Wallet addresses are analysed once across all selections.

- Configured Savings stablecoin groups with intrinsic sources: **123**.
- Groups found in lending markets: **90**; fresh 30-day observations verified: **88**. Missing observations remain unknown when calculating wallet income.
- Protocol/network catalogs: **36** (36 complete, 0 partial, 0 failed).
- Distinct physical lending markets: **605**. Verified complete pool rankings: **550**.
- Collateral/debt routes: **747** (634 ranked, 113 failed). No liquidity minimum was imposed.
- Distinct wallet addresses in verified borrower indexes: **2617**. Top-three route selections: **851**. Distinct selected wallets after deduplication and any aggregate-pool additions: **559**.
- Wallets analysed across all supported chains: **559**. Snapshots with incomplete protocol coverage: **527**.
- Protocol position rows analysed: **3061**; verified borrowing positions: **2045**.
- Positions above 14% APR with health factor >1 and positive net value: **327**. Newly added Cookbook positions: **266**. Existing qualifying snapshots are refreshed, rather than duplicated.
- New wallet-history entries: **492**. All analysed wallets have their last-checked time updated; saved prices and alerts are preserved.
- Wallets with at least three verified borrowing positions: **192**; newly added to test cases: **163**.

## Protocols

| Protocol | Physical markets | Complete pool rankings | Verified routes | Failed routes | Selected wallets | Wallets analysed |
|---|---:|---:|---:|---:|---:|---:|
| Compound | 1 | 0 | 0 | 1 | 0 | 0 |
| Aave v4 | 4 | 3 | 11 | 1 | 25 | 25 |
| Fluid | 98 | 98 | 123 | 0 | 135 | 135 |
| Aave v3 | 4 | 0 | 12 | 43 | 10 | 10 |
| Lista DAO | 10 | 8 | 8 | 2 | 0 | 0 |
| Spark | 1 | 0 | 14 | 6 | 15 | 15 |
| Curve LlamaLend | 13 | 13 | 13 | 0 | 23 | 23 |
| Morpho | 359 | 353 | 353 | 6 | 362 | 362 |
| Aave Horizon | 1 | 1 | 6 | 0 | 11 | 11 |
| Euler | 114 | 74 | 94 | 54 | 0 | 0 |

Selected-wallet counts overlap between protocols; the overall wallet total is deduplicated. Shared Spark/Morpho isolated markets use one physical identity.

## Chains

| Chain | Physical markets | Routes | Verified routes |
|---|---:|---:|---:|
| Ethereum | 382 | 491 | 434 |
| Plasma | 26 | 32 | 18 |
| Arbitrum | 72 | 81 | 78 |
| Base | 50 | 55 | 46 |
| Binance Smart Chain | 22 | 24 | 16 |
| Arc | 6 | 6 | 5 |
| Monad | 47 | 58 | 37 |

## Accounting and coverage

The public Morpho API returned HTTP 429 with Retry-After 604800 seconds. Further catalog calls are paused. 516 wallet snapshots use direct current-state checks against known market identities; additional markets, vault deposits and owned/curated vault discovery remain incomplete. No historical balances or prices are substituted.

Wallet APR uses the same Wallet Overview functions and includes verified protocol interest, intrinsic yield and matched Merkl incentives. Unknown rates/prices are not guessed. Cookbook eligibility is strictly APR >14%, health factor >1, positive net value and no bad debt. Borrowing-position counts exclude deposits and repeated asset rows.

Each market uses one native snapshot block for its debt routes; different markets may use different fresh blocks to avoid unavailable archive state. Multi-token pool debt is compared in USD using observed prices at aggregation time. Fluid owner rankings use native vault debt units, with each NFT counted once across smart-debt routes. Token-denominated rankings use exact integers.

Scope is configured supported lending deployments. Sky, Ethena, Uniswap and Pendle have no collateralized borrowing markets in their integrations. Native errors, bounded discovery warnings and failed historical lookups are retained in the JSON evidence. Top-three rankings are never asserted for unverified routes. Global full-coverage flag: **false**.

Evidence: [savings-borrower-scan.json](../../analysis/savings-borrower-scan.json). Runner: [analyse-savings-borrowers.ts](../../scripts/analyse-savings-borrowers.ts). Resume with `npx tsx scripts/analyse-savings-borrowers.ts`; add `--retry-failed` to retry failed rankings.

## Final saved-file audit

Compared with commit `40d57123`: **266 new Cookbook entries**, **61 existing entries refreshed**, and **30 previous entries removed after fresh eligibility checks.** Unread positions are retained as unavailable; they are not deleted as if empty. The Cookbook file contains 352 total retained entries, including previous snapshots.

Wallet history: 492 new addresses; 67 previously saved addresses rechecked; 572 addresses in the file. Test cases: 163 additions; 206 addresses in the file. Existing alerts and manual liquidation prices are unchanged. Address, scope, shared Spark/Morpho market and position duplicates were checked.

| Position protocol | Funded positions found | Positions qualifying in this scan | New Cookbook entries |
|---|---:|---:|---:|
| Aave v3 | 262 | 24 | 20 |
| Aave v4 | 85 | 10 | 8 |
| Morpho | 1083 | 215 | 175 |
| Compound | 59 | 0 | 0 |
| Fluid | 856 | 65 | 52 |
| Euler | 222 | 7 | 5 |
| Spark | 53 | 1 | 1 |
| Sky | 74 | 0 | 0 |
| Ethena | 127 | 0 | 0 |
| Lista DAO | 48 | 5 | 5 |
| Curve LlamaLend | 73 | 0 | 0 |

The full wallet analyses also found 511 Uniswap position rows, 115 directly held Pendle LP positions and 1178 Pendle PT/YT holdings. These are separate from lending-position APR qualification. All position counts are wallet/network/position observations; snapshots were taken at different times during the scan.

Fresh-block retry: 13 routes rechecked; 5 recovered through verified empty native debt totals. Remaining unverified route count: **113**. Fresh 30-day observations for MROX and MRE7YIELD were unavailable; missing yield is never filled with a guessed rate.

Validation: all 979 tests and the production build passed. [Machine-readable audit](../../analysis/savings-borrower-scan-audit.json) records the baseline commit, criteria and report hash.
