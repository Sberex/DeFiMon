# Inventory of unconfigured lending collateral

Run the read-only scanner from the repository root:

```sh
npx tsx scripts/discover-protocol-missing-collateral.ts
```

Output: [`analysis/non-morpho-missing-collateral.json`](../../analysis/non-morpho-missing-collateral.json).

The scanner never requests a wallet, calls the portfolio endpoint, changes token configuration, updates the Pendle registry, signs a message or sends a transaction. Normal server RPC variables are used; provider URLs and credentials are not saved in the output.

## Scope and identities

The scan covers DeFiMon's seven Wallet overview networks and every borrowing-capable protocol deployment configured for those networks: Aave v3/v4, Aave Horizon, Compound, Fluid, Euler, Spark, Lista DAO and Curve LlamaLend. It inventories native catalogs, including all configured Aave v4 lending Spokes, Comet deployments, Fluid vaults, Curve factories, Lista's paginated official catalog and Euler factory pages. It does not use a wallet's existing positions as the market catalog or apply the interactive search's 45-second time limit.

Morpho-wide market discovery is excluded. Spark's explicitly supported isolated markets remain in scope under Spark and are identified as using Morpho infrastructure. Sky earn products, Pendle products and Uniswap AMM pools have no comparable collateralized borrowing-liquidity measure and are listed as non-applicable in the report.

An asset qualifies as missing only if its **chain ID and exact contract address** are absent from **both**:

- `config/token-matches.json`;
- every explicit token identity in `analysis/pendle-assets.json`, including PT, YT, SY, LP, accounting/underlying assets, redemption assets and yield tokens.

Symbols are never used to infer token equivalence. A same-symbol contract on another chain does not exclude an asset. Native Fluid token sentinels are normalized to that network's wrapped native token.

Euler can accept a direct ERC-20 or vault-share collateral contract. A verified vault's underlying is recorded as the supply asset, with the accepted share contract recorded separately. Direct ERC-20 collateral is recorded directly. Receipt-vault routes are not merged solely because their underlying asset matches.

## Liquidity and evidence

Keep a route only when **available borrowing liquidity × an observed loan-token USD price is strictly greater than $1,000**. Available liquidity is not collateral TVL or total supplied assets. Do not assume a stablecoin peg.

- Aave: available underlying/virtual balances or GHO facilitator headroom, limited by reserve borrow caps. Active collateral and debt flags and the isolation debt allowlist are checked. SparkLend uses its deployment's non-virtual liquidity accounting.
- Aave v4: Hub cash limited by active, non-halted Spoke draw capacity, including owed debt and deficit.
- Compound: Comet base-token cash; paused supply/withdrawal markets and unusable collateral factors/caps are excluded.
- Fluid: native resolver borrowing headroom. Smart debt is converted proportionally into the required token basket and limited by pool liquidity, utilization and share caps. Each token's figure is a component of one basket, not independent borrowing capacity.
- Euler: accounted cash limited by remaining borrow cap. Paginate the complete native factory, without the dashboard's 4,096-vault truncation. Verify the debt vault's EVC and positive accepted collateral borrowing LTV. Custom borrow-hook routes are excluded rather than assumed accessible.
- Curve: borrowable cash less reserved admin fees and limited by remaining borrow cap. Disabled controllers are excluded. This inventory includes otherwise readable legacy markets, without applying the recommendation UI's legacy-market age policy.
- Lista/Spark isolated markets: accrued loan assets supplied minus accrued loan assets borrowed. Paused, broker-only and whitelisted Lista routes are excluded.

USD sources are native Aave/Comet market feeds or the existing observed `walletPrices` reader. When that reader has no loan-token price, an Euler router can provide a fallback only if its unit of account is the explicit 18-decimal USD address `0x0000000000000000000000000000000000000348`, and `getQuote` returns a positive value for one whole loan token. The source contract, arguments, raw value and unit are retained. Permissionless deployment is not an endorsement of an oracle or market.

Each asset records its on-chain name, symbol, chain, address and decimals. Every qualifying route records its market ID, accepted collateral relationship where relevant, loan token, available liquidity and USD valuation, and market price-oracle reference. Prices and market balances use a pinned block per chain where on-chain observations are available; external current prices are labelled separately.

Market oracle references can be USD feeds, collateral/loan ratios, basket rates or vault-share router quotes. They must not be reused as 30-day intrinsic-rate sources without separate verification. An unreadable collateral-oracle quote remains explicitly marked `unavailable`; a known contract reference alone does not establish a usable price.

## Coverage and resuming

The JSON includes protocol/chain coverage, enumeration counts, failures, unavailable collateral-oracle counts, and a separate `marketsWithUnknownUsdLiquidity` list. Unknown loan prices or balances never pass the threshold. Partial or unavailable reads are not reported as empty catalogs. `completeWithinConfiguredScope` remains false whenever catalog reads, candidate USD liquidity or qualifying collateral-oracle checks are unresolved.

Checkpoints live outside the repository in `/tmp/defimon-protocol-collateral-scan` by default. To resume an interrupted run with the **same config, Pendle registry and scanner**:

```sh
npx tsx scripts/discover-protocol-missing-collateral.ts --resume
```

Set `COLLATERAL_SCAN_STATE_DIR` to use a different checkpoint directory. Starting without `--resume` performs a fresh scan. Resume validates input/script hashes and reuses pinned blocks and completed catalog jobs; metadata and USD valuations are read again before writing the final report. For a fresh retry of partial catalogs, start a fresh scan.

`qualifyingMarketRoutes` counts distinct collateral/debt routes; `distinctMarkets` counts protocol market IDs. The same lending pool or cash balance can appear in multiple alternatives. **Do not sum liquidity across these rows.** Wallet-specific collateral caps, hooks, access checks, eMode, pool baskets and transaction execution may further restrict entry. This is an inventory for review, not a recommendation or an execution simulation.
