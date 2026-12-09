# Pendle assets registry

[`analysis/pendle-assets.json`](../analysis/pendle-assets.json) is a durable, identity-only discovery index. It is not a pricing, yield, wallet or historical-data cache.

## Stored fields

- Chain ID and market contract address. A native Pendle market contract is also its LP token.
- PT, YT and SY contract addresses, symbols, decimals and optional descriptive names.
- Pair expiry in UTC. SY itself has no maturity; a shared SY can serve several PT/YT pairs with different expiries.
- The SY accounting asset, with its explicit chain identity. An optional API underlying asset remains a separate relationship.
- On-chain confirmed `getTokensOut()` redemption addresses, their most recent verification block, and `yieldToken()`, when available. A newer verified output list replaces older routes; previous routes are not accumulated as history. Accounting and underlying assets are **not** assumed to be redemption outputs. Missing routes mean unknown; an explicitly verified empty list remains empty.
- LP decimals, symbol and canonical factory when verified on-chain. Missing LP decimals are not assumed to be 18.
- The most recent refresh-attempt/completion timestamps and each chain's last complete catalog timestamp. These timestamps schedule discovery; they do not establish market-price freshness.

`markets` stores complete market relationships. `pairs` also stores newly discovered, factory-confirmed PT/YT/SY pairs whose market address is not known yet. Keys include the chain ID, so an identical address on two chains is two distinct identities. Multiple markets can reference one pair; several pairs can reference one SY. Conflicting identities or role/precision collisions are rejected.

Only the explicitly whitelisted schema is accepted. No current or historical prices, APYs, TVL, liquidity, token balances, wallet addresses or reward balances are written to this file. API responses pass through a static-field projection before persistence.

## Refresh and immediate discovery

Every real Wallet Overview load triggers the refresh service. A catalog-refresh attempt runs at most once per rolling 24 hours across Ethereum, Plasma, Arbitrum, Base, BNB Smart Chain and Monad. Arc currently has no supported native Pendle deployment in DeFiMon.

The attempt timestamp is persisted **before** catalog reads. Concurrent wallet loads share one refresh job, and GitHub optimistic concurrency coordinates the lease between server instances. Failed attempts also consume the 24-hour interval. A successful chain catalog is merged independently; a failure does not erase existing references. A failed chain never becomes a verified empty catalog. Expired and delisted market identities remain available for balance discovery.

During wallet analysis, positive supplied/borrowed protocol assets and discovered positive wallet tokens are inspected for new Pendle identities. Contract method names and token tickers alone do not establish Pendle identity: market factory membership or canonical PY factory `getPT(SY, expiry)` / `getYT(SY, expiry)` and mutual token relationships must confirm them. These additions do not wait for the next daily catalog refresh. SY redemption outputs are learned directly from its contract. A small in-memory retry delay limits repeated failed candidate probes; it is not persisted.

The registry is not a universal ERC-20 ownership index. New tokens must first be encountered by a supported protocol, the wallet token catalog, an explicitly added wallet token, or Pendle's catalog. Third-party wrappers and unsupported deployments are not inferred from similar names.

## Wallet and lending integration

Wallet PT/YT and LP readers use persisted market references. SY and standalone PY references extend the wallet token candidate set. Wallet and lending asset responses include a `pendleReference` describing their contract kind and relationships; this metadata does not add another balance or position.

Live balances, pool reserves, maturity-dependent quotes and redemption previews continue to come from RPC at the wallet's observation block. Held-market prices/APYs are requested on demand using the individual market endpoint. The existing current-price providers can supply an independent accounting-asset USD quote on the same chain. No stablecoin peg or cross-chain contract substitution is assumed.

During an API outage, the saved identities still drive fresh on-chain balance checks, with explicit partial-discovery coverage when the catalog is stale or a refresh failed. Fresh on-chain oracle quotes and independently available current USD prices can still value holdings. Unavailable APYs, prices and unverified redemption routes remain unknown. Cached identities do not make cached prices or APYs current.

## Persistence and operations

Writes use a serialized queue and atomic local replacement. With `COOKBOOK_GITHUB_TOKEN`, changes merge into the GitHub file with conflict retries and `[skip ci] [skip render]` data commits. The token requires repository contents read/write access, as for Cookbook and wallet history. GitHub's blob endpoint handles files beyond the Contents API inline-size limit. No wallet-query endpoint accepts arbitrary registry writes.

The committed seed remains usable if GitHub or Pendle is unavailable. Without the GitHub credential, updates persist locally only and may be lost on ephemeral hosting after a restart. If a cross-instance refresh lease cannot be synchronized, the service keeps saved identities rather than running a second uncoordinated catalog refresh. Newly verified contract identities are retained locally when a GitHub write fails and retried on a later mutation.

To bootstrap or refresh the local committed seed (subject to the same 24-hour interval):

```sh
npx tsx scripts/refresh-pendle-registry.ts
```

This command writes identities only and deliberately does not push to GitHub; review and commit the resulting JSON normally.

## Leveraged strategy search

`GET /api/leveraged-strategies/assets` exposes active registry PT choices for the Supply asset selector. Names include chain and maturity; selection IDs use `pendle-pt:<chainId>:<contract>`. PTs are deduplicated by chain and contract across markets and standalone pairs. YT, SY and LP tokens are not added as PT choices.

Search reads current Pendle Implied APY on demand through the same on-chain identity and maturity verification used for PT collateral. Implied APY is used directly as an intrinsic APR equivalent, then added to native protocol supply APR and eligible Merkl supply incentives. Prices and APYs are not saved in this registry. Unknown or stale rates cannot qualify a strategy. Expiry is checked when listing choices, validating requests, filtering cached results and rendering strategy groups; expired PTs are excluded even when Borrow or Supply is Any asset.
