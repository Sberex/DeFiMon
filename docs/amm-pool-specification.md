# AMM pools: one specification for every exchange

How DeFiMon values a position in any exchange's liquidity pool (an automated market maker, AMM) and how it works out what the position
earned. Written and approved by the owner on 24 December 2026.

This page is the specification: the kinds of pools, the rules, the tests behind them and the order of building. How the code does it, and
the traps found on the way, are in [liquidity pools](liquidity-pools.md). The rules are numbers 40 to 47 of the [Manifest](defimon-manifest.md#the-rules).

## Summary

One calculation covers every pool type DeFiMon needs. It reads the coins behind one unit of the pool now and 30 days ago, values both at today's
prices, and compares the result with holding the same coins.

- **It is light.** One position takes under a second and six requests. The earlier Fee APR took 129 seconds for one position and gave no figure
  for five of the seven that were tried.
- **It is universal.** It fits ten families of pools, and eight of them were tested live, Curve pools with three coins included. The ten hold
  about 94% of the money in exchanges on DeFiMon's networks.
- **Curve's net value is simple.** The owner's share of the coins in the pool was right in all ten pools tested.
- **Uniswap v4 hooks can be sorted without a list.** The hook's address says what it may do, and a simulated exit shows whether the money can
  leave. Of 92 positions behind hooks, 80 paid exactly the formula and 11 could not leave.

### What was decided

| Question | Decision | Why |
| --- | --- | --- |
| Which profit figure to use | Two readings replace the old Fee APR everywhere | It answers at once and covers all types |
| What stands first on the page | Result against holding, rewards included where they are known, with fees and impermanent loss under it | A position with a 17% fee APR was behind holding |
| How to count a position that cannot leave | Keep its value and label it Locked | Same as locked money elsewhere |
| Smallest pool to read outside Uniswap | $10,000, `liquidityPools.minimumPoolUsd` in `config/config.json` | Leaves 355 of Curve's 2,540 Ethereum pools |
| What to build first | The shared calculation with Uniswap, then Curve | Repairs what was Unavailable, then adds the hardest exchange |

## Where DeFiMon started

Before this work DeFiMon read Uniswap v2, v3 and v4 positions held directly in the wallet, Pendle LP tokens, and Fluid pool shares inside Fluid vaults. Those three Uniswap versions hold $2.5B of the $6.0B locked in exchanges on DeFiMon's 12 networks ([DefiLlama](https://defillama.com/dexs), 24 Dec 2026).

What was missing:

- **Other exchanges.** Curve, PancakeSwap, Aero, Balancer and the bin exchanges were not read.
- **Staked positions.** A pool share in a gauge, in Convex or in PancakeSwap's farm leaves the wallet, so DeFiMon no longer saw it.
- **Uniswap v4 pools with a hook.** Fee APR was Unavailable for every one of them, because no hook had been classified.
- **A profit figure that arrives.** The old Fee APR rebuilt 30 days of history for each position: event logs, traces, hourly prices and 61 capital readings. On the live site it gave a figure for 2 of 7 Ethereum positions, and one of those took 129 seconds. The other 5 ended with "Historical event discovery is unavailable".

## AMM types: classification

An exchange's name does not decide how its pool is read. What the position holds does: a share of the whole pool, liquidity in a price range, or shares of single price bins.

Every pool answers one question: *what coins stand behind one unit?*

1. **Open the wrapper first.** Gauge, farm, Convex, Stake DAO, managed vault: find the pool units inside and count them once.
2. **See what the position holds.** One of three kinds:
   - *A share of the whole pool.* The unit is one LP token. Two to eight coins in one pool. Families 1 to 6.
   - *Liquidity in a price range.* The unit is one unit of liquidity. Always two coins. Families 7 and 8.
   - *Shares of price bins.* The unit is one share of one bin. Two coins, many bins. Families 9 and 10.
3. **Read the coins behind one unit,** now and 30 days ago. One calculation for all types gives net value, trading fees and the result against holding.

The ten families hold about 94% of the $6.0B in exchanges on DeFiMon's networks. Amounts are from [DefiLlama](https://defillama.com/dexs), 24 Dec 2026.

| Family | Main exchanges | Locked | Where trading fees go | Reward for staking |
| --- | --- | --- | --- | --- |
| 1. v2 pools | PancakeSwap v2, Uniswap v2, QuickSwap v2, SushiSwap | $1.68B | Stay in the pool, each LP token grows | Rare |
| 2. Solidly pools, volatile and stable | Aerodrome v1, Aero Basic, Velodrome | $0.08B | Paid beside the pool, through a fee counter | AERO replaces the fees |
| 3. Curve stableswap | Curve, Lista | about $0.70B | Stay in the pool | CRV and others on top of the fees |
| 4. Curve cryptoswap | Curve Twocrypto, Tricrypto, FXSwap | about $0.20B | Stay in the pool, part pays for moving the price | CRV and others on top |
| 5. Fluid DEX shares | Fluid | $0.16B | Stay in the pool, with lending interest | Sometimes |
| 6. Balancer pools | Balancer v2 and v3 | $0.02B | Stay in the pool | Ended |
| 7. Range, one contract per pool | Uniswap v3, PancakeSwap v3, Aero Slipstream, Project X, QuickSwap v3, nest | $1.89B | A fee counter, collected by the owner | PancakeSwap: CAKE on top. Aero: AERO replaces the fees |
| 8. Range, one contract for all pools | Uniswap v4, PancakeSwap Infinity | $0.92B | A fee counter, collected by the owner | CAKE, calculated off the chain |
| 9. Liquidity Book bins | LFJ, PancakeSwap Infinity bins, Pharaoh DLMM | $0.02B | Stay in the bin | Sometimes |
| 10. Bins around an oracle | Metric | $0.04B | Stay in the bin | None found |

The split of Curve between families 3 and 4 is an estimate from [Curve's own pool list](https://api.curve.finance/v1/getPools/all/ethereum). PancakeSwap Infinity is counted in family 8 only.

**The same idea, three different contracts.** Uniswap v3, PancakeSwap v3 and Aero Slipstream use one formula for a price range, so one calculation serves all three. They differ in four places, and each is a setting and not new maths:

| Difference | Uniswap v3 | PancakeSwap v3 | Aero Slipstream |
| --- | --- | --- | --- |
| What names a pool | Two coins and a fee | Two coins and a fee | Two coins and a tick spacing |
| Fee counter's place in the tick data | Third | Third | Fourth, after the staked liquidity |
| Staked position earns | No staking | Trading fees and CAKE | AERO only, its fees go to voters |
| Unstaked position pays | Nothing extra | Nothing extra | 5% of its fees in the pools read |

## Universal net value and profit rules

Each pool type needs one small reader that answers one question: which coins stand behind one unit at a given block. Everything after that is the same calculation for all types.

### Net value

```math
\text{Net value} = \sum_i u \cdot a_i(\text{now}) \cdot p_i + \text{uncollected fees} + \text{unclaimed rewards}
```

Here `u` is the number of units the wallet owns, `a_i` the amount of coin `i` behind one unit, and `p_i` its price today.

- **Coins, not a pool price.** The value comes from the coins the owner would take out. A pool's own "virtual price" or an assumed $1 is never used.
- **Fees once.** Where fees stay in the pool, `a_i` already holds them. Uncollected fees are added only where a separate counter keeps them.
- **Wrappers opened.** A gauge, farm or Convex receipt is worth the pool units inside it. The receipt itself is worth nothing extra.
- **Coins that are LP tokens** are opened the same way, down to plain coins.
- **A missing price or a failed read** makes the value Not known. It is never zero.

### Profit from two readings

The pool is read twice, now and 30 days ago, and both readings are valued at today's prices. No event log, trace or old price is needed.

```math
\text{Result against holding} = \sum_i u \cdot \big(a_i(\text{now}) - a_i(\text{then}) \cdot g_i\big) \cdot p_i + \text{fees paid beside the pool}
```

```math
\text{APR} = \frac{\text{result}}{\text{average of the two values}} \times \frac{365}{\text{days}}
```

`g_i` is 1 for a normal coin. For a coin whose balance grows in the wallet, such as stETH, it is that growth, because a holder would have received it too.

The result against holding is the figure [rule 9 of the Manifest](defimon-manifest.md#the-rules) asks for: fees and impermanent loss together. Three parts are shown under it:

| Part | How it is found |
| --- | --- |
| Trading fees | Growth of the pool's own fee counter, or of the coins behind one unit |
| Impermanent loss | Result against holding, minus trading fees |
| Rewards | Growth of the reward counter. Shown on a line of its own, and part of the headline figure where it is known |

A coin's own yield is a fourth, separate line. In a pool of savings coins it can be most of what looks like fees.

### Where the fee counter is

| Family | Trading fees for one unit over the period |
| --- | --- |
| v2 pools | Growth of √(coin A × coin B) ÷ LP supply |
| Solidly pools | Growth of `index0` and `index1` |
| Curve stableswap | Growth of `get_virtual_price`, minus growth of the coins' own rates |
| Curve cryptoswap | Growth of `get_virtual_price`: fees after the pool paid for moving its price |
| Fluid shares | Growth of coins per share. Trading fees and lending interest come together |
| Range positions | Growth of the fee counter inside the range (`feeGrowthInside`) |
| Bins | Growth of the bin's value per bin share, at the bin's fixed price |

### What the figure means

- It is the result of **this position at its present size, held for the whole period**. Deposits and withdrawals do not disturb it.
- When a pool or price range is younger than 30 days, 7 days and then 1 day are tried. The number of days always stands beside the figure.
- When the network gives no old block, the figure is Not known.
- Past months are not a forecast. The words on the page are "over the last 30 days".
- What the wallet really earned since it entered stays in History, which follows its transactions.

### The exit rehearsal

A formula can be right and the money still cannot leave. So DeFiMon rehearses the exit: it asks a node to run the withdrawal as if the owner sent it, and to report the coins that arrive. Nothing is signed or sent, and no key is involved.

The same rehearsal covers unstaking, withdrawing and collecting in one request. Three answers are possible:

| Answer | What DeFiMon shows |
| --- | --- |
| The coins equal the formula | Net value as calculated |
| Other coins arrive | The coins that arrive, with a note |
| The exit is refused | The value with the label Locked, or Not known when a coin itself refuses to move |

## Curve: one net value rule, six pool generations

Curve looks like the hardest exchange, and its trading formulas are. Its net value is not. In every generation a balanced withdrawal pays the owner's share of the coins in the pool, with no fee:

```math
a_i = \frac{\text{balances}_i}{\text{LP supply}}
```

That withdrawal was rehearsed in ten pools, at least one of each kind below. The coins that arrived matched the formula to the last digits in nine, and within 0.00002% in the tenth.

| Generation | Coins | How it is recognised | What needs care |
| --- | --- | --- | --- |
| Old stableswap (3pool, stETH) | 2 to 4 | Curve's main registry | The LP token is a separate contract |
| Metapool | 1 coin and another pool's LP token | `isMetaPool` | Open the inner LP token too |
| [StableSwap-NG](https://docs.curve.finance/developer/amm/stableswap-ng/overview) | 2 to 8 | Stable factory | `stored_rates` gives each coin's own yield |
| Old cryptoswap (tricrypto2) | 2 or 3 | Main registry | Profit can fall when the price moves |
| [Twocrypto-NG](https://docs.curve.finance/developer/amm/twocrypto-ng/overview) and Tricrypto-NG | 2 or 3 | Their own factories | Part of the profit is reserved for the pool |
| [FXSwap](https://docs.curve.finance/developer/amm/fxswap/overview), used by Yield Basis | 2 | Twocrypto factory, own version | Donated shares sit in the LP supply. The formula above stays right |

### Four traps in Curve's profit

1. **A coin's own yield looks like a fee.** The apyUSD/apxUSD pool grew 7.6% a year, and 6.9% of that is the coins' own yield. Trading fees gave 0.8%. The two are shown on separate lines.
2. **stETH grows in the wallet too.** Against holding, the ETH/stETH pool made 0.9% a year. Without correcting for that growth it would show 2.5%.
3. **The published rate of a cryptoswap pool is not what its owners received.** Curve's site data gave TricryptoUSDT 3.2% for the week, while one LP token shrank at a rate of 0.6% a year in the pool's own accounting. Moving the pool's price costs money, and that comes out of the fees. DeFiMon uses its own two readings.
4. **A gauge's balance is not its stake.** The stETH gauge holds no LP tokens itself, because they sit in a further contract. The wallet's own balance in the gauge is read, never the gauge's holdings.

### Finding a wallet's Curve positions

Curve publishes its pools and gauges. On Ethereum 355 pools hold more than $10,000. Asking for one wallet's balance in all of their LP tokens and gauges, 657 contracts, took one request and 0.2 seconds. Convex and Stake DAO are checked in the same way, because most staked Curve money is there.

## Uniswap v4: the hook's address says what it may do

A hook is a contract that the pool calls at set moments. Its rights are fixed in the last 14 bits of [its own address](https://developers.uniswap.org/contracts/v4/concepts/hooks), so DeFiMon can classify any hook, known or unknown, without a list and without a request.

| Class | What the hook may do | Money in the top pools | What DeFiMon does |
| --- | --- | --- | --- |
| 0 | No hook | Most of it | Normal calculation |
| 1 | Change the fee, watch, or charge nothing | $52M in 33 pools | Normal calculation |
| 2 | Take or add coins when someone trades | $2M in 10 pools | Normal calculation. The fee counter already shows what is left for owners |
| 2b | Replace the trade with its own formula | $30M in 7 pools | Normal calculation for liquidity in the pool, and a note that the hook sets the price |
| 3 | Run when the owner leaves | $47M in 26 pools | Exit rehearsal. Locked when refused |
| 4 | Change what the owner gets on leaving | $0.2M in 5 pools | Exit rehearsal decides the net value |

The amounts come from the 100 most traded v4 pools on each of Ethereum, Base, BSC, Arbitrum and Robinhood. By number most hooks belong to launchpads: 93% of the live positions sampled on Base sit in class 2b pools, almost all without a priced coin.

Three consequences:

- **Fee APR becomes available for hooked pools.** The fee counter lives in Uniswap's own contract, and a hook cannot rewrite it. Money that a hook donates to owners is counted there as well.
- **Liquidity a hook keeps for itself is not covered.** EulerSwap, Bunni and similar projects hold the coins outside a normal position. Each needs its own reader. Until then DeFiMon names the holding and shows Not known.
- **Rewards paid outside the pool are shown only when they can be read.** KyberSwap's [FairFlow](https://docs.kyberswap.com/kyberswap-solutions/kyberswap-fairflow) hook shares arbitrage gains with owners in this way.

## The other exchanges

| Exchange | Family | What to read | Decision |
| --- | --- | --- | --- |
| PancakeSwap v2 | 1 | As Uniswap v2 | Same reader, new addresses |
| PancakeSwap v3 | 7 | As Uniswap v3, plus the farm contract, which lists a wallet's staked positions | Staked positions earn trading fees and CAKE. Both are shown |
| PancakeSwap Infinity | 8 and 9 | As Uniswap v4. The hook's rights are in the pool's settings and not in its address | CAKE is calculated off the chain every 8 hours, so it comes from [PancakeSwap's proof service](https://developer.pancake.xyz/contracts/infinity/overview/farms) |
| Aero Slipstream | 7 | As Uniswap v3, plus the gauge | Staked: AERO and no fees. Unstaked: fees and no AERO |
| Aero Basic, Aerodrome v1 | 2 | Reserves, and fees from `index0` and `index1` | The pool's fees never show in its reserves |
| Fluid DEX | 5 | Coins per share, which DeFiMon already reads | Extend to shares held outside a vault. DEX v2 is in [limited beta](https://fluid.io/blog/protocol-introducing-fluid-dex-v2) and waits |
| Lista DEX | 3 and 7 | Balances and LP supply; its v3 pools as PancakeSwap v3 | Shares of its stable pools are pledged in Lista Lend and counted there. The v3 positions are read |
| Balancer | 6 | Pool balances in the vault, and the LP tokens that somebody owns | [Balancer has closed](https://balancer.fi/). Net value, waiting BAL and the label "Withdraw now" |
| LFJ and other bins | 9 | Each bin's coins and shares | One position is a list of bins |
| Metric | 10 | Shares and coins of each bin, from the pool's storage | Switched off: only its own service can name a wallet's positions, and it would get every wallet address. $9.0B of trading in 30 days on $35M |
| KyberSwap | none | Nothing separate | Its own pools are too small today. Its hook is covered under Uniswap v4 |
| QuickSwap v3, nest and other Algebra pools | 7 | As Uniswap v3, with other function names | Same calculation. nest gives most trading fees to its voters |

## Live pool tests

All tests ran on 24 Dec 2026 against live pools, with read-only requests. The two-readings method gave a figure for all seven Uniswap positions, and simulated exits confirmed the net value formulas.

### Two readings against the old Fee APR

These are seven public Uniswap positions on Ethereum, picked for their pools, over 30 days. The old Fee APR was asked from the live site, one to three times each.

| Position | Two readings: fees | Two readings: fee APR | Result against holding, APR | The old Fee APR |
| --- | --- | --- | --- | --- |
| v3 WBTC/cbBTC | $62 | 3.8% | 3.6% | $61 and 3.6% |
| v3 WBTC/SolvBTC | $170 | 0.13% | 0.17% | $179 and 0.12%, after 129 seconds |
| v3 PAXG/USDC | $44 | 1.0% | 1.0% | Unavailable |
| v3 USDC/SPYon | $163 | 16.5% | 15.2% | Unavailable |
| v4 ETH/WBTC | $4,465 | 17.4% | -2.2% | Unavailable |
| v4 position 57598 | $213 | 0.8% | 0.0% | Unavailable |
| v4 position 73000, out of range | $0 | 0.0% | 0.0% | Unavailable |

The ETH/WBTC position shows why fee APR alone misleads. It collected $4,465 in fees and still ended $572 behind plain holding.

Two readings took 0.1 to 0.8 seconds and six requests, price and block search included. The readings are shared: four positions on one network needed two requests, and twelve Curve pools needed five.

The small differences are expected. Two readings value the fees at today's prices, while the old method used the price of each hour.

### The same method on other pool types

| Pool | Trading fees, a year | Result against holding, a year |
| --- | --- | --- |
| Curve RLUSD/USDC | 0.2% | 0.2% |
| Curve apyUSD/apxUSD | 0.8%, and 6.9% from the coins' own yield | 0.8% |
| Curve TricryptoUSDT, 3 coins | 8.0% | 2.3% |
| Curve tricrypto2, 3 coins | 4.0% | -1.5% |
| Curve crvUSD/WETH (Yield Basis) | 26.1% | 24.7% |
| Uniswap v2 USDC/WETH | 14.6% | 13.2% |
| PancakeSwap v2 USDT/WBNB | 14.2% | 8.7% |
| Aero Basic AERO/USDC, unstaked | 12.4% | 11.3% |
| PancakeSwap v3 BABAB/USDT | 20.1% | 19.2% |
| Aero Slipstream USDC/NVDAc, unstaked | 58.2% | 29.6% |
| Fluid GHO/USDC supply share | Not separated from interest | 6.0% |

For eight stableswap pools the seven-day growth stayed within 0.25 points of the rate Curve publishes.

### Simulated exits

| What was tested | Result |
| --- | --- |
| Curve, 10 pools | 10 paid what the formula says |
| Uniswap v4, 92 positions, each behind a different hook on its network | 80 paid exactly the formula with uncollected fees, 0 paid anything else, 11 were refused, 1 could not be run |
| PancakeSwap v3, 2 staked and 2 unstaked | All left the farm and the pool. The CAKE matched the farm's own counter |
| Aero Slipstream, 1 staked and 2 unstaked | All left. The staked one also received its AERO |
| Convex, 7.2M Curve LP tokens | Left Convex and Curve in one step, with 7,942 RLUSD of extra rewards that a plain pool formula would miss |

Of the 11 refused exits, eight hooks forbade leaving, five of them on Robinhood. In the other three a coin itself refused to move, which is typical of scam coins.

### What these tests do not prove

- Two readings and the old Fee APR could be compared on two positions only.
- One position was tried per hook, and most were small. A hook can also change its answer later, so the exit is rehearsed at every wallet check.
- LFJ bins were read but not exited. One of them, BTC.b/USDC, grew 26% in 30 days, which needs a second source.
- Metric, Algebra pools, Balancer and the smaller copies of Uniswap were tested when step 6 was built: 52 of 52 simulated withdrawals paid the formula's amounts ([results](liquidity-pools.md#what-was-measured-24-december-2026)).
- Blocks from 30 days ago answered on Ethereum, Base, BSC and Avalanche. The other networks are checked during the build.

## Rules 40 to 47

They belong to the building block Pool share, and the [Manifest](defimon-manifest.md#the-rules) holds their exact words.

| Rule | In short |
| --- | --- |
| 40 | A pool is worth the coins the owner would take out. Never the pool's own price or an assumed dollar |
| 41 | Wrappers are opened. A staked or wrapped pool share is counted once, as the coins inside |
| 42 | Pool profit is two readings at today's prices, 30 days apart, compared with holding the same coins |
| 43 | Fees and impermanent loss are shown as parts of that result, never the fees alone |
| 44 | A coin's own yield is not a trading fee. It has its own line |
| 45 | A staked position shows what it really receives: fees, rewards or both |
| 46 | A pool with a hook is trusted after its exit was rehearsed. A refused exit is labelled Locked |
| 47 | A missing old reading is Not known. A shorter period always shows its number of days |

## How an exchange is described

Each exchange has a `pools` part in its file in `config/protocols`, as lenders have `loanRates`. A new exchange of a known family then needs
a description and a live check, and no new maths. This is one of Curve's two entries, shortened:

```json
{
  "id": "crypto",
  "name": "Curve",
  "family": "moving-price",
  "networks": ["ethereum", "arbitrum", "base"],
  "found": "The daily list analysis/pool-catalog.json, from Curve's own list of pools. The wallet's balance is read in each LP token, gauge, Convex and Stake DAO.",
  "coins": "Balances of the pool × LP tokens ÷ all LP tokens.",
  "fees": "Growth of get_virtual_price. What the pool spends on moving its price is already taken off.",
  "rewards": "CRV and other coins, from the counters of the gauge, of Convex and of Stake DAO.",
  "exit": "remove_liquidity pays every coin of the pool in its share, without a fee.",
  "checked": "2026-12-24",
  "evidence": ["https://docs.curve.finance/cryptoswap-exchange/overview/"]
}
```

`contracts` names the contracts the code reads, for each network. The build refuses a file that breaks the format. Function names are checked on
each contract and not assumed: Aero's new gauge, for example, answers `earned` for a list of positions and adds what waits from earlier
ones, while the older gauges answer for one position.

## Build order

Each step is one release that can be checked on its own. "Covered" is the part of all money in exchanges on DeFiMon's networks whose pools are
read after the step.

| Step | What | Covered after it | State on 24 December 2026 |
| --- | --- | --- | --- |
| 1 | Shared calculation, two readings, exit rehearsal. Uniswap v2, v3 and v4 move to it, hook classes included | 42% | built |
| 2 | Curve with gauges, Convex and Stake DAO | 56% | built |
| 3 | PancakeSwap v2, StableSwap, v3 with its farm, and Infinity; Lista v3 | 83% | built, without Infinity's bin pools (about $0.2M together) |
| 4 | Aero Slipstream and Basic, old Aerodrome and Velodrome, with gauges | 87% | built |
| 5 | Fluid shares outside vaults, LFJ and Pharaoh bins | 90% | built |
| 6 | Metric, Algebra pools (QuickSwap v3, nest), smaller v2 and v3 copies (SushiSwap, QuickSwap, Project X, HyperSwap), Balancer net value | 94% | built, without the rewards of QuickSwap's farm and of nest. Metric is switched off, which takes less than 1% away |

PancakeSwap v2 is $1.0B of step 3, and much of that sits in small coins that few people trade. So step 3 brings less real money than its percentage suggests.

Managed vaults such as Arrakis, Beefy and Yearn come after step 6. They are wrappers, so they reuse the pool readers.

## Sources

- Exchanges and amounts: [DefiLlama](https://defillama.com/dexs)
- Curve: [StableSwap-NG](https://docs.curve.finance/developer/amm/stableswap-ng/overview), [Twocrypto-NG](https://docs.curve.finance/developer/amm/twocrypto-ng/overview), [FXSwap](https://docs.curve.finance/developer/amm/fxswap/overview), [pool list](https://api.curve.finance/v1/getPools/all/ethereum)
- Uniswap v4: [hooks](https://developers.uniswap.org/contracts/v4/concepts/hooks)
- PancakeSwap Infinity: [overview](https://developer.pancake.xyz/contracts/infinity/overview), [bins](https://developer.pancake.xyz/contracts/infinity/overview/amm-layer/liquidity-book), [farms](https://developer.pancake.xyz/contracts/infinity/overview/farms)
- Aero: [contracts and gauges](https://aero.xyz/llms-full.txt), [addresses](https://app.aero.xyz/docs/security/)
- Fluid: [DEX v2](https://fluid.io/blog/protocol-introducing-fluid-dex-v2)
- Metric: [documentation](https://docs.metric.xyz)
- Balancer: [notice on its site](https://balancer.fi/)
- KyberSwap: [FairFlow](https://docs.kyberswap.com/kyberswap-solutions/kyberswap-fairflow)
