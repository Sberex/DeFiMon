# Institutional interface implementation

Implements the [attached specification](institutional-ui-specification.md), using the existing React, TypeScript and Vite stack. The default dashboard is an institutional light workspace. No backend, protocol reader, config schema, accounting formula or dependency changed. The standalone Morpho transaction route remains separately scoped. The implementation was reviewed locally before publishing; current release status is tracked by the GitHub Pages workflow.

## Presentation and behavior

- Persistent wallet toolbar, grouped Portfolio / Research / Monitoring navigation, accessible mobile drawer and skip link. All eight panel IDs, lazy sections and original data orchestration remain intact.
- Six wallet-wide metrics: checked Net value, monthly net income, portfolio APR, native liquidation risk, supplied assets and borrowed assets. Signed values, known subtotal warnings, Bad debt exclusions and independent reward/LP coverage remain visible.
- Assets/debt and earned/paid/net-income comparisons, plus signed network USD bars using the original `networkNetValues()` arithmetic. No allocation percentages or invented history.
- Default positions table (loans, deposits and liquidity pools): exact raw numeric sorting, nulls last both ways, stable row identities, network/protocol/risk facets, borrowing/deposit/liquidity pool filter, address/asset search, optional columns, 50-row pagination and original expandable position details. Filters do not change wallet totals. Protocol view is retained and renders instead of the table detail tree.
- Optional columns, layout and sort preferences use `defimon.ui.institutional.v1`. Stored data is validated; no wallet address, balance, history or credential is added to browser storage. Expansion is cleared when the wallet changes or the row leaves the current filtered page.
- Existing Uniswap, Pendle, wallet token and Merkl sections remain below lending, in their original accounting order. Zero-deposit managed vaults and their Deposit/Withdraw links remain under Coverage & markets. Failed readers, network blocks/times and token/LP/reward warnings remain accessible in Data details.
- Existing custom-token validation, lookup cancellation, snapshot refresh, manual liquidation assumptions, alerts and transaction safeguards remain in place. Source diagnostics render on disclosure, avoiding a second detail tree. Example mode remains explicitly fictional and never refreshes a fictional address.

## Adaptation to the current repository

The specification's file tree is illustrative. `AppShell` owns the small grouped sidebar/drawer; the existing form remains in `main.tsx` as its toolbar slot to preserve search orchestration. `KpiCard` and `PortfolioSummary` share a module. Row adaptation/sort/filter helpers are pure and covered by tests. The existing `PositionView`, `MorphoVaultView` and `ProtocolOverview` are reused through render callbacks; no liquidation/rate engine was copied.

Historical snapshots and chart libraries remain out of scope. All specialized sources, full/raw/Bad debt-filtered portfolio paths and existing lazy sections are preserved. Native Fluid/Curve boundaries are not shown as ordinary health factors. Unknown rates are not rendered as zero.

## Validation

- Baseline: 1,010 unit tests passed before changes.
- After changes: 1,016 unit tests across 133 files passed, including six new adapter tests covering unknown values, negative equity, stable numeric sort, exact contract/network search, AND/OR facets, native health semantics and immutability.
- Production build includes configuration validation and TypeScript checking. Existing JSON import-attribute and large token-catalog bundle warnings remain; the baseline build emits them too.
- Browser validation: 148 browser tests passed across dashboard, default Institutional view and standalone Morpho wallet/transaction flows. The browser regression suite preserves accounting assertions while migrating the old navigation groups, summary-card order and hidden diagnostics to their new semantic locations. Original protocol-detail tests explicitly select Protocol view. Additional default-view tests cover table accounting, sort/filter/columns/expansion, refresh preferences, wallet switching, unavailable amounts, negative exposure, zero-owned-vault actions, malformed storage, mobile drawer keyboard focus and all required viewport widths.
- Screenshot review at 1440×900 and 375×812, with overflow checks at 320, 375, 768, 1024, 1440 and 1920px. Expanded details remain inside the table's own scroll region.
- Semantic palette contrast ratios: text/white 15.94:1; muted text/white 6.06:1; muted text/background 5.59:1; white/primary action 6.16:1; navy muted/navy 10.37:1; positive/positive soft 4.83:1; negative/negative soft 5.32:1; warning/warning soft 5.46:1. Form and secondary-action boundaries use a separate control-border token, 3.25:1 on white. Risk labels accompany color; reduced motion and visible focus are supported. These measurements cover new semantic tokens, not a claim of a full independent accessibility audit of every legacy detail.

## Live staging smoke check

Wallet: `0xB47c72BE8a2968Dec42D3b9d8c6f464224605bFD`.

Read-only Wallet overview readers ran directly in staging from 2026-12-12 13:59:23 to 14:00:26 Europe/Kyiv (11:59:23–12:00:26 UTC). No Cookbook, wallet-history or test-case stores were invoked. The frontend was then verified against those exact real snapshots, with example mode off. Temporary source snapshots stayed outside the repository.

All eight network connections returned pinned blocks: Ethereum 26614008; Plasma 40101084; Arbitrum 532661860; Base 69431943; Binance Smart Chain 138910251; Arc 35970791; Monad 130147873; Avalanche 102923029. Of 42 protocol readers, 39 completed; Fluid on Ethereum and Plasma were partial, and Morpho on Avalanche was unavailable; unreadable holdings remain explicitly unknown. The frontend displayed 15 active positions and partial coverage, with checked Net value **$4,698,371.81** and estimated monthly net income **$26,753.24**, matching the same source snapshot and existing calculations. Merkl balances were readable. These values are a time-bound partial smoke check, not a full-wallet valuation or present-day quote.

No document overflow occurred for the live snapshot at 375px. A separate native Ethereum wallet-token smoke check returned block 26613994, 13 configured token holdings and zero unpriced amounts; this is a token-reader check, not an additional full portfolio valuation.

## Footprint and screenshots

Baseline production main JavaScript: 432,098 bytes / 131,133 bytes gzip. Institutional main JavaScript: approximately 451 KB / 137 KB gzip (about +6 KB gzip). No packages were added; the large shared token configuration chunk is unchanged. Detailed source/safety components remain lazy and are not duplicated between views.

Screenshots use clearly labeled example data:

| View | Before | After |
|---|---|---|
| Desktop | [1440×900](screenshots/institutional-before-1440.png) | [1440×900](screenshots/institutional-after-1440.png) |
| Mobile | [375×812](screenshots/institutional-before-375.png) | [375×812](screenshots/institutional-after-375.png) |

[Consolidated table and expanded native detail](screenshots/institutional-positions-1440.png).

Publishing uses the existing GitHub Pages workflow after explicit release authorization. No new services, polling, analytics, signing flows or public snapshot persistence were introduced.
