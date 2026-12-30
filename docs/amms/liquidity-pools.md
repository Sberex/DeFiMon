# Liquidity pools

How DeFiMon values a position in any exchange's pool, and how it works out what the position earned. The rules are 40 to 47 of the
[Manifest](../accounting/defimon-manifest.md). The calculation is `src/pools.ts`; the readings are in `server/liquidity/`.

## On the page

Wallet overview shows the wallet's positions in liquidity pools in the table of positions, and exchange by exchange before Pendle. Value and profit follow one method for every exchange (Manifest rules 40 to 47, [liquidity pools](liquidity-pools.md)): a position is worth the coins its owner would take out at the snapshot block, plus fees and rewards that wait, and it counts once in Net value. **Against holding** compares the last 30 days with keeping the same coins, both at today's prices, with trading fees, impermanent loss and rewards under it. It comes from two readings of the pool, now and 30 days ago (7 days or 1 day for a younger pool), so it needs a node that keeps old blocks (`<NETWORK>_ARCHIVE_RPC_URL`, otherwise the normal one) but no logs. It is the past, not a forecast, and it is not in Portfolio APR or NPL, which are marked partial when the wallet has pool positions. Positions behind a Uniswap v4 hook are taken out in a simulation first; where the hook refuses, the position is marked **Locked**.

### Exchanges

**Curve** on 11 networks: LP tokens in the wallet, in Curve's gauges, in Convex and in Stake DAO, with CRV, CVX and other rewards. The pools come from [`analysis/pool-catalog.json`](../../analysis/pool-catalog.json), built daily by `.github/workflows/pool-catalog.yml` (`npm run refresh:pool-catalog`) from pools of at least `liquidityPools.minimumPoolUsd`. Check a wallet from the command line with `npm run check:pools -- 0xWallet ethereum base`.

**PancakeSwap** on BNB Chain, Ethereum, Arbitrum, Base, Monad and Robinhood Chain: v2 and StableSwap shares (from the same daily list), v3 positions in the wallet and in the CAKE farm, and Infinity positions with a test withdrawal behind hooks. **Lista v3** on BNB Chain and Ethereum. Their contracts are in `pools` of `config/protocols/pancakeswap.json` and `lista.json`.

**Aero** on Base, Ethereum, Optimism, Arbitrum, Robinhood Chain and Arc, and the older pools of **Aerodrome** (Base) and **Velodrome** (Optimism): Slipstream positions and Basic pool shares, in the wallet and in their gauges. A staked position earns AERO and no trading fees; the older gauges stopped paying, and the page says so. See [liquidity pools](#aero-aerodrome-and-velodrome).

**LFJ** on Avalanche and Arbitrum and **Pharaoh DLMM** on Avalanche: pools of bins, with all bins of a wallet in one line and the rewards that wait. **Fluid** pool shares held outside a vault (`fSL…` tokens) on Ethereum, Base, Arbitrum, Polygon and Plasma.

**SushiSwap** (eight networks), **QuickSwap** (Polygon), **Project X**, **HyperSwap** and **nest** (HyperEVM): v2 pool shares and price-range positions, also in QuickSwap's v3 farm. **Metric** on Ethereum, Base, Binance Smart Chain and Robinhood Chain: Metric's own service names the wallet's positions and gets the wallet address for that; shares and coins are read on the network. **Balancer** closed in 2026: DeFiMon shows what a share of its pools or gauges still pays out, with the label **Withdraw now**. See [liquidity pools](#the-smaller-exchanges).

**Yieldbasis** on Ethereum is a protocol of its own. It takes one coin (cbBTC, WBTC, tBTC or WETH), borrows crvUSD for all owners together and trades with both. Wallet overview reads shares and staked shares in every market, whatever its size, with the wallet's Hybrid Vault, locked YB with its fees, and vesting plans. Net value is the coins a share takes out, less its part of the pool's loan, plus the rewards that wait. The value that Yieldbasis shows stands beside it and is never counted, and the loan never enters Borrowed or a health factor. The card compares the last 30 days with keeping the coin, says what a normal withdrawal pays now, and shows what a sudden fall would leave. History follows deposits, stakes, moves between markets, withdrawals and claims since the deposit: the pool result and the price of the coin have their own lines, and YB counts from the day it can be claimed. The limits of its warnings are in `pooledLoans` of `config/config.json`. Check a wallet with `npm run check:yieldbasis -- 0xWallet`. See the [specification](yieldbasis-specification.md).

## One question for every pool

*Which coins are behind one unit of this position, at this block?* A unit is an LP token, a share of a vault, or one unit of liquidity in a
price range. Every exchange answers it in its own way. Everything after the answer is the same.

| Figure | Formula |
|---|---|
| Net value | units × coins behind one unit × today's price + fees that wait + rewards that wait |
| Result against holding | Σ (coins now − coins then × own growth) × today's price + fees paid beside the pool |
| Trading fees | growth of the pool's fee counter × units |
| Impermanent loss | result − trading fees |
| Rewards | growth of the reward counter × units staked × today's price |
| A year | (result + rewards) ÷ average worth of the two readings × 365 ÷ days |

*Then* is 30 days ago, or 7 days or 1 day for a younger pool or price range. The days are always shown. Both readings use the position's
present size, so money put in or taken out in between does not disturb them.

- A coin without a price makes the value and the profit Not known. A reward without a price stays visible and is left out of the sum.
- *Own growth*: the balance of stETH grows in a wallet too, so the holder gets the same growth. A savings coin (sUSDe) grows in its price; its
  growth is shown on its own line and is not a trading fee.
- The figures describe the past. They are not in the wallet's APR or monthly NPL. Simple view says so when pools are worth
  at least $1,000 and 1% of the wallet.

## Kinds of pools

| Kind | Where | Coins behind one unit | Fee counter |
|---|---|---|---|
| Equal worth, x·y = k | Uniswap v2 and copies (PancakeSwap, SushiSwap, QuickSwap, HyperSwap) | balances ÷ LP tokens | √(x·y) for one LP token |
| Fees beside the pool | Aero Basic, Aerodrome, Velodrome, volatile and stable | balances ÷ LP tokens | `index0` and `index1` |
| Price range | Uniswap v3 and v4, PancakeSwap v3 and Infinity, Aero Slipstream, SushiSwap v3, Project X, HyperSwap v3; Algebra: QuickSwap v3, nest | from the price and the range | `feeGrowthInside`, worked out from the pool's counters |
| Bins | LFJ, Pharaoh DLMM | coins of the bin ÷ its shares | worth of one bin share at the bin's fixed price |
| Bins around an outside price | Metric | coins of the bin ÷ its shares | none: the bins move with the price |
| Several coins in one vault | Balancer v2 and v3 | balances × LP ÷ LP tokens that somebody owns | none |
| Stable coins, many coins | Curve StableSwap | balances × LP ÷ supply | `virtual_price`, less the coins' own growth |
| Moving price, many coins | Curve Cryptoswap | balances × LP ÷ supply | `virtual_price` |
| Pool that also lends | Fluid DEX | coins for one share, from Fluid's resolver | none: fees and interest can't be told apart |

Never use `virtual_price × $1` for the value of a Curve pool, or an exchange's published yield for its profit.

## Curve

`server/liquidity/curve.ts` reads every Curve pool the same way: stable pools, pools with a moving price, two to eight coins.

- **Where positions are found.** A daily job builds [`analysis/pool-catalog.json`](../../analysis/pool-catalog.json) (`npm run refresh:pool-catalog`,
  `pool-catalog.yml`): pools of at least $10,000 from Curve's own list, their gauges, and the matching Convex and Stake DAO contracts. A wallet
  check reads the wallet's balance in all of them, 700 in one request, and then only the pools where it has something.
- **A pool inside a pool.** Many pools hold the LP token of another pool (3CRV). It is opened into its coins, so the owner sees dollars and not
  another token. Each LP token and each stake is in the list once; a list that names one twice is refused.
- **Fees.** Growth of `virtual_price`, less what the coins earned by themselves (`stored_rates`). In a pool with a moving price the counter can fall,
  because the pool pays for moving its price. Then trading fees and impermanent loss can't be told apart and both are Not known; the result
  against holding is still exact.
- **Rewards.** For each place there is a counter of what one staked unit has earned, read at both blocks:

| Place | CRV | Other coins |
|---|---|---|
| Curve gauge | what Convex's holder earned for one working unit, since that holder is in most gauges | `reward_data` counter + what ran up since |
| Convex | `rewardPerToken`, and CVX by Convex's printing rule | `rewardPerToken` of each extra pool |
| Stake DAO | `vaults(vault)` in its accountant | `rewardPerToken(token)` |

`npm run check:pools -- 0xWallet [network ...]` prints every position of a wallet with its value, rewards and result. It only reads.

## PancakeSwap and other exchanges built like Uniswap

`server/liquidity/nft.ts` reads every exchange whose positions are NFTs with a price range. The contracts are in `pools` of
`config/protocols/<exchange>.json`; a new exchange of this kind needs a description and one line in `forms`.

| What | How |
|---|---|
| v3 positions (PancakeSwap, Lista) | the position contract names the wallet's NFTs; a farm names those handed to it |
| Infinity positions | an index proposes NFTs, `ownerOf` decides, and the contract's count must agree |
| CAKE of the v3 farm | `pendingCake`; the last days from `getRewardGrowthInside` of the pool's reward contract × boosted liquidity |
| v2 and StableSwap shares | in `analysis/pool-catalog.json`, from PancakeSwap's own list of pools and farms (2,800 on BNB Chain) |
| Pools under the threshold | v3: what the pool holds, read at the block; Infinity: not in the daily list, because one contract holds all pools |

- A pool where one coin has no price must hold half of the threshold in the other coin. A pool of two unknown coins is left out: anybody can
  make one and send its NFT to a wallet.
- Infinity writes the rights of a hook into the pool's key and not into the hook's address. They are the same 14 rights, and the test
  withdrawal is the same.
- At most 500 NFTs and 100 open positions of one exchange are read; the page says when a wallet has more.
- Not read: Infinity pools with bins (about $0.2M together), and CAKE of Infinity farms, which PancakeSwap works out itself and pays once a day.
- Shares of Lista's stable pools are pledged in Lista Lend and are counted there, so they are not read a second time.

## Aero, Aerodrome and Velodrome

Aerodrome (Base) and Velodrome (Optimism) became **Aero** in 2026, with new contracts on Base, Ethereum, Optimism, Arbitrum, Robinhood Chain and
Arc. Much of the money is still in the older pools, so both are read. Aerodrome and Velodrome have three versions of the position contract each.

| What | How |
|---|---|
| Slipstream positions in the wallet | as Uniswap v3; the fee is asked from the pool, because the position names the tick spacing instead |
| Staked Slipstream positions | the NFT belongs to the gauge. `stakedLength` and `stakedValues` of every gauge in the daily list name the wallet's positions |
| Basic pool shares | in the daily list, valued by the pool's balances. Fees wait beside the pool: `claimable0/1` + LP tokens × (`index0/1` − `supplyIndex0/1`) |
| Gauges | `getRewardGrowthInside` of the pool (a price range) or the gauge's reward for one token (a share), at both blocks |

- **Staked: AERO and no trading fees. Not staked: trading fees and no AERO.** The fees of staked positions go to the voters, so DeFiMon shows them
  as zero and does not add them to the profit. The result against holding then has impermanent loss and AERO only.
- **The older gauges stopped paying** when the exchange became Aero. What was earned before still waits and is counted. The position says that a
  share staked there earns neither new rewards nor trading fees.
- Outside Base, Aero pays a receipt called xAERO. It has its own price in DefiLlama.
- **The daily list** reads every pool from the factories (about 42,000 on Base), since the exchange publishes no list. A pool counts what it holds
  in coins that DeFiMon knows; with one such coin, it must hold half of the threshold.
- Traps: Aero's gauge adds rewards from earlier positions to every answer of `earned(owner, positions)`, so they count with the first position only.
  The first two versions of the older gauges keep earlier rewards in `rewards(position)`, beside `earned`; the third has them inside.
- A counter inside a price range can start below zero and run through it. It is compared as the contracts do, modulo 2²⁵⁶.

## Bins: LFJ and Pharaoh

A Liquidity Book pool is a row of bins. Each bin has one fixed price and its own shares, and a position is a list of bins (`server/liquidity/bins.ts`).

- **Finding the bins.** Nothing lists the bins of an owner, and one pool can have 2,800. A tiny program, sent with the request and never deployed,
  walks from bin to bin inside the network (`getNextNonEmptyBin`) and returns only those with a balance. 6,000 bins fit in one request, and the
  daily list says how many bins each pool has. All 37 pools take 5 requests.
- **Fees** stay in the bin. Trading swaps one coin for the other at the bin's fixed price, so the worth at that price can grow by fees only.
- **Rewards** come from the contract that the pool calls before every step. What waits is `getPendingRewards`. What was earned in the last days
  has no function: for Pharaoh the counters are read from the contract's storage (its source is public), for LFJ they are Not known.
- In Pharaoh's pools with PHAR rewards the trading fees go to voters, so their fee counter stands still.
- Only the present bins are compared with 30 days ago. If one of them had no owner then, the shorter periods are used.

## Fluid

Most of Fluid's pool shares belong to vaults, where they are collateral or a loan and are read with the vault. A share outside a vault is a
token (`fSL…`, "smart lending"). Its worth is tokens × `getUpdateExchangePrice` × the coins of one share from Fluid's resolver. The coins are
lent as well as traded, so trading fees can't be told apart, and the profit shows only the result against holding.
A simulated withdrawal paid the same coins for two of three owners; the third owns 99.6% of a pool, more than Fluid lets out at once.

## The smaller exchanges

**Copies of Uniswap.** SushiSwap (v2 and v3), QuickSwap v2, Project X and HyperSwap (v2 and v3) need only their contracts. The daily list takes v2
pairs from the exchange's factory, because the exchanges publish no list: QuickSwap has 137,000 pairs, and a tiny program asks for 500 of them in
one request (`server/liquidity/pair-list.ts`, half a minute with a free node).

**Algebra** (QuickSwap v3 on Polygon, nest on HyperEVM) is Uniswap v3 with other names: `globalState` for `slot0`, `totalFeeGrowth0Token` for
`feeGrowthGlobal0X128`, one pool for two coins, and a fee that changes by itself. The later version keeps the counters of a bound at other places.

- QuickSwap's farm keeps the position NFT and gives the owner another one; `l2Nfts` names the first. The farm's reward is **Not known**: the terms of
  old farms are only in their events. The position and its trading fees are complete.
- nest's pools give all or a part of the trading fees to voters (`communityFee`, 1000 = all). Owners get NEST, which nest pays through its own
  contract, so what waits is shown as Not known and never as zero.

**Metric** (Ethereum, Base, BNB Chain, Robinhood Chain) has bins around a price from outside, and the bins move with that price.

- The pool lists neither its owners nor their positions. Metric's own service (`api.metric.xyz`) names a wallet's positions and gets the wallet
  address for that. It only proposes: the factory must know the pool, and shares and coins are read from the pool's storage at the block. If the
  service does not answer, the positions are Not known.
- Trading fees can't be told apart from what the price did, so the profit shows only the result against holding.
- Stopped trading does not stop a withdrawal. A pool may have an extension that can refuse it; the position then says so. No pool above the
  threshold had one on 24 December 2026.

**Balancer** closed in 2026: its pools only pay out. Every position has the label **Withdraw now** and a link to Balancer's withdrawal page.

- `scripts/balancer-pools.json` is the final list: 84 pools of $10,000 or more with their gauges. No pool can grow any more; the daily job only removes
  those that became small.
- The coins are in one vault. Some pools hold their own LP token, which nobody owns, so the divisor is the first of `getActualSupply`,
  `getVirtualSupply` and `totalSupply` that the pool has.
- BAL that a gauge still owes is counted. New rewards have ended.

## Uniswap v4 hooks

A hook is a contract that runs together with a pool. What it may do is written in the last 14 bits of its address, so DeFiMon needs no list:

| Shown as | Rights | What it means |
|---|---|---|
| Watches | start, add liquidity, before or after a swap | may change the swap fee, takes no coins |
| Trade | returns coins after a swap or after adding | can take or add coins when somebody trades |
| Own price | returns coins before a swap | can replace the pool's formula |
| Exit | runs when liquidity leaves | can refuse the withdrawal |
| Payout | returns coins when liquidity leaves | can change what the owner gets |

**Test withdrawal.** Every position behind a hook is taken out in a simulation (`server/liquidity/exit.ts`): one `eth_call` that acts as the
owner, leaves the pool and measures the coins that arrive. Nothing is signed or sent.

| Result | Shown |
|---|---|
| The formula's amounts arrive | the formula's value |
| Other amounts arrive | the amounts that arrived |
| The hook refuses | **Locked**. The value still counts |
| A coin refuses to move | value Not known |
| The network can't simulate it | the formula's value, with a note |

At most 20 positions a network are tested in one check, the largest first.

## Settings

`liquidityPools.minimumPoolUsd` in `config/config.json` (10,000): outside Uniswap, smaller pools are left out. See
[settings](../operations/settings.md#liquidity-pools).

## What was measured (24 December 2026)

- 80 of 92 Uniswap v4 positions behind hooks on five networks paid exactly the formula's amounts in the test withdrawal, 8 were refused by
  the hook, 3 by a coin, and 1 could not be run.
- 10 of 10 simulated withdrawals from Curve pools gave balances × LP ÷ supply, within 0.00002%.
- 52 of 52 simulated withdrawals from the smaller exchanges paid the formula's coins plus the fees that waited: 5 each from SushiSwap v3, Project X,
  HyperSwap v3, nest and QuickSwap v3, 12 from Metric on three networks (equal to the smallest unit), 9 from Balancer v2 and 6 from Balancer v3.
- Two readings of a position take 6 requests and under a second. The earlier method scanned 30 days of logs, took up to 129 seconds and gave no
  figure for 5 of 7 positions of one wallet. On the two positions that both could read, fees were $62 against $61 and $170 against $179.

## Traps

- The old reading needs the price range to exist then. If both ends of a range were empty in between, its counter started again. Such a
  jump is recognised (it can't be more than the counter of the whole pool) and the shorter period is used.
- Some hooks check who sent the transaction, so the simulation runs with the owner as sender.
- A program that reads many balances may answer with at most 24,576 bytes (768 balances): networks treat its answer as a new contract.
- A few old contracts burn all gas when asked something they don't know, and spoil the whole request. Ask Convex for the number of extra rewards
  first, and cut a failed request into smaller ones.
- Staked Aero positions earn AERO and no fees; staked PancakeSwap v3 positions earn both.
