# Fluid

How vaults, smart vaults and lending deposits are read.

## Accounting

- Fluid discovers vault NFTs using the official VaultResolver and reads each NFT independently. Each NFT has separate risk, even when multiple NFTs use the same vault. Closed NFTs are omitted; balances after liquidation use the resolver’s remaining supply and debt.
- Fluid T2/T3/T4 collateral and debt shares are expanded into underlying tokens using DexResolver per-share amounts from a read-only simulation. Its contracts catch some internal failures and return zeros; all-zero conversion results are treated as unavailable, not zero balances.
- Fluid health = `current supply × liquidation oracle price / 1e27 × liquidation threshold / current debt`, in the resolver’s raw units. This uses the **liquidation** oracle, not the operating oracle or borrowing limit. Tick rounding can affect actual liquidation execution.
- Standard Fluid vaults show a dollar liquidation price assuming the debt token USD price is fixed. Smart vaults instead show current and threshold oracle ratios (debt token or debt pool shares per collateral token or collateral pool share). A pool share quote represents 10^18 raw shares. These are protocol ratios, not a prediction about one underlying token.
- Fluid USD valuations use Aave’s oracle with a Chainlink USD Feed Registry fallback (positive, complete round, no more than 24 hours old at the selected block). Native ETH maps to WETH for Aave pricing. Unsupported prices remain null; stablecoins are never assumed to be worth $1. USD valuation does not determine Fluid’s health estimate.
- Ordinary lending fToken shares are converted once to current underlying assets with `convertToAssets`; they have no borrowing or collateral-liquidation risk.

## Collateral value without a price feed

Fluid T1 collateral valuation is independent of the wallet's borrowing balance. When an independent collateral USD feed is unavailable, a positive vault oracle ratio can be combined with the configured loan token's verified USD price even after all debt is repaid. Raw token decimals are applied to that ratio. Zero debt creates no borrowed-asset row or liquidation boundary; Supplied equals Net value, Monthly NPL equals monthly supply earnings, and a single supplied asset's position APR equals its effective Supply APR. These earnings enter Total NPL once. Missing reference prices/metadata, zero oracle ratios and smart-pool share ratios never create a guessed dollar price.

Fluid T3 single-token collateral can use the liquidation oracle’s debt-pool-share ratio for an estimated USD valuation. One 10^18-share unit is valued from the resolver’s per-share underlying amounts, each token’s native decimals and independent USD price. Every positive component must be priced; smart collateral remains unflattened. This also works for debt-free T3 positions and restores supplied/net values without assuming a stablecoin peg.

## Live checks

Fluid was also checked on Ethereum against live standard (T1), smart collateral (T2), and smart collateral/debt (T4) positions at blocks 26406819–26406833, plus a live fUSDC lending deposit at block 26406841. T3 behavior is covered by deterministic fixtures, not an active T3 wallet comparison. One live T2 position had an unsupported syrupUSDC dollar price; the reader correctly retained its balances and oracle health while marking its valuation incomplete. The first two wallets in `analysis/test-cases.json` were also checked at blocks 26406856–26406857: the first returned one active T4 GHO/USDC position with a health estimate near 1.03; the second returned no directly held covered Fluid positions. These checks validate the data path and calculations, not exact liquidation execution at the boundary.

To repeat a live check for a wallet with known Fluid positions:

```sh
npm run check:fluid -- 0xYourEthereumWalletAddress
```

This reads the current block and prints the complete Fluid result. It exits unsuccessfully if any part is unknown or no positions are found; a zero-position lookup is not treated as a meaningful position check.
