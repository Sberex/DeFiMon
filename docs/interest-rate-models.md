# Interest rate models: what a loan costs after it is taken

A lending pool charges more as more of it is borrowed. A loan makes its own pool fuller, so the rate after the loan is higher than the one a protocol shows before it. DeFiMon calculates the rate after the loan with the lender's own interest rate module (IRM), compares that rate with the present one, and checks that the pool has enough to lend.

This page is the specification, with the sources of every protocol.

The rate models differ in shape and in whether they move with time, but one description covers all of them: a curve made of a few stretches, a lowest and a highest
rate, and for some protocols a rule by which the whole curve drifts. For every suggested loan DeFiMon:

1. checks that the pool has enough coins to lend,
2. works out how full the pool is once the loan is taken,
3. reads the new rate off that pool's own curve,
4. suggests the pool only if the new rate is still below the present one, and says how large a loan stays cheaper when the whole loan does not.

| Part | Where |
|---|---|
| How each protocol sets its rate, with its fixed numbers and contracts | `loanRates` in `config/protocols/*.json` |
| The calculation, one for all protocols | `src/loan-rate.ts` |
| Reading a market's numbers from the chain | `server/loan-rate-models.ts` |
| The rate after a deposit | `server/deposit-rate.ts` |
| The average of the last 30 days | `server/month-rates.ts` |
| Settings | `loanRates` in `config/config.json` ([config/README.md](../config/README.md#the-rate-after-a-loan)) |
| Live check against the lenders' contracts | `npm run check:loan-rates -- <network> <supply> <borrow>` |

## The model of one market

Rates are fractions a year without compounding (0.05 is 5%). Amounts are whole coins, never dollars and never the smallest units that contracts count in: the readers convert them with the coin's own decimals. **Use** `u` is the share of the pool that is borrowed; each protocol counts it in its own way.

**Curve.** An ordered list of stretches. A stretch ends at `to` and the last one goes on above 100%. On each one the rate is

```
r(u) = (a + m·u + b / (c − u)) · e^(k·u)
```

Straight lines need `a` and `m`, one rate for all only `a`, an exponential curve `a` and `k`, a curve that is steep near 100% `a`, `b` and `c`.

**Limits and the lender's adjustment.**

```
rate(u) = min(cap, max(floor, r(u))) × factor + surcharge
```

`factor` is Fluid's vault multiplier or Aave v4's premium for risky collateral, `surcharge` what a Fluid vault for a pair of coins adds.

**Movement.** The whole curve of Morpho, Lido, Lista and some Euler vaults moves. With `R` as the rate at the target use and `t` in years:

```
R(t) = R(0) · e^(speed · err · t)      err = (u − target) / (1 − target)  above the target
                                       err = (u − target) / target        below it
```

`R` stays between a lowest and a highest value.

## The rate after a loan

For a loan of `L` coins:

```
u'    = (borrowed + L) / supplied
after = shown now + rate(u') − charged now
```

*Shown now* can hold more than the lender charges, such as rewards to borrowers. That difference stays as it is. *Charged now* is the lender's own rate. Curve and some Euler vaults keep an old rate until somebody uses the market; the loan refreshes it, so `after` is then what the contract sets with the loan, not the old rate plus a rise.

- **Enough to borrow.** The available liquidity of a market is the smallest of the free coins, the room under the borrow cap and the vault's or hub's own limit. A market with less than the loan is listed apart.
- **Part of the loan.** The rate only rises with the loan, so there is one largest part that stays cheaper than the present rate. It is shown where the whole loan is not cheaper or does not fit.
- **Same pool.** All Fluid vaults of a network draw a coin from one pool, and all Aave v4 markets of a hub do. Moving a loan inside one pool leaves its use and its rate as they are. `pool` names the pool in every model.
- **Later.** For a moving curve the rate after 7 days is shown too, as if nobody else moved.
- **Unknown.** A model is used only when it gives the rate charged now, or the one the contract would set now, within 2% of the rate or 0.1 percentage points. Otherwise the rate after the loan is *not known*. It is never replaced by today's rate, and a market with an unknown rate can't be called the best.
- **Limits.** A loan is marked when it takes the pool past the bend of its curve, where the rate climbs steeply (`bendOf`: the target of a moving curve, or the corner with the largest rise of the slope), or when it would be more than 35% of the pool's loans (`losses.limits.onePoolLoansPercent`). A marked market is not called the best.

### A worked example

Morpho's wstETH / USDC market had 28.05 million USDC supplied and 24.92 million borrowed on 23 December 2026, so use was 88.86% and the rate 3.44%.

| Loan in USDC | Use after | Rate after | Interest a year on the loan |
|---|---|---|---|
| 100,000 | 89.21% | 3.45% | 3,447 |
| 1 million | 92.42% | 5.99% | 59,900 |
| 3 million | 99.55% | 13.41% | 402,300 |
| 3.2 million | not possible | only 3.13 million free | |

Morpho's speed is 50 a year: a completely full market doubles its rate in about 5 days, and one at 95% use in about 10.

## The rate after a deposit

A deposit works the other way round. It makes the pool emptier, so borrowers pay a lower rate, and the same interest is shared by more coins. For a deposit of `D` coins:

```
u'    = borrowed / (supplied + D)
after = rate(u') × u' × k            k = lenders get now / (charged now × u)
```

`k` is the part of the interest that lenders get after the lender's fee. It follows from today's rates, so no fee has to be read.

| Place | How it is worked out |
|---|---|
| A market of Aave, Spark, Morpho, Lista DAO, Lido, or a vault of Euler or Curve | the formula above |
| Compound v3 | `rate` is Compound's own curve for lenders, and nothing is multiplied |
| Fluid | the coin's one pool; what Fluid pays on top is a fixed sum a year, so the deposit shares it: `bonus × A / (A + D)` with `A` coins deposited now |
| A vault that lends to several markets (Morpho, Lista DAO) | each market gets the part of the deposit that it has of the vault now, idle coins earn nothing. It is an estimate, because the vault's manager can divide the money in another way |
| Spark's savings vaults | the rate stays: Spark sets it itself |

- **Unknown.** Without a rate model, or when `k` would be above 1.5, the rate after the deposit is *not known*. A vault may hold up to 1% in a market whose model is not known; that part keeps its rate.
- **Amount.** The page sends the amount of each position that is only a deposit (`deposit` in `POST /api/recommendations`), without the wallet. The model is read only then.
- **Order.** Of each lender's places on a network the highest rates *with the deposit* are tested first, so small markets with a short spike don't take the room of steady ones.

Checked on 24 December 2026 against the lenders' contracts, which can be asked for the rate at any size: Compound, Aave v3 and Euler agree to 0.001 percentage points and Morpho to 0.012, for deposits from 20,000 to 200 million USDC.

Not covered: that borrowers take more loans when the rate falls, that a moving curve goes on falling while the pool stays emptier, and that a deposit leaves the pool it comes from.

## The average of the last 30 days

Every lender keeps a counter that a debt or a deposit grows with: an index, the value of one share of a vault, or the coins of a market divided by its shares. `server/month-rates.ts` reads it now and 30 days ago:

```
average = ln(counter now / counter then) / days × 365
```

So it holds everything that happened in between, also a loss: the average of a place that lost its lenders' money is below zero. All suggestions of a network are read in one request for each of the two moments. It is null for a place younger than 20 days, for Fluid vaults that lend a pair of coins, and where the provider keeps no old blocks. On 24 December 2026 it agreed with DefiLlama's 30-day averages within 0.06 percentage points at Aave, Compound, Spark, Euler and Morpho.

## Loans the wallet already has

`server/position-pools.ts` attaches the same model to every borrowed coin of a wallet check (`loanRate`), and to every coin that is lent on what its pool could pay out now (`poolFree`). Both are null when they can't be read. A loan on terms of its own, such as a broker's fixed rate, has no model, because the pool's curve says nothing about it. Saved snapshots leave both out.

- **A full pool** (`fullPool`): the curve at 100% use. A moving curve goes on from there: with `k = speed ÷ 365` and `r` the rate on the first day, the rate after `t` days is `r · e^(k·t)` until its highest value, and the interest up to then is `r · (e^(k·t) − 1) ÷ (365 · k)`.
- **The last 30 days** (`server/month-rates.ts`): the average rate of the market, from two readings of its debt counter. It is not a part of the model; it stands beside today's rate.
- **A step** (`src/planned-step.ts`): borrowing or repaying `L` gives a new rate for everything the wallet owes in the pool. Cost of a step = interest a year after it − interest a year before it, over all the wallet's loans in that pool.

Not covered: how other people react, the lower interest of a pool that receives more collateral, rewards shared by more borrowers, and one-time borrowing fees.

## The protocols

| Protocol | Family | Use is | Read for each market |
|---|---|---|---|
| Aave v3, Aave Horizon, HyperLend | `lines` | debt ÷ (free coins + debt); the pool counts its free coins itself | four numbers of the coin |
| Aave v4 | `lines` | drawn ÷ (free + drawn + reinvested) in the hub | four numbers of the coin in the hub, the collateral's premium |
| SparkLend | `lines` | debt ÷ (coins held + debt) | the coin's own rate contract |
| Compound v3 | `lines` | total borrowed ÷ total supplied, can pass 100% | start, target and two slopes |
| Venus, BENQI, Compound v2, Flux, Moonwell | `lines` (two or three) | borrowed ÷ (free coins + borrowed − reserves) | where the lines bend, and the contract's own answer at each bend |
| Fluid | `lines` (two or three) | total borrowed ÷ total supplied of the coin in all of Fluid | up to seven numbers of the coin, the vault's multiplier |
| Morpho, Spark's isolated markets | `adaptive` | borrowed ÷ supplied | nothing more: today's rate and use place the curve |
| Lido Lend | `adaptive` with a ceiling | borrowed ÷ supplied | the active rate contract and its settings |
| Morpho Midnight | `fixed` until the last day of the loan | not used | the rate that the wallet locked in |
| Cooler Loans | `fixed` | not used | one yearly rate for all loans, set by Olympus |
| Curvance | `adaptive`: two lines, and only the steep one moves | borrowed ÷ (free coins + borrowed) | the rate contract, its multiplier now, and the steps it can take |
| Dolomite | `lines` | total borrowed ÷ total supplied | the rate contract of the coin and its three numbers |
| Lista DAO | `adaptive` with limits, or `fixed` | borrowed ÷ supplied | lowest and highest rate |
| Euler | the vault's governor chooses: `lines`, `steep`, `adaptive`, none | borrowed ÷ (cash + borrowed) | the rate contract and its numbers |
| Curve LlamaLend | `steep`, `exponential` or `fixed` | debt ÷ what lenders put in | the contract's answers at five levels, which also show the shape |

### What sets each curve, and where it is written

| Protocol | Rate model | Use is | What sets the curve | Source |
|---|---|---|---|---|
| Aave v3, Aave Horizon, HyperLend | Two lines | debt ÷ (free coins + debt) | Four numbers per coin, set by governance | [Aave v3 rate strategy](https://aave.com/docs/aave-v3/smart-contracts/interest-rate-strategy) |
| Aave v4 | Two lines, then a surcharge for riskier collateral | drawn ÷ (free + drawn + reinvested) | Four numbers per coin in each hub | [Aave v4](https://aave.com/docs/aave-v4) |
| Spark (SparkLend) | Two lines; for some coins the start or the bend follows the Sky savings rate | debt ÷ (free coins + debt) | One rate contract per coin | [Rate contract](https://repo.sourcify.dev/1/0x8a95998639A34462A1FdAaaA5506F66F90Ef2fDd) |
| Compound v3 | Two lines | total borrowed ÷ total supplied, can pass 100% | Base, two slopes and the bend, per market | [Compound rates](https://docs.compound.xyz/interest-rates/) |
| Venus, BENQI, Compound v2, Flux, Moonwell | Two or three lines | borrowed ÷ (free coins + borrowed − reserves). Venus on Ethereum and Arbitrum adds its unpaid loans | One rate contract per market, with rates per block or per second | [Venus rate model](https://docs-v4.venus.io/risk/interest-rate-model), [Compound v2](https://docs.compound.finance/v2/ctokens/) |
| Fluid | Two or three lines per coin, times the vault's own multiplier | total borrowed ÷ total supplied of that coin in all of Fluid | Up to seven numbers per coin | [Fluid rate library](https://docs.fluid.instadapp.io/autogenerated-docs/libraries/liquidityCalcs.sol/library.LiquidityCalcs.html) |
| Morpho, Spark isolated markets | Two lines that move with time | borrowed ÷ supplied in that one market | Fixed for all markets: 90% target, 4 times the rate at 100% use, a quarter of it at 0% | [Morpho rate model](https://docs.morpho.org/get-started/resources/contracts/irm/) |
| Lido Lend | The same moving curve, with a ceiling | borrowed ÷ supplied | 90% target, ceiling 4.47% | [Rate contract](https://repo.sourcify.dev/1/0xf6f1565F4fD3d29E6bDAb86764A50BCde381422f), [settings](https://repo.sourcify.dev/1/0x6076f89f5Cd68c526C73eA1F730d9ce8f05301a6) |
| Lista DAO | The same moving curve with a floor and a ceiling per market; some markets have one fixed rate | borrowed ÷ supplied | Floor and ceiling per market, 30% ceiling where none is set | [Lista rate model](https://docs.bsc.lista.org/introduction/lista-lending/interest-rate-model-irm.md) |
| Curvance | Two lines. The second is multiplied by a number that rises by up to 3% every ten minutes while nearly everything is lent out, and falls again after that. It stops at 1, 2 or 10 times | borrowed ÷ (free coins + borrowed) in that one market | One rate contract per coin and market | [Dynamic rate model](https://docs.curvance.com/app/developer-docs/lending-protocol/dynamic-interest-rate-model) |
| Dolomite | Two lines, for each coin its own. For USD1 up to 6% a year at 92% lent out, and up to 30% when all of it is lent out | total borrowed ÷ total supplied | One rate contract per coin, with the target share and both rates | [Contract getters](https://docs.dolomite.io/developer-documentation/dolomite-margin-getters) |
| Euler | The vault's owner chooses: two lines, a line then a curve, a moving curve, or a rate that follows a calendar | borrowed ÷ (cash + borrowed) | The rate contract each vault points to | [Euler rate models](https://docs.euler.finance/curate/interest-rate-models) |
| Curve LlamaLend | A smooth curve: exponential in older markets, very steep near 100% in newer ones; some closed markets have one flat rate | debt ÷ (free coins + debt) | One policy contract per market | [Exponential](https://docs.curve.finance/developer/lending/contracts/semilog-mp), [steep](https://docs.curve.finance/developer/lending/contracts/secondary-mp) |
| Fraxlend | Two lines, or a rate that halves or doubles over time while use is outside a target range | borrowed ÷ supplied | Per pair | [Fraxlend rates](https://docs.frax.finance/fraxlend/advanced-concepts/interest-rates) |
| Morpho Midnight | A price agreed with a lender: the amount due less the interest until the last day. A new loan costs what others offer for that day | not used | The offers in the market's order book | [Market mechanics](https://docs.morpho.org/developers/midnight/concepts/market-mechanics.md) |
| Cooler Loans | One fixed rate for all loans, 0.50% a year on 26 December 2026 | not used | Set by Olympus, which can change it for every loan at once | [Loan contract](https://repo.sourcify.dev/1/0xdb591Ea2e5Db886dA872654D58f6cc584b68e7cC) |
| Maker, Sky | One fixed fee, whatever the size of the loan | not used | Governance | none needed |

Lido's rate contract is a moving curve like Morpho's with a ceiling, not a fixed two-line one; the 4.57% on Lido's page is the same ceiling with
compounding. On Ethereum, Base, Plasma and Monad 223 Euler vaults had loans on 23 December 2026: 165 use two lines, 33 the moving curve, 12 a line
then a curve and one a calendar. Four have no rate contract, and eight on Base use one without public documentation.

A rate contract of an unknown kind is `sampled`: DeFiMon asks it for its rate at thirteen levels and joins the answers with lines. The figure is then marked as an estimate.

Curve's rate contracts answer *borrowing disabled* in markets that take no new loans. Those markets are not suggested for borrowing.

Aave v1 and v2, Fraxlend, MakerDAO, Synthetix, Hyperliquid, Morpho Midnight, Cooler Loans, Curvance and Dolomite have their models described with `"suggested": false`: DeFiMon reads them for History or balances and suggests no loans there. Beside a loan at Curvance the page still shows its rate if the pool fills up, at the fastest pace: the multiplier takes a step only when somebody uses the market.

## `loanRates` in a protocol description

```json
{
  "id": "moving",
  "name": "Moving curve",
  "family": "adaptive",
  "how": "Two lines that move: …",
  "use": "borrowed ÷ supplied in the market",
  "parameters": {"target": 0.9, "steepness": 4, "speedPerYear": 50, "lowestAtTarget": 0.001, "highestAtTarget": 2},
  "contracts": {"ethereum": ["0x…"]},
  "reads": ["borrowRateView(…)"],
  "checked": "2026-12-23",
  "evidence": ["https://…"]
}
```

| Field | Meaning |
|---|---|
| `id` | Named by the model of every market (`model`). One protocol can have several |
| `name`, `how` | Plain words, shown on the page under "Market details" |
| `family` | `fixed`, `lines`, `steep`, `exponential`, `adaptive` or `sampled` |
| `use` | How the protocol counts the share that is borrowed |
| `parameters` | Numbers that are the same in every market. They need `contracts`, because they hold only for the contracts they were checked on: a market with another rate contract is not calculated with them |
| `reads` | The functions that give what differs between markets |
| `suggested` | `false` where DeFiMon doesn't suggest loans |
| `checked`, `evidence` | When and where it was checked |

`npm run check:config` refuses a protocol with loans and no `loanRates`, and a file that breaks the format.

## Adding a lender

1. Read the rate contract, not only the documents: find how use is counted, the shape of the curve, its limits, and whether it moves.
2. Add `loanRates` to the protocol's description.
3. Add a reader to `server/loan-rate-models.ts` that returns a `LoanRateModel`, or null when something can't be read. Read all markets of a search together where you can: single reads in between split the shared requests of the others.
4. Attach it as `loanRate` in the market reader, and name the lender in `src/loan-rate-descriptions.ts`.
5. If the contract can say what its rate would be after a change, add it to `scripts/check-loan-rates.ts` and compare.

## Checked on 23 December 2026

The rate after borrowing 1%, 50% and 99% of what is free was compared with the answer of the lender's own contract, on seven networks and for Aave v3 and v4, Compound, Morpho, Euler, Lista and Curve: all agree within 0.01 percentage points or 0.2% of the rate. Fluid and SparkLend have no function that answers this. Their models were compared with the rates they charged at that moment.

Before that, the parameters were read from the contracts, put into the formulas and compared with the rates the protocols charged at that moment:

| Protocol | Checked | Largest difference, percentage points |
|---|---|---|
| Aave v3 and Horizon | 212 coins on 9 networks | 0.04 |
| Aave v4 | 40 coins on Ethereum | less than 0.001 |
| Spark | 20 coins | 19 match, one differs by 0.39 |
| Compound v3 | 13 markets | less than 0.001 |
| Fluid | 38 coins on 6 networks | 0.02 |
| Curve LlamaLend | 10 newer markets on Ethereum | 0.001 |

The small Aave and Fluid gaps come from rates the protocol saved a while ago and has not refreshed. The Spark difference is a coin nobody had
borrowed yet, whose saved rate was out of date.
