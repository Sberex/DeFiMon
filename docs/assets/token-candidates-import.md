# Token candidates import and savings-rate verification

[The candidate file](../../analysis/token-candidates.json) contains 53 Ethereum contracts: 30 Savings stablecoins and 23 Other tokens. Its missing outer JSON braces have been restored without changing the candidate entries.

The import added 52 token groups to [token-matches.json](../../config/token-matches.json). savETH already had the same Ethereum contract, so its existing group and other-chain deployments were retained. Duplicate identity is the chain plus lowercase contract address. Tickers and the old `configMatch` notes are not identities. The two `wsBTCD` contracts are different assets and remain separate (`wsBTCD` and `wsBTCD#ethereum-ec1c5a04`). Re-running the importer reuses the existing contracts instead of duplicating them.

The importer verifies all 53 contracts’ ERC-20 symbols and decimals on Ethereum, checks candidate market collateral/loan/oracle bindings against Morpho core, and checks each selected NAV feed against the market’s actual base feed. The complete [import result](../../analysis/token-candidates-import.json) contains group assignments, rates, observed blocks and source details. [The rate-source manifest](../../analysis/token-candidate-rate-sources.json) preserves oracle references and unresolved observations.

## Verified rate calculations

21 savings assets have configured sources whose current and 30-day-old observations were verified before the config was written. Sources use canonical redemption rates or attributed collateral-side NAV feeds; the Morpho collateral/loan price ratio and loan-side feeds are not substituted for intrinsic yield. The formula remains:

```text
Intrinsic APR = (end rate / start rate - 1) × 365 / 30
```

Negative returns are retained. These are simple historical annualizations, not compounded APYs or promises of future returns. NAV-based instruments can change in value; their configured category does not imply a guaranteed dollar peg. Lending interest and separately claimable incentives are outside this intrinsic rate.

Three cases need more than a single unqualified getter:

- **USD3l:** the outer notification vault converts 1:1 to USD3 at the observed blocks. The configured `vaultPath` also converts USD3 to USDC. Every intermediate asset identity and precision is verified at both blocks, so the underlying yield is retained.
- **USPC:** one vault share is converted to iUSPC, then multiplied by the underlying NAV feed. Both components are read at both blocks, so future changes in the wrapper conversion are included.
- **ROY-ST-apyUSD:** Royco’s `convertToAssets` returns an `AssetClaims` tuple. Decoding only its first integer would read asset units rather than full NAV. The configured oracle explicitly extracts NAV, and its `ROYCO_TRANCHE()` getter must match the held token at both blocks.

ERC-4626 paths are capped at four vaults, cannot contain cycles and must end at the configured underlying. NAV feeds require matching metadata, positive values and valid observations no more than three days old. An unreadable or changed source produces unavailable yield rather than zero.

## References retained without enabling APR

Nine savings assets currently lack a fully verified intrinsic conversion. Their market oracle addresses, exposed components and any readable feed observations are saved in the rate-source manifest rather than installed as trusted APR adapters.

| Assets | Remaining verification gap |
| --- | --- |
| stakedao-crvfrxUSD, stakedao-frxsUSDS, stakedao-frxSVUSD, stakedao-frxUsDOLA, stakedao-sfrxUSD2, stakedao-USGfrxUSD | The oracle prices a different Curve LP base asset. The receipt-to-LP relationship and separately claimable staking income need their own adapter; market-price growth alone is not verified intrinsic yield. |
| wFalconX | The feed’s `collateralToken()` identifies the underlying Idle tranche, while the held wrapper exposes a different token address. The wrapper conversion must be verified before using the tranche’s rate. |
| wJAAA | Chronicle’s adapter restricts reads to authorized callers and omits `description()`. Public historical observations and the complete wrapper/NAV conversion have not both been verified. |
| wmGLO | Readable NAV observations fail the configured three-day freshness rule; the wrapper conversion is also unverified. |

## Reproduce

```sh
npx tsx scripts/import-token-candidates.ts
npm run check:config
```

The import checks public contract identities and 30-day history without sending transactions. It uses `ETHEREUM_ARCHIVE_RPC_URL` when configured, otherwise the existing public Ethereum archive fallback. RPC URLs, keys and raw provider error messages are not saved to reports.
