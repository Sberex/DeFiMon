# Cookbook

Saved positions with a high APR.

## The page

**Loading speed.** The whole Cookbook is one request (about 1.3 MB of JSON, about 170 KB after the server's compression for 358 positions in December 2026), so it is not paged. Position cards are drawn only when their supply/borrow group is opened, which keeps the first render to the summary, the supplied-assets table and the group list. The server answers from its last copy of the shared Drive/GitHub file and refreshes that copy in the background when it is older than five minutes; only the first request after a server start waits for the shared file.

Cookbook’s top summary shows the displayed position count, distinct source wallets with saved positions, summed position net value, highest snapshot APR, and the strict minimum APR thresholds from `config/config.json`. Wallets retained only as empty deletion records are not counted.

Cookbook summaries count each supplied asset once across the networks matched by exact contracts in `config/token-matches.json`. Unknown contracts remain separate by chain; tickers and identical addresses on different chains do not establish a match. The list sorts intrinsic APR from highest to lowest, with unavailable rates last. The main row uses the asset’s latest saved snapshot; an “Additional networks” dropdown lists only its other networks used in Cookbook positions, including each network’s contract and saved APR. Rates include Pendle PT Implied APY, show 0% when intrinsic yield does not apply, and keep explicitly unavailable rates unknown. Protocol lending rates and incentives are excluded from this asset-level intrinsic rate.

## Which positions are saved

`analysis/cookbook.json` is the data source for Cookbook. After each real wallet lookup, on the website, through the Claude and ChatGPT plugins (since 29 December 2026) or by our own scripts, the server captures lending positions whose **position APR is strictly above the minimum for its asset group and known Health factor is strictly above 1**: monthly NPL × 12 ÷ positive net value. Minimums come from `config/config.json` (`cookbook`):

| Supplied assets (collateral) | Borrowed assets | Setting | Default |
| --- | --- | --- | --- |
| all Stablecoin or Savings stablecoin | any | `minimumAprPercent` | 14% |
| all tagged `_peg: "Savings ETH"` | all `ETH` or `Savings ETH` | `savingsEthMinimumAprPercent` | 5% |
| all tagged `_peg: "Savings BTC"` | all `BTC` or `Savings BTC` | `savingsBtcMinimumAprPercent` | 4% |
| anything else (mixed, unconfigured, supply-only) | | `minimumAprPercent` | 14% |

Asset groups come from exact chain/contract entries in `config/token-matches.json`; tickers never decide. Pendle PT/YT/SY/LP tokens from the Pendle registry (`analysis/pendle-assets.json`) inherit the category and peg of Pendle's explicit underlying asset, matched by its own chain and contract: PT-wstETH supplied against WETH counts as Savings ETH / ETH (5%). A shared SY inherits only when all its pairs name the same underlying; tokens without a registry underlying keep 14%. When any collateral is supplied, only collateral counts as the supply side (the same rule as Cookbook grouping). This is the same calculation used by the dashboard, including verified intrinsic collateral yield and matched Merkl APR. Bad debt positions, zero net value, unreadable APRs and missing, non-finite or at-most-1 Health factors do not create examples. The Health factor rule also filters existing snapshots and merged data. Example/demo mode never writes snapshots.

Each example includes its full source wallet address, protocol, network, asset balances/rates, monthly NPL, APR, risk, source block and snapshot timestamp. Cookbook shows times in GMT and keeps ISO timestamps in JSON. A refresh replaces the same wallet/market snapshot, removes verified closed or below-threshold positions, and retains other wallets. Failed or incomplete reads retain the last verified snapshot with an explicit unverified label; a failed RPC call never proves a position closed. Empty scope records preserve deletions when concurrent writers merge data.

Wallets in `PRIVATE_WALLETS` are never saved here. Readings by the alert monitor and the daily History update add nothing: they only read wallets that are saved already.

## Saving and refreshing

**Live persistence:** add `COOKBOOK_GITHUB_TOKEN` to the Render service’s Environment settings. Use a fine-grained GitHub token restricted to **Sberex/DeFiMon**, with **Contents: Read and write**. Keep it server-only; never use a `VITE_` variable or commit a token. No new RPC keys are required. The server uses GitHub’s Contents API to update only `analysis/cookbook.json`, retries version conflicts and merges snapshots by wallet/protocol/network timestamp. Data commits include `[skip ci] [skip render]`, so new examples do not rebuild or restart the site. GitHub access errors are reported without exposing credentials.

Until that credential is configured, wallet checks update the server’s local JSON and Cookbook displays an explicit persistence notice. **Render’s free filesystem is ephemeral:** unsynced local examples can disappear at restart/redeploy. The committed seed examples remain available. The public Cookbook API is `GET /api/cookbook`; there is no client endpoint for submitting fabricated APRs or positions. Only server-derived wallet results are captured. If the API is down, the page falls back to the public GitHub JSON. Cookbook snapshots never enter the currently viewed wallet’s totals or trigger alternative-market searches.

To refresh the repository JSON locally using the deployed API:

```sh
npm run refresh:cookbook -- --test-cases
npm run refresh:cookbook -- 0xWalletAddress
```

The refresh script retains previous snapshots on a failed address lookup. Review and commit the JSON after a local refresh.
