# Perps and other derivatives: specification

How DeFiMon reads trades with margin on any exchange: what they are worth, what they earned and what they can lose. One method for perpetual futures (perps),
interest rate swaps and options. Written on 24 December 2026. **For review: nothing on this page is built yet.** Hyperliquid and Rysk are already in DeFiMon,
and [this table](#what-changes-for-hyperliquid-and-rysk) says what would change for them.

The accounting is the [Manifest](defimon-manifest.md)'s. Rules 58 to 70 there are proposed together with this page. Figures were read on 24 December 2026,
the ones of the test wallets at 19:03 UTC. All wallets are public addresses of large traders, taken from leaderboards and open position lists.

## Summary

- **Net value is the account's equity, never the size of the trades.** One test wallet has trades of $53.8M and $16.4M of its own money.
- **DeFiMon works the equity out itself and compares it with the exchange.** "Equity" means something else on each exchange. The usual shortcut,
  cash plus unrealized profit, gives $1.12M for a RISEx account that holds $1.95M.
- **Profit has four parts:** the price result, funding, borrow fees, trading fees. Together they must equal what the account is worth now, less what it was worth before, less
  money put in, plus money taken out.
- **Risk is one number for every account:** how far prices can move, up or down, before the exchange closes trades by force. It uses the same bands as the health factor.
  DeFiMon tests only falling prices today, so a wallet that bets on falling prices sees no danger.
- **Tested on real accounts.** The net value formula gave the exchange's own total in 17 of 17 accounts on Lighter, RISEx, Nado and GMX. On Arcus it finds funding that the exchange's total leaves out.
- **Nine more exchanges can be read with nothing but an address:** Lighter, Aster, Arcus, GMX, Boros, Veranta, Nado, RISEx and Polymarket Perps. With Hyperliquid they hold about half of the
  open trades that [DefiLlama](https://defillama.com/perps) lists. Most of the others show an account only to its owner.

## What the owner should decide

| Question | Proposed | Instead |
| --- | --- | --- |
| Does funding count in APR and Monthly NPL? | **No.** It has its own line and its own yearly rate beside the trade. Funding changes every hour and can turn around | Count it like loan interest. A wallet that holds a coin and sells it short would then show its yield, but a quiet week would look like a lasting income |
| At which price do open trades count? | **The exchange's mark price,** the one that decides a forced close. The cost of closing stands beside it | After the cost of closing. For the largest GMX test wallet this is $935 less on $447,241 |
| May DeFiMon ask these exchanges about a wallet? | **Decided by the owner on 24 December 2026: yes, with an off switch for each exchange.** Each one then sees every address that is checked, as Merkl, Morpho and Metric do | Only exchanges that can be read on chain (GMX, Veranta). Lighter, Aster and Arcus, the largest, would be left out |
| Which bands for a forced close? | **The health factor's own:** High risk under 9.1%, Watch under 23.1% | Separate bands. A coin other than BTC and ETH moves more than 9.1% on about 6 days in 100 |
| In which order is it built? | **By money and by how well they can be read:** Lighter, Aster and Arcus first ([steps](#building-it)) | Another order |

## What these products are

| Product | What it is | What it earns | What it costs |
| --- | --- | --- | --- |
| Perp | A bet on a price without an end date. **Long** gains when the price rises, **short** when it falls | The price moving your way; funding when the other side pays | The price moving against you, funding, fees, a forced close |
| Rate swap (Boros) | One side pays a fixed rate, the other a funding rate that changes, until a set date | The difference between the two rates | The same difference, the other way |
| Option | The right, or the promise, to buy or sell at a set price | The premium when sold, a price move when bought | A payout when sold, the premium when bought |

- **Margin** is the money that stands behind the trades. **Cross** margin is shared by all trades of an account. **Isolated** margin belongs to one trade, and no more than that can be lost there.
- **Funding** is a payment between the two sides, every hour or every few hours. It keeps the perp near the market price. It is not paid by the exchange.
- **Maintenance margin** is the least an account must hold. Below it the exchange closes trades by force.
- A perp is no coin and no loan. So it never appears in wallet coins, in Borrowed, or in the health factor of a loan.

## Net value

```math
E = \sum_a c_a \, p_a \;-\; L \;+\; \sum_i \left( q_i \, m_i + b_i \right) \;+\; F
```

| Part | Meaning |
| --- | --- |
| `c·p` | Every coin held as margin at its own market price. USDC, USDT, USDG and USD1 are priced too, never taken as $1 |
| `L` | Coins borrowed from the exchange |
| `q·m + b` | What closing the trade at the mark price `m` would pay: size `q` (minus for a short) and the trade's own cash `b`. When the trade was opened at price `e` and nothing has been settled since, `b = −q·e`, and this is the unrealized profit |
| `F` | Funding and borrow fees that have grown but are not booked yet. Plus when they come to the wallet |

Shares of the exchange's pools, coins outside the margin, and staked coins are **separate rows**, each once.

**Why this value**

- It is what the owner would have after closing everything at the exchange's own price. International accounting measures derivatives at fair value, with changes in profit or loss
  ([IFRS 9](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-9-financial-instruments/)). Fair value is the price to leave the trade
  ([IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/)), before the cost of the sale itself (paragraph 25).
- The mark price is what the exchange uses to close trades by force, so value and risk speak about the same number.
- **The size of a trade is never net value.** It is shown as "Size", with how many times the own money it is.
- **An account is never worth less than zero** when nobody can ask the owner for more. The missing part is the exchange's loss.
- **Isolated margin** is inside the exchange's total on some exchanges and beside it on others. It is counted once.

### What each exchange's own figure holds

| Exchange | Its figure | What has to be added or taken care of | How it was tested |
| --- | --- | --- | --- |
| Hyperliquid | `accountValue`; in the newer account types the coin balances already hold it | Built: see [Hyperliquid](hyperliquid.md) | In use |
| Lighter, on its own network and on Robinhood Chain | `total_asset_value` = collateral + unrealized profit | Pool shares and other coins stand apart. The two are separate exchanges with separate accounts. One wallet can have several | 6 of 6 equal to the cent |
| Aster | No total. `walletBalance` for each coin and `unrealizedProfit` for each trade | Work the sum out. USD1 can be negative, which is a loan. A private account answers `accountPrivacy: enabled` | Read for 3 wallets. No figure of its own to compare with |
| Arcus | `equity` | **Leaves out funding since the last change of a trade** (`cumulativeFunding.sinceChange`): −$52 to +$526 in the test wallets | 5 of 5 within $1 before that funding |
| RISEx | `total_account_value` | Profit of closed trades waits in `quote_balance` and is in neither cash nor unrealized profit. Waiting funding has the opposite sign: plus means paid | 3 of 3 equal to the cent |
| Nado | `healths[2]` (all assets less all debts) | A negative coin balance is a loan. Shares of its pool NLP are coins there. Several sub-accounts, named `default`, `default_1`, … | 4 of 4 equal to the cent |
| GMX | `netValue` = collateral + profit − borrow fee − funding fee | Funding that can be claimed is outside: $4,543 for one test wallet. The collateral can be BTC or ETH, and then its price moves too | 4 of 4 equal to the cent |
| Boros | `netBalance` = cash + value of the swaps | Kept apart by margin coin and counted **in that coin** (BTC, ETH, USDT, BNB, HYPE) | 3 of 3 equal, and 30 more before |
| Veranta (formerly Avantis) | None | Collateral + profit − rollover fee ± funding. The answer has no price, so the oracle's is needed | Fields read, sum not yet tested |
| Polymarket Perps | `equity` | Only the total and the unrealized profit are public. It is shown as the exchange's own figure | Cannot be tested |

Every account's sum is compared with the exchange's. More than 2% and $25 apart marks the card "Partially checked" with both figures, as for Hyperliquid today.

### When something cannot be read

| Case | What the page says |
| --- | --- |
| The account is private | "Private: this wallet hides its Aster account". Not in the total, and the total is marked partial |
| The exchange does not answer | "Not known", never zero |
| A coin or a trade has no price | That coin or trade is named as missing, the rest counts |
| No account there | Nothing is shown |

### Options

| Option | Net value |
| --- | --- |
| Sold and fully backed, as on Rysk | The two possible outcomes at today's price, without time value. The owner's rule of 21 December 2026 stays |
| Bought | What a sale pays now, or the exchange's mark price. Zero after the end date if it is not in the money |
| Inside a margin account | The exchange's mark price, with a minus when sold. The account can be closed by force at that price, so the intrinsic value would hide a danger |

## Profit

```math
\text{Profit} = \underbrace{q\,(m - e)}_{\text{price}} + \text{funding received} - \text{funding paid} - \text{borrow fees} - \text{trading fees} - \text{forced close fees}
```

**The check every account must pass:** profit = worth now − worth then − money put in + money taken out. What does not fit goes to Not classified, as everywhere in the Manifest.

| Line on the card | What it is |
| --- | --- |
| **Result since opening** | The sum of all parts, in dollars. First line |
| Price | Closed part and open part together. By average opening price |
| Funding | Received or paid since opening. Beside it: the rate now and the average of 30 days |
| Fees | Trading, borrowing, closing |
| **Result of the account, 30 days** | From the exchange's own record of profit and transfers. In dollars and as a return on the wallet's own money |

- **The return uses the wallet's own money.** Exchanges show a profit in percent of the starting margin of a trade. One test wallet reads +258% there. Its gain is real, but the
  percentage only says how much was borrowed. DeFiMon joins the returns between the days when money moved (time-weighted), as funds do.
- **Only funding can be made yearly,** and only as a rate that is paid now or was paid over 30 days. A price result never is.
- **Margin in a coin** has a price result of its own. It belongs to the coin, not to the trade.
- **Points and airdrops** count when they can be claimed.
- **Two sides of one plan.** When a wallet holds a coin and sells the same amount short, both rows keep their own result. A line under them adds them up: "Together: price +$120, funding +$1,450".

### In the statement (History)

| What happens | Line |
| --- | --- |
| Money put into the exchange or taken out | None. It moves between the wallet's own places |
| Funding received | **Funding received**, operating income (new) |
| Funding and borrow fees paid | **Funding paid**, operating expenses (new) |
| A trade is closed, in whole or in part | **Closed trades**, realized result (new), at the average opening price. This holds also when the exchange moves the profit to the cash balance earlier |
| Trading fees | **Trading fees**, realized result (new), beside swap cost |
| Forced close | Liquidation: the fee and what was lost beyond the price result |
| Month end | **Open trades**, unrealized (new): the change of the price result of trades still open |
| Rate swap settles | Funding received or paid |
| The exchange gives only one profit figure | One line for that exchange outside Net income, as "Result on Hyperliquid" today |

Funding is shown apart because it is earned by waiting and the price result by being right. International accounting leaves this split to the reporter. No rule was found that names funding of perps.

### Accounts worked out by hand

| | BTC short (`0x218a…7da2`, Hyperliquid) | Oil short (`0x0f0c…1403`, Lighter) | BTC long (`0xf764…a71e`, GMX) |
| --- | --- | --- | --- |
| Size | 1,107.83 BTC, $53,807,535 | 10,000 WTI, $806,600 | $998,977 when opened |
| Own money behind it | $16,439,318 (isolated) | $208,550 (cross) | $612,100 put in |
| Price result | +$25,545,553 | +$74,194 | −$270,499 |
| Funding | +$1,756,041 | +$11,375 | −$1,732 not yet paid |
| Borrow fee | none | none | −$397 not yet paid |
| **Result so far, before trading fees** | **+$27,301,594** | **+$85,569** | **−$272,628** |
| Net value | $16,439,318 | $208,550 | $339,472 |
| Closed by force when the price | rises 28.9% to $62,626 | rises 22.2% to $98.56 | see the exchange's figure |

The first wallet shows why size, result and net value are three numbers: its profit was larger than what is left inside, because money had been taken out of the trade. For GMX only fees that still wait are in the figure.

**The check over 30 days,** from Lighter's own records:

| Wallet | Worth then | Money in or out | Result | Together | Worth on 24 December, exchange's record |
| --- | --- | --- | --- | --- | --- |
| `0x080f…347f` | $118,778 | −$14,106 | −$6,992 | $97,680 | $97,680 |
| `0xa7a4…e278` | $490,037 | −$126,140 | −$49,109 | $314,788 | $314,788 |
| `0xfba3…2db7` | $313,698 | none | +$72,930 | $386,629 | $386,629 |

The first account shrank by $21,099, and only a third of that was a loss. All six Lighter accounts and two Arcus accounts passed: profit since the start, plus money in, less money out, is the account's worth
within 0.2%, which is the time between the record and the reading.

## Risk

### 1. How far to a forced close

All prices move together by `x`. The account is closed when its equity falls to the maintenance margin, which grows and shrinks with the size of the trades:

```math
E + N x = M\,(1 + x) \quad\Rightarrow\quad x = \frac{M - E}{N - M}
```

`E` is the equity, `M` the maintenance margin and `N` the longs less the shorts, together with margin coins that move in price. A plus means "when prices rise", a minus "when prices fall".
A fall of more than 100% means that a common fall alone cannot do it.

| Label | Distance | The same as a health factor |
| --- | --- | --- |
| High risk | under 9.1% | under 1.1 |
| Watch | 9.1% to 23.1% | 1.1 to 1.3 |
| Lower risk | 23.1% and more | 1.3 and more |

- **Isolated trades** have their own distance: price of the forced close against the mark price. The exchange's price is used when it gives one.
- **The label of an account** is the worst of its cross trades together and its isolated trades.
- **Every trade wrong at once:** `(E − M) ÷ (G + M)`, with `G` for longs plus shorts. It is a fact beside the label. It shows how thin an account is whose longs and shorts seem to cancel out.

| Test account | Equity | Longs, shorts | Maintenance | All prices together | Every trade wrong at once | Label |
| --- | --- | --- | --- | --- | --- | --- |
| Lighter `0x0f0c…1403` | $208,550 | 0, $806,600 | $24,198 | +22.2% | 22.2% | Watch |
| Lighter `0x080f…347f` | $97,859 | $385,250, $413,898 | $33,752 | +102.7% | **7.7%** | Lower risk |
| Lighter, Robinhood `0xa7a4…e278` | $314,265 | 0, $1,098,430 | $70,231 | +20.9% | 20.9% | Watch |
| Lighter, Robinhood `0xda0c…9f14` | $86,535 | $347,241, $877,672 | $34,253 | **+9.3%** | **4.2%** | Watch |
| RISEx `0xabbc…5787` | $1,946,977 | $372,069, $4,891,487 | $103,378 | +39.9% | 34.4% | Lower risk |

For the first account the exchange names $98.56 as the price of the forced close. That is 22.2% above the price then, the same as the formula.

**How often such moves happen,** from 1,001 days on Hyperliquid, highest or lowest price of a day against its opening:

| Move within a day | BTC | ETH | Ten other large coins |
| --- | --- | --- | --- |
| Fall of more than 9.1% | 0.9% of days | 3.8% | 6.0% |
| Rise of more than 9.1% | 1.0% | 2.8% | 6.4% |
| Fall of more than 23.1% | none | 0.2% | 0.5% |
| Rise of more than 23.1% | none | 0.1% | 0.4% |

So "Watch" is not safe for a small coin. It is reached about once in 200 days in each direction.

### 2. What a move costs

- **Falls and rises are both tested,** by 10, 20, 30 and 50%, on the trading account together with the coins and loans of the wallet. Loss = the sum of `q·m·x` over the trades.
- **When a forced close is reached,** the maintenance margin counts as lost too, because exchanges keep a part of it or all of it.
- **The most to lose** is the isolated margin of a trade, or the equity of a cross account. Nobody can ask for more on the exchanges described here.
- **A bad month** for falls is already in `config/risk-rates.json`. Rises are new. From overlapping months of the same 1,001 days, the average of the worst 2.5% was +43% for BTC, +67% for ETH and +159% for the others.
  The monthly job measures them again with the method used for falls.
- **Funding.** From 240 days of BTC, ETH, SOL and HYPE on Hyperliquid, longs paid 0.4 to 0.9% of the size in an average month, and 1.2% in the worst. The page shows what a month costs at today's rate, and at 1% of the size.
  Smaller coins can cost much more.

### 3. What the wallet really bets on

For each coin, the page adds up coins held, collateral, loans, pool shares, and longs and shorts on every exchange: "BTC: you own $400,000 and are short $380,000. Together you gain or lose like $20,000 of BTC."

**A hedge is not margin.** When the price rises, the coin in the wallet gains but the short on the exchange loses, and the exchange cannot see the coin. The short can be closed by force while the wallet as a whole
lost nothing. So the hedge lowers the number in this part, and never the distance in part 1.

### 4. What the exchange itself can do

| Fact | Where it is shown |
| --- | --- |
| **Winning trades can be closed too.** When losers cannot pay, the exchange closes the other side (auto-deleveraging). It happened at large scale on Hyperliquid on 10 October 2025. [One study](https://arxiv.org/html/2512.01112v3) says that $45M to $52M of profits were lost needlessly; the exchange's founder says that the closings earned its users money. A hedge can disappear in the moment it is needed | Way out |
| On exchanges with a pool as the other side (GMX, Veranta) a profit is limited by the pool | Behind it |
| Who runs the exchange, where the money is kept, and how to leave when its service stops | Behind it, way out |
| Past losses: Arcus lost money to an accounting fault on 10 November 2026, since repaired ([DefiLlama](https://defillama.com/hacks)) | Behind it |
| More than 25% of net value on one exchange | The Manifest's existing limit |

## One form for every exchange

A new exchange needs a reader that fills this form, and a description file. Net value, profit, risk, page and History then work without new code.

| Field | Meaning |
| --- | --- |
| `exchange`, `account`, `marginMode` | Which account, and whether trades share margin |
| `coins[]` | Margin coins with amount, price, loan or not |
| `trades[]` | Market, side, size, opening price, mark price, own cash, isolated margin, maintenance margin, price of the forced close, date when it ends |
| `waiting[]` | Funding and fees that are not booked, each with its sign as **plus = to the wallet** |
| `sinceOpening` | Price result closed, funding, fees. Not known when the exchange does not say |
| `ownTotal` | The exchange's own figure, and what it leaves out |
| `state` | read, private, no answer, partly read |
| `shares[]` | Pool shares, vaults and coins outside the margin |

The description file `config/protocols/<exchange>.json` names the instruments with the new block **Trade with margin** (`margin-trade`). Hyperliquid's perps use the block Option today, which earns a "premium". That does not fit.

## Exchanges

Volume of one day and open trades from [DefiLlama](https://defillama.com/perps), 24 December 2026.

| Exchange | Volume | Open trades | How it is read |
| --- | --- | --- | --- |
| Hyperliquid | $7,061M | $5,296M | Built |
| Aster | $1,383M | $831M | Its service, by address, unless the account is private |
| Lighter, both networks | $2,481M | $492M | Its service, by address. About 60 questions a minute |
| Boros (Pendle) | not listed | $127M | Its service, by address |
| Veranta | $149M | $66M | Contract on Base, `0x44914408af82bC9983bbb330e3578E1105e11d4e`, or its service |
| Arcus | $110M | $52M | Its service, by address |
| GMX, on EVM networks | part of $133M | $38M | On chain. Arbitrum: Reader `0xAda708aFf0f1D784D28cd8Ff4d6D977fF9599e5D`, DataStore `0xFD70de6b91282D8017aA4E741e9Ae325CAb992d8` |
| Polymarket Perps | $73M | $34M | Its service, by address: total and unrealized profit only |
| RISEx | $122M | $30M | Its service, by address |
| Nado | $186M | $22M | Its service, by address |

**Smaller, later:** Ostium ($6M) and Gains ($3M) can be read, and Contango is loans underneath.

**Not possible with an address alone:** Variational and Derive, by their documentation. edgeX, Grvt, ApeX, Extended, Paradex, Orderly, Antarctic, QFEX and Ondo also seem to need the owner's key, but not every one was tried.
DeFiMon never asks for a key. Such an exchange can be named by the owner as "moved where DeFiMon can't look".
**Other kinds of wallets:** Jupiter, Phoenix, Pacifica and GMTrade are on Solana, dYdX has its own addresses.

## What changes for Hyperliquid and Rysk

| | Today | With this page |
| --- | --- | --- |
| Hyperliquid: net value | Right | The same to the cent. It only uses the common form |
| Hyperliquid: price rises | No loss is shown for a short | Falls and rises |
| Hyperliquid: forced close of a long | Judged by the trade's own price, also when several trades share the margin | Judged by the whole account |
| Hyperliquid: Net position | Leaves open trades out | A second line with them, so a hedge can be seen |
| Hyperliquid: History | One line for the whole result | The four lines from the day it is built, as far as the exchange's records reach. Older months keep the one line |
| Rysk | Net value without time value | The same |

## How it looks in DeFiMon

- **Each exchange is its own protocol** with logo, card and filter. Its amount counts in Net value.
- **The card,** from top to bottom: net value; result of 30 days; longs, shorts and how many times the own money that is; label and distance, such as "Forced close if prices rise 20.9%"; funding a month at today's rate.
- **One row for each trade:** market, Long or Short, size, opening and mark price, result with its parts, price of the forced close. More than ten trades are folded, the largest first.
- **Rate swaps** say which rate is paid, which is received, and when it ends.
- **Words:** "Size" and not notional, "forced close" and not liquidation, "money behind the trades" and not margin. The switch Expert words adds the exact terms.
- **Simple view:** "You have $314,000 on Lighter. You bet $1.1M on falling prices. If prices rise 21%, the exchange closes your trades and most of that money is gone."

| Lighter, Robinhood Chain | Watch |
| --- | --- |
| Net value | $314,265 |
| Result, 30 days | −$49,109, after $126,140 taken out |
| Trades | 3 shorts, $1,098,430: 3.5 times your own money |
| Forced close | if prices rise 20.9% |
| Funding since opening | −$7,708 |

## Test wallets

Chosen from the largest traders of each exchange, so that every case occurs. Net value is DeFiMon's formula at 19:03 UTC and only for that exchange. Several of them trade on more than one.

| # | Exchange | Wallet | Trades | Net value | What it tests |
| --- | --- | --- | --- | --- | --- |
| 1 | Hyperliquid | `0x218a65e21eddeece7a9df38c6bbdd89f692b7da2` | 2 | $16.4M | Isolated short, very large profit |
| 2 | Lighter | `0x0f0c0e2ce67fa41eb4d2948f2fbcf6013b3b1403` | 1 | $208,550 | One trade with an exact price of the forced close; two pool shares outside the total |
| 3 | Lighter | `0x080fc395599cd2322b66f6495c1f06d3f94f347f` | 25 | $97,859 | Longs and shorts that seem to cancel out; also RISEx |
| 4 | Lighter | `0xbd1b3513bb0ce1529242cfb28926618809592362` | 2 | $36,747 | A pool share; also Boros and Hyperliquid |
| 5 | Lighter, Robinhood | `0xfba31dfa3c6612abca9a27f65af77d9fed7e2db7` | 4 | $386,606 | A second Lighter exchange; also Hyperliquid |
| 6 | Lighter, Robinhood | `0xa7a4d86b692e5b4e0711a48184065f64a3ace278` | 3 | $314,265 | Only shorts, money taken out, a loss |
| 7 | Lighter, Robinhood | `0xda0c3744c699d09e1511b9f6171dc275c97e9f14` | 23 | $86,535 | The thinnest account |
| 8 | Aster | `0xfc27136e42af1732ddc9ce2605ea9bff1b959d9d` | 73 | 6,600,010 USDT + 3,613,301 USD1 + 114,828 ASTER + $469,321 open profit | Three margin coins, no total to compare with |
| 9 | Arcus | `0xd993dcb195be82e2357a7b4222cfc9d89d89e6c4` | 43 | $3,769,493 | Funding outside the exchange's total (+$526) |
| 10 | Arcus | `0xbc46f56c0caac0e934a1c9afaf364701582353b8` | 30 | $2,855,192 | The same with a minus (−$48) |
| 11 | Arcus | `0x8880c996750f93e4acc7769a203ec9f8ed8e9275` | 16 | $2,239,674 | A coin as margin |
| 12 | Arcus | `0xaafc855e89741ab84d7294af4e7d2e720900746d` | 23 | $1,198,437 | Funding (+$428), mostly shorts |
| 13 | Arcus | `0xd230724148476cf0f1e8bbcfa90e305a9ad670aa` | 3 | $750,178 | Much money, small trades |
| 14 | RISEx | `0xabbc45d1726e3231e6fbad61eb72aef71b035787` | 7 | $1,946,977 | Closed profit in neither cash nor unrealized profit |
| 15 | RISEx | `0x679fb6c74b531e3f3136decbe9238cec6029f59a` | 4 | $376,800 | Waiting funding in the wallet's favour |
| 16 | RISEx | `0x05e6ffff89d05b7ed820dfedb665e430252c8132` | 34 | $112,379 | Many shorts, nine times the own money |
| 17 | Nado | `0xf27ebb91ea420f73b59b205ac7e0b77a90ec8f3c` | 37 | $175,411 | Many trades |
| 18 | Nado | `0x06453f99650515950478a7f396fb266e33d2e453` | 3 | $20,705 | Pool share and a loan; also Hyperliquid with portfolio margin |
| 19 | Nado | `0xbacd891f2707ab7ae3e7a77cae7c543db2584381` | 3 | $20,537 | Pool share, another coin and a loan of $23,225 |
| 20 | Nado, Aster, Hyperliquid | `0x643430283b19fa5bd70a1138b495c2b43523cdd5` | 23, 29, 13 | $267,128 on Nado | One wallet on several exchanges; a negative USD1 balance on Aster |
| 21 | GMX | `0xf76433de9a7a0a9dd56ef6e2226c6e8351c1a71e` | 3 | $447,435 | Only longs, a large open loss |
| 22 | GMX | `0x08fc297828cd6ee79e7543b010788d8e78ab93d6` | 11 | $336,766 | $4,543 of funding to claim; also on Avalanche |
| 23 | GMX | `0x95465e180697879cdd127b210c4830a16e3f96e4` | 3 | $285,576 | Only shorts, seven times the own money |
| 24 | GMX | `0x0f9274f72a787b612a17fc22dd4e1894f442a6c8` | 12 | $221,970 | Both directions |
| 25 | Boros | `0x65ea92ca2870c38322e22c71041615d16bdd93a6` | 11 | 102,414 and 21,624 USDT, 25.10 ETH, 0.63 BTC, 22.97 BNB | Several margin coins and accounts |
| 26 | Boros | `0x19fd1c605f6568d6e63cb1a6a90fa1d6aa679989` | 16 | 98,504 USDT, 73.65 ETH, 2.29 BTC | The same |
| 27 | Boros | `0xf09c63a2b47d7b383ecc517a295727312384eaed` | 6 | 63,357 USDT, 42.35 ETH, 2.09 BTC, 4.95 BNB | Swaps beside perps on Hyperliquid |
| 28 | Polymarket Perps | `0x9fcbd754b7b4f507e20bc8c75fa97ae9146b32a2` | 13 | $3,044,042 | Total from the exchange only |
| 29 | Polymarket Perps | `0x51c26e97ba5c928401e40ade260264ee91b2fbc5` | 6 | $349,292 | Shares of companies |
| 30 | Polymarket Perps | `0x0f99b5289f433ebd6328579f5bfcaf63b0e44a95` | 6 | $271,243 | The same |
| 31 | Veranta | `0x7032223c02a92d36c6da93c3d4fef41c38f7494c` | 34 | $14,317 put in | Many small trades |
| 32 | Veranta | `0xb753a7e31af2f670ab7a91c021b8e58b7aca8df6` | 3 | $7,845 put in | Few trades |
| 33 | Veranta | `0xf4144d5dba2f66140c7022b44dbbe20699be0fb0` | 14 | $4,104 put in | Many trades, little money |

GMX has the claimable funding in it. All 33 are saved in the wallet history: 31 through a check of the live site on 24 December 2026, the first one earlier and number 13 separately the same day. The 31 with three or more trades on one exchange
are in `analysis/test-cases.json`. Wallets 1 and 2 are not, because they have two trades and one. Wallet 4 qualifies with its 29 swaps on Boros. After the merge the monitor job joins that file with the
private list and removes it from the repository. Open trades change every minute, so the figures above are a record of that moment.

### Acceptance tests

1. From saved answers of the exchanges, the formula gives the net values above to the dollar, and the exchange's own total where there is one.
2. RISEx wallet 14 gives $1,946,977 and never $1.12M. Arcus wallet 9 is $526 above the exchange's `equity`.
3. Pool shares of wallets 2 and 4 are rows of their own and are not in the $208,550 and $36,747.
4. The accounts worked out by hand give the same lines, and the three 30-day checks close within $1.
5. The distances in the table of test accounts come out within 0.1 points. For wallet 2 it equals the exchange's own price of the forced close.
6. A short loses when prices rise. A long and a short of the same size and coin on two exchanges give no price loss but two separate distances.
7. A private or silent account is never shown as $0, and the wallet's total says partial.
8. No perp appears in Borrowed, in the health factor of a loan, in wallet coins or in Monthly NPL.
9. Hyperliquid's and Rysk's net values are the same as before for the wallets already saved.
10. A deposit to an exchange changes net value by its cost only.
11. The live site is checked with wallets 2, 7, 9, 14, 20, 22 and 25, using the header for test scripts.

## Building it

Nothing starts before the owner's review. One pull request for each step.

| Step | What | State |
| --- | --- | --- |
| 1 | The common form, net value and distance to a forced close, with Hyperliquid moved onto it; falls and rises on Risk assessment | waits for review |
| 2 | Lighter (both), Aster, Arcus | waits for review |
| 3 | GMX, Boros, Veranta | waits for review |
| 4 | RISEx, Nado, Polymarket Perps | waits for review |
| 5 | What the wallet really bets on, across exchanges; Simple view; the alert when a distance or a limit is crossed | waits for review |
| 6 | History: the new lines, the month starts, the check | waits for review |

- **Month starts** cannot be asked for later on every exchange. Lighter, Arcus and Nado keep records of past values. For the others the value has to be saved on the day, so History begins when the exchange is switched on.
- **Weight.** One to three questions for each exchange and wallet, side by side with the networks, with a time limit. A slow exchange never holds back the rest. None of them uses the Alchemy limit, except contracts on chain.
- **A switch for each exchange** in `config/config.json`, with the bands and limits of this page.

### Traps

- "Funding" has a different sign on almost every exchange. Lighter's `total_funding_paid_out` and RISEx' funding are plus when the wallet **paid**. Arcus' is plus when it **received**.
- Unrealized profit is not enough where closed profit waits in the trade (RISEx, Nado).
- The exchange's price of a forced close can be missing or far out of reach in a cross account. That means "not near", not "safe".
- Portfolio margin and unified accounts count the same money in two places ([Hyperliquid](hyperliquid.md#how-the-value-is-counted)).
- Aster leaves out fields that have no value, `markPrice` among them.
- Nado refuses questions that do not accept compressed answers.
- Boros' amounts have 18 decimals whatever the coin.
- Shares of an account that trades (Arcus pTokens, pool shares) are worth their part of that account and not $1.

### Not tested yet

- Veranta's sum, because its answer has no price. GMX's trades were compared on chain for one position, the rest came from GMX' own service.
- Aster and Polymarket have nothing to compare with.
- Profit over time was checked on Lighter and Arcus, and earlier on Hyperliquid.
- Margin in coins that count for less than their price (haircuts) is in the formula, but no test wallet has a large amount.

## Changes to the Manifest

Proposed, to be confirmed with this page: [rules 58 to 70](defimon-manifest.md#the-rules), the block Trade with margin, five lines of the statement (Funding received, Funding paid, Closed trades, Trading fees, Open trades), and the risk of rising prices.

## Sources

- Size of the exchanges: [perps](https://defillama.com/perps), [open interest](https://defillama.com/open-interest) and [hacks](https://defillama.com/hacks) at DefiLlama
- Accounting: [IFRS 9](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-9-financial-instruments/), [IFRS 13](https://www.ifrs.org/issued-standards/list-of-standards/ifrs-13-fair-value-measurement/). Paragraph 25 was read
  in a [copy](https://www.scribd.com/doc/265785911/IFRS-13-Fair-Value-Measurement) and an [ACCA article](https://www.accaglobal.com/an/en/student/exam-support-resources/professional-exams-study-resources/strategic-business-reporting/technical-articles/ifrs-13.html), and IFRS 9 in secondary sources
- Exchanges: [Hyperliquid](https://hyperliquid.gitbook.io/hyperliquid-docs/for-developers/api/info-endpoint), [Lighter](https://docs.lighter.xyz/trading/pnl-and-total-account-value), [Aster](https://docs.asterdexcorp.com/),
  [Arcus](https://docs.arcus.xyz/), [GMX](https://docs.gmx.io/docs/api/contracts/reader), [Polymarket Perps](https://docs.polymarket.com/perps/concepts)
- Prices and funding: Hyperliquid's daily candles (1,001 days) and hourly funding (240 days), both to 24 December 2026
