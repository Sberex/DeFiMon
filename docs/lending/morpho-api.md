# Morpho Read API

Morpho switches its GraphQL service (`api.morpho.org/graphql`) off on **31 January 2027**. DeFiMon moved to the replacement, the Read API at `https://api.morpho.org/v0/…`, on 23 December 2026. References: [API specification](https://docs.morpho.org/openapi.json) and [migration guide](https://docs.morpho.org/developers/api/migrate-from-graphql). No key is needed.

The API is used only to **find** markets, vaults and positions and for indicative USD prices. Balances, debt, rates, health and roles are read on chain.

## What is asked (`server/morpho-api.ts`)

| Need | Route |
|---|---|
| Supported networks | `/v0/chains` |
| A wallet's markets and vaults | `/v0/blue/users/{wallet}/positions`, `/v0/vaults-v1/users/{wallet}/positions`, `/v0/vaults-v2/users/{wallet}/positions` |
| Market parameters, market search | `/v0/blue/markets` |
| One vault | `/v0/vaults-v1/{chain}:{vault}`, `/v0/vaults-v2/{chain}:{vault}` |
| Vaults that Morpho lists | `/v0/vaults-v1`, `/v0/vaults-v2` |
| Token name, decimals and price | `/v0/tokens/{chain}:{token}`, `/v0/tokens/{chain}:{token}/price` |
| Borrowers of a market | `/v0/blue/markets/{chain}:{market}/borrow-positions` |

- **An unsupported network answers with an empty list**, which looks like an empty wallet. `requireChain` checks `/v0/chains` first, so such a network is reported as not checked.
- **Limits**: 750 requests a minute, and more than 834 in 10 minutes blocks the address for 7 days. Wallet lookups therefore ask once for all networks, answers are shared for a short time (positions 15 seconds, prices 5 minutes, vault lists 10 minutes; market parameters never change), at most six requests run at once, and a refusal (429) pauses all requests for up to 10 minutes. DeFiMon stops by itself at 700 requests in 10 minutes and reports Morpho as not checked until older ones expire. Of a wallet with more than 100 markets or vaults of one kind (all networks together), only loans, collateral and the 100 largest holdings are looked up, the pages of its holdings are read for at most 20 seconds, and the result is marked incomplete: burn addresses hold dust in thousands of vaults, and on 23 December 2026 one such lookup held up everyone else's for six minutes.
- A market's ID must equal the hash of its own parameters, or the row is rejected.
- Prices are `null` when Morpho has none (HTTP 206). They stay unknown and are never assumed to be $1.
- Closed positions are no longer returned. The old service returned them and DeFiMon dropped them after reading a zero balance.

## The saved vault list (`analysis/morpho-vaults.json`)

The Read API lists only the vaults that Morpho promotes: on 23 December 2026, 82 of 1,235 V1 vaults and 225 of 3,811 V2 vaults on DeFiMon's networks. Deposits in other vaults are still found, but a vault you own or curate without a deposit, and other vaults in a market search, are not. So DeFiMon keeps its own list. It was exported from the GraphQL service on that day.

`npm run refresh:morpho-vaults` (daily in `.github/workflows/morpho-vaults.yml`) adds the vaults created since the last run from the factories' creation events and reads each vault's current name, owner and curator on chain. A network whose provider refuses keeps its list and continues from the same block next time.

- The website reads the list from its own copy of the code, so a new unlisted vault with no deposit appears after the daily run and the next release. Listed vaults and vaults with a deposit appear at once.
- The repository is public, so owners, curators and creators are stored as a short digest, not as wallet addresses.
- V2 creators are unknown, as before.
- Avalanche is not covered by the API and uses its own on-chain reader ([notes](morpho-avalanche-discovery.md)).

## No replacement

Daily USD price history (`historicalPriceUsd`) is gone. Token classification uses the DefiLlama chart instead: see [the methodology](../assets/asset-classification-methodology.md).

## Comparison on 23 December 2026

The old and new code were run side by side: 28 wallets on seven networks, four market searches, collateral scans of three networks and one borrower list. Held markets, vaults, roles, tokens and prices agreed. The 130 entries only the old service returned all had a zero balance on chain. The wallet lookups took 348 requests instead of 1,568.
