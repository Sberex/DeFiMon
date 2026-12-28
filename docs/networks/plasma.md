# Plasma support

Plasma uses chain ID **9745** and native currency **XPL**. The public `https://rpc.plasma.to` endpoint is the default. To use your own provider, add `PLASMA_RPC_URL=https://your-provider` to your existing `.env` file (or your host’s environment variables). Keep your existing `ETHEREUM_RPC_URL` for Ethereum; do not replace the whole `.env` file. Restart the server after changing it. No wallet connection or signing key is required.

Both Plasma readers show current deposits, debt, net value, health, and applicable liquidation estimates with the same coverage limits as Ethereum. Aave efficiency mode retains its native health factor; per-asset liquidation prices follow the rule under [LLTV](../lending/liquidation.md#collateral-lltv-and-liquidation-scenarios). Fluid covers T1–T4 vault NFTs and ordinary lending fTokens; smart vaults show a liquidation oracle ratio. Fluid uses Plasma’s Aave oracle for USD valuation, mapping native XPL to WXPL. For standard T1 borrowing positions, missing collateral USD prices can be estimated from Fluid’s liquidation ratio and an independently sourced debt-token USD price. These prices are labeled “Fluid oracle estimate,” the reader is marked partially checked, and supplied/net totals include the estimate. This is a protocol valuation, not a market-sale quote. The fallback does not assume stablecoin parity, replace available independent prices, or apply smart-pool share ratios to underlying assets. Without a valid ratio and a known debt-token price, quantities and oracle-based risk remain visible with unknown dollar values. Ethereum’s Chainlink registry is never queried on Plasma.

Deployment sources: [Aave Plasma address book](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Plasma.sol) and [Fluid Plasma deployment artifacts](https://github.com/Instadapp/fluid-contracts-public/tree/404d73f91e6806f881f8dabeb30494f93f9e99b7/deployments/plasma). The used Fluid resolver interfaces were compared with the pinned Ethereum ABIs and match. A provider reporting another chain ID is rejected before reading protocols.

Run a live local check with a public wallet address:

```sh
npm run check:plasma -- 0xYourWalletAddress
```

Validation: deterministic reader, network-routing, provider-selection, and browser checks cover Plasma.
