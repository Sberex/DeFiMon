# DeFiMon documents

Every document of DeFiMon is in this folder, one subfolder for each topic. Examples are invented or use public wallets.

[Accounting](#accounting) · [Lending](#lending) · [AMMs](#amms) · [Derivatives](#derivatives) · [Options](#options) · [Prediction markets](#prediction-markets) · [Assets](#assets) · [Rewards](#rewards) · [Networks](#networks) · [Risk](#risk) · [Markets](#markets) · [History](#history) · [Alerts](#alerts) · [Plugins](#plugins) · [Website](#website) · [Operations](#operations) · [Research](#research) · [Skills](#skills)

## Accounting

| Document | What it holds | State |
|---|---|---|
| [The DeFiMon Manifest](accounting/defimon-manifest.md) | What every transaction means for a wallet's money: ten building blocks, 101 rules, possible losses, Simple view and its wording | built, rules 87 to 101 partly |
| [How values are calculated](accounting/calculations.md) | Rules for Net value and liquidation estimates that hold for every lender | built |
| [Monthly interest, NPL and APR](accounting/interest-and-npl.md) | From rates to monthly income and APR, today's and of the last 30 days | built |
| [Net position](accounting/net-position.md) | Net position, Stablecoin leverage, Net LBS | built |

## Lending

| Document | What it holds | State |
|---|---|---|
| [Protocol coverage](lending/protocol-coverage.md) | Which lender is read on which network, and what is left out | built |
| [Lending specification](lending/lending-specification.md) | One way to say what a deposit or a loan at any lender is worth, what it earns and how far it is from a forced sale; public test wallets | [in work](lending/lending-specification.md#building-it): steps 1 to 10 are live, every lender on the list is read |
| [Interest rate models](lending/interest-rate-models.md) | What a loan costs after it is taken, for every lender | built |
| [Current interest rates](lending/current-rates.md) | How Supply APR and Borrow APR are read | built |
| [LLTV and liquidation prices](lending/liquidation.md) | Liquidation limits, prices with several collateral coins, health factor at the market's price | built |

One page for each lender: [Aave and pools with its code](lending/aave.md), [lenders with Compound v2's code](lending/compound-v2-lenders.md), [Cooler Loans](lending/cooler-loans.md), [Curvance](lending/curvance.md), [Curve LlamaLend](lending/curve-llamalend.md), [Dolomite](lending/dolomite.md), [Euler](lending/euler.md), [Fluid](lending/fluid.md), [Lido Lend](lending/lido-lend.md), [Lista DAO](lending/lista-dao.md), [Morpho](lending/morpho.md), [Morpho Midnight](lending/morpho-midnight.md), [Spark](lending/spark.md).

More about Morpho: [Read API](lending/morpho-api.md), [vault deposits and withdrawals](lending/morpho-vault-actions.md), [discovery on Avalanche](lending/morpho-avalanche-discovery.md).

## AMMs

| Document | What it holds | State |
|---|---|---|
| [AMM pool specification](amms/amm-pool-specification.md) | One way to value a position in any exchange's pool and to say what it earned: ten families of pools, Curve, Uniswap v4 hooks, the tests | being built, exchange by exchange |
| [Liquidity pools](amms/liquidity-pools.md) | How each exchange is read and what the page shows | built |
| [Uniswap](amms/uniswap.md) | How v2, v3 and v4 positions are found and valued | built |
| [Yieldbasis](amms/yieldbasis-specification.md) | What a share is worth, its profit against keeping the coin, a comparison with Uniswap, 13 public test wallets | built |

## Derivatives

| Document | What it holds | State |
|---|---|---|
| [Perps and other derivatives](derivatives/derivatives-specification.md) | One way to value trades with margin on any exchange, what they earned and how far they are from a forced close; vaults, pools and staking; 47 public test wallets | [built](derivatives/derivatives-specification.md#building-it) |
| [Trading exchanges](derivatives/trading-exchanges.md) | Lighter, Aster, Arcus, GMX, Boros, Veranta, RISEx, Nado, Polymarket Perps, and the pools of Gains and Ostium | built |
| [Hyperliquid](derivatives/hyperliquid.md) | Trades, vaults, coins, lending and staked HYPE on Hyperliquid's own exchange | built |
| [Rysk options](derivatives/rysk-finance.md) | Net value and return of options that were sold | built |

## Options

| Document | What it holds | State |
|---|---|---|
| [Options · Price Range](options/options-paper-trading.md) | BTC and ETH option forecasts and four paper accounts | implemented, activation gated |
| [Improved options method](options/improved-method.md) | Option prices only, hours weighted by activity, more contracts; its history test and paper test beside the first method | built |
| [Operating guide](options/README.md) | How the two paper workers are run and where their data is kept | implemented, activation gated |

This folder also holds the settings and scripts that the server and the tests use.

## Prediction markets

| Document | What it holds | State |
|---|---|---|
| [Prediction markets](prediction-markets/prediction-markets.md) | Seven-day BTC and ETH forecasts, saved every day and compared with the real price | v1.2, implemented |
| [Research archive](prediction-markets/research.md) | The studies behind the method | archive |

## Assets

- **All coins:** [token registry](assets/token-registry.md) (the format of `token-matches.json`), [how coins are classified](assets/asset-classification-methodology.md), [wallet tokens](assets/wallet-tokens.md)
- **Prices and yield:** [prices from Chainlink](assets/chainlink-usd-valuation.md), [yield of savings and staked coins](assets/savings-rates.md)
- **Pendle:** [PT, YT and pools](assets/pendle.md), [assets registry](assets/pendle-assets-registry.md)
- **Single coins and issuers:** [BTC coins](assets/btc-pegged-assets.md), [Ethena](assets/ethena.md), [Avant](assets/avant-rate-sources.md), [Sky](assets/sky.md), [Re Protocol, Axis and 3Jane](assets/re-axis-3jane.md)
- **Finding new coins:** [candidates](assets/token-candidates-import.md), [collateral list](assets/collateral-inventory.md)

## Rewards

- [Merkl rewards specification](rewards/merkl-rewards-specification.md): one way to find the reward of any market, pool, vault or coin, and what it really pays (approved, [being built](rewards/merkl-rewards-specification.md#building-it))
- [Merkl and other rewards](rewards/merkl-rewards.md): how rewards reach Net value and the rates
- [Merkl rewards in Net value](rewards/merkl-net-value.md)

## Networks

[All networks](networks/README.md): [Arbitrum](networks/arbitrum.md), [Arc](networks/arc.md), [Avalanche](networks/avalanche-support.md), [Base](networks/base.md), [Binance Smart Chain](networks/binance-smart-chain.md), [HyperEVM](networks/hyperevm-support.md), [Monad](networks/monad.md), [Optimism](networks/optimism-support.md), [Plasma](networks/plasma.md), [Polygon](networks/polygon-support.md), [Robinhood Chain](networks/robinhood-chain.md)

## Risk

- [Risk levels](risk/risk-levels.md): which health factor gets which label
- [Risk limits from past prices](risk/risk-thresholds-study.md): how the limits of each kind of loan were measured
- [Risk assessment](risk/risk-assessment.md): safety grades and the questions on the page
- [Bad debt](risk/bad-debt.md): loans that are not counted, and deposits that borrowers can't pay back in full

## Markets

- [Recommendations](markets/recommendations.md): cheaper loans and better places to lend, the rate after a loan or deposit, supply caps
- [Market discovery](markets/market-discovery.md): search without a wallet, BTC and ETH markets
- [Leveraged strategies](markets/leveraged-strategies.md): strategy search, Aave eMode, the largest positions
- [Cookbook](markets/cookbook.md): saved positions with a high APR
- [Daily market archive](markets/market-archive.md): a private file a day with option prices, loan rates, coin yields and rewards, for tests of strategies

## History

- [History, month by month](history/wallet-history-months.md): what the page shows and how the daily run works
- [Rebuild algorithm](history/wallet-history-rebuild-algorithm.md): the full method
- [Spam filter](history/transaction-spam-filter.md): which tokens and transactions count
- [Monthly questions about addresses](history/address-questions.md): who is behind money that came in or went out

## Alerts

- [The eight Telegram alerts](alerts/telegram-alerts.md): what each one says, when it is sent, and the tests behind the rules
- [Alerts](alerts/alerts.md): how the checks run, the files behind them, and Telegram delivery
- [External scheduler](alerts/external-alert-scheduler.md): how the five-minute check is started

## Plugins

[ChatGPT](plugins/chatgpt-plugin.md), [Claude](plugins/claude-plugin.md)

## Website

- [Dashboard](website/dashboard.md): sections, page addresses, wallet names (ENS)
- [Market outlook](website/market-outlook.md): the yearly report in exchange for a wallet sign-in
- [Admin page](website/admin.md): who uses DeFiMon and how, what fails, and changing the settings
- [Where people come from](website/where-people-come-from.md): what is saved about the way a visitor got here, and links for posts
- [Institutional UI specification](website/institutional-ui-specification.md): colors, layout, cards, tables and tests; [how it was done](website/institutional-ui-implementation.md)

## Operations

- [Local development](operations/local-development.md): run and test
- [Deployment](operations/deployment.md): GitHub Pages, Render, custom domain
- [Settings](operations/settings.md): every group in `config.json`
- [Data files](operations/data-files.md): what is saved in Google Drive and on GitHub
- [Signing in with a wallet](operations/wallet-sign-in.md): how owners open their private pages, "Only me"
- [Privacy, security and analytics](operations/privacy-and-security.md)

## Research

- [Borrowers with savings coins as collateral](research/savings-borrower-research.md), [report](research/savings-borrower-scan-report.md)
- [Borrowers with Pendle PTs](research/pendle-pt-borrower-scan.md), [report](research/pendle-pt-borrower-scan-report.md)
- [Borrowers in Morpho's savings markets](research/morpho-savings-borrower-scan.md)

## Skills

[Skills for AI coding agents](skills/README.md)
