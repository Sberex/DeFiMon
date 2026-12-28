# Unexpired Pendle PT collateral borrower scan

Started: 2026-12-12T09:07:56.616Z. Last checkpoint: 2026-12-12T09:40:04.662Z. Wallet processing: **finished**. Full discovery/valuation coverage: **false**.

All configured supported lending protocols/chains; exact unexpired Pendle PT collateral addresses from the frozen registry selection. Native Morpho CreateMarket scans avoid the active public API retry window. Exhaustive current native borrower debt reconciliation. Top 3 distinct owners per physical market; no liquidity minimum. All selected wallets analysed across supported networks through Wallet Overview, verified APR >14%, health factor >1, positive equity, no bad debt; no duplicate wallets or positions.

Top three distinct owners by aggregate borrowed amount per fully verified physical PT-collateral market. Repeated routes, debt reserves and smart-account claims are deduplicated. Pools with incomplete route rankings are reported and excluded from top-three claims.

## Results

| Measure | Count |
|---|---:|
| Unexpired registry PT identities selected | 83 |
| PT collateral assets with matching on-chain maturity | 17 |
| Discovered physical markets | 23 |
| Collateral/debt routes examined | 28 |
| Fully reconciled market rankings | 4 |
| Incomplete market rankings | 19 |
| Distinct borrower addresses in verified indexes | 8 |
| Top-three owner selections before wallet deduplication | 9 |
| Unique selected wallets | 7 |
| Wallets checked through all-network Overview | 7 |
| Position records examined | 62 |
| Verified borrowing positions | 52 |
| Positions qualifying above 14% APR and health factor above 1 | 20 |
| New Cookbook positions | 5 |
| Existing qualifying Cookbook positions refreshed | 15 |
| Wallet-history entries updated | 7 |
| New wallet-history addresses | 2 |
| Wallets with at least three verified borrowing positions | 5 |
| New test-case addresses | 0 |
| Wallets with incomplete protocol coverage | 7 |
| Wallets with incomplete or unrecorded reward coverage | 6 |

## Markets by protocol

| Protocol | Discovered physical markets | Fully ranked | Unique selected wallets | Wallets checked |
|---|---:|---:|---:|---:|
| Aave Horizon | 0 | 0 | 0 | 0 |
| Aave v3 | 1 | 0 | 0 | 0 |
| Aave v4 | 0 | 0 | 0 | 0 |
| Compound | 0 | 0 | 0 | 0 |
| Curve LlamaLend | 0 | 0 | 0 | 0 |
| Euler | 1 | 0 | 0 | 0 |
| Fluid | 0 | 0 | 0 | 0 |
| Lista DAO | 1 | 0 | 0 | 0 |
| Morpho | 20 | 4 | 7 | 7 |
| Spark | 0 | 0 | 0 | 0 |

## Markets by network

| Network | Physical markets | Routes | Ranked routes |
|---|---:|---:|---:|
| Ethereum | 15 | 15 | 1 |
| Plasma | 0 | 0 | 0 |
| Arbitrum | 1 | 1 | 1 |
| Base | 0 | 0 | 0 |
| Binance Smart Chain | 1 | 1 | 0 |
| Arc | 0 | 0 | 0 |
| Monad | 6 | 11 | 2 |
| Avalanche | 0 | 0 | 0 |

## Coverage and accounting

Catalogs: **38 complete**, **3 partial**, **0 failed** across 41 protocol/network checks. Top-three selections are withheld for 19 physical markets with incomplete borrower rankings (24 failed routes).

The prior Morpho API Retry-After window was honoured. Native CreateMarket logs were attempted; unavailable history providers were replaced by explicit current-state checks against known market identities, with partial catalog coverage retained. Additional markets, Morpho vaults and associated-vault wallet discovery may be missing.

Every selected wallet is checked once across supported networks with the Wallet Overview readers, current prices, live PT implied APY and verified Merkl incentives. Incomplete networks, rates and positions are reported as unknown. The per-network batch lookup budget is 180000 ms; unavailable reward/campaign checks are bounded and unverified incentives are excluded. Readable positions can qualify only when their own prices, rates and health are verified. Saved historical balances and rates were not substituted.

Cookbook eligibility requires APR strictly above 14%, health factor above 1, positive net value and no configured bad debt. All qualifying positions in each selected wallet are considered, including other collateral assets and protocols. Existing entries are refreshed rather than duplicated. Wallet history preserves manual collateral prices and alert preferences. Test cases require at least three actual borrowing positions, not token rows or deposits; qualifying addresses already listed are retained.

Sky, Ethena, Uniswap and Pendle integrations have no supported collateralized borrowing markets. Protocol wallet counts can overlap; the total wallet count is deduplicated. Exact native integer debt is used for single-token rankings. Multi-token pools require verified USD conversions, and repeated debt claims across collateral routes count once.

Validation: [cross-file audit](../../analysis/pendle-pt-borrower-scan-audit.json) passed, including exact top-three selection, duplicate checks and preserved liquidation/alert settings.

Evidence: [pendle-pt-borrower-scan.json](../../analysis/pendle-pt-borrower-scan.json). Outputs: [Cookbook](../../analysis/cookbook.json), wallet history and test cases (private, in Google Drive). [Method and resume instructions](pendle-pt-borrower-scan.md).
