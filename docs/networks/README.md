# Networks

| Network | Key | Chain ID | Native coin | Page |
|---|---|---|---|---|
| Ethereum | `ethereum` | 1 | ETH | [protocol coverage](../lending/protocol-coverage.md) |
| Plasma | `plasma` | 9745 | XPL | [Plasma](plasma.md) |
| Arbitrum | `arbitrum` | 42161 | ETH | [Arbitrum](arbitrum.md) |
| Base | `base` | 8453 | ETH | [Base](base.md) |
| Binance Smart Chain | `bsc` | 56 | BNB | [Binance Smart Chain](binance-smart-chain.md) |
| Arc | `arc` | 5042 | USDC | [Arc](arc.md) |
| Monad | `monad` | 143 | MON | [Monad](monad.md) |
| Avalanche | `avalanche` | 43114 | AVAX | [Avalanche](avalanche-support.md) |
| HyperEVM (Hyperliquid) | `hyperevm` | 999 | HYPE | [HyperEVM](hyperevm-support.md) |
| Robinhood Chain | `robinhood` | 4663 | ETH | [Robinhood Chain](robinhood-chain.md) |
| Polygon | `polygon` | 137 | POL | [Polygon](polygon-support.md) |
| Optimism | `optimism` | 10 | ETH | [Optimism](optimism-support.md) |

Which lender is read on which network: [protocol coverage](../lending/protocol-coverage.md). How to add a network: [network-onboarding](../skills/network-onboarding/SKILL.md).

## All networks in one check

Enter your wallet address and select **Check wallet** to read **all networks together**. Results are grouped by protocol, with the networks inside each group. Coins in the wallet are checked on every network. Each card labels its blockchain. No network selector is needed.

The summary totals add priced positions from all networks. Collateral, health factors, and liquidation estimates remain independent for each position; collateral on one network never protects borrowing on another. Health factors are shown with four decimals (for example 1.0123) on position cards, in the Positions table and in Risk watch; positions without a native health factor still show —. Risk watch lists the five most severe items: liquidatable, then high risk, then watch closely, then risk unavailable; within each level the lowest health factor comes first (positions without a native health factor, such as Fluid vaults, go last), then the largest debt. The rest are counted with a link to Risk assessment. Each network has its own displayed block and check time. Refresh updates all networks for the displayed wallet. If one provider fails, other networks remain visible and the failed network shows unknown balances. Example mode is explicitly fictional and includes empty Base and BSC accounts without changing its sample totals.

The website requests `/api/portfolio/0xYourWalletAddress?chain=all`, which returns every protocol/network reader in display order and a separate `networks` snapshot for each chain. A failed network has no block number and explicit error cards; it is not a verified empty wallet. Per-network API access remains available with the key from the table above, for example `chain=base`; omitting `chain` continues to use Ethereum for compatibility. Health reports configuration presence, not successful blockchain access.
