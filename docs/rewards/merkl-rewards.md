# Merkl and other rewards

How rewards reach Net value and the rates. The method in full: [Merkl rewards specification](merkl-rewards-specification.md).

## Rewards that wait to be claimed

The **Merkl rewards** section shows the searched wallet’s **unclaimed** and **pending** token rewards, grouped by network. Verified USD values of accumulated unclaimed and pending rewards are included once in **Net value · checked assets** and **Networks breakdown**. They do not change position health, collateral or monthly NPL. Partial reads include only known reward values; unpriced or unavailable balances remain unknown. See [Merkl reward valuation](merkl-net-value.md). Live reward APR is handled separately: what Merkl pays now increases Supply APR or reduces effective Borrow APR, and the adjusted rates flow into monthly interest and NPL. Already-claimed rewards are excluded because those tokens may already be represented in wallet balances. Ordinary token rewards from any Merkl campaign on the supported networks are included; they are not restricted to the lending protocols above. Campaign-level attribution uses verified network, protocol, contract and lending-side identities; it is never inferred from token symbols or campaign names. Points, pre-token allocations, test rewards, unsupported networks, linked accounts and smart-account ownership discovery are excluded.

The server uses Merkl’s public `GET https://api.merkl.xyz/v4/users/{address}/rewards/summary` endpoint. The response follows the published `@merkl/api` **1.20.21** `UserController` / `UserRewardsSummaryResourceDto` declarations ([package](https://www.npmjs.com/package/@merkl/api/v/1.20.21)); the SDK itself is not installed as a runtime dependency. The complete per-wallet summary is filtered locally to the supported networks, avoiding incomplete campaign breakdown pagination. Quantities use raw cumulative token amounts: `unclaimed = max(amount − claimed, 0)`, with `pending` displayed separately. Token decimals, contracts, chain IDs and unsigned integer amounts are validated; duplicate token/network records make complete totals unknown. The application does not use the API’s aggregate USD totals to infer missing token data.

USD values use positive numeric Merkl token quotes only when the token is marked verified by Merkl and the quote timestamp is within one hour (allowing five minutes of future clock tolerance). Merkl’s verified flag is a token metadata flag, not an investment-safety assessment. Missing/stale prices keep USD values unknown while preserving token quantities. Fully claimed zero-balance rewards are omitted. A successful empty report means no unclaimed/pending token rewards were reported; connection errors, throttling, malformed responses or unsupported schemas mean **unknown**, never a verified empty wallet. Recent claims and earnings can lag Merkl indexing. An indicated dispute window is shown, and “unclaimed” is not a guarantee that every published reward is immediately claimable. Claiming is handled on Merkl’s own website; this dashboard never connects a wallet or signs a claim.

Reward balances and Merkl's own list load through `/api/rewards/0xYourWalletAddress` independently of lending and wallet balance lookups. Wallet searches and Refresh update both; stale/canceled responses cannot replace a newer wallet or the synthetic example. A Merkl outage does not hide lending positions, and a lending-provider outage does not discard successfully read rewards. Rewards history, Merkle proofs and signing keys are not stored. The server sends the public wallet address to Merkl, but never provider credentials. The illustrative example contains explicitly fictional reward amounts and prices.

Hosting needs outbound HTTPS access to **`api.merkl.xyz`**; no API key, new environment variable, or browser CORS configuration is required. On a computer/host that can reach Merkl, compare the results with Merkl’s website using:

```sh
npm run check:merkl -- 0xYourWalletAddress
```

## What Merkl pays now

Built on 25 December 2026 from [one specification](merkl-rewards-specification.md) for every lender, vault, coin and market.

- **One list.** `server/merkl-list.ts` loads every live programme of the 12 networks (`GET /v4/opportunities?campaigns=true`) and keeps it for `merkl.listMinutes` (15). When Merkl does not answer, the last list is used for up to `merkl.oldListHours` (6). After that the rewards are not known, and the page says so.
- **Matching by address.** Each kind of programme has one line of rules that names the places it pays for. `src/merkl-wallet.ts` has one entry for every lender with the places of a wallet's position: pool and coin on Aave v3, Hub and Spoke on Aave v4, market number on Morpho, vault on Euler and Fluid, and the share token everywhere else. Coins held in the wallet and Pendle tokens match by their own address. A test fails when a lender has no entry.
- **The rate** is the programme's dollars a day × 365 ÷ the dollars that share it. Merkl's own `apr` is not used, because for some programmes it contains the lender's interest.
- **Conditions** are tested on the wallet: a health factor limit, coins that must not be borrowed, balances that are subtracted, and excluded wallets. A reward for certain wallets only counts when Merkl's own list for the wallet (`/users/{address}/rewards/active-opportunities`, `server/merkl-own.ts`) has it. A condition that DeFiMon does not know is never counted.
- **Nothing twice.** Merkl can show the same money at two levels. Only the lowest one that matches counts.
- **Second check.** Everything on Merkl's own list that matches no place is shown under Merkl rewards, with the reason. That list keeps closed positions while their programme runs, so DeFiMon also asks Merkl what it paid the wallet on the last whole day. Only a reward that was paid then counts as "at a place that DeFiMon does not read".
- **Position numbers.** Uniswap v4 and PancakeSwap Infinity do not list a wallet's positions. When no index finds all of them, DeFiMon takes the numbers that Merkl names in its payments, and the contract confirms who owns each one (`server/uniswap/transfers.ts`).

The section shows two tables: the rewards in your rates, and, folded, the rewards that are not in your rates with the reason. A coin that Merkl pays for holding moves to "Interest bearing tokens".

**Trading exchanges.** Shares that have an address match like any coin: pools and vaults of GMX, Gains, Ostium, Arcus, Veranta and Aster (ALP), staked coins, and vaults of Hyperliquid (`withShareProgrammes` in `server/merkl-list.ts`). The reward stands on the share's row and is part of Monthly NPL. Trading results, funding and staking income stay out, as before.

**Everywhere else.**

- **Simple view** says how much of what you keep in a month comes from Merkl, from $10 a month.
- **Cookbook** takes a reward out of a saved position's rates once its programme has ended, and says so. A position that then pays less than the minimum is no longer shown. The saved file stays as it is.
- **The plugins** name the part of each rate that Merkl pays and when it ends ([fields](../plugins/chatgpt-plugin.md)).
- **Alerts** use the same rates as Wallet overview.

**Daily check.** `npm run check:merkl-coverage` (`server/merkl-coverage.ts`, every day at 06:41 UTC in GitHub Actions) works out how much of Merkl's money goes to places or conditions that DeFiMon does not know. Above `merkl.unplacedAlertPercent` (5%) it opens one GitHub issue, keeps it up to date and closes it when the share is below the limit again. It also compares `merkl.dailyCheckWallets` (3) public wallets a day from `config/merkl-check-wallets.json` with what Merkl paid them the day before, and names every reward that DeFiMon does not count. `-- --no-wallets` leaves the wallets out; without `--publish` it only prints.

**Liquidity pools.** A pool programme divides its money by fees earned and by the amount of each coin, so the pool's average is not a position's rate. Each position shows its own:

- **Now.** Fee weight × the position's part of the active liquidity, plus the coin weights × its part of the money in the pool (Merkl's total). Nothing while it is out of range, unless the programme pays for that. Pools with a share token (Curve, Balancer, their gauges, Convex, Stake DAO) have one rate for all holders, found by the address of the share or the gauge.
- **Compared with yesterday.** `server/merkl-pools.ts` asks Merkl what it paid this wallet for the pool on the last full day. When the estimate is more than `merkl.poolPaidFarApart` (2) times away, the paid amount is used, and the page says so.
- **Paid in 30 days.** Merkl's payments for each position number stand in their own line under "Against holding". They are part of the result only when the position had the same size then, give or take `merkl.poolSameSizePercent` (10%), because the result is worked out for the size of today.
- **Totals.** What Merkl pays now is part of Monthly NPL and the wallet's APR. Trading fees and impermanent loss are not, because they are known only for the past.

Position numbers staked in an exchange's farm belong to the farm, so nothing is counted for them.

Borrow APR can become negative when the reward exceeds the interest. Merkl pays separately: the lender still charges full interest. Monthly figures assume unchanged rates, balances and prices. Prices, liquidation rules, health and Net value are not changed by rewards.

Saved wallet checks keep the programmes, so History can work out their rates again. Checks saved before 25 December 2026 keep their older rules, read by `src/merkl-saved.ts`.

## When Merkl does not answer

The public reward-summary reader retries transient connection/timeout and server errors within a 25-second balance-check budget. Short `Retry-After` backoffs are honored; explicit rate limits and access denials do not trigger additional per-chain requests. If the combined summary remains unavailable or malformed, up to three workers independently verify official `rewards/summary?chainId=…` responses. Readable networks are retained, verified empty responses show zero, and failed networks remain unknown. Cached balances are never used as a failure fallback. Concurrent dashboard/Cookbook requests share the same in-flight lookup; successful results cache for 30 seconds after completion, while unavailable balances or APR results can be retried immediately on Refresh. Reward APR/campaign verification remains independent of reward balances.

## A lender's own rewards

**A lender's own rewards** (Manifest rule 99, `src/lender-rewards.ts`, `server/lender-rewards.ts`). COMP at Compound v3, and CRV and other coins of Curve's gauges, count in Net value from the moment they can be claimed. Each claim is tried in a simulation at the same block, without a transaction or signature. What the lender owes but would not pay out now, because its reward contract has run out of coins, is named on the protocol's card and is not in Net value. A wallet that has left the lender still sees what waits for it. Curve is asked only for gauges where the wallet ever staked. When it can't be read, the reward is Not known and the totals are partial. The CRV rate of staked shares is not in APR.
