# Spark

Spark uses the existing Ethereum, Base and Arbitrum RPC settings. The deployment roster in `server/deployments/spark.ts` is pinned to Spark’s official address registry, with Base isolated market IDs verified against the published Spark app. No SparkLend Ethereum address is reused on other chains.

Ethereum SparkLend positions use the pool’s native balances, oracle currency unit and health factor. Legacy eMode category membership is verified separately. Current protocol APRs, intrinsic collateral yield, monthly NPL and portfolio APR follow the same calculations as other lending positions. SparkLend alternatives include available reserve cash limited by the borrow cap; this deployment does not use Aave’s virtual liquidity accounting.

Spark’s Base isolated markets are read directly from Morpho Blue at the selected block, including oracle checks and total loan liquidity. A shared holding or alternative returned by both readers appears once under Spark. Spark savings vault shares are converted to underlying assets with ERC-4626 accounting. Savings rates use the on-chain VSR/SSR per-second factor, converted to APR over 365 days; the legacy Morpho vault uses its allocation-weighted rate. SPK incentives are excluded. Missing prices/rates remain unknown. Spark receipts, including debt accounting tokens, are excluded from wallet asset totals even when a protocol read fails. Direct sUSDS/sDAI holdings continue to use the existing Wallet tokens intrinsic-yield reader.

Run a safe public diagnostic (provider credentials are never printed):

```sh
npm run check:spark -- 0xWalletAddress ethereum
npm run check:spark -- 0xWalletAddress base
npm run check:spark -- 0xWalletAddress arbitrum
```
