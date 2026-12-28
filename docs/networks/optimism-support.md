# Optimism support

Optimism, also called OP Mainnet (chain ID **10**, native currency **ETH**, WETH `0x4200000000000000000000000000000000000006`, explorer `https://optimistic.etherscan.io`). DeFiMon uses the network key `optimism`. Overview of the chain: [DefiLlama](https://defillama.com/chain/op-mainnet).

Before the Bedrock upgrade of June 2023 the system contract `0xDeadDeAddeAddEAddeadDEaDDEAdDeaDDeAD0000` showed ETH as an ERC-20 coin. It is the same balance and is counted once. WETH is a separate coin.

## In DeFiMon

Optimism is included in combined wallet scans, totals, network breakdowns, market discovery, Cookbook, alerts, History and Merkl rewards. Supported integrations are **Aave v3**, **Compound v3** (USDC, USDT and WETH markets), **Morpho** (markets, Vault V1/V2 and Deposit / Withdraw), **Spark** (sUSDC savings) and **Uniswap** v2/v3/v4. Fluid, Euler, Lista and Aave v4 have no deployment there, and Pendle has no active market. USDC and the older bridged USDC.e are separate coins, and so are USDT and USDT0. The default RPC is `https://mainnet.optimism.io`; set `OPTIMISM_RPC_URL` to override it. `npm run check:optimism -- 0xWallet` reads only this network.

## RPC

Checked 2026-12-23:

| Endpoint | Old blocks | `eth_getLogs` range |
|---|---|---|
| `https://mainnet.optimism.io` (default, and History) | Answers, also before Bedrock | 10,000 blocks |
| `https://optimism-rpc.publicnode.com` | Refused | Not used |

A block takes 2 seconds. Before Bedrock (block 105,235,063) every transaction had its own block. Each transaction also pays Ethereum for its data: the receipt's `l1Fee`, which History adds to the network fee. Set `OPTIMISM_RPC_URL` (and optionally `OPTIMISM_ARCHIVE_RPC_URL`, `OPTIMISM_LOGS_RPC_URL`, `OPTIMISM_TRACE_RPC_URL`) for a dedicated provider.

## Supported integrations

| Integration | Source | Contracts |
|---|---|---|
| Aave v3 | `bgd-labs/aave-address-book`, `AaveV3Optimism.sol` | Addresses provider `0xa97684ead0e402dC232d5A977953DF7ECBaB3CDb` |
| Compound v3 | `compound-finance/comet`, `deployments/optimism` | USDC market `0x2e44e174f7D53F0212823acC11C01A11d58c5bCB`; USDT market `0x995E394b8B2437aC8Ce61Ee0bC610D617962B214`; WETH market `0xE36A30D249f7761327fd973001A32010b521b6Fd` |
| Morpho | `morpho-org/sdks`, `OptimismMainnet` | Core `0xce95AfbB8EA029495c66020883F87aaE8864AF92`; factories in `server/morpho-factories.ts` |
| Spark | Spark address registry, `Optimism.sol` | sUSDC savings vault `0xCF9326e24EBfFBEF22ce1050007A43A3c0B6DB55`; savings rate oracle `0x6E53585449142A5E6D5fC918AE6BEa341dC81C68` |
| Uniswap v2/v3/v4 | Uniswap deployment lists | `server/uniswap/deployments.ts` |
| Merkl | Merkl API, chain 10 | Campaigns matched to the positions above |

Each contract was read on chain on 2026-12-23.

**Not read:** Velodrome and other exchanges' liquidity positions, ether.fi, Exactly, and Synthetix in Wallet Overview. Fluid, Euler, Lista and Aave v4 have no deployment. Pendle has no active market. Curve LlamaLend has nothing left there.

**Uniswap v4:** a v4 position leaves no list of owners on chain, so DeFiMon needs an index: an Alchemy URL in `OPTIMISM_RPC_URL`, or an explorer that answers. The public explorers refused requests from the test environment. Without an index, v4 is shown as incomplete, never as zero. v2 uses the daily pool list (11 of 13,469 pairs held at least $1,000).

**History:** the network is replayed. The replay reads whole months, so start it on the first day of a month. It also understands Synthetix loans against SNX: the size comes from `debtBalanceOf` at the SNX coin, and the debt shares (SDS) never count as a coin. Stakes and sUSD that Synthetix's 420 pool kept from 2025 stay the wallet's until they were paid back in 2026. Fees collected at Synthetix and the first OP airdrop count as rewards.

## Coins

The review is in [analysis/optimism-review-2026-12-23.json](../../analysis/optimism-review-2026-12-23.json): 119 Optimism contracts were already in the list, 18 were added, and 9 entries were left out with reasons.

- Three new coins: USDC.e (the older bridged USDC), sUSD and USDT0.
- Fifteen coins that were already listed for other networks got their Optimism contract, such as WBTC, wstETH, cbETH and ezETH.
- USDC (`0x0b2c…ff85`) and USDC.e (`0x7f5c…1607`) stay separate, and so do USDT (`0x94b0…8e58`) and USDT0 (`0x01bf…1071`).
- MAI on Optimism trades near $0.01 while MAI elsewhere is near $1. Its Optimism contract is now a coin of its own and no longer counts as the same stablecoin.

## Live check

`npm run check:optimism -- 0xWallet` reads only this network. Set `ETHEREUM_RPC_URL` for prices of coins with an Ethereum feed. Public wallets read on 2026-12-23:

| What | DeFiMon | The protocol's own figure |
|---|---|---|
| Aave v3 loan | $2,057,622 supplied, health factor 1.6016 | 1.6016 (`getUserAccountData`, same block) |
| Aave v3 loan | $65,692 supplied, health factor 1.0270 | 1.0270 (`getUserAccountData`, same block) |
| Aave v3 loan | $3,365,329 supplied, health factor 1.0550 | 1.0550 (`getUserAccountData`, same block) |
| Morpho wstETH / WETH | $954,828 supplied, health factor 1.0367 | 1.0367 (Morpho API) |
| Morpho sUSDC / USDC | $24,420 supplied, health factor 1.0798 | 1.0798 (Morpho API) |

Compound USDC and USDT deposits and a Uniswap v3 position were also read, without a health factor to compare. No Uniswap v4 position was checked.
