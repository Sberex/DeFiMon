# Avalanche C-Chain support

Avalanche C-Chain (chain ID **43114**, native currency **AVAX**) participates in combined wallet discovery, network/protocol breakdowns, Net value and monthly income, configured token matching, market search, Cookbook grouping, safety grades, alerts, Merkl rewards and supported vault actions. Avalanche is registered once in the intrinsic-rate network roster; existing Avalanche Avant rate sources continue to work.

The public default is `https://api.avax.network/ext/bc/C/rpc`. Set `AVALANCHE_RPC_URL` for another mainnet provider. Optional `AVALANCHE_ARCHIVE_RPC_URL`, `AVALANCHE_LOGS_RPC_URL` and `AVALANCHE_TRACE_RPC_URL` support historical rate/fee calculations and borrower indexing. Run `npm run check:avalanche -- 0xWalletAddress` for a network-only read. Provider failures remain unknown rather than verified zero balances. Contract addresses are never borrowed from a different chain.

## In DeFiMon

Avalanche is included in combined wallet scans, totals, network breakdowns, market discovery, Cookbook, alerts and Merkl rewards. Supported integrations are **Aave v3, Aave v4, Morpho, Euler v2, Spark Savings and Uniswap v2/v3/v4**. Existing configured Avalanche token addresses and intrinsic-rate sources are reused. Set `AVALANCHE_RPC_URL` to override the public default; historical reads can use the optional archive/log/trace endpoints.

## Supported integrations

| Integration | Avalanche deployment source | Scope |
|---|---|---|
| Aave v3 | [Official address book](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Avalanche.sol) | Main lending pool, receipts, oracle prices and eMode search |
| Aave v4 | [Official address book](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV4Avalanche.sol) | MAIN, FOREX, AVAX CORRELATED and ETHENA ECOSYSTEM lending spokes; eight tokenization spokes; treasury excluded |
| Morpho | [Official deployed addresses, Avalanche tabs](https://docs.morpho.org/get-started/resources/addresses/) | Core `0x895383274303AA19fe978AFB4Ac55C7f094f982C`; native position/accounting/oracle verification after indexed discovery; Vault V2 factory, adapter factories and audited deposit/withdraw bundle |
| Euler v2 | [Official core addresses](https://github.com/euler-xyz/euler-interfaces/blob/master/addresses/43114/CoreAddresses.json) | EVC subaccounts and factory-verified vaults |
| Spark Savings | [Official address registry](https://github.com/sparkdotfi/spark-address-registry/blob/master/src/Avalanche.sol) | spUSDC Vault V2 `0x28B3a8fb53B741A8Fd78c0fb9A6B2393d896a43d`; no SparkLend borrowing pool |
| Uniswap v2/v3/v4 | [Official SDK addresses](https://github.com/Uniswap/sdks/blob/main/sdks/sdk-core/src/addresses.ts) | Native LP/NFT balances and accrued fees; 30-day result against holding |

Morpho indexed markets, deposits and owner/curator roles depend on the public Morpho API. A deployed native core does not prove that every indexer query is available. Native contract validation does not substitute for complete indexed wallet discovery, and failed discovery is shown as unavailable. The existing research API backoff was respected during validation; no alternate Morpho API endpoint was used.

Compound v3, Fluid, Lista and Curve LlamaLend have no deployment enabled on Avalanche in these integrations. Curve DEX and legacy Aave v2 are separate products, not implicitly handled by their lending/v3 adapters. Pendle's published Avalanche deployment contains bridged/cross-chain infrastructure, but no verified native V2 market/PY factories; native Pendle catalog and LP scans are therefore not requested on this chain. Configured and registered token balances remain eligible for normal wallet detection.

## Pricing and discovery

AVAX and WAVAX are separate native/ERC-20 balances, priced from observed sources. Six-decimal USDC is read in its own native precision. Aave's Avalanche oracle is used when available; DefiLlama current/historical prices use its **`avax:`** namespace, including historical native AVAX valuations.

Uniswap v3 ownership is read natively. Uniswap v2 can scan the verified factory when ownership hints are unavailable. Uniswap v4 can obtain transfer candidates through the Avalanche Routescan log API. Candidate NFT IDs must still reconcile to native NFT counts and `ownerOf` at the snapshot block. Incomplete discovery remains partial; hints never supply cached balances or fees.

## Read-only validation

On 2026-12-12, block **102907242** verified bytecode at **23** integration contracts. Native getters returned 18 Aave v3 reserve assets, four Aave v4 reserve counts (7/3/2/4), 251 Euler factory entries, 12,268 Uniswap v2 pairs, Spark's native USDC asset and the expected Uniswap v4 PoolManager. Spark's observed VSR was one RAY, representing a current 0% base rate.

At block **102907436**, the official Spark Avalanche ALM proxy was checked without writing wallet history, Cookbook or test cases. Aave v3 returned a funded USDC deposit; Aave v4, Euler, Spark and all three Uniswap versions returned verified empty holdings for that sample. Wallet receipt balances were excluded from liquid wallet totals. This is a sample, not a complete market or borrower ranking.

The machine-readable evidence is in [avalanche-validation.json](../../analysis/avalanche-validation.json). Contract code hashes and native view results are observations at those blocks, not guarantees of future connectivity, balances or rates.

Four additional Morpho periphery contracts (Vault V2 factory, deposit/withdraw bundle and both adapter factories) had deployed bytecode at block **102907900**. The V2 factory rejected a non-vault address using its native `isVaultV2` view. Recent Borrow-event probes through the public RPC returned `InvalidParamsRpcError`; this provider was not demonstrated to support complete historical borrower/log discovery. A suitable logs/archive provider is required when those reads fail.
