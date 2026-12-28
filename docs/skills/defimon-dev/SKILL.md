---
name: defimon-dev
description: Conventions, architecture, formulas and pitfalls for developing DeFiMon (Sberex/DeFiMon), the multi-chain DeFi lending, rates and portfolio terminal. Use for any DeFiMon code, protocol, network, token-config, rate, Cookbook or alert change.
---

# DeFiMon development guide

DeFiMon is a DeFi intelligence terminal (app.sberex.com): wallet lending positions and liquidation risk across many protocols and chains, current rates and NPL, alternative-market recommendations, Market discovery and leveraged strategy search, Cookbook, Pendle, Uniswap, Merkl rewards, Pharos safety grades, Net position, Risk assessment, and liquidity/utilization alerts with Telegram delivery.

## Working with the owner

- The owner is **not a developer**. Explain in plain language, avoid jargon, lead with the result. Requests are short, often with a screenshot and a **test wallet**; treat the screenshot's numbers as the expected outcome and verify against that wallet.
- Expected loop for a change: implement → unit + browser tests → push → deploy (Render API + GitHub Pages) → verify on the live site/API with the test wallet → short summary with the verified numbers.
- **Ask before** classifying a token whose category is uncertain (Stablecoin vs Savings stablecoin vs Other) and **before merging** token-config entries. Continue other work while waiting.
- When a user-supplied guide or link conflicts with on-chain facts, trust the chain and say so (e.g. Sberex USDCV vault's asset is `0x5422…6634`, not USDC).
- Shared ChatGPT links the owner sends (methodologies, instructions) usually render empty for agents. Ask for the pasted text; if the owner says so, proceed with the requirements in the message.
- Original scope decision: current state only, no balance history or database. Later persistence is limited to the explicit GitHub-JSON features (wallet history, saved liquidation prices, alert preferences, Cookbook, alert state).
- Thresholds, limits, waiting times and cache times go in `config/config.json`, not code, each with a short `// name` explanation on the line above it, which `check:config` requires (Cookbook min APR 14%, test-case minimum positions 3, smallest liquidity pool outside Uniswap $10,000).

## Stack and layout

- Node 24, TypeScript, ESM. React 19 + Vite 7 frontend in `src/`; Express 5 API in `server/` (`tsx`); `viem` for chain reads; `undici` for HTTP.
- `server/`: one module per protocol/feature (`market-*.ts` discovery readers, `portfolio.ts`, `rates.ts`, `savings-rates.ts`, `rpc.ts`, `rpc-limit.ts`, `networks.ts`, `usd-valuation.ts`, `pendle-registry*.ts`, alert trackers/stores). Pinned deployments under `server/deployments/`.
- `config/token-matches.json`: token registry. Groups keyed by ID with per-chain addresses, `_category` (Stablecoin / Savings stablecoin / Other), `_intrinsicOracles` (30-day rate sources), Pharos **Safety Score** links, Chainlink price sources. Documented in `config/README.md`; validated by `npm run check:config` (part of `build`).
- `analysis/*.json`: committed data written by the app/bots: `cookbook.json`, `wallet-history.json` (checked addresses, saved manual liquidation prices, alert preferences), `test-cases.json`, alert state/notifications, `telegram-deliveries.json`, `pharos-safety-grades.json`, Pendle registry, borrower scans, missing-collateral and token-candidate findings. Bot commits use `[skip ci] [skip render]`.
- `scripts/`: `check-*`, `diagnose-*`, `refresh-*`, `analyse-*`, `discover-*`, all exposed as `npm run` scripts. `tests/` (Vitest), `e2e/` (Playwright, fixture-backed). `docs/*.md`: per-feature methodology (asset classification, Uniswap fee APR, Morpho vault actions, external scheduler, Chainlink valuation, borrower scans…). README is the primary spec: update it with every behaviour change.

## Commands

```sh
npm ci && cp -n .env.example .env
npm run dev            # API :3001 + Vite :5173 (proxies /api)
npm test && npm run typecheck && npm run build
npm run test:browser
npm run check:network -- <net> 0xWallet      # check:base, check:bsc, check:avalanche …
npm run check:market-discovery -- sUSDai USDC # or 'any'
```

Any script, curl or test that checks a wallet on the live API or MCP server must name itself in the User-Agent:
`curl -A Claude-test-script …` when Claude runs it, `curl -A ChatGPT-test-script …` when ChatGPT or Codex does. Wallet
history then marks the check `claude-test-script` or `chatgpt-test-script` instead of `other`.

## Hosting and operations

- API on **Render** (`render.yaml`, `defimon-api.onrender.com`, deploy on checks pass). Provider keys (`*_RPC_URL`, `*_ARCHIVE_RPC_URL`, `*_LOGS_RPC_URL`, `*_TRACE_RPC_URL`, `COOKBOOK_GITHUB_TOKEN`, CMC/CoinGecko keys) live only in Render env, never in `VITE_*`.
- Frontend on **GitHub Pages** (`pages.yml`) with custom domain `app.sberex.com`: base path must be `/` there, not `/DeFiMon/` (past bug). `FRONTEND_ORIGINS` must list both origins for CORS.
- Server writes to `analysis/*.json` via the GitHub Contents API using a fine-grained `COOKBOOK_GITHUB_TOKEN` (repo-only, Contents: read/write).
- Alert architecture was the owner's choice: **GitHub JSON storage + GitHub Actions** (free), over the PostgreSQL / paid Render worker that was recommended for dependable health-factor alerts. Keep its caveats visible: Actions schedules can be delayed or dropped, use a concurrency group, write state only on change, commit with `[skip ci] [skip render]`.
- Alerts page (under Wallet overview) lists only active lending and pure supply positions. Per-position checkboxes: borrow APR > supply APR, utilization > X%, HF < 1.01, position APR < X%, new liquidity added, liquidity withdrawn. Closed positions with alerts still on stay visible with zero values.
- Alerts: `market-liquidity-monitor.yml` every 5 min. GitHub's cron proved unreliable, so an **external scheduler (cron-job.org)** calls `workflow_dispatch` with a Bearer token (Actions write). Telegram delivery uses repo secrets, dedups via `telegram-deliveries.json`, retries failures, never replays history. Message format is deliberately short: title, Wallet, Chain, Market (protocol · pair, not raw ID), Asset, Available before → after, change, Borrow APR, Observed time in Kyiv.
- Cloud dev sessions often cannot reach public RPCs, `api.morpho.org`, Pendle, Merkl or Plasma (proxy 403; network allow-list has a size limit). State clearly which live checks were not run.
- Most "Positions could not be fully checked" or "Partial NPL" reports come from throttled public RPCs. The fix is a dedicated provider per chain (`<CHAIN>_RPC_URL` and `_ARCHIVE_RPC_URL` in Render; Alchemy free tier worked for Base and BSC). Next steps are failover and clearer per-provider diagnostics, never hiding the incomplete notice.

## Core data rules

1. **Unknown is never zero.** Failed reads, missing prices, unreadable rates are `Unavailable` and labelled partial. Totals still show what *can* be computed as **Partial NPL/APR** with the list of blockers.
2. **Never assume $1.** USD comes from verified oracles. Chainlink feeds are preferred, **Ethereum feeds first**, other chains only when Ethereum has none; protocol oracles and labelled fallbacks otherwise.
3. **Identity by contract address + chain**, never by symbol or name. Cross-chain matching uses `token-matches.json`.
4. **One block per network per snapshot.**
5. **Count once.** Receipt tokens, LP tokens, vault shares, collateral, Merkl rewards: each value enters Net value exactly once. Vault TVL is context, not the user's value.
6. **Positions are isolated** per loan/Spoke/subaccount/NFT/network.
7. **Pinned provenance** for every address/ABI (upstream repo@commit). No Ethereum-address fallback on other chains; mark unsupported protocols explicitly (Morpho API rejects Plasma 9745 and BSC 56).
8. **Bounded work**: pagination caps, 4 in-flight RPC requests per provider, 2 retries, 2 concurrent searches, short caches.

### Read-only analytics, one signing exception

The dashboard, recommendations, discovery and alerts are **read-only**: no wallet connection, accrual/claims only simulated via `eth_call`. The single deliberate exception (added later at the owner's request) is the standalone **Morpho vault Deposit / Withdraw page** (`/?page=morpho-vault&network=…&vault=…`, `src/MorphoVaultPage.tsx`, `docs/morpho-vault-actions.md`), linked from every displayed Morpho V1/V2 vault. Its rules: user-initiated EIP-6963/EIP-1193 browser wallet only; the looked-up wallet is never auto-connected; asset from `asset()` on chain; official `VaultBundlesV1` with share-price bound and 5-min deadline; approvals for the exact amount only (reset incompatible allowances); simulate before every signature; V2 `max*` zero values are not treated as closed; quotes invalidated on account/network/amount change; test on a local fork, never with mainnet funds. Do not extend signing elsewhere without an explicit request.

## Formulas (owner-defined; keep exact)

- Monthly interest earned = Supplied × Supply APR / 12; paid = Borrowed × Borrow APR / 12; **Monthly NPL** = earned − paid (per protocol, per Fluid vault/NFT, per pair).
- Position/protocol **APR** = Monthly NPL × 12 / Net value. **Portfolio APR** = Total NPL × 12 / Net value. Supply-only positions: Net value = Supplied, APR = Supply APR.
- **Supply APR** of collateral adds intrinsic yield: savings stablecoins `(P_now − P_30d) × 365 / (30 × P_30d)` from `_intrinsicOracles`; wstETH from Lido; slisBNB staking; **Pendle PT = Implied APY as a simple yearly rate** (`simpleYearlyRate`, expired PT = 0%). Wallet "Interest bearing tokens" (savings stablecoins, wstETH, Pendle PT) earn intrinsic APR too; category APR is USD-weighted and adds to Total NPL once.
- **Merkl**: verified live campaigns only; supply rewards add to Supply APR, borrow rewards subtract from Borrow APR, once. Check campaign conditions (e.g. HF caps, no debt in supplied asset, exact reserve tokens). Unclaimed + pending rewards count in Net value.
- **Liquidation price, multi-collateral**: computed for the largest collateral; others entered manually: `p1 = (Borrowed_USD − Σ p_i × LLTV_i × supplied_i) / (LLTV_1 × supplied_1)`. Saved prices persist in `wallet-history.json` and auto-recalculate on reload (Wallet overview and Alerts).
- **Leveraged strategy**: HF 1.02, `r = min(LLTV / 1.02, max entry LTV)`, `APR = (Supply APR − effective Borrow APR × r) / (1 − r)`; evaluate every eligible Aave eMode. Show only Supply APR > effective Borrow APR; hide liquidity < $0.01 in a collapsed list.
- **Net stablecoin position** = Supplied (stable + savings) − Supplied other − Borrowed (stable + savings) + Borrowed other + Wallet (stable + savings) − Wallet other. **Stablecoin leverage** = Supplied (stable + savings) − Borrowed (stable + savings) + Wallet (stable + savings). **LBS** (leveraged borrowing strategy) positions: collateral entirely stablecoins/savings stablecoins/their Pendle PTs. **Net LBS position** = Supplied (savings + stable) − Borrowed (savings + stable) within LBS positions only; LBS APR = Monthly LBS NPL × 12 / Net LBS position. Pendle tokens inherit their base asset's category and Safety Score.
- **Bad debt** (moved to Risk assessment, excluded from totals): Morpho/Euler collateral without a working oracle price, or borrowed value > supplied collateral value. Check direction carefully (a past bug misfiled a healthy position). Only the loan and its collateral are excluded; coins lent beside them count. A deposit alone in a failed Morpho/Lista/Lido Lend market is not Bad debt: it counts with the part its borrowers can pay back, its interest is not income, and it is Unknown when that part can't be worked out (`server/covered-part.ts`, Manifest rules 88 to 90).
- Risk bands: HF ≤ 1 reached, < 1.1 high, < 1.3 watch (pegged pairs 1.01 and 1.03; pairs within BNB, HYPE or AVAX, `riskLevels.alsoPegged`, too once their past prices are known). Interest and past prices can make a label stricter, never milder (`riskOutlook` on the position, `src/risk-outlook.ts`, Manifest rule 101): use `limitsOf(position)`, never the bands alone, when you name a label for a loan. LLTV = liquidation threshold.
- Per-protocol rate scaling: Aave v3 ray/1e27; Aave v4 Hub drawn rate + premium (USD×1e26, debt ray USD×1e53); Compound/Curve per-second × 365 d; Euler × 365.2425 d (UI also shows APY, which differs from APR: a past "bug" report was APR vs APY); Fluid 100 = 1%; Morpho IRM simulated with accrual.

## Feature rules worth remembering

- **Recommendations**: same supplied/borrowed pair (by address, matched across chains through `token-matches.json` groups), deduplicated (duplicate Euler alternatives were a past bug), strictly lower Borrow APR (or higher Supply APR for deposits), sorted by Available liquidity; alternatives with liquidity below the position's debt go in a collapsed list; show the refinanceable amount. Exclude Fluid vaults whose supply and borrow tokens are the same two tokens.
- **Cookbook**: positions with APR > `config.json` threshold (14%), **HF > 1 and positive net value**, stored in `analysis/cookbook.json` keyed by wallet with snapshot time; re-analysis replaces that wallet's positions. Grouped by supply/borrow asset, with Safety Scores and a supplied-assets table (cross-chain merged, sorted by intrinsic APR).
- **test-cases.json**: add wallets with at least `testCases.minimumPositions` (3) lending positions, or 3 liquidity pool positions, or 3 perps and options (Hyperliquid, Rysk); never a mix of kinds (owner rule, 24 Dec 2026).
- **Borrower scans** (recurring task): take markets whose collateral is a savings stablecoin or unexpired Pendle PT, top 3 borrowers per market, analyse each wallet, save Cookbook hits, add to wallet-history and test-cases, dedupe, and report counts per protocol/market/address/position.
- **Token config growth**: imports from CoinMarketCap/CoinGecko top lists, Morpho/other-protocol missing-collateral scans (liquidity > $1000), Pharos list. Classify per `docs/asset-classification-methodology.md` (≈$1 → Stablecoin; slowly rising $1–2 → Savings stablecoin; volatile → Other; no reliable price → skip). Import conflict rules: existing config data wins over new imports (CoinMarketCap had priority over CoinGecko); record conflicts in an audit file instead of overwriting; match by contract, not ticker. Depegged stablecoins → Other. Owner decisions so far: tokenised funds and vault shares (BUIDL, mHYPER, MF-ONE, mAPOLLO…) and yBOLD, USDN, stkGHO → Savings stablecoin. Keep chain-specific vaults that are independent assets (e.g. Gauntlet Prime per chain) as separate groups. For each savings stablecoin find a reliable 30-day oracle (Chainlink/RedStone, ERC-4626 share price, protocol NAV adapter) and save it in config, verified at the current block and 30 days ago. No verified source means APR stays unavailable.
- **Pharos**: Safety Score shown as `sUSDai (D)`; ungraded = **NG** ("Not graded"). Risk assessment groups wallet value by grade A→F then NG.
- **Sentence case** (owner rule, 22 Dec 2026): in menu items, page titles, headings, table headers, card labels and buttons only the first word starts with a capital: "Wallet overview", not "Wallet Overview". Names and abbreviations keep theirs (Merkl, Aave v3, Net LBS, APR, P&L).
- **UI conventions**: sort by value high→low; hide zero/empty/dust (< $0.01) items, expired Pendle and checked-empty Merkl sections in collapsed drop-downs; full contract address + link for every market; wrap long table text to fit the screen. Correct external link formats: Fluid `https://fluid.io/<chainId>/borrowing/vaults/<id>`, Curve `https://www.curve.finance/lend/<chain>/markets/<controller>`.
- **Pendle assets registry**: lightweight persistent identities (PT/YT/SY/LP, maturity, relationships) only; no prices/TVL/balances; refreshed at most once per 24 h on wallet requests; lets discovery continue when the Pendle API is down.

## UI layout conventions (from screenshots)

- **Navigation**: left column under the wallet search. Wallet overview (with Alerts and Net position), Recommendations (with Cookbook, Market discovery and Savings stablecoins), and Risk assessment. The header carries the badges "Read only · No wallet connection · Public Cookbook snapshots". The footer reads "Estimates can change. This monitor does not prevent liquidation."
- **Look**: light warm-neutral background, white rounded cards, muted green accents, DM Sans / Manrope fonts, and one dark card for headline totals. Calm and data-dense, with no flashy colours.
- **Protocol card**: a letter avatar, the "Protocol · Network" title, a one-line coverage scope ("14 verified Aave v4 lending Spokes… Direct holdings only.") and a status badge (**Checked** green / **Partially checked** amber / **Unavailable** red). Below that, a tinted summary band: `Net value · APR ≈ · Monthly NPL ≈ / month`, then `Earned · Paid`, then a one-line assumptions note.
- **Market sub-card**: the market name with an ↗ link, then "Market contract:" with the full monospace address and link, plus a risk badge (Lower risk / Watch / High risk). Next comes a KPI row: Supplied, Borrowed, Net value, Monthly NPL, APR ⓘ, Health factor ⓘ. Under it sits a red→green health-factor gradient bar with a marker.
- **Asset table columns**: Asset (symbol, Pharos grade in brackets, "Collateral" label), Supplied, Supply APR, Borrowed, Borrow APR, Current price, LLTV (with a short note), Est. liquidation price ("x% below current price"), Monthly interest earned, Monthly interest paid. Monthly interest is shown in tokens per month with ≈$ underneath.
  - Each rate has an "▸ Estimate details" or "Rate details" disclosure that breaks down Protocol, intrinsic and Merkl parts.
  - ≈ marks estimates and — means no balance.
  - Every card ends with "▸ How these estimates work".
- **Collapsed extras**: "Empty, zero-value or expired … results" keeps their connection messages; "Tokens below $0.01 (n)". Partial-coverage messages sit in grey callouts inside the affected card.
- **Cookbook**: summary tiles with the threshold shown, then groups per pair ("stUSDS / USDC · 5 positions · Highest APR 165.90%"), sorted by highest APR. Each group expands to the source wallet, the snapshot time and the full position card.
- **Mobile**: tables scroll sideways with a "Swipe the table" hint. LP and vault details stack into labelled blocks.
- **Morpho vault page**: a "Deposit / Withdraw ↗" button on vault cards. The "Connect wallet" dialog lists the installed wallets and explains that connecting shares the address. The "Your wallet" menu has Copy address, View on explorer, Switch wallet and Disconnect wallet. The page also shows a Vault details table (asset, owner, curator, version, factory, snapshot block) and a "How it works" panel.
- **Reference data**: the owner often sends screenshots from an external portfolio tracker (Pendle V2 liquidity pools, Aave V4 lending, Ethena farming) as ground truth. Match those positions and USD totals, and explain any difference.

## Adding a network or protocol

Network: `server/networks.ts` entry (chain id, RPC var + public default, natives, Aave provider, Morpho core, Fluid resolvers or `zeroAddress`, `protocolIds`), reject wrong chain id, `.env.example`, `render.yaml`, workflow secrets, `check:<net>`, tests, README section with provenance and live-check block/date. Watch chain quirks (Arc native USDC 18 vs 6 decimals, counted once). Protocol: reader returns positions + coverage flags from on-chain reads; APIs (Morpho Read API, Pendle, Merkl, Curve prices) only for discovery, re-verified on chain; retry API schema variants only after explicit unknown-field errors; wire into Wallet overview, Recommendations, Market discovery, alerts and the README coverage table.

## Pitfalls seen before

- Fluid swallows errors and returns zeros: treat all-zero conversions as unavailable. Fluid smart-vault (LP) supply/borrow ratios differ by design.
- Aave v4 liquidation uses the user's `dynamicConfigKey`; Aave Horizon is a separate Ethereum instance.
- Morpho's Read API lists only promoted vaults and answers an unsupported chain with an empty list: use `morphoVaultDirectory` and `requireChain` (`docs/morpho-api.md`).
- Morpho V2 vaults have no creator search (curator/owner only) and return 0 from ERC-4626 `max*`.
- Morpho supply-only markets (supplied loan token, no borrow) display like vaults.
- Curve v1 markets after the 2025-11-12 deprecation are not recommended.
- Public RPCs throttle broad scans and archive reads: dedicated Alchemy endpoints for Base/BSC fixed recurring "interest-bearing token discovery incomplete" warnings.
- Merkl updates every ~8 h; new positions may not show rewards yet.
