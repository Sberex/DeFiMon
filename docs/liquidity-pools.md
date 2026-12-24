# Liquidity pools

How DeFiMon values a position in any exchange's pool, and how it works out what the position earned. The rules are 40 to 47 of the
[Manifest](defimon-manifest.md). The calculation is `src/pools.ts`; the readings are in `server/liquidity/`.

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
- The figures describe the past. They are not in the wallet's APR or monthly NPL.

## Kinds of pools

| Kind | Where | Coins behind one unit | Fee counter |
|---|---|---|---|
| Equal worth, x·y = k | Uniswap v2 and copies, Aero volatile pools | balances ÷ LP tokens | √(x·y) for one LP token |
| Price range | Uniswap v3 and v4, PancakeSwap v3 and Infinity, Aero Slipstream | from the price and the range | `feeGrowthInside` |
| Bins | LFJ | coins of the bin ÷ its shares | worth of one bin share at the bin's fixed price |
| Stable coins, many coins | Curve StableSwap | balances × LP ÷ supply | `virtual_price`, less the coins' own growth |
| Moving price, many coins | Curve Cryptoswap | balances × LP ÷ supply | `virtual_price` |
| Pool that also lends | Fluid DEX | coins for one share, from Fluid's resolver | none: fees and interest can't be told apart |

Never use `virtual_price × $1` for the value of a Curve pool, or an exchange's published yield for its profit.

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
[config/README.md](../config/README.md#liquidity-pools).

## What was measured (24 December 2026)

- 80 of 92 Uniswap v4 positions behind hooks on five networks paid exactly the formula's amounts in the test withdrawal, 8 were refused by
  the hook, 3 by a coin, and 1 could not be run.
- 10 of 10 simulated withdrawals from Curve pools gave balances × LP ÷ supply, within 0.00002%.
- Two readings of a position take 6 requests and under a second. The earlier method scanned 30 days of logs, took up to 129 seconds and gave no
  figure for 5 of 7 positions of one wallet. On the two positions that both could read, fees were $62 against $61 and $170 against $179.

## Traps

- The old reading needs the price range to exist then. If both ends of a range were empty in between, its counter started again. Such a
  jump is recognised (it can't be more than the counter of the whole pool) and the shorter period is used.
- Some hooks check who sent the transaction, so the simulation runs with the owner as sender.
- Staked Aero positions earn AERO and no fees; staked PancakeSwap v3 positions earn both.
