# DeFiMon — Institutional View
## Frontend implementation specification

**Version:** 1.0 · 12 December 2026  
**Target:** https://app.sberex.com/ · https://github.com/Sberex/DeFiMon  
**Status:** Proposed implementation requirements; no production changes made.  
**Test wallet:** `0xB47c72BE8a2968Dec42D3b9d8c6f464224605bFD`

## 1. Objective and scope

Replace the current marketing-style, olive/lime dashboard with a clean, full-width institutional finance workspace. The default experience must prioritize current equity, estimated profitability, debt exposure, liquidation risk and data quality. It should support daily use by experienced DeFi investors without sacrificing access to detailed asset and protocol data.

**MUST:** implement the Institutional light theme as the default; preserve all existing application capabilities and financial semantics; keep the portfolio lookup read-only; use real existing data or explicitly labeled example data; retain every material warning and source detail.

**SHOULD:** retain the current typography dependencies (DM Sans Variable and Manrope Variable) to avoid extra bundle/font costs; use reusable design tokens and accessible SVG icons; use CSS and small SVG visualizations rather than introducing a chart library for simple charts.

**Out of scope for v1:** dark theme, theme switcher, historical portfolio charts or P&L storage, multi-wallet aggregation, new protocols, new RPC/API calls, new alert types, wallet signing in the overview, changing financial formulas, new backend infrastructure, new leveraged-strategy route, and automatic recommendations based on assumed migration fees. The existing standalone Morpho deposit/withdraw page remains available and retains its own transaction checks.

The proposed layout, spacing, palette and table defaults are design decisions. Real wallet values are not included in this specification: the wallet is listed in the repository's test cases, but its live portfolio was not successfully retrieved during the design review.

## 2. Existing code and architectural constraints

Baseline inspected on 12 December 2026. Re-check the current branch before coding; the repository is actively developed. Use existing types and helpers as the source of truth rather than copying financial logic into components.

| Existing file | Relevant responsibility | Required change |
|---|---|---|
| `src/main.tsx` | App state, search, navigation, portfolio aggregates, protocol/detail components | Extract presentation components; retain orchestration, data flow and lazy loading |
| `src/style.css` | Current global layout, palette, protocol and table styling | Replace hard-coded visual values with scoped design tokens; audit selector specificity and breakpoints |
| `src/types.ts` | Portfolio, Position, ProtocolResult, asset/risk types | Reuse; add frontend-only display types separately |
| `src/NetworksBreakdown.tsx` | `networkNetValues()` and existing network totals | Restyle and add signed visual breakdown; preserve existing arithmetic |
| `src/monthly-interest.ts` | `availableMonthlyInterest`, `positionMonthlyInterest`, `annualizedNplApr`, supply/borrow rates | No semantic changes |
| `src/overview-order.ts` | `orderOverviewMarkets`, active and zero-supply grouping | Reuse for grouping and unknown-market handling |
| `src/risk-assessment.ts`, `src/liquidation.ts` | Bad debt rules and protocol liquidation models | No semantic changes |
| `src/merkl-rates.ts`, `src/merkl-totals.ts` | Matched incentives and checked reward balances | Preserve deduplication and unknown-data behavior |
| `src/Uniswap.tsx`, `src/Pendle.tsx`, `src/MerklRewards.tsx` | Specialized holdings, fee APR, PT/YT, reward details | Adapt styling and disclosure; retain all fields and async requests |
| `src/Alerts.tsx`, `src/NetPosition.tsx`, `src/Cookbook.tsx`, `src/MarketDiscovery.tsx`, `src/SavingsStablecoins.tsx` | Existing dashboard sections | Shared shell and consistent UI primitives; maintain functions and filters |
| `src/MorphoVaultPage.tsx`, `src/MorphoVaultLink.tsx` | Standalone transaction page and links | Preserve routes, preview, connection and signing safeguards |
| `e2e/dashboard.spec.ts` | Browser regression tests | Extend and migrate brittle layout selectors without weakening assertions |
| `package.json` | React 19, TypeScript, Vite, Vitest, Playwright, Node 24 | Keep current stack |

Existing `App()` derives `fullData` from `applyMerklApr(rawData, rewards)`, then derives `data` with `overviewProtocols(fullData.protocols)` (excluding Bad debt). Overview and recommendations use the appropriate existing portfolio paths; risk and alert views retain their original sources. Do not accidentally pass filtered data where the full or raw snapshot is required.

## 3. Visual design tokens

Create `src/styles/tokens.css` and import it before component styles. All new components consume semantic custom properties. Keep `font-synthesis: none` and use existing variable fonts. Values below are the proposed initial defaults, not user-configurable settings.

```css
:root {
  color-scheme: light;
  --dm-bg: #F3F6FA;
  --dm-surface: #FFFFFF;
  --dm-surface-alt: #F8FAFC;
  --dm-surface-hover: #EEF3FC;
  --dm-border: #DCE3ED;
  --dm-text: #142239;
  --dm-muted: #52647B;
  --dm-navy: #142D58;
  --dm-navy-text: #FFFFFF;
  --dm-navy-muted: #D5E2F5;
  --dm-primary: #2457D6;
  --dm-primary-hover: #1946B8;
  --dm-primary-soft: #EAF0FF;
  --dm-positive: #087952;
  --dm-positive-soft: #E7F5EE;
  --dm-negative: #B52F43;
  --dm-negative-soft: #FCECEF;
  --dm-warning: #94530A;
  --dm-warning-soft: #FFF3DD;
  --dm-unknown: #52647B;
  --dm-unknown-soft: #EDF1F6;
  --dm-focus: #2457D6;
  --dm-radius-sm: 6px;
  --dm-radius-md: 8px;
  --dm-radius-lg: 12px;
  --dm-space-1: 4px;
  --dm-space-2: 8px;
  --dm-space-3: 12px;
  --dm-space-4: 16px;
  --dm-space-5: 20px;
  --dm-space-6: 24px;
  --dm-space-8: 32px;
  --dm-sidebar-width: 232px;
  --dm-topbar-height: 68px;
  --dm-shadow: 0 2px 8px rgba(20,45,88,.045);
  --dm-font: 'DM Sans Variable', system-ui, sans-serif;
  --dm-heading-font: 'Manrope Variable', var(--dm-font);
  --dm-mono: ui-monospace, SFMono-Regular, Consolas, monospace;
}
```

- Body: 14px/1.5, weight 400–500; page title: 28px/1.25, 700; section title: 18px/1.35, 650; labels: 12–13px/1.4, 500–600.
- Primary net equity: 36–40px desktop, 30–34px mobile; secondary KPI values: 26–30px; tables: 13–14px; supporting detail: 12px minimum except truly auxiliary metadata.
- Financial values use `font-variant-numeric: tabular-nums lining-nums`, right alignment in numeric columns, 600 weight for emphasis; full wallet/contract addresses use monospace.
- Cards: white surface, 1px border, 12px radius, padding 20px (16px compact), restrained shadow. Avoid gradients, glassmorphism, decorative glows and excessive badges.
- Primary actions blue with white text. Secondary actions white, outlined. Reserve green/red for economically meaningful positive/negative values and risk statuses; debt principal is not inherently a loss.
- Risk state always includes a text label; never rely solely on color. Verify contrast (WCAG 2.2 AA target: 4.5:1 normal text, 3:1 large text/UI boundaries). Focus outline 2–3px and offset 2px. Respect `prefers-reduced-motion`.
- Network chart colors: Ethereum `#587CE4`, Plasma `#2196A8`, Arbitrum `#58A7DB`, Base `#2457D6`, BNB Chain `#B88B29`, Arc `#68768A`, Monad `#9064D4`, Avalanche `#D76370`, HyperEVM `#3F8F7C`, Robinhood Chain `#7F9A1F`, Polygon `#B0529F`, Optimism `#C9663D`. Colors identify networks only; use labels in charts and tables. Use locally hosted, verified brand assets where available; otherwise neutral text/monogram fallback. Do not add third-party icon requests per row.

## 4. Application shell and navigation

### 4.1 Desktop layout (≥ 1200px)

```text
┌──────────────────┬───────────────────────────────────────────────────────────────┐
│ DeFiMon          │ Wallet [0xB47c…5bFD / input] [Check wallet] [Refresh] [Status]  │
│                  ├───────────────────────────────────────────────────────────────┤
│ PORTFOLIO        │ Wallet overview                              [View details]    │
│ ▸ Wallet overview│ [Net value     ] [Monthly net income] [Portfolio APR] [Risk]  │
│   Net position   │ [Total supplied] [Total borrowed]                            │
│   Risk assessment│ [Assets & debt / monthly income] [Network net exposure]       │
│                  │ [Priority risk items / coverage warnings]                    │
│ RESEARCH         │ Positions [tabs] [Network] [Protocol] [Risk] [Search] [Columns]│
│   Recommendations│ Protocol / Market  Network  Supply  Debt  Net  APR  NPL  Risk│
│   Market discovery│ ▸ Position ...                                               │
│   Cookbook       │ ▸ Position ...                                               │
│   Savings stablec.│ ▸ Expand existing position details                           │
│                  │ Other holdings: Uniswap | Pendle | Wallet tokens | Merkl      │
│ MONITORING       │ Checked empty markets and source diagnostics                  │
│   Alerts         │                                                               │
└──────────────────┴───────────────────────────────────────────────────────────────┘
```

- Sidebar width 232px; sticky/fixed within the app shell, scroll independently if necessary. Main workspace `min-width: 0`, no existing 1224px cap; content padding 24–32px. Topbar 68px, sticky without obscuring focused content. Preserve document scrolling and keyboard navigation.
- Logo: existing `DeFiMon` wordmark and `dm` monogram, re-colored navy/white/blue. Keep Early Build label unobtrusive. No new product name or external logo dependency.
- Sidebar group labels: Portfolio (Wallet overview, Net position, Risk assessment); Research (Recommendations, Market discovery, Cookbook, Savings stablecoins, Pegged assets); Monitoring (Alerts). Data quality is a contextual disclosure accessible from the header, not an unimplemented new page.
- Preserve the existing `activeSection` union and panel IDs: `wallet-overview-panel`, `net-position-panel`, `risk-assessment-panel`, `recommendations-panel`, `market-discovery-panel`, `cookbook-panel`, `savings-stablecoins-panel`, `pegged-assets-panel`, `alerts-panel`. Keep `aria-controls`, active state, and lazy component loading. Do not create dead nav items. `Leveraged Strategies` is deferred unless an existing route can be verified and connected.
- Selected section: pale blue background, dark blue text, 3px left accent, 600 font weight; inactive text is slate. Provide a skip-to-content link. No oversized promotional heading after wallet/example lookup.
- Topbar stays available across all sections. Include editable wallet input (label, full address on focus, copy button when a wallet is loaded), existing Check wallet action, refresh action for a loaded live wallet, coverage status, and last completed snapshot time. Avoid showing another wallet's data under a newly typed address; clearly distinguish input from loaded address.
- First-visit state: compact welcome panel, address entry, example button, supported networks and existing public-data disclosure. The read-only and public Cookbook/test-case disclosure must be visible before a real lookup, not buried in a tooltip. Preserve custom token addition, validation, limits and refresh behavior; move its form into a clearly labeled expandable Advanced section.
- Example mode: permanent visible label “Illustrative example — fictional balances and rates”; no implication of real lookup. Refresh does not fetch fictional addresses. Keep existing example action and behavior.

### 4.2 Responsive behavior

| Viewport | Layout |
|---|---|
| ≥ 1440px | Full sidebar, 4 primary KPI cards, 2 secondary cards, two analytical columns, wide table |
| 1200–1439px | Full sidebar, KPI grid 4 columns when space permits (minimum 180px/card); analytics in two columns if room |
| 768–1199px | Collapsible icon/sidebar or menu drawer, KPI 2 columns, analytics 1–2 columns as available, table horizontally scrollable |
| < 768px | Drawer navigation, compact wrapping search/header, KPI grid 2 columns above 400px and 1 column below, stacked analytical cards, table within its own scroll region or equivalent compact list |

At 320, 375, 768, 1024, 1440 and 1920px, no page-level horizontal overflow. Table overflow must be confined to its labeled scroll wrapper. Do not hide a risk warning or financial metric just to fit smaller screens. Drawer must return focus to trigger on close and support Escape. Interactive controls have a minimum 24×24 CSS-pixel target, preferably 40–44px.

## 5. Wallet overview — cards and data mapping

### 5.1 Primary KPI cards (exact order)

| KPI | Existing source | Display |
|---|---|---|
| Net portfolio value | `netPortfolioValue` | Navy card, white value, “Checked assets”; negative value remains signed |
| Monthly net income (NPL) | `totalInterest?.nplUsd` | Estimated value, signed; earned and paid as secondary figures; partial status inline |
| Portfolio APR | `annualizedNplApr(totalInterest?.nplUsd ?? null, netPortfolioValue)` | Percent, estimated marker, partial status inline; signed-ratio explanation when equity is negative |
| Liquidation risk | Native `Position.risk` and coverage; excluded Bad debt count from `fullData` | Highest known risk, counts of critical/high/unknown positions; separate missing-reader indicator |

Secondary cards: Total supplied (`supplied`, with existing known-value guard) and Total borrowed (`borrowed`, same guard). Do not relabel supplied as total assets. Optionally show “Gross checked assets” only as the sum of the same priced components already included in net value; not an independent balance claim.

Financial invariants:

```text
Net value = priced supplied − priced borrowed
          + checked wallet tokens + checked Uniswap capital and fees
          + checked Merkl unclaimed and pending rewards
Monthly NPL = existing verified estimated monthly income − borrowing costs
Portfolio APR = existing annualizedNplApr(monthly NPL, net value)
```

Use the existing `hasKnownTotals`, `missingValuations`, `missingWalletValues`, `liquidity`, `rewardBalances`, `partialApr` and `totalInterest.issues` handling. A position with either unpriced supplied or unpriced debt is excluded from USD totals as a whole. Preserve partial subtotal labels and original signed ratio / zero-denominator behavior. Do not add Pendle holdings or rewards twice (wallet totals already incorporate eligible holdings), duplicate receipt tokens, or count claimed Merkl rewards again. Do not incorporate historical Uniswap Fee APR into forward-looking NPL. Use exact current formatting functions as a compatibility baseline; show full USD amounts (two decimals) in tables or accessible details. Compact `$1.25M` optionally on cards only when an exact amount is available immediately via visible detail or accessible label.

### 5.2 Analytical cards

**Assets & debt:** compare checked gross assets, checked debt and signed net equity with labeled horizontal bars or a simple waterfall; if values missing, display available components and an explicit partial label. Do not use net/supply percentages as leverage. If gross assets/equity is shown, calculate only from the same complete checked denominator and label the definition; equity ≤ 0 → unavailable for this optional ratio.

**Network net exposure:** reuse `networkNetValues(data, rewards)`. Show chain, signed USD value and magnitude in a compact list or signed horizontal bar chart. If all chain net values are nonnegative, sum > 0, and relevant coverage is complete, an optional stacked allocation bar uses `chainNet / totalNet`. If any chain is negative or coverage incomplete, use signed USD bars/known subtotals instead; no misleading pie chart, no silently normalizing absolute amounts to net equity. Keep zero/unknown network coverage accessible separately; zero rows currently omitted by the helper are not proof of coverage. Reconciliation must match the existing portfolio total within formatting tolerance.

**Income breakdown:** initial release displays existing earned, paid and NPL values. Optional intrinsic yield / lending interest / incentive segments only if extracted from existing verified component accounting and reconciled to the existing NPL; never infer the split from total APR. Unknown breakdown must not fabricate values. No time series unless historical data is implemented separately.

**Risk watch:** show most severe known items first, including Bad debt summary with link to Risk assessment, liquidatable/high/watch positions, unknown-risk count and reader coverage gaps. Use existing `Risk` values (`no-debt`, `lower`, `watch`, `high`, `liquidatable`, `unknown`). Show native numeric health factors only where meaningful; Fluid oracle-ratio and Curve LLAMMA risk use native labels/details. Do not apply new universal numeric thresholds, reinterpret protocol liquidation models or claim that high health factor guarantees safety. For debt-bearing unknown risk, never show “All safe”.

## 6. Consolidated positions workspace

### 6.1 Default table

Replace the default long protocol-card sequence with a compact, sortable table of active checked lending, borrowing, deposit and liquidity pool positions, grouped only when useful. Keep an optional Protocol view toggle to render the existing `ProtocolOverview` as a transitional fallback. Do not mount both copies of expensive detail components simultaneously.

| Default column | Source / presentation |
|---|---|
| Expand | Accessible button, `aria-expanded`, one detail row per position |
| Protocol / market | `ProtocolResult.name`, `Position.label`; retain link and position context |
| Network | `protocol.chain` or existing network fallback from `portfolioNetwork` |
| Supplied | `Position.suppliedUsd`, nullable |
| Borrowed | `Position.debtUsd`, nullable |
| Net value | Supplied − borrowed, only if both finite/known |
| Position APR | Existing position NPL and `annualizedNplApr` semantics; percentage, not supply APR |
| Monthly NPL | Existing `positionMonthlyInterest` output, same treatment of partial/unavailable as detail |
| Risk / HF | Existing risk label plus meaningful native HF, or native liquidation boundary/unknown |

Optional columns selectable via a column menu: collateral asset(s), debt asset(s), supply APR, borrow APR, intrinsic APR, rewards APR, collateral value, native liquidation threshold/boundary. For multi-asset positions, show per-asset rates or an explicit “Multiple assets — expand” rather than averaging arbitrarily. A single weighted rate is allowed only if already defined by the existing calculation model. Keep `positionLinks`, safety score links, on-chain addresses, asset amounts, price source, manual liquidation price controls, native risk details and Morpho vault links in expanded detail.

Use `orderOverviewMarkets(data.protocols)` for presentation grouping. Retain unreadable readers, failed/partial discovery and checked empty markets in Coverage & markets sections. Zero-balance owned/curated vaults must remain discoverable, including their transaction links. Do not treat unreadable positions as zero or hide them due to missing APR. Use stable keys from protocol ID + chain + position ID; never use symbol or array index as identity. Use exact network/token contract identities for filters and asset metadata.

### 6.2 Filtering, sorting, grouping and accessibility

- Default sort: net value descending, nulls last; secondary stable key. All numerical sortable columns compare raw numbers, not display strings. Nulls last in ascending and descending. Preserve sort through refresh; reset stale expanded position keys when changing wallet.
- Filters: network, protocol, risk, position type (borrowing / deposit / liquidity pool), text search (protocol, market, asset symbol, address). Filters compose with AND; multi-select within one facet uses OR. Provide reset and count “Showing X of Y positions”.
- Filters affect table rows only. Top-level wallet totals, risk watch and coverage remain wallet-wide and must be labeled as such; do not recalculate portfolio equity based on current table filtering.
- No results: explicit “No positions match these filters” plus clear filters action; distinguish from verified no holdings and incomplete discovery.
- Table is semantic `<table>` with `<caption>`, `<th scope="col">`, button-based sortable headers and `aria-sort` on active sorted header only. Detail is a following row spanning visible columns. Use stable accessible labels, focusable buttons and text/tooltips accessible on keyboard and touch. Keep first identity column sticky where practical on wide desktop tables.
- Optional columns and table/protocol preference may be stored locally using a versioned key such as `defimon.ui.institutional.v1`. Validate stored values and fallback on malformed/unavailable storage. Do not persist wallet addresses, balances, or API credentials as a new feature.
- Start with regular DOM table and pagination (e.g. 50 rows) if necessary; avoid virtualization until measured need and accessibility validation. Preserve expanded row or close explicitly when it leaves current filtered page.

### 6.3 Other holdings

Below lending table, maintain specialized sections (existing components) in this order: Uniswap liquidity, Pendle positions, wallet interest-bearing tokens and other wallet tokens, Merkl rewards. Compact collapsed summary headers are allowed; financial status/warnings must be visible even when collapsed. Use separate tabs only if their inactive-panel loading behavior does not change existing data semantics.

Uniswap: preserve v2/v3/v4 pool details, NFT identity, underlying amounts, unclaimed fees, 30-day result against holding, shorter actual exposure windows, asynchronous calculation status, calculation details/retry. Do not apply lending HF to LP holdings. Pendle: preserve PT/YT/LP identity, maturity, yield methodology and checked/unknown pricing. Merkl: preserve pending vs unclaimed, matched rate incentives, and reward discovery warnings. Savings tokens: retain intrinsic rate source and observation period.

## 7. Data quality, loading and error states

Compact header status: “Checked”, “Partial coverage”, “Checking”, or “Unavailable”; always scoped to the real sources (e.g. `x/y protocol readers completed`) and show wallet/Uniswap/Pendle/Merkl failures independently. Avoid presenting reader completion as proof of full wallet coverage. An always-visible warning near affected KPI is required when known subtotal/partial results are displayed. Clicking “Data details” opens an accessible inline disclosure or dialog with existing complete diagnostics, including network blocks and timestamps, reader coverage/status, missing USD values, rate issues, source error messages, Merkl state and receipt-deduplication context as applicable. Include current existing unsupported-protocol disclosures. Bad debt exclusion warning and link stay prominent.

| State | Expected behavior |
|---|---|
| First visit | Compact introduction; no financial values or invented chart |
| Loading new wallet | Skeleton placeholders with text status; old wallet data not attributed to new wallet |
| Refresh same wallet | If old snapshot retained by current behavior, show its timestamp and “Refreshing”; no mixed snapshots |
| Complete supported checks | Show checked scope and snapshot time; no claim of exhaustive wallet coverage |
| Partial result | Known subtotal and “Partial” adjacent to value, diagnostics accessible |
| Unknown value | “Unavailable” or dash with explicit accessible explanation; no zero substitution |
| Verified zero | Display `$0.00` / `0.00%` where existing semantics allow |
| Error | Preserve existing error text and retry; never auto-switch to demo |
| Historical APR loading | Independent cell status; does not block current holdings |

Use `aria-live="polite"` for loading/coverage updates; `role="alert"` for relevant failures, not every background status. Prevent noisy announcements during each individual reader update. Preserve aborted-request handling and avoid new wallet data races. Do not introduce a frontend polling interval or extra API requests solely for styling.

## 8. Other dashboard sections

Apply shared layout, typography, status components and form styles without rewriting business logic.

- Net position: existing stablecoin, leverage, LBS net/NPL/APR metrics; compact KPI cards, signed exposure and source breakdown. Preserve definitions and incomplete warnings.
- Risk assessment: prominent Bad debt and asset safety breakdown, native risk statuses, source details; do not merge these into one simplistic numeric risk score.
- Recommendations: same existing eligible markets and comparison logic, sortable/compact comparison tables where possible. Show rate delta as percentage points, capacity and source verification status if provided. Migration costs, payback and realized savings are **future features** unless real user-entered or verified inputs and sufficient capacity are available; never supply invented cost estimates as live data.
- Market discovery / Cookbook / Savings stablecoins: align headings, filters, tables and action styles; preserve existing snapshots, discovery scopes, sorting and source links.
- Alerts: preserve enabled rule controls, persistence, public settings disclosure, existing monitor state, Telegram delivery status and all warnings. Distinguish unsupported monitoring rules from active ones. No new notification logic.
- Morpho standalone transaction page: regression test the existing URL and route, preserve explicit wallet connection, approvals, simulations, deposit capacity and withdrawal constraints. Apply shared tokens only if scope and safety are unaffected.

## 9. Proposed frontend structure and implementation contracts

File names below are proposed, not existing. Keep modules small and presentational; adapt to project conventions if needed.

```text
src/
  main.tsx                       # existing state and orchestration
  styles/
    tokens.css                   # shared semantic colors/type/spacing
    institutional.css            # scoped app shell + components
  components/institutional/
    AppShell.tsx                 # layout / responsive sidebar / header slots
    Sidebar.tsx                  # existing section IDs and callbacks
    WalletToolbar.tsx            # existing search + refresh + coverage props
    KpiCard.tsx                  # reusable metric + state + description
    PortfolioSummary.tsx         # four primary KPIs + two secondary metrics
    DataQuality.tsx              # existing diagnostics, not a new data fetcher
    ExposureBreakdown.tsx        # uses existing networkNetValues
    RiskWatch.tsx                # native risk, counts, links
    PositionsTable.tsx           # columns, sort, filters, expansion
    PositionFilters.tsx          # UI-only filter controls
    ui.tsx                       # buttons, status label, skeleton, icon primitives
    position-rows.ts             # pure adapter and sort/filter helpers
    position-rows.test.ts        # deterministic unit tests
```

Illustrative display-only contracts (use existing `Position`, `ProtocolResult`, `ChainName`, `Risk` imports; adapt the existing interest result type rather than adding an independent rate engine):

```ts
type MetricState = 'checked' | 'partial' | 'unavailable' | 'loading';
interface DisplayMetric {
  value: number | null;
  state: MetricState;
  format: 'usd' | 'percent' | 'number';
  estimated?: boolean;
  description: string;
}
interface InstitutionalPositionRow {
  key: string;                  // protocol + chain + position.id
  protocolId: string;
  protocolName: string;
  chain: ChainName;
  position: Position;           // original object for existing detail renderer
  suppliedUsd: number | null;
  debtUsd: number | null;
  netUsd: number | null;
  monthlyNplUsd: number | null;
  positionApr: number | null;    // decimal rate, not percentage points
  interestPartial: boolean;
  risk: Risk;
  healthFactor: number | null;  // only if native and meaningful
  sourceStatus: ProtocolResult['status'];
}
```

Use `PositionView` and `MorphoVaultView` from the existing `main.tsx` via a render callback or extract them to a shared module. Pass original snapshot and wallet parameters unchanged so manual liquidation settings, links, and position details continue working. Keep original `ProtocolOverview` for optional protocol layout / verified zero-market display. Avoid nested interactive elements; row expand is a button, not click-only `<tr>`.

Keep existing React state, fetch, AbortController, recommendations effect, Merkl matching, alerts persistence, and routing intact. `useMemo` may cache pure view-model derivation/filtering from immutable inputs; no financial side effects in render. Reuse existing number and percentage formatting or extract helpers without changing their values.

No API, config schema or server change is needed for the v1 UI. Do not introduce React Router, Tailwind, a data-grid library, or new package dependencies without a demonstrated requirement. Use native CSS Grid/Flex, semantic HTML, and existing SVG approach. If adding Lucide or any chart dependency later, document the reason and package/bundle impact.

## 10. Implementation sequence (suggested PRs)

| PR | Deliverable | Completion gate |
|---|---|---|
| 1 | Design tokens, base components, typography, scoped institutional styling | Existing UI and financial tests green; no unrelated CSS regressions |
| 2 | App shell, navigation, persistent wallet toolbar, responsive layout | All 8 current sections accessible; demo/live search, custom token, refresh and disclosure preserved |
| 3 | KPI cards, signed exposure bars, coverage and risk watch | Snapshot values match previous UI; unknown/partial data and Bad debt remain visible |
| 4 | Unified positions table, optional protocol view, expandable details, filters and sort | Position counts/values reconcile; native detail controls and links preserved |
| 5 | Shared styling for other sections, mobile/accessibility, regression suite | Existing + new tests pass; manual visual review and wallet smoke test documented |

For each PR: limit scope; include before/after screenshots at 1440×900 and 375×812; document any intentional selector or display change. Preserve old functionality until equivalent behavior is verified. Do not deploy production automatically. If the current branch differs materially from this spec, map changes to equivalent existing functions and document the deviation before merging.

## 11. Acceptance criteria and test plan

Use Node 24 and the repository's existing commands:

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:browser
```

Use installed Playwright browsers per repository setup. Tests should use deterministic mocked snapshots first; run live validation separately against a configured dev/staging backend. `npm run check:wallet -- 0xB47c72BE8a2968Dec42D3b9d8c6f464224605bFD` can be used for a backend smoke check after confirming script arguments/environment. A live wallet check can create public Cookbook/test-case records under existing application behavior; retain disclosure and run production-like smoke tests only with appropriate authorization. Record checked block/time, coverage and errors. Do not use hard-coded dollar values from the mockup as live expectations.

| ID | Acceptance test |
|---|---|
| UI-01 | After lookup, desktop dashboard shows wallet toolbar, four headline KPI cards, supplied/debt cards, and position table without large marketing headline; default institutional palette |
| UI-02 | All current dashboard sections reachable; sidebar active state, heading, wallet context and existing lazy behavior correct |
| UI-03 | Responsive checks at 320/375/768/1024/1440/1920px; no document overflow, no clipped financial values, scrollable position table |
| UI-04 | Keyboard-only search, navigation, filters, sort, column visibility, expansion and dialogs usable; focus visible, restored correctly, labels announced |
| DATA-01 | For same deterministic snapshot, net equity, supplied, borrowed, NPL, APR match previous calculations to existing formatting precision |
| DATA-02 | Position with one unknown USD side excluded from USD totals; row remains visible with unavailable value; verified zeros render correctly |
| DATA-03 | Partial/unavailable RPC, Pendle, Uniswap and Merkl conditions remain independent; partial labels, missing-rate issues and all source details accessible |
| DATA-04 | Network net totals reconcile with summary; negative network values displayed signed; no invalid percentages or false 100% allocation |
| DATA-05 | Merkl pending/unclaimed included once; matched incentives included only once; receipt token and Pendle/Uniswap balances not duplicated |
| DATA-06 | Portfolio APR preserves negative-equity and zero-denominator handling; the result of liquidity pools not added to estimated NPL |
| RISK-01 | Native risk and HF preserved; unknown-risk position not shown as safe; Fluid oracle-ratio and Curve health not coerced to ordinary HF |
| RISK-02 | Bad debt stays excluded from overview and recommendations under existing rules, counted with visible Risk assessment link and full details there |
| TABLE-01 | Numeric sort ascending/descending, nulls last both directions, stable order; filter combinations and reset work, top KPIs stay wallet-wide |
| TABLE-02 | Expanded rows preserve rate sources, contract links, token quantities, manual price controls and applicable Morpho vault actions |
| TABLE-03 | Verified empty and zero-supply markets accessible; zero-deposit owner/curator vaults retained; failed readers remain discoverable |
| STATE-01 | New lookup, invalid address, retry, network error, example mode, custom-token addition and refresh preserve existing behavior; no stale cross-wallet values |
| STATE-02 | A liquidity pool without a 30-day reading shows Not known with the reason and does not change portfolio totals |
| STATE-03 | Existing alert rules, public storage disclosure, monitor state, saved settings and Recommendations still work |
| TX-01 | Standalone Morpho vault route reachable and transaction checks unchanged; overview remains read-only |
| A11Y-01 | WCAG contrast verified for actual token pairs, no color-only statuses, semantic table, focus and reduced motion verified |
| PERF-01 | No additional portfolio/API requests caused by sort/filter/expansion; no duplicate detail trees; compare render/bundle footprint before and after, investigate material regressions |
| LIVE-01 | Staging test wallet lookup: review actual figures, cross-check against existing baseline or same snapshot, record partial coverage and any unsupported fields; screenshot desktop/mobile |

Use deterministic fixture coverage for multi-chain same-symbol assets, multi-asset lending, deposit-only vaults, zero balances, negative net equity, unavailable rates/prices, Bad debt, partial rewards and LP positions. Extend existing `e2e/dashboard.spec.ts`, including the already present supplied-wallet fixtures; maintain existing semantic assertions (including accounting, not only screenshot snapshots). If a CSS selector such as `.summary.primary strong` changes, update the test to a semantic label or stable `data-testid` and keep the same numerical assertion.

**Definition of done:** all current functionality and accounting tests pass; new acceptance tests pass; actual live wallet test is documented with data limitations; design reviewed on desktop and mobile; no secrets, provider credentials, or additional public data persistence introduced; production deployment requires a separate decision.

## 12. Implementation brief for a coding agent

Implement this specification in the current Sberex/DeFiMon repository as a frontend-only institutional light redesign. First inspect `src/main.tsx`, `src/style.css`, `src/NetworksBreakdown.tsx`, existing financial helpers, `src/types.ts` and the e2e tests. Establish a passing baseline. Follow the PR order in §10. Reuse existing financial calculations and full/raw/filtered portfolio distinctions; preserve all partial-data, risk, disclosure, alert and standalone transaction behavior. Do not change server APIs, protocol readers, config formats or accounting methodology to fit the design. Use semantic React components, tokenized CSS, accessible interactions and deterministic tests. Implement only functional controls; defer unsupported features explicitly. Run typecheck, unit tests, production build and browser regression tests. Provide changed-file summary, actual test results, screenshots, unresolved items and live validation status. Do not claim successful live verification or deploy production unless actually performed and authorized.

## References (implementation baseline)

- [DeFiMon repository](https://github.com/Sberex/DeFiMon)
- [Application entry / existing components](https://github.com/Sberex/DeFiMon/blob/main/src/main.tsx)
- [Current stylesheet](https://github.com/Sberex/DeFiMon/blob/main/src/style.css)
- [Network net value helper](https://github.com/Sberex/DeFiMon/blob/main/src/NetworksBreakdown.tsx)
- [Portfolio types](https://github.com/Sberex/DeFiMon/blob/main/src/types.ts)
- [Existing market ordering](https://github.com/Sberex/DeFiMon/blob/main/src/overview-order.ts)
- [Browser regression suite](https://github.com/Sberex/DeFiMon/blob/main/e2e/dashboard.spec.ts)
- Test cases: `test-cases.json`, private, in Google Drive
- [Package scripts](https://github.com/Sberex/DeFiMon/blob/main/package.json)
