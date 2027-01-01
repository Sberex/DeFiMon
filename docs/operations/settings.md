# Settings in config.json

The files named here are in the folder `config/`.

Every number that can be tuned is in `config.json`. JSON has no comments, so the line above each setting explains it, under the same name with `//` in front:

```json
{
  "// strategies": "Leveraged strategy search",
  "strategies": {
    "// healthFactor": "Health factor a suggested strategy is worked out for. Closer to 1 gives more APR and more risk",
    "healthFactor": 1.02
  }
}
```

The settings are in 8 categories:

| Category | What it holds | Groups |
|---|---|---|
| 1. Risk and warnings | How risk is judged, and when you are warned | `riskLevels`, `losses`, `exits`, `pooledLoans`, `coinBreaks`, `alerts` |
| 2. Lending, borrowing and strategies | What is searched, suggested and kept in Cookbook | `marketSearch`, `lending`, `loanRates`, `strategies`, `cookbook` |
| 3. Pools, options and exchanges | Positions outside ordinary lending, prediction markets | `liquidityPools`, `uniswap`, `rysk`, `hyperliquid`, `priceTouches`, `outlookSigns`, `longAverages` |
| 4. Prices and yields | Which prices and rates are trusted | `prices`, `savingsRates` |
| 5. History | Saved wallet checks, the monthly profit and loss, saved price forecasts | `walletHistory`, `manifest`, `predictionHistory` |
| 6. Simple view and plugins | Short answers on the website and in Claude and ChatGPT | `simpleView`, `plugins` |
| 7. Data sources | The services DeFiMon asks, and how often | `nodes`, `morpho`, `walletNames`, `dataRefresh` |
| 8. Server and tests | How much the server does at once, how long a sign-in lasts, the report on /marketoutlook, the [admin page](../website/admin.md), and which wallets are kept as test cases | `server`, `signIn`, `marketReport`, `admin`, `testCases` |

- Change the number and leave the names as they are. The unit is the end of the name: `Percent` (14 means 14%), `Usd`, `Seconds`, `Minutes`, `Days`.
- A new setting needs its explanation, and a new group belongs under one of the categories. `npm run check:config` (part of the build) stops at a setting without one, and at numbers that would stop a part of DeFiMon.
- What stays in the code: facts about contracts and networks, units, rounding, the largest accepted size of an answer, and security rules. Coins stay in `token-matches.json`.
- Values can also be changed on the [admin page](../website/admin.md#changing-a-setting), which saves them here as a commit on `main`.
- After a change, deploy the server and the website (a merge to `main` does both).

The examples below leave the explanations out.

## Cookbook APR thresholds

`config.json` is the source of truth for Cookbook discovery and display:

```json
{
  "cookbook": {
    "minimumAprPercent": 14,
    "savingsEthMinimumAprPercent": 5,
    "savingsBtcMinimumAprPercent": 4
  }
}
```

- `minimumAprPercent`: positions whose supplied (collateral) assets are all **Stablecoin** or **Savings stablecoin**. Positions that match none of the three groups also keep this minimum.
- `savingsEthMinimumAprPercent`: supplied assets all tagged `_peg: "Savings ETH"` and borrowed assets all tagged `ETH` or `Savings ETH`. Plain ETH, as Fluid lends it, counts as WETH.
- `savingsBtcMinimumAprPercent`: supplied assets all tagged `_peg: "Savings BTC"` and borrowed assets all tagged `BTC` or `Savings BTC`.

Pendle PT/YT/SY/LP tokens in the Pendle registry inherit the `_category` and `_peg` of their registry `underlyingAsset` (exact chain + contract), so a PT on wstETH follows the Savings ETH rule.

Use percentage units (`14` means 14%, `12.5` means 12.5%). Only positions with total position APR **strictly above** their group's threshold qualify. Values must be finite and non-negative; invalid values fail configuration validation.

The server, refresh script, page filters, summary and explanatory text share this setting. After editing it, deploy/restart the server and rebuild/deploy the frontend (normal deployments do this). Existing snapshots below a raised threshold are hidden immediately by the new build, without making the historical JSON unreadable. Lowering the threshold allows previously stored qualifying snapshots to display again; analyse wallets again to capture positions that were never saved under the previous threshold. `analysis/cookbook.json.minimumApr` is snapshot metadata, not the setting.

## Market search in the plugins

`config.json` also holds what `find_markets` (“Where to lend or borrow” in the Claude and ChatGPT plugins) leaves out. The page Market discovery does not use it.

```json
{
  "marketSearch": { "largestVaults": 12, "minimumVaultUsd": 100000, "minimumAvailableUsd": 10000, "minimumPartialMoveUsd": 100, "reuseMinutes": 10 }
}
```

- `largestVaults`: on Morpho and Euler, how many vaults per network are compared for one coin, largest first (1 to 50). Every vault takes many requests, so a higher number makes the answer slower.
- `minimumVaultUsd`: smaller vaults are left out.
- `minimumAvailableUsd`: markets where less can be borrowed or taken out are left out. A larger `amountUsd` in the question counts instead.
- `minimumPartialMoveUsd`: where a lender's supply cap leaves room for a part of a loan or deposit only, Recommendations and the plugins leave out parts that are worth less.
- `reuseMinutes`: for how long the Recommendations page and the plugins use what was found for a coin or pair again, from 0 (search every time) to 60. One search for a large wallet asks the data providers a few thousand questions, so a lower number costs more of their monthly limits. Without this line it is 10.

An unknown amount is never taken for zero, so such a market stays in the list. Invalid values fail configuration validation. Restart the server after a change.

## Places to lend

What is never suggested as a place to lend, and when an old deposit there is worth less than its claim ([rules 48 to 53 of the Manifest](../accounting/defimon-manifest.md#is-a-place-to-lend-safe-enough-to-suggest-rules-48-to-53)).

```json
{
  "lending": { "highestSupplyAprPercent": 1200, "fullBelowPercent": 0.1, "paidBackFromPercent": 99, "leastOwnPercent": 1, "loansCacheMinutes": 10, "minimumLentUsd": 10000, "minimumFreeUsd": 1000, "ignoreBelowUsd": 1000, "testSaleUsd": 100000, "uncoveredPercent": 1, "brokenVaultPercent": 1, "vaultMarketPercent": 25, "mostSuggestions": 12, "saleCacheMinutes": 30 }
}
```

- `highestSupplyAprPercent`: a lending rate above this is a sign of loans that are not paid back.
- `fullBelowPercent`: with less than this part of its money free, a market counts as full.
- `paidBackFromPercent` (above 0, up to 100): when the borrowers of a failed market can pay back at least this part of a deposit, it counts in full. Under it, only that part is net value and its interest is not income (rules 88 and 89). Prices of two services can differ by about a percent, so 100 would mark sound deposits.
- `leastOwnPercent` (0 or more): when own money is less than this part of what a position supplies, no APR is shown for it (rule 95).
- `loansCacheMinutes`: how long the list of a market's loans is kept. It is read only for markets that look failed.
- `minimumLentUsd`, `minimumFreeUsd`: smaller markets, and markets where all lenders together could take out less, are left out.
- `ignoreBelowUsd`: Morpho markets and vaults with less than this are not read, which saves most of the search time. They are not listed as left out.
- `testSaleUsd`: the largest sale of collateral that is tested. Smaller markets are tested with all their loans. A market on the lender's own list that fails is suggested with a caution, because the issuer may be the only buyer of its collateral.
- `uncoveredPercent`: how much larger than everything pledged the loans may be.
- `brokenVaultPercent`: how much of a vault may be in markets that fail. `vaultMarketPercent`: a market with more of the vault than this gets the sale test.
- `mostSuggestions` (1 to 50): the highest rates are tested first, until this many places passed for one coin, lender and network. A higher number makes the search slower.
- `saleCacheMinutes`: how long the answer of a sale test is kept, for suggested markets and for the collateral of failed ones. While the exchanges do not answer, a failed market keeps the last answer of the same day.

Invalid values fail configuration validation. Restart the server after a change.

## Liquidity pools

```json
{
  "liquidityPools": { "minimumPoolUsd": 10000 }
}
```

- `minimumPoolUsd`: on every exchange except Uniswap, pools with less than this inside are left out, because anyone can move the price in a tiny pool. The daily list of pools ([`analysis/pool-catalog.json`](../../analysis/pool-catalog.json)) and the wallet check both read this number. Uniswap v2 has its own `uniswap.v2MinimumPoolLiquidityUsd` (1,000); positions in Uniswap v3 and v4 are always shown.

Which exchanges are read, on which networks and by which contracts, is in `pools` of `config/protocols/<exchange>.json`.

How a position is valued and how its profit is worked out: [liquidity pools](../amms/liquidity-pools.md). Restart the server and refresh the pool list after a change.

## Who supplies the blockchain data

DeFiMon asks these in turn. The next one is asked only when the one before can't answer:

1. the configured provider of the network, usually Alchemy (`ETHEREUM_RPC_URL`, `BASE_RPC_URL` and so on);
2. the same Alchemy address with the backup key, when `BACKUP_RPC` holds one (the key alone, or a whole Alchemy address);
3. free public nodes, listed for each network in [`server/nodes.ts`](../../server/nodes.ts).

A key is left alone when Alchemy says that its month is used up or that it is not valid. After "too many requests in this second" the next one answers for a second. A provider that is neither Alchemy nor in the list stays alone, so an own node never sends wallet addresses elsewhere.

```json
{
  "nodes": { "alchemyAgainMinutes": 10, "unreachableMinutes": 2 }
}
```

- `alchemyAgainMinutes`: a refused key is tried again after this time, so DeFiMon goes back to it by itself.
- `unreachableMinutes`: a node that gave no answer in 15 seconds, or failed three times in a row, is left alone for this long.

`GET /api/health` says whose turn it is on Ethereum in `nodes`: `main`, `backup` or `public`. On public nodes everything that only Alchemy can list is marked as partial, such as unknown Uniswap positions. History needs Alchemy's list of a wallet's transactions, so it uses the two keys only: without them a rebuild stops and the last good History stays. Its GitHub workflow takes the backup key from the repository secret `BACKUP_RPC`.

Only nodes that refuse an old block they don't have may be added to the list. One that answers it with today's state would make 30-day results wrong without an error.

## The rate after a loan

A loan raises the rate of the pool it is taken from. How the rate rises is part of each protocol's description (`loanRates` in `config/protocols`, [specification](../lending/interest-rate-models.md)). `config.json` holds what is the same for all of them.

```json
{
  "loanRates": { "laterDays": 7, "toleranceShare": 0.02, "tolerancePoints": 0.1, "monthFigureKnownPercent": 50 }
}
```

- `monthFigureKnownPercent` (above 0, up to 100): the APR of the last 30 days stands beside the wallet's APR when the rates of at least this part of its net value are known for those days (Manifest rule 96).
- `laterDays`: rates that move by themselves (Morpho, Lido, Lista, some Euler vaults) are also shown this many days after the loan (1 to 365).
- `toleranceShare` and `tolerancePoints`: a model is used only when it gives today's rate within the larger of the two, 2% of the rate or 0.1 percentage points. Otherwise the rate after the loan is shown as not known.

Invalid values fail configuration validation. Restart the server and publish the page after a change.

## Wallet history: manual save spacing

Not in use: saved copies of wallet checks were given up on 17 December 2026, and [History](../history/wallet-history-months.md) is rebuilt from transactions. The setting is still in the file.

```json
{
  "walletHistory": {
    "manualSaveMinimumIntervalMinutes": 60
  }
}
```

When "Save wallet history" is on, a person's own **Check wallet** / **Refresh** adds an extra history file (`reason: "manual"`). That extra file is saved only when at least this many minutes have passed since the wallet's last manual save; earlier refreshes still show fresh numbers but are not saved. Scheduled saves are not affected. Whole minutes from 1 to 43200; 60 when the key is missing. Restart (redeploy) the server after a change.
