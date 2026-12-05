# Uniswap Fee APR methodology

DeFiMon's **Fee APR** measures historical trading fee income relative to the USD capital deployed in an individual Uniswap v2, v3 or v4 position. The observation window is the last **30 days**, ending at the wallet analysis block. It is a simple annualized rate, without compounding.

Fee APR differs from total investment return: it excludes incentives, gas costs, asset-price appreciation and impermanent loss. It is historical and does not forecast future earnings.

## Formula and capital valuation

```text
Capital exposure (USD-seconds) = integral of deployed liquidity's USD value over time
Average deployed capital (USD) = capital exposure / observed seconds
Fee APR (%) = trading fee income (USD) × 365 × 86400 / capital exposure × 100
```

Deployed capital includes liquidity outside the active trading range. Separately claimable fees are excluded from deployed capital. For v2, fees retained in reserves are already part of the LP token's underlying value.

Capital is valued at regular historical observations, with additional observations immediately before and at liquidity changes. DeFiMon approximates the integral using trapezoids:

```text
Interval exposure = (capital at interval start + capital at interval end) / 2 × elapsed seconds
Total exposure = sum of interval exposures
```

The regular valuation interval is configured in [config/config.json](../config/config.json):

```json
"uniswap": {
  "capitalValuationPeriodHours": 12
}
```

The setting accepts whole hours from 1 to 720 and applies after restarting or redeploying the server. **12 hours is the current default**; it does not shorten the 30-day measurement window. Coarser observations can miss price and liquidity fluctuations between samples, so the displayed rate is an estimate.

Historical token prices use hourly USD observations with interpolation. A last completed quote can be carried forward for at most one hour. Missing prices are not replaced with an assumed $1 stablecoin price. V2 swap income is valued at swap time; v3/v4 reconstructed interval income is valued at the interval end, and capital at each observation time.

For a position younger than 30 days, capital is zero before its verified mint or first funding. The actual shorter capital-exposure period is annualized and shown in the details. Positions with no elapsed positive, fully valued exposure do not receive a numeric APR.

## Uniswap v2

1. Verify the pair against the official factory and confirm the wallet's LP balance.
2. Reconstruct LP ownership and total supply in transaction order from transfer events, including minting and burning.
3. For each swap, multiply token inputs by the effective LP fee and the wallet's share of the pool. Convert the resulting token fees into historical USD value.
4. Value deployed capital using the LP token's redeemable share of historical reserves. Include dilution from pending protocol LP minting when applicable.
5. Divide total historical trading fees by time-weighted capital exposure and annualize.

Standard v2 swaps use a **0.30%** LP fee when the protocol fee is off. When it is on, the implementation uses the reference methodology's approximate **0.25% effective LP fee**. The actual protocol mechanism mints LP tokens; it does not deduct exactly 0.05% from each swap. This is an explicit approximation.

Donations and reserve appreciation are not counted as trading fee income. Fees embedded in reserves are not added to wallet Net value a second time.

## Uniswap v3

Each NFT has its own liquidity amount and tick range; a pool-wide volume/TVL rate cannot represent its individual earnings.

1. Verify the NFT owner, canonical pool, liquidity and ticks.
2. Reconstruct deployed token amounts from liquidity, range boundaries and historical pool price. Include out-of-range capital.
3. Calculate fee receivables from `tokensOwed` plus liquidity multiplied by the change in `feeGrowthInside`, scaled by `2^128`.
4. Reconcile receivables across historical checkpoints and events:

```text
Trading fees earned = ending receivable − starting receivable
                   + amounts collected − principal released − non-trading income
```

Collections can contain principal released by `DecreaseLiquidity`; they must not all be treated as trading fees. The calculation excludes flash fees and overpayments using event-time pool liquidity and fee configuration. Contract rounding and unsigned fee-growth arithmetic are preserved.

Both unclaimed and collected fees earned during the window are included. A collection of fees earned before the window does not become new income.

## Uniswap v4

V4 uses concentrated-liquidity mathematics but stores pools in a singleton `PoolManager`. Positions are identified by their PoolKey/pool ID, position manager, ticks and salt.

1. Verify ownership, the official position manager, PoolManager and pool identity.
2. Reconstruct capital and core fee-growth receivables using historical state.
3. Include fees realized by liquidity modifications. These require verified transaction traces: use the `feesAccrued` return component of `modifyLiquidity`, not the settlement delta that can include principal.
4. Exclude donations using `Donate` events and the position's share of active liquidity at the event, with contract rounding.
5. Reconcile the result and annualize against capital exposure.

Core fee growth reflects actual dynamic swap fees and core protocol deductions; protocol fees are not subtracted again. Nonzero hooks currently require a verified adapter and are otherwise reported as **Unavailable**, because hooks can introduce additional fees, rebates or transfers that core fee growth alone does not explain.

## Verification and unavailable results

The calculation requires verified historical state, complete relevant logs, historical prices and, for applicable v4 fee realizations, transaction traces. It also checks pool identity, token precision, ownership, event/state reconciliation and the ending block's canonical hash.

A position transferred to a different owner during the window is currently unavailable rather than attributing prior-owner income to the current wallet. Unsupported hooks, incomplete histories, negative unexplained fee corrections and missing prices also produce **Unavailable**, not zero or an extrapolated rate. A verified position with no trading fee income can correctly show **0.00%**.

Historical reads use the chain's configured archive RPC, or its regular RPC when no archive endpoint is configured. Separate `*_LOGS_RPC_URL` and `*_TRACE_RPC_URL` settings can provide historical logs and traces. Provider failures affect Fee APR availability independently of current wallet balances.

The website's Fee APR details show the window, observed days, fees in USD, average deployed capital, capital-observation count and any source limitation. Calculations run in the background and verified quotes can be reused for ten minutes with their original observation block and time.

## Example

A position earns $300 of trading fees during 30 days and has $10,000 average deployed capital:

```text
Capital exposure = $10,000 × 30 × 86400
Fee APR = $300 × 365 × 86400 / capital exposure × 100 = 36.50%
```

Changes in capital use the exposure integral instead of the current position value. A younger position uses its actual elapsed exposure rather than assuming it existed for the full month.

## Relationship to portfolio totals

Wallet Net value already includes deployed liquidity and unclaimed fees once. Fee APR does not add those balances again, and historical fee income is not added to monthly NPL or portfolio APR as a forecast.

## References and implementation

- [Original methodology supplied for this feature](https://chatgpt.com/share/6b1424ca-858c-83eb-bfec-fc84d8afa359)
- [Historical Fee APR implementation](../server/uniswap/fee-apr.ts)
- [Historical data and price validation](../server/uniswap/fee-history-data.ts)
- [Calculation and verification tests](../tests/uniswap-fee-apr.test.ts)
