# Polygon support

Polygon PoS (chain ID **137**, native currency **POL**, WPOL `0x0d500B1d8E8eF31E21C99d1Db9A6444d3ADf1270`, explorer `https://polygonscan.com`). DeFiMon uses the network key `polygon`. Overview of the chain: [DefiLlama](https://defillama.com/chain/polygon).

POL has a system contract, `0x0000000000000000000000000000000000001010`, that shows the native balance as an ERC-20 coin. It is the same balance and is counted once. WPOL is a separate coin.

## In DeFiMon

Polygon is included in combined wallet scans, totals, network breakdowns, market discovery, Cookbook, alerts, History and Merkl rewards. Supported integrations are **Aave v3**, **Compound v3** (USDC.e and USDT0 markets), **Morpho** (markets, Vault V1/V2 and Deposit / Withdraw), **Fluid** and **Uniswap** v2/v3/v4. Pendle, Spark and Lista have no deployment there, and Euler's holds almost no deposits. USDC and the older bridged USDC.e are separate coins. Uniswap v4 positions need an Alchemy URL in `POLYGON_RPC_URL`, an explorer that answers, or a Merkl reward that names the position; without any of these they are shown as incomplete. The default RPC is `https://polygon.drpc.org`; set `POLYGON_RPC_URL` to override it. `npm run check:polygon -- 0xWallet` reads only this network.

## RPC

Checked 2026-12-23:

| Endpoint | Old blocks | `eth_getLogs` range |
|---|---|---|
| `https://polygon.drpc.org` (default) | Answers | About 100 blocks |
| `https://rpc-mainnet.matic.quiknode.pro` (History) | Answers | 10,000 blocks |
| `https://polygon-bor-rpc.publicnode.com` | Refused | Not used |

`polygon-rpc.com` needs a key. A block takes about 1.5 seconds. Set `POLYGON_RPC_URL` (and optionally `POLYGON_ARCHIVE_RPC_URL`, `POLYGON_LOGS_RPC_URL`, `POLYGON_TRACE_RPC_URL`) for a dedicated provider.

## Supported integrations

| Integration | Source | Contracts |
|---|---|---|
| Aave v3 | `bgd-labs/aave-address-book`, `AaveV3Polygon.sol` | Addresses provider `0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb` |
| Compound v3 | `compound-finance/comet`, `deployments/polygon` | USDC.e market `0xF25212E676D1F7F89Cd72fFEe66158f541246445`; USDT0 market `0xaeB318360f27748Acb200CE616E389A6C9409a07` |
| Morpho | `morpho-org/sdks`, `PolygonMainnet` | Core `0x1bF0c2541F820E775182832f06c0B7Fc27A25f67`; Vault V2 factory `0xC11a53eE9B1eCc7a068D8e40F8F17926584F97Cf` |
| Fluid | `Instadapp/fluid-contracts-public`, `deployments/polygon` | Vault, DEX and lending resolvers in `server/networks.ts` |
| Uniswap v2/v3/v4 | Uniswap deployment lists | `server/uniswap/deployments.ts` |
| Merkl | Merkl API, chain 137 | Campaigns matched to the positions above |

Each contract was read on chain on 2026-12-23.

**Not read:** Aave v2 (closed to new loans, about $11M left), RNT Lend (an Aave copy for tokenized real estate, about $21M), QuickSwap and other exchanges' liquidity positions, and Polymarket. Euler marks its Polygon deployment as unlisted, and it held about $105. Pendle, Spark and Lista have no deployment.

**Uniswap v4:** a v4 position leaves no list of owners on chain, so DeFiMon needs an index: an Alchemy URL in `POLYGON_RPC_URL`, or an explorer that answers. The public explorers refused requests from the test environment. Without an index, v4 is shown as incomplete, never as zero. v2 uses the daily pool list (92 of 50,013 pairs held at least $1,000).

**History:** the network is replayed. The replay reads whole months, so start it on the first day of a month.

## Coins

The review is in [analysis/polygon-review-2026-12-23.json](../../analysis/polygon-review-2026-12-23.json): 221 Polygon contracts were already in the list, 24 were added, and 28 were left out with reasons.

- Five new coins: WPOL, USDC.e (the older bridged USDC), MaticX, stMATIC and the new QUICK.
- Nineteen coins that were already listed for other networks got their Polygon contract, such as WBTC, wstETH, cbETH and XAUT0.
- USDC (`0x3c49…3359`) and USDC.e (`0x2791…4174`) stay separate.
- MaticX and stMATIC grow against POL. DeFiMon has no yield source for POL staking, so that yield is not included.

## Live check

`npm run check:polygon -- 0xWallet` reads only this network. Set `ETHEREUM_RPC_URL` for prices of coins with an Ethereum feed. Public wallets read on 2026-12-23:

| What | DeFiMon | The protocol's own figure |
|---|---|---|
| Aave v3 loan | $25,587 supplied, $19,673 borrowed, health factor 1.0761 | 1.0761 (`getUserAccountData`) |
| Aave v3 loan | $12,953 supplied, $4,981 borrowed, health factor 1.2847 | 1.2847 (`getUserAccountData`) |
| Morpho BRZ / frxUSD | $265,430 supplied, $128,967 borrowed, health factor 1.5848 | 1.5848 (Morpho API) |

Compound, Fluid and Uniswap v3 positions were also read, without a comparison of the health factor. No Uniswap v4 position was checked.

History of one of these wallets (291 transactions) from 1 November: $0 not classified in November, and $5 of $7,974 in December to date.
