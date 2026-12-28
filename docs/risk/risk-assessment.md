# Risk assessment and safety grades

## Safety grades beside coin names

Stablecoin and Savings stablecoin asset names show the current Pharos grade inline, for example **sUSDai (D)**, in wallet balances, lending/deposit tables, Alerts, recommendations, Cookbook and Market discovery. Grades match exact configured chain/contract identities; other asset categories are unchanged. **(NG)** means Not graded or temporarily unavailable, with details on hover. A shared lazy-loaded grade feed prevents one request per asset; refreshing grades in Risk assessment updates these labels throughout the dashboard. Search keys, amounts and financial calculations remain unchanged.

Pendle **PT and YT inherit the Pharos grade of their underlying asset**, using Pendle's explicit `underlyingAsset` chain ID and contract address. For example, PT USD3 (USDC) and YT USD3 (USDC) inherit USD3, not their USDC accounting/pricing currency. This applies to wallet tables, Pendle cards, collateral/deposit tables, Cookbook/discovery labels and Risk assessment allocation. The hover text identifies the inherited base asset, and Risk assessment links to its Pharos page. PT, YT and base-token quantities remain separate holdings with unchanged USD values and yield calculations. Missing or conflicting base identities display NG. Symbol prefixes only initiate a lookup; they never establish identity or a grade.

`GET /api/pendle-safety-assets/:network` projects the already-cached official Pendle catalog into compact market/PT/YT/base-contract records on supported Pendle networks. The browser coalesces lookups per chain for five minutes and can fall back to Pendle's public CORS-enabled catalog if the backend route is unavailable. All pages must be complete before fallback data is accepted; duplicate token records with different base identities are excluded rather than assigned an arbitrary grade.

## Assets by Safety Score

Risk assessment starts with **Assets by Safety Score**, before Bad debt. It groups direct wallet balances and personally supplied lending assets by exact configured chain/contract identity and the `Safety Score` Pharos page ID. Grades follow **A+, A, A−, B+, …, F**, then **Not graded**. Each row shows known gross USD value, its percentage of all known asset value and expandable assets/holdings. Borrowings are liabilities and are not added to or subtracted from this asset allocation. Bad debt supplies remain included for risk review, while receipt tokens already excluded by wallet readers are counted only through protocol holdings. Managed-vault TVL and unclaimed rewards are not personal supplied balances.

Unpriced holdings remain visible and are excluded from USD sums. A native supplied total may value a single unknown component; if several components cannot be allocated, the known remainder is shown separately as **Unallocated supplied value** under Not graded. Partial checks are labeled. Asset grades do not rate a lending protocol, collateral market, liquidation risk or loss recovery, and the breakdown does not alter overview totals.

## Questions on the page

**Is something wrong today?** on Risk assessment lists positions with closed withdrawals, a market price under the value DeFiMon counts, a lending pool that is almost fully lent out, or little time before a forced sale ([how it works](../accounting/defimon-manifest.md#is-something-wrong-today)).

**What could you lose?** on Risk assessment shows possible losses in dollars: an average year, a bad month for crypto, a broken issuer, price falls, and loans whose pool fills up ([how it works](../accounting/defimon-manifest.md#what-could-you-lose)).

**Try a step before you take it** on Risk assessment compares a loan with and without a planned step (borrow, loop, repay, add or take out collateral) under the same price fall, at the loan rate the step leads to, and says what a swap or a bridge puts at risk ([how it works](../accounting/defimon-manifest.md#try-a-step-before-you-take-it)).

**Can you get out today?** tests every coin worth $1,000 or more at the wallet's whole amount: whether its vault redeems it now, and what a sale of all of it brings ([how it works](../accounting/defimon-manifest.md#can-you-get-out-today)). `POST /api/exits` takes up to 30 coins with their network, contract address, amount and the contracts that hold them. KyberSwap and Pendle are asked for prices with the coin and a rounded amount; the wallet address is not sent to them. Settings: `exits` in `config/config.json`.

### What a sale of the collateral brings

**What a sale of the collateral brings** (`loanSales` in `src/exits.ts`). Under "Can you get out today?" Risk assessment compares each loan with what the exchanges pay for all of its collateral at once, price drop included, and names the loans that this would not pay back. Loans with the same collateral share one sale.

## Where the grades come from

`GET /api/safety-grades` reads Pharos's free public `https://api.pharos.watch/api/safety-grades` feed; no API key or wallet address is sent. Successful reads share a ten-minute server cache, failures retry after one minute, and invalid, held, future-dated or more-than-72-hour-old publications are rejected. The page shows the publication time and methodology. Missing config links, Pharos NR entries, unavailable feed results and unknown grades are Not graded; a source outage is explicitly distinguished from a genuine NR assessment. Refresh grades retries without rerunning wallet RPC reads. The panel loads only when Risk assessment is opened.

Pharos `pipeline-gap` entries are supported without invalidating other rated tokens. If the API route is missing during a Render/Pages deployment mismatch, or a live read fails, the browser falls back to [analysis/pharos-safety-grades.json](../../analysis/pharos-safety-grades.json) via GitHub's public CORS-enabled raw host. Pharos's direct API is not used from browsers because it does not allow this site's origin. The existing five-minute monitoring workflow refreshes that file once every 24 hours (a missing, damaged or expired copy at once) from the free feed, without restarting the Render server, which does not read it. The workflow validates the feed, skips unchanged data and never replaces a newer publication with an older one. The page labels fallback data **GitHub feed snapshot**, shows the original publication time, and applies the same 72-hour freshness limit. A refresh failure retains the previous snapshot and does not block market monitoring.
