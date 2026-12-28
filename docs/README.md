# DeFiMon documents

Every specification of DeFiMon is in this folder. Examples are invented or use public wallets.

## Specifications

| Document | What it decides | State |
|---|---|---|
| [Options · Price Range](options-paper-trading.md) | BTC and ETH option forecasts, four paper accounts and [Google Drive operations](options/README.md) | Implemented, activation gated |
| [Prediction markets](prediction-markets.md) | Seven-day BTC and ETH forecasts, market consensus, forecasts saved every day and compared with the real price, and the [research archive](prediction-markets/research.md) | v1.2 · Implemented |
| [The DeFiMon Manifest](defimon-manifest.md) | What every transaction means for a wallet's money: ten building blocks, 101 rules, possible losses, Simple view and its wording | built, rules 87 to 101 partly |
| [AMM pools](amm-pool-specification.md) | One way to value a position in any exchange's pool and to say what it earned: ten families of pools, Curve, Uniswap v4 hooks, the tests | being built, exchange by exchange |
| [Yieldbasis](yieldbasis-specification.md) | What a Yieldbasis share is worth, its profit against keeping the coin, a comparison with Uniswap v2 and v3 in rising, falling and calm markets, 13 public test wallets | built |
| [Perps and other derivatives](derivatives-specification.md) | One way to value trades with margin on any exchange, what they earned and how far they are from a forced close; vaults, pools and staking of the same exchanges, Rysk Accumulator; checks that banks and funds use; 47 public test wallets | [built](derivatives-specification.md#building-it) |
| [Lending protocols](lending-specification.md) | One way to say what a deposit or a loan at any lender is worth, what it earns and how far it is from a forced sale; what differed at each lender; which lenders were added and which to add; public test wallets | [in work](lending-specification.md#building-it): steps 1 to 10 are live: every lender on the list is read |
| [Merkl rewards](merkl-rewards-specification.md) | One way to find the Merkl reward of any market, pool, vault or coin, what it really pays, and how Recommendations compares it | approved, [being built](merkl-rewards-specification.md#building-it) |
| [Interest rate models](interest-rate-models.md) | What a loan costs after it is taken, for every lender | built |
| [Monthly questions about addresses](address-questions.md) | How DeFiMon asks who is behind money that came in or went out, and where the answers are kept | built |
| [Institutional UI](institutional-ui-specification.md) | Colors, layout, cards, tables and tests of the website; [how it was done](institutional-ui-implementation.md) | built |
| [Wallet history from transactions](wallet-history-rebuild-algorithm.md) | The full method of the rebuild; [what History shows](wallet-history-months.md) | built |
| [Spam filter](transaction-spam-filter.md) | Which tokens and transactions count in History | built |
| [Rysk options](rysk-finance.md) | Net value and return of options that were sold | built |
| [How coins are classified](asset-classification-methodology.md) | Stablecoin, savings coin or other, and how a coin is identified | in use |

## How it works

- **Pools and coins:** [liquidity pools](liquidity-pools.md), [BTC coins](btc-pegged-assets.md), [Pendle registry](pendle-assets-registry.md),
  [prices from Chainlink](chainlink-usd-valuation.md), [new coin candidates](token-candidates-import.md), [collateral list](collateral-inventory.md)
- **Protocols:** [Hyperliquid](hyperliquid.md), [trading exchanges](trading-exchanges.md) (Lighter, Aster, Arcus, GMX, Boros, Veranta, RISEx, Nado, Polymarket Perps, and the pools of Gains and Ostium), [Lido Lend](lido-lend.md), [Ethena](ethena.md), [Avant rates](avant-rate-sources.md),
  [Morpho data](morpho-api.md), [Morpho vault deposits and withdrawals](morpho-vault-actions.md), [Merkl rewards](merkl-net-value.md)
- **Networks:** [Avalanche](avalanche-support.md), [HyperEVM](hyperevm-support.md), [Optimism](optimism-support.md),
  [Polygon](polygon-support.md), [Robinhood Chain](robinhood-chain.md)
- **Plugins and alerts:** [ChatGPT](chatgpt-plugin.md), [Claude](claude-plugin.md), [alert scheduler](external-alert-scheduler.md)
- **Searches that were run:** [Morpho on Avalanche](morpho-avalanche-discovery.md), [savings coin borrowers](morpho-savings-borrower-scan.md),
  [Pendle PT borrowers](pendle-pt-borrower-scan.md)
- **For AI coding agents:** [skills](skills/README.md)
