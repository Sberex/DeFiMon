# Arbitrum support

Arbitrum One uses chain ID **42161** and native **ETH**. The default public connection is `https://arb1.arbitrum.io/rpc`; no extra key is required. Optionally add `ARBITRUM_RPC_URL=https://your-provider` to your existing `.env` or hosting settings, then restart the server. Keep the other network settings.

Arbitrum includes Aave v3 deposits/borrowing, Fluid T1–T4 vaults and ordinary fToken deposits, Morpho Blue direct markets and V1/V2 vault deposits, and Compound v3’s USDC, USDC.e, USDT, and WETH markets. These readers include USD valuation where prices are available, net value, current interest rates, and applicable liquidation risk with the same product limits as Ethereum. Morpho queries use chain 42161 and validate against Arbitrum’s own canonical core (`0x6c247b1F6182318877311737BaC0844bAa518F5e`), rather than Ethereum’s core. Fluid uses Arbitrum’s Aave oracle for available USD prices, including wrapped ETH for native ETH; its labeled collateral-price fallback follows the Plasma rules above. Missing prices remain unknown.

Wallet ETH and supported Arbitrum tokens appear after Ethereum and Plasma in **Wallet tokens**, contributing to Net value. Supported lending receipts are excluded to prevent double counting. Additional token contracts can be entered for Arbitrum too.

Deployment sources: [Aave Arbitrum address book](https://github.com/bgd-labs/aave-address-book/blob/main/src/AaveV3Arbitrum.sol), [Fluid Arbitrum artifacts](https://github.com/Instadapp/fluid-contracts-public/tree/404d73f91e6806f881f8dabeb30494f93f9e99b7/deployments/arbitrum), [Morpho SDK deployment addresses](https://github.com/morpho-org/sdks/blob/56f1ed62827a7aab39d979c0143d1fbf970c37ca/packages/morpho-ts/src/addresses.ts), and [Compound Arbitrum deployments](https://github.com/compound-finance/comet/tree/f766f51583c23acc33b2a7824654ef2029a96804/deployments/arbitrum). Used Fluid resolver ABI entries exactly match the pinned Ethereum interfaces.

```sh
npm run check:arbitrum -- 0xYourWalletAddress
npm run diagnose:morpho -- 0xYourWalletAddress arbitrum
```

Deterministic tests cover all four readers, selected-chain contracts, balances/rates/risk, receipt exclusions, wrong-chain rejection, partial failures, and the combined page.
