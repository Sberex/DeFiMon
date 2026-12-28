# Merkl rewards: specification

One way to find the [Merkl](https://app.merkl.xyz) reward of any market, pool or vault that DeFiMon shows or suggests. Written on 25 December 2026.
**Approved by the owner the same day ("build it").** [Building it](#building-it) says which steps are live.

Figures were read from Merkl between 15:00 and 15:30 UTC that day, on the 12 networks where DeFiMon reads positions. Rewards change daily. Wallets are public addresses from Merkl's own lists of recipients.

## Summary

- **The market in question pays 4.75%, not 0%.** It is [USDe/USDC on Morpho, Base](https://app.morpho.org/base/variable/0x54cf9be57fdfa6457a660991907434ff9d295c465a603a50126ff647d50b7354/usdc-usde).
  Recommendations shows ≈0.00% because its search never asks Merkl.
- **Today each part of DeFiMon has its own Merkl rules, or none.** Market discovery knows 7 kinds of programme, Wallet overview a similar short list, and Recommendations, pools, Pendle and coins in the wallet know none.
- **Proposed: one list of all live programmes, and one matching step that every part uses.** Loading everything takes 16 requests and about 5 seconds.
- **A programme is matched by contract address or market number, never by name.** A new market is covered on its first day, with no new code, if its kind of programme is known.
- **In the test it worked on 1,714 markets.** 48 have a reward that DeFiMon misses today. For 14 public wallets it found 27 of the 33 rewards that Merkl pays them; today's code finds 4.
- **The test also found a mistake that is live now:** some rewards are counted too high. AUSD on Aave (Monad) shows a reward of 5.20%, and Merkl pays 2.97%.
- **Rewards alone do not make a move worthwhile.** Moving a USDe position from Aave v4 to the market above lowers the loan's rate and also lowers the reward, so it would earn less ([example](#recommendations)).

## What the owner decided

| Question | Decided on 25 December 2026 | Not chosen |
| --- | --- | --- |
| How is a cheaper loan judged when the reward on the collateral changes too? | By the result of the whole position: what the collateral earns less what the loan costs, in dollars a year. A move is suggested only when that improves | Comparing the loan's rate alone, with the reward shown beside it |

The rest of this page follows the rules DeFiMon already has: unknown is never shown as zero, nothing is counted twice, and coins and markets are known by address.

## What is wrong today

| Where | What it knows of Merkl | What goes wrong |
| --- | --- | --- |
| Recommendations | Nothing for the suggested markets. Your own position does include its reward | A fair comparison is impossible: your side has the reward, the other side never has |
| Market discovery and strategies | 7 kinds: Aave and Fluid | Morpho, Euler, vaults and most of Aave v4 show no reward |
| Wallet overview, loans | Aave v3, Aave v4 net lending, Fluid, Morpho collateral | Misses this Morpho market too: the code expects Merkl's label "borrow", and Merkl labels this one "lend" |
| Wallet overview, pools | Nothing | Uniswap, Curve and other pools show fees without rewards |
| Pendle, coins in the wallet, vaults of exchanges | Nothing | Rewards for simply holding a coin are missed |
| Unclaimed and pending rewards | All of them | Works, and stays as it is |

**Rewards counted too high.** Some programmes promise a total rate, for example 5.20%, and pay only what is missing after the lender's own interest. Merkl's `apr` is then the total. DeFiMon adds it to the interest, so the interest counts twice.

| Market | Merkl's figure (total) | Lender's own interest | What Merkl pays |
| --- | --- | --- | --- |
| Aave v3 Monad, AUSD | 5.20% | 2.23% | 2.97% |
| Aave v3 Monad, USDC | 5.15% | 4.42% | 0.73% |
| Aave Horizon, RLUSD | 5.60% | 2.64% | 2.96% |
| Aave v4, USDG | 5.10% | 2.48% | 2.62% |

## The method

1. **Load every live programme** of the 12 networks into one list on the server.
2. **Translate each programme** into the places it pays for, its rate and its conditions.
3. **Give every position and market its place keys,** from the contracts it uses.
4. **Look the keys up in the list.** The same key means a match. No key means no match.
5. **Check the conditions,** remove duplicates and add what is left to the supply or borrow rate.

Every part of DeFiMon uses steps 3 to 5: Wallet overview, Recommendations, Market discovery, strategies, pools, Cookbook, Simple view, alerts and the plugins.

### Place keys

A place key is the network plus the contract or market number that Merkl itself names. It carries a side: supply or borrow.

| Key | Covers | Live programmes | Paid per day |
| --- | --- | --- | --- |
| `token : network : address` | Aave v3 and Spark receipts and debt, vault shares (Morpho, Euler, Yearn), Curve and gauge shares, Pendle, coins held in a wallet, shares of exchange vaults (GMX, Hyperliquid) | 149 | $290,000 |
| `morpho : network : market : collateral, loan or debt`, and `any` in place of the market when a programme pays for a coin in every market | Morpho markets | 27 | $100,500 |
| `aave4-hub : network : hub : asset` and `aave4-spoke : network : spoke : hub : asset` | Aave v4 | 29 | $53,800 |
| `pool : network : pool` | Uniswap v3 and v4, PancakeSwap, SushiSwap, QuickSwap, HyperSwap, Ekubo | 51 | $4,500 |
| `euler : network : vault` | Euler lending and borrowing | 9 | $2,700 |
| `fluid : network : vault` | Fluid collateral and debt | 7 | $1,300 |
| `subscribed : network : contract : pool` | Uniswap v4 positions signed up with a contract | 7 | $700 |

The table shows the 279 programmes that are open to any wallet, about $454,000 a day. In all, 321 programmes pay a coin with a price, about $603,000 a day, and DeFiMon can name the place for 98% of that money. Copies of the same money are left out.

**One line of rules per kind of programme.** Merkl has 266 kinds, and 53 are in use. Each kind DeFiMon knows gets one line that says which field holds the address. A new kind means a new line, not new code in six places.

**A new protocol cannot forget rewards.** Each reader must return the place keys of its positions, and a test fails when one returns none.

### The rate

> Rate paid = the programme's dollars per day × 365 ÷ dollars that share it

Merkl gives both numbers. This is what is really paid, so it also corrects the mistake above. It agrees with Merkl's own figure within 10% for 550 of 551 ordinary programmes.

- **Several programmes on one place add up.** Borrowing USDC against GOOGLc on Aave v4 (Base) gets 0.87% and 0.65%, together about 1.5%.
- **After your own deposit the rate can fall.** If the budget per day is fixed, the new rate is budget × 365 ÷ (shared dollars + your deposit). If the rate is fixed, it stays while the budget lasts. The suggestion shows the rate after the deposit, as it does now for interest.
- **A reward on a loan lowers the borrow rate.** The lender still charges full interest, and the reward is paid separately.
- **The end date is shown.** The programme of the Morpho market ends on 1 January 2027. Many are renewed, but DeFiMon does not promise it. A suggestion that depends on a reward ending within 7 days says so.
- **The 30-day average stays without rewards,** and says so.

### Nothing twice

Merkl can show the same money at two levels, for example for an Aave v4 Hub and for the Spoke below it. Both match the same position. Merkl marks the lower one as a child of the upper one, and DeFiMon counts only the lowest that matches. GOOGLc on Base appears twice at 1.85% and counts once.

### Conditions

| Condition | What DeFiMon does |
| --- | --- |
| Only with a loan, or only below a health factor (USDe on Aave needs a loan and a health factor of 2 or less) | Tests it on the position. For a suggestion, tests the health factor there after the move |
| No reward when certain coins are borrowed | Tests the loans of the position |
| Only for lending less borrowing of the same coin | Subtracts what the wallet borrows, on all listed markets |
| Excluded wallets | Tests the address |
| Only for listed wallets, members of another programme, new deposits, or wallets with a Coinbase check | Never in the rate of a suggestion. Shown as "Extra reward for some wallets". For a wallet that was looked up, it counts when Merkl says this wallet earns it |
| Everything goes to one address (one GMX programme on Arbitrum, $6,000 a day) | Never counted |
| Points, or a coin that is not launched (169 programmes) | Never counted in money. Shown as "Points" without a rate |
| A condition DeFiMon does not know | Not counted. Shown as "Possible reward, not counted" with a link |

Of the $603,000 a day, $454,000 is open to any wallet, $129,000 only to some, $9,000 is never counted, and $11,000 (2%) belongs to kinds that DeFiMon does not know yet.

## Each kind of protocol

### Lending and vaults

Supply, collateral and debt each get their own keys, so a market can have a reward on either side or both. A vault's reward is found by the vault's share.

### Recommendations

Rewards are added to both sides of each suggested market before markets are compared. A market that is better only because of its reward then appears; today it is dropped.

**Why the whole position must be compared.** An invented position of $1,000,000 USDe with a loan of $800,000 USDC, with the rates of 25 December:

| | Aave v4 today | Morpho Base |
| --- | --- | --- |
| Reward on USDe | 5.24%, $52,400 a year | 4.75%, $47,500 a year |
| Loan rate | 4.39%, $35,120 a year | 3.97%, $31,760 a year |
| **Result** | **$17,280 a year** | **$15,740 a year** |

The loan is cheaper by $3,360, and the reward is lower by $4,900. The move loses $1,540 a year. Because the collateral is always larger than the loan, this holds for any size at these rates. DeFiMon suggests the move today.

### Pools (AMM)

A pool programme pays for three things, with weights that Merkl publishes: fees earned, and the amount of each of the two coins. A position's part of the reward is:

> part = fee weight × your active liquidity ÷ all active liquidity
> + first coin's weight × your amount ÷ all of it + second coin's weight × your amount ÷ all of it

- **The pool's average must not be shown as yours.** In one Uniswap v4 pool on Monad the average was 12.4%, and single positions earned from 7.0% to 27.4%.
- **Out of range earns nothing,** unless the programme says otherwise.
- **What Merkl really paid each position is shown beside the estimate.** Merkl publishes it for each position number. The page shows it for the last 30 days, and what the wallet got for the pool yesterday.
- **The estimate can fail.** Where a programme pays only for fees and owners move their ranges often (SPY-GOOGL on Robinhood Chain), one reading was wrong for most of the money. If the estimate and the paid amount are far apart, DeFiMon uses the paid amount.
- **For a suggested pool** without a chosen range, the pool's average is shown and called "pool average".
- **Curve, Balancer and other pools with a share token** need no formula. The share or the gauge share has its own key and one rate for all.

The reward is added to the pool's 30-day profit as its own line, to its APR and to Monthly NPL. Fees stay separate. The profit is worked out for the size that the position has today, so a payment for another size is shown beside it and not added.

### Pendle

PT, YT and the pool share are coins with an address, so they match by `token`. PT held in the wallet and PT used as collateral are different places, and each is looked up by itself.

### Perps, derivatives and staking

- **Vault, pool and staking shares** (GMX GM and GLV, Hyperliquid vaults, Gains, Ostium) match by address, like any coin.
- **Rewards for trading** have no share token. They get a key for the account at the exchange when Merkl starts such a programme. On 25 December none was live for the exchanges DeFiMon reads.
- **They stay out of funding.** A reward has its own line, as [the derivatives specification](../derivatives/derivatives-specification.md) asks.

## Not missing anything

1. **Unknown programmes are reported, not dropped.** If a programme of an unknown kind names an address that a wallet or a market uses, the page shows "Possible reward, not counted".
2. **Merkl's own list for the wallet is the second check.** Merkl says what a wallet earns now. A reward there that DeFiMon matched to nothing is shown under Merkl rewards with the reason. The list keeps closed positions while their programme runs, so a second question tells them apart: what Merkl paid the wallet on the last whole day. Only what was paid then is called a place that DeFiMon does not read.
3. **A daily check** lists new kinds of programme and their dollars per day. It also compares three public test wallets a day with what Merkl really paid them the day before, and names each reward that DeFiMon does not count. It raises an issue on GitHub when more than 5% of the money cannot be placed.
4. **When Merkl does not answer,** the last good list is used for up to 6 hours, with its time. After that the reward is "Not known", never 0%.

## On the page

- **Supply APR and Borrow APR** include the reward, with the parts below: "Interest 0.00% + Merkl reward 4.75% until 1 Jan 2027". The name links to the programme.
- **No reward found** is said plainly in the details: "No Merkl reward". This differs from "Merkl reward not known".
- **Suggestions** show the change for the whole position in dollars a year.
- **Settings** go to `config/config.json`: minutes a list is kept (15), hours the last good list may be used (6), days before the end that bring a caution (7), and the limit of the daily check (5%).

## What was tested

**Markets.** DeFiMon's own search found the markets, and the new method was applied to them.

| Search | Result |
| --- | --- |
| USDe/USDC, USDC with any loan, WETH/USDC, RLUSD/USDC, AUSD with any loan, savUSD/USDC, USDT/USDC, WBTC/USDC, GOOGLc/USDC | 1,714 different markets |
| A reward that DeFiMon misses today | 48 |
| A reward that DeFiMon counts too high today | 3 |
| Extra reward for some wallets only | 8 |
| The same money at two levels, counted once | 1 |

| Example | Today | New method |
| --- | --- | --- |
| Morpho Base, USDe collateral | 0% | 4.75%, the same as Morpho's own page |
| Aave v3 Ethereum, USDe with a USDC loan | 0% | 4.69% |
| Aave v4 Avalanche, USDe | 0% | 5.59% |
| Aave v4 Base, GOOGLc with a USDC loan | 0% and 0% | 1.85% on supply, 1.51% off the loan |
| Fluid Ethereum, GHO-USDC vault | 0% and 0% | 1.61% on supply, 1.79% off the loan |
| Morpho vault YO Ecosystem | 0% | 7.86% |
| Euler Monad, WETH | 0% | 1.50% |
| Aave v3 Monad, AUSD | 5.20% | 2.97% |

**Wallets.** The matches were compared with Merkl's own list of what each wallet earns now.

| Place | Public wallets | Rewards on Merkl's list | Found | Found today |
| --- | --- | --- | --- | --- |
| Morpho markets and vaults, Base | `0x68e7…8264`, `0x7bee…0FAb`, `0x732F…1e84`, `0xf840…a75D` | 9 | 8 | 0 |
| Aave v4, Base | `0x61AE…67eA`, `0xBa2A…6ab8` | 9 | 8 | 0 |
| Curve and gauges, Ethereum | `0x5DA0…6c17`, `0x5bB2…F3D7` | 7 | 5 | 0 |
| Fluid, Ethereum | `0x6Dda…Ab7B`, `0xf484…db01` | 4 | 4 | 4 |
| HyperSwap, HyperEVM | `0x5d71…C1C2` | 1 | 1 | 0 |
| Euler, Monad | `0x2835…62B1` | 1 | 1 | 0 |
| Uniswap v4, Monad and Robinhood Chain | `0x17c6…A399`, `0x0f3B…7922` | 2 | 0 | 0 |
| **Total** | **14** | **33** | **27** | **4** |

The six that were not found have one cause: DeFiMon did not show the position. Four are shares of vaults or pools that DeFiMon does not read, and two are Uniswap v4 positions that the local test could not load. The programmes themselves were matched to their addresses. The second check above would show all six. Two more programmes on Merkl's list pay points and are left out of the table.

**Pools.** For 110 positions in the Uniswap v4 USDC-cbBTC pool on Monad, the formula was compared with what Merkl paid. The parts differed by 0.9% in total. The built version was then compared on three public wallets on 25 December:

| Position | Estimate for a day | Merkl paid |
| --- | --- | --- |
| Uniswap v4 USDC-cbBTC, Monad, two positions of `0x17c6…A399` | $101 | $94 on 24 December |
| HyperSwap WHYPE-USDC, HyperEVM, `0x5d71…C1C2` | $9.29 | $8.53 on 24 December |
| Uniswap v4 SPY-GOOGL, Robinhood Chain, `0x0f3B…7922` | $48.70 | $48.30 in the last 24 hours |

**What was really paid.** Merkl's own list also holds positions that are closed, so the built version was compared with what Merkl paid the 14 wallets on 24 December. DeFiMon counts 37 of 41 rewards, and $44,600 of $45,000. The four others:

| Reward | Paid that day | Why it is not counted |
| --- | --- | --- |
| Lend USDe on Aave with a loan, Ethereum | $293 | The position was closed since |
| A vault of Tezos Fusion, Base | $72 | DeFiMon does not read this vault |
| Superform, Base | $37 | DeFiMon does not read Superform |
| Curvance, Monad | $1 | DeFiMon did not read Curvance then. It does since 28 December 2026 |

**All programmes.** On 25 December Merkl paid $601,000 a day on the 12 networks. DeFiMon could not place 1.7% of it: Zama, Dolomite, Puffer, DeReFi and Glider, none of which it read then. Dolomite is read since 28 December 2026, with its two programmes for lending USD1 and USDC on Ethereum (`DOLOMITE_NET_LENDING`). They pay for what is lent less what is borrowed of the coins that they name.

**Not tested:** Pendle positions with a live programme, and any reward for trading. No programme for the share of an exchange was open to everybody on that day, so that part was tested with invented programmes only.

## Building it

In this order. Each step is tested, put live and checked before the next.

| Step | What changes | State |
| --- | --- | --- |
| 1 | The common list, the keys and the rate. Market discovery and strategies use them, and rewards counted too high are corrected everywhere | live |
| 2 | Recommendations: rewards on both sides, conditions after the move, comparison of the whole position | live |
| 3 | Wallet overview: loans, vaults, coins in the wallet, Pendle, and Merkl's own list as the second check. The old rules are removed | live |
| 4 | Pools: each position's own reward, and what was really paid | live |
| 5 | Shares of exchange vaults and staking, Cookbook, alerts, Simple view and the plugins' answers | live |
| 6 | The daily check, and what it found: three Aave v4 markets on Ethereum that DeFiMon did not read, and Uniswap v4 positions that no index lists | live |

Tests that must pass: the examples above from a saved copy of Merkl's list, one test for each kind of programme and each condition, no reward counted twice, and place keys from every reader.

## Limits

- Private programmes are not visible to anyone but their members.
- Merkl measures over time, and DeFiMon reads one moment. A wallet that joined today gets less than a full day.
- Merkl updates about every 2 to 8 hours. On its first day a new programme can show a low rate.
- Rewards held by a contract in between, such as a wrapper that DeFiMon does not know, are matched only through Merkl's own list for the wallet. The same goes for a vault that hands on the reward of the markets it lends to: the page names the reward, but the vault's rate does not include it.
- Rewards of other services, such as Turtle or a protocol's own programme outside Merkl, are not covered.

## Sources

Merkl's documents for [developers](https://developers.merkl.xyz) and [users](https://docs.merkl.xyz), and its public service `api.merkl.xyz/v4`: `/opportunities` with `campaigns=true` for the list, `/users/{address}/rewards/active-opportunities` for what a wallet earns now,
and `/rewards` for what each position was paid. No key is needed. Loading the list sends Merkl no wallet address. The second check sends the wallet that is looked up, as DeFiMon does today for unclaimed rewards.
