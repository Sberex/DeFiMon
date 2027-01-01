---
name: defimon-dev
description: Conventions, architecture, formulas and pitfalls for developing DeFiMon (Sberex/DeFiMon), the multi-chain DeFi lending, rates and portfolio terminal. Use for any DeFiMon code, protocol, network, token-config, rate, Cookbook or alert change.
---

# DeFiMon development guide

This is the general guide. For these jobs read the matching skill too:

| Job | Skill |
| --- | --- |
| A new protocol, exchange or family of protocols, or a specification | [protocol-onboarding](../protocol-onboarding/SKILL.md) |
| A new network | [network-onboarding](../network-onboarding/SKILL.md) |
| Coins, categories, pegs, yield sources, spam exceptions | [token-registry](../token-registry/SKILL.md) |
| "Why does it show…", a wrong or missing figure | [wrong-figure](../wrong-figure/SKILL.md) |
| Tests on the live site, deploys, outages | [live-checks](../live-checks/SKILL.md) |
| History page and `server/tx-history/` | [wallet-history-rebuild](../wallet-history-rebuild/SKILL.md) |
| Plugins for Claude and ChatGPT | [plugin-release](../plugin-release/SKILL.md) |
| Price outlook and buy prices of a token, BTC or ETH | [token-analysis](../token-analysis/SKILL.md) |

DeFiMon is a DeFi intelligence terminal (app.sberex.com): wallet lending positions and liquidation risk across many protocols and chains, current rates and NPL, alternative-market recommendations, Market discovery and leveraged strategy search, Cookbook, Pendle, Uniswap, Merkl rewards, Pharos safety grades, Net position, Risk assessment, and liquidity/utilization alerts with Telegram delivery.

## Working with the owner

- The owner is **not a developer**. Explain in plain language, avoid jargon, lead with the result. Requests are short, often with a screenshot and a **test wallet**; treat the screenshot's numbers as the expected outcome and verify against that wallet.
- "Build it" or "deploy it" covers opening, merging and publishing what was asked. Otherwise open the pull request and wait for the owner's word before merging.
- When the owner points at one place with a fault (a button, a table, a rate), look for the same fault everywhere and fix it in the same change. Send a picture of the result on a computer and a phone.
- Expected loop for a change: implement → unit + browser tests → push → deploy (Render API + GitHub Pages) → verify on the live site/API with the test wallet → short summary with the verified numbers.
- **Ask before** classifying a token whose category is uncertain (Stablecoin vs Savings stablecoin vs Other) and **before merging** token-config entries. Continue other work while waiting.
- When a user-supplied guide or link conflicts with on-chain facts, trust the chain and say so (e.g. Sberex USDCV vault's asset is `0x5422…6634`, not USDC).
- Shared ChatGPT links the owner sends (methodologies, instructions) usually render empty for agents. Ask for the pasted text; if the owner says so, proceed with the requirements in the message.
- There is no database. What is saved lives in JSON files: private ones in the owner's Google Drive ("DeFiMon data", History reports), the public Cookbook on GitHub. History is rebuilt from transactions, not from snapshots. Only trading exchanges without records of their own are read from values DeFiMon saved.
- **The repository and its workflow logs are public.** Never put the owner's wallets, their amounts or transactions into code, tests, documents, pull requests, screenshots or logs. Examples use invented or public wallets.
- **Ask the owner before a new outside service receives checked wallet addresses,** and give it an off switch in the config.
- Thresholds, limits, waiting times and cache times go in `config/config.json`, not code, each with a short `// name` explanation on the line above it, which `check:config` requires (Cookbook min APR 14%, test-case minimum positions 3, smallest liquidity pool outside Uniswap $10,000). The owner edits this file directly on `main`, so tests must not depend on its present values.

## Stack and layout

- Node 24, TypeScript, ESM. React 19 + Vite 7 frontend in `src/`; Express 5 API in `server/` (`tsx`); `viem` for chain reads; `undici` for HTTP.
- `server/`: one module per protocol/feature (`market-*.ts` discovery readers, `portfolio.ts`, `rates.ts`, `savings-rates.ts`, `rpc.ts`, `rpc-limit.ts`, `networks.ts`, `usd-valuation.ts`, `pendle-registry*.ts`, alert trackers/stores). Pinned deployments under `server/deployments/`.
- `config/token-matches.json`: token registry. Groups keyed by ID with per-chain addresses, `_category` (Stablecoin / Savings stablecoin / Other), `_intrinsicOracles` (30-day rate sources), Pharos **Safety Score** links, Chainlink price sources. Documented in `docs/assets/token-registry.md`, the settings of `config.json` in `docs/operations/settings.md`; validated by `npm run check:config` (part of `build`).
- `config/protocols/*.json`: one description per protocol (blocks, risks, loan rates, lending rules), required by the build. The rules behind every figure are in the [Manifest](../../accounting/defimon-manifest.md); specifications are listed in [docs/README.md](../../README.md).
- `analysis/*.json`: committed data written by the app/bots: `cookbook.json`, `pharos-safety-grades.json`, Pendle registry, pool and vault lists, borrower scans, coin reviews. `wallet-history.json` (checked addresses, manual liquidation prices, alert preferences), `test-cases.json`, alert state and `telegram-deliveries.json` are private and live in Google Drive (`server/data-files.ts`). Bot commits use `[skip ci] [skip render]`.
- `scripts/`: `check-*`, `diagnose-*`, `refresh-*`, `analyse-*`, `discover-*`, most of them also as `npm run` scripts. `tests/` (Vitest), `e2e/` (Playwright, fixture-backed). `docs/`: one folder for each topic (lending, amms, derivatives, assets, networks, history and so on), listed in [docs/README.md](../../README.md).
- **Documents belong in `docs/<topic>/`,** never in the main README, which stays one short page. Update the page of the topic with every behaviour change, and add a new page to `docs/README.md`.

## Commands

```sh
npm ci && cp -n .env.example .env
npm run dev            # API :3001 + Vite :5173 (proxies /api)
npm test && npm run typecheck && npm run build
npm run test:browser
npm run check:base -- 0xWallet                # one network: check:arbitrum, check:bsc, check:avalanche …
npm run check:market-discovery -- sUSDai USDC # or 'any'
```

Any script, curl or test that checks a wallet on the live API or MCP server must name itself in the User-Agent:
`curl -A Claude-test-script …` when Claude runs it, `curl -A ChatGPT-test-script …` when ChatGPT or Codex does. Wallet
history then marks the check `claude-test-script` or `chatgpt-test-script` instead of `other`.

## Hosting and operations

- API on **Render** (`render.yaml`, deploy on checks pass): `defimon-api-2.onrender.com` first, `defimon-api.onrender.com` as the fallback. Any commit to `main` without `[skip render]` restarts it. The start script must begin with `exec`, or unsaved Cookbook entries are lost. Never write `[skip ci]` in the message of an ordinary commit: GitHub then runs no tests and doesn't publish the website. A merge of documents only gets `[skip render]` in its title, so that the server doesn't restart for nothing.
- Blockchain data comes from the main Alchemy key, then `BACKUP_RPC`, then free public nodes (`server/nodes.ts`). The monthly allowance is limited, so count requests.
- The server is small. More than about 50 ms of pure computing in one request holds up all others.
- Provider keys and other secrets on Render: `*_RPC_URL`, `*_ARCHIVE_RPC_URL`, `*_LOGS_RPC_URL`, `*_TRACE_RPC_URL`, `COOKBOOK_GITHUB_TOKEN`, CMC/CoinGecko keys, `GDRIVE_*` and `PRIVATE_WALLETS`. They live only in the Render environment and GitHub secrets, never in `VITE_*`.
- Frontend on **GitHub Pages** (`pages.yml`) with custom domain `app.sberex.com`: base path must be `/` there, not `/DeFiMon/` (past bug). `FRONTEND_ORIGINS` must list both origins for CORS.
- The server writes the Cookbook to GitHub through the Contents API using a fine-grained `COOKBOOK_GITHUB_TOKEN` (repo-only, Contents: read/write).
- Alert architecture was the owner's choice: **JSON files + GitHub Actions** (free), over the PostgreSQL / paid Render worker that was recommended for dependable health-factor alerts. Keep its caveats visible: Actions schedules can be delayed or dropped, use a concurrency group, write state only on change, commit with `[skip ci] [skip render]`.
- The Alerts page lists only active lending and pure supply positions, and two switches for the whole wallet: all loans and coins (`loanAlerts`, `server/wallet-guard.ts`: a forced sale is near on any loan, a coin loses its price, DeFiMon can't see your loans) and its limits (`limitAlerts`). The rules of all alerts: `docs/alerts/telegram-alerts.md`. An adapter that returns `partial` also says with `balanceDiscoveryComplete` whether every balance was read; without it a closed loan stays "could not be read". Each position has three alerts: a forced sale is near (High risk by the loan's own limits, then an urgent message halfway to the sale), it earns less than X% on the average of 24 hours, free money in its market changes a lot, and for a loan a fourth one: you can borrow more, sent by one reading when the market's use falls under its target (both `server/free-money.ts`). Alert 8, room under the cap of a full market, is about a market and a coin without a position: `roomAlerts` in the wallet record, `server/market-room.ts`, `server/room-alerts.ts`. The saved rules keep their older format: read them only with `presentRules`. Closed positions with alerts still on stay visible with zero values.
- Alerts: `market-liquidity-monitor.yml` every 5 min. GitHub's cron proved unreliable, so an **external scheduler (cron-job.org)** calls `workflow_dispatch` with a Bearer token (Actions write). Telegram delivery uses repo secrets, dedups via `telegram-deliveries.json`, retries failures, never replays history. Message format is deliberately short: title, Wallet, Chain, Market (protocol · pair, not raw ID), the few values that matter, Observed time in Kyiv. Its log is public: counts only. The website itself shows GMT.
- Some cloud environments cannot reach public RPCs, Morpho, Pendle or Merkl; the project's "DeFiMon" environment can. Blockscout refuses most cloud servers. State clearly which live checks were not run.
- Most "Positions could not be fully checked" or "Partial NPL" reports come from throttled public RPCs. The fix is a dedicated provider per chain (`<CHAIN>_RPC_URL` and `_ARCHIVE_RPC_URL` in Render), never hiding the incomplete notice.

## Core data rules

1. **Unknown is never zero.** Failed reads, missing prices, unreadable rates are `Unavailable` and labelled partial. Totals still show what *can* be computed as **Partial NPL/APR** with the list of blockers.
2. **Never assume $1.** USD comes from verified oracles. Chainlink feeds are preferred, **Ethereum feeds first**, other chains only when Ethereum has none; protocol oracles and labelled fallbacks otherwise.
3. **Identity by contract address + chain**, never by symbol or name. Cross-chain matching uses `token-matches.json`.
4. **One block per network per snapshot.**
5. **Count once.** Receipt tokens, LP tokens, vault shares, collateral, Merkl rewards: each value enters Net value exactly once. Vault TVL is context, not the user's value.
6. **Positions are isolated** per loan/Spoke/subaccount/NFT/network.
7. **Pinned provenance** for every address/ABI (upstream repo@commit). No Ethereum-address fallback on other chains; mark unsupported protocols explicitly, and never take a service's empty answer for "nothing there".
8. **Bounded work**: pagination caps, 4 in-flight RPC requests per provider, 2 retries, 2 concurrent searches, short caches.
9. **Don't repeat searches for facts that never change** (owner rule, 21 Dec 2026). For wallets with History on, facts that are fixed once found (such as the opening transaction of a Rysk option, its block and entry price) are saved in private wallet history after the first verified read. Later checks re-verify them with one cheap read and search again only if that fails. Balances and current prices are never kept this way.

### Read-only analytics, two signing exceptions

The dashboard, recommendations, discovery and alerts are **read-only**: no wallet connection, accrual/claims only simulated via `eth_call`. The first deliberate exception (added later at the owner's request) is the standalone **Morpho vault Deposit / Withdraw page** (`/?page=morpho-vault&network=…&vault=…`, `src/MorphoVaultPage.tsx`, `docs/lending/morpho-vault-actions.md`), linked from every displayed Morpho V1/V2 vault. Its rules: user-initiated EIP-6963/EIP-1193 browser wallet only; the looked-up wallet is never auto-connected; asset from `asset()` on chain; official `VaultBundlesV1` with share-price bound and 5-min deadline; approvals for the exact amount only (reset incompatible allowances); simulate before every signature; V2 `max*` zero values are not treated as closed; quotes invalidated on account/network/amount change; test on a local fork, never with mainnet funds. The second (owner's request, 31 Dec 2026) is **signing in with a wallet** (`docs/operations/wallet-sign-in.md`): one ERC-4361 text through `personal_sign`, never a transaction or an approval, only after the visitor presses the button. A new route with a wallet in its path needs a level in `ROUTES` (`server/wallet-access.ts`), a new request for private data must use `walletFetch` (`src/sign-in.ts`), a new list of wallets must leave out `privateWalletsFromEnv()`, and a new job that reads a wallet through Render must send `jobHeaders()` (`server/sign-in.ts`). Do not extend signing elsewhere without an explicit request.

## Formulas (owner-defined; keep exact)

- Monthly interest earned = Supplied × Supply APR / 12; paid = Borrowed × Borrow APR / 12; **Monthly NPL** = earned − paid (per protocol, per Fluid vault/NFT, per pair).
- Position/protocol **APR** = Monthly NPL × 12 / Net value. **Portfolio APR** = Total NPL × 12 / Net value. Supply-only positions: Net value = Supplied, APR = Supply APR.
- **Supply APR** of collateral adds intrinsic yield: savings stablecoins `(P_now − P_30d) × 365 / (30 × P_30d)` from `_intrinsicOracles`; wstETH from Lido; slisBNB staking; any staked coin with a source there, such as kHYPE or sAVAX; **Pendle PT = Implied APY as a simple yearly rate** (`simpleYearlyRate`, expired PT = 0%). Wallet "Interest bearing tokens" (savings stablecoins, wstETH, Pendle PT) earn intrinsic APR too; category APR is USD-weighted and adds to Total NPL once.
- **Merkl**: verified live campaigns only; supply rewards add to Supply APR, borrow rewards subtract from Borrow APR, once. Check campaign conditions (e.g. HF caps, no debt in supplied asset, exact reserve tokens). Unclaimed + pending rewards count in Net value.
- **Liquidation price, multi-collateral**: computed for the largest collateral; others entered manually: `p1 = (Borrowed_USD − Σ p_i × LLTV_i × supplied_i) / (LLTV_1 × supplied_1)`. Saved prices persist in `wallet-history.json` and auto-recalculate on reload (Wallet overview and Alerts).
- **Leveraged strategy**: HF 1.02, `r = min(LLTV / 1.02, max entry LTV)`, `APR = (Supply APR − effective Borrow APR × r) / (1 − r)`; evaluate every eligible Aave eMode. Show only Supply APR > effective Borrow APR; hide liquidity < $0.01 in a collapsed list.
- **Net stablecoin position** = Supplied (stable + savings) − Supplied other − Borrowed (stable + savings) + Borrowed other + Wallet (stable + savings) − Wallet other. **Stablecoin leverage** = Supplied (stable + savings) − Borrowed (stable + savings) + Wallet (stable + savings). **LBS** (leveraged borrowing strategy) positions: collateral entirely stablecoins/savings stablecoins/their Pendle PTs. **Net LBS position** = Supplied (savings + stable) − Borrowed (savings + stable) within LBS positions only; LBS APR = Monthly LBS NPL × 12 / Net LBS position. Pendle tokens inherit their base asset's category and Safety Score.
- **Bad debt** (moved to Risk assessment, excluded from totals): Morpho/Euler collateral without a working oracle price, or borrowed value > supplied collateral value. Check direction carefully (a past bug misfiled a healthy position). Only the loan and its collateral are excluded; coins lent beside them count. A deposit alone in a failed Morpho/Lista/Lido Lend market is not Bad debt: it counts with the part its borrowers can pay back, its interest is not income, and it is Unknown when that part can't be worked out (`server/covered-part.ts`, Manifest rules 88 to 90).
- Risk bands: HF ≤ 1 reached; below that each kind of loan (pegged, currencies, gold, bitcoin, ether, bitcoinEther, coinPairs, standard) has its own High risk and Watch closely limits in `riskLevels` (`config.json`), measured so that High risk is about 1 in 10 past weeks and Watch closely 1 in 100 ([how](../../risk/risk-thresholds-study.md)). Interest and past prices can make a label stricter, never milder (`riskOutlook` on the position, `src/risk-outlook.ts`, Manifest rule 101): use `limitsOf(position)`, never the bands alone, when you name a label for a loan. LLTV = liquidation threshold.
- Per-protocol rate scaling: Aave v3 ray/1e27; Aave v4 Hub drawn rate + premium (USD×1e26, debt ray USD×1e53); Compound/Curve per-second × 365 d; Euler × 365.2425 d (UI also shows APY, which differs from APR: a past "bug" report was APR vs APY); Fluid 100 = 1%; Morpho IRM simulated with accrual.

## Feature rules worth remembering

- **What a suggestion must respect**: the rate **after** the new loan or deposit, not before it ([interest rate models](../../lending/interest-rate-models.md)); the lender's supply cap, with a partial refinance for the part that fits; the result of the **whole position** (collateral income less loan cost), rewards included; and the checks for safe places to lend (Manifest rules 48 to 53). A rate that can't be worked out is "Not known" and never the best one. A search is kept for 10 minutes to save node requests.
- **Recommendations**: same supplied/borrowed pair (by address, matched across chains through `token-matches.json` groups), deduplicated (duplicate Euler alternatives were a past bug), strictly lower Borrow APR (or higher Supply APR for deposits), sorted by Available liquidity; alternatives with liquidity below the position's debt go in a collapsed list; show the refinanceable amount. Exclude Fluid vaults whose supply and borrow tokens are the same two tokens.
- **Cookbook**: positions with APR above the `config.json` threshold (14%; 5% for Savings ETH against ETH, 4% for Savings BTC against BTC), **HF > 1 and positive net value**, stored in `analysis/cookbook.json` keyed by wallet with snapshot time; re-analysis replaces that wallet's positions. Grouped by supply/borrow asset, with Safety Scores and a supplied-assets table (cross-chain merged, sorted by intrinsic APR).
- **Every wallet address is saved** (owner rule, 29 Dec 2026): each one we get, from a visitor, a plugin, a list of borrowers or our own testing, goes into `wallet-history.json`, and into `test-cases.json` when it qualifies. The only exception is the owner's private wallets (`PRIVATE_WALLETS` on the server). The server and the `check:*` scripts do it. After working with a wallet in any other way run `npm run save:wallets -- 0xWallet …`. A new script that takes a wallet ends with `rememberWallets` (`scripts/remember-wallets.ts`), a new server route calls its wallet parameter `:address`.
- **Admin page** (`/admin`, `docs/website/admin.md`): opens only for a signed-in wallet in `PRIVATE_WALLETS`. It counts use as numbers for each day, never an address or a person: a new page goes into `usagePages`, a new route that people use into `FEATURES` (`src/usage.ts`), a new daily job into `JOBS` (`server/admin.ts`). [How a visitor got here](../../website/where-people-come-from.md) is saved with the address they look up: a new place or app gets its name in `src/arrival.ts`, and a new kind of data about visitors needs a line in `public/privacy.html`. Settings saved there are commits on `main`, so read `config.json` again before you change it.
- **test-cases.json**: add wallets with at least `testCases.minimumPositions` (3) lending positions, or 3 liquidity pool positions, or 3 perps and options on any exchange; never a mix of kinds (owner rule, 24 Dec 2026).
- **Borrower scans** (recurring task): take markets whose collateral is a savings stablecoin or unexpired Pendle PT, top 3 borrowers per market, analyse each wallet, save Cookbook hits, add to wallet-history and test-cases, dedupe, and report counts per protocol/market/address/position.
- **One list for every coin** (owner rule, 22 Dec 2026): every coin, also one to keep out of the spam filter, is in `config/token-matches.json` or the Pendle registry, never in `config/config.json` or in the code.
- **Token config growth**: imports from CoinMarketCap/CoinGecko top lists, Morpho/other-protocol missing-collateral scans (liquidity > $1000), Pharos list. Classify per `docs/assets/asset-classification-methodology.md` (≈$1 → Stablecoin; slowly rising $1–2 → Savings stablecoin; volatile → Other; no reliable price → skip). Import conflict rules: existing config data wins over new imports (CoinMarketCap had priority over CoinGecko); record conflicts in an audit file instead of overwriting; match by contract, not ticker. Depegged stablecoins → Other. Owner decisions so far: tokenised funds and vault shares (BUIDL, mHYPER, MF-ONE, mAPOLLO…) and yBOLD, USDN, stkGHO → Savings stablecoin. Keep chain-specific vaults that are independent assets (e.g. Gauntlet Prime per chain) as separate groups. For each savings stablecoin find a reliable 30-day oracle (Chainlink/RedStone, ERC-4626 share price, protocol NAV adapter) and save it in config, verified at the current block and 30 days ago. No verified source means APR stays unavailable.
- **Pharos**: Safety Score shown as `sUSDai (D)`; ungraded = **NG** ("Not graded"). Risk assessment groups wallet value by grade A→F then NG.
- **Sentence case** (owner rule, 22 Dec 2026): in menu items, page titles, headings, table headers, card labels and buttons only the first word starts with a capital: "Wallet overview", not "Wallet Overview". Names and abbreviations keep theirs (Merkl, Aave v3, Net LBS, APR, P&L).
- **UI conventions**: sort by value high→low; hide zero/empty/dust (< $0.01) items, expired Pendle and checked-empty Merkl sections in collapsed drop-downs; full contract address + link for every market; wrap long table text to fit the screen. Correct external link formats: Fluid `https://fluid.io/<chainId>/borrowing/vaults/<id>`, Curve `https://www.curve.finance/lend/<chain>/markets/<controller>`.
- **Pendle assets registry**: lightweight persistent identities (PT/YT/SY/LP, maturity, relationships) only; no prices/TVL/balances; refreshed at most once per 24 h on wallet requests; lets discovery continue when the Pendle API is down.

## UI layout conventions (from screenshots)

- **Navigation**: left column in three groups. Portfolio: Simple view (opens first, `?section=simple`), Wallet overview (`?section=overview`), History, Net position, Risk assessment. Research: Recommendations, Market discovery, Cookbook, Savings stablecoins, Pegged assets. Monitoring: Alerts. The footer reads "Estimates can change. This monitor does not prevent liquidation."
- **Simple view** is for people who are not experts: everyday words, dollars, few lines. Its wording rules are in the Manifest.
- **Shared parts**: a new protocol uses the existing cards and full-width tables, never a style of its own. Amounts stay on one line, wide tables scroll sideways, fields and buttons of one form share one line.
- **Look**: light warm-neutral background, white rounded cards, muted green accents, DM Sans / Manrope fonts, and one dark card for headline totals. Calm and data-dense, with no flashy colours.
- **Protocol card**: the protocol's logo (`src/ProtocolLogo.tsx`), the "Protocol · Network" title, a one-line coverage scope ("14 verified Aave v4 lending Spokes… Direct holdings only.") and a status badge (**Checked** green / **Partially checked** amber / **Unavailable** red). Below that, a tinted summary band: `Net value · APR ≈ · Monthly NPL ≈ / month`, then `Earned · Paid`, then a one-line assumptions note.
- **Market sub-card**: the market name with an ↗ link, then the contract ("Market contract", "Vault contract", "Market ID") with the full monospace address and link, plus a risk badge (Lower risk / Watch closely / High risk). Next comes a KPI row: Supplied, Borrowed, Net value, Monthly NPL, APR ⓘ, Health factor ⓘ. Under it sits a red→green health-factor gradient bar with a marker.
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

Follow [network-onboarding](../network-onboarding/SKILL.md) or [protocol-onboarding](../protocol-onboarding/SKILL.md). In short: on-chain
reads return positions and coverage flags; services (Morpho Read API, Pendle, Merkl, Curve prices) are used only for discovery and
re-verified on chain; each network and protocol has provenance, a live check with block and date, tests and a document.

## Pitfalls seen before

- Fluid swallows errors and returns zeros: treat all-zero conversions as unavailable. Fluid smart-vault (LP) supply/borrow ratios differ by design.
- Aave v4 liquidation uses the user's `dynamicConfigKey`; Aave Horizon is a separate Ethereum instance.
- Morpho's Read API lists only promoted vaults and answers an unsupported chain with an empty list: use `morphoVaultDirectory` and `requireChain` (`docs/lending/morpho-api.md`).
- Morpho V2 vaults have no creator search (curator/owner only) and return 0 from ERC-4626 `max*`.
- Morpho supply-only markets (supplied loan token, no borrow) display like vaults.
- Curve v1 markets after the 2025-11-12 deprecation are not recommended.
- Public RPCs throttle broad scans and archive reads: dedicated Alchemy endpoints for Base/BSC fixed recurring "interest-bearing token discovery incomplete" warnings.
- Merkl updates every 2 to 8 hours; new positions may not show rewards yet.
