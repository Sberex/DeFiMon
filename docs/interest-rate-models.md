# Interest rate models: what a loan costs after it is taken

A lending pool charges more as more of it is borrowed. A loan makes its own pool fuller, so the rate after the loan is higher than the one a protocol shows before it. DeFiMon calculates the rate after the loan with the lender's own interest rate module (IRM), compares that rate with the present one, and checks that the pool has enough to lend.

This page is the specification. The readable version, with a chart and the sources of every protocol, is the document [DeFiMon interest rate model specification](https://claude.ai/artifact/N5M4huSdXPM8DvXvbdSLmv).

| Part | Where |
|---|---|
| How each protocol sets its rate, with its fixed numbers and contracts | `loanRates` in `config/protocols/*.json` |
| The calculation, one for all protocols | `src/loan-rate.ts` |
| Reading a market's numbers from the chain | `server/loan-rate-models.ts` |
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
- **Limits.** A loan is marked when it takes the pool past the bend of its curve, where the rate climbs steeply (`bendOf`: the target of a moving curve, or the corner with the largest rise of the slope), or when it would be more than 35% of the pool's loans (`manifest.losses.limits.onePoolLoansPercent`). A marked market is not called the best.

## Loans the wallet already has

`server/position-pools.ts` attaches the same model to every borrowed coin of a wallet check (`loanRate`), and to every coin that is lent on what its pool could pay out now (`poolFree`). Both are null when they can't be read. A loan on terms of its own, such as a broker's fixed rate, has no model, because the pool's curve says nothing about it. Saved snapshots leave both out.

- **A full pool** (`fullPool`): the curve at 100% use. A moving curve goes on from there: with `k = speed ÷ 365` and `r` the rate on the first day, the rate after `t` days is `r · e^(k·t)` until its highest value, and the interest up to then is `r · (e^(k·t) − 1) ÷ (365 · k)`.
- **The last 30 days** (`server/month-rates.ts`): the average rate of the market, from two readings of its debt counter. It is not a part of the model; it stands beside today's rate.
- **A step** (`src/planned-step.ts`): borrowing or repaying `L` gives a new rate for everything the wallet owes in the pool. Cost of a step = interest a year after it − interest a year before it, over all the wallet's loans in that pool.

Not covered: how other people react, the lower interest of a pool that receives more collateral, rewards shared by more borrowers, and one-time borrowing fees.

## The protocols

| Protocol | Family | Use is | Read for each market |
|---|---|---|---|
| Aave v3, Aave Horizon | `lines` | debt ÷ (free coins + debt); the pool counts its free coins itself | four numbers of the coin |
| Aave v4 | `lines` | drawn ÷ (free + drawn + reinvested) in the hub | four numbers of the coin in the hub, the collateral's premium |
| SparkLend | `lines` | debt ÷ (coins held + debt) | the coin's own rate contract |
| Compound v3 | `lines` | total borrowed ÷ total supplied, can pass 100% | start, target and two slopes |
| Fluid | `lines` (two or three) | total borrowed ÷ total supplied of the coin in all of Fluid | up to seven numbers of the coin, the vault's multiplier |
| Morpho, Spark's isolated markets | `adaptive` | borrowed ÷ supplied | nothing more: today's rate and use place the curve |
| Lido Lend | `adaptive` with a ceiling | borrowed ÷ supplied | the active rate contract and its settings |
| Lista DAO | `adaptive` with limits, or `fixed` | borrowed ÷ supplied | lowest and highest rate |
| Euler | the vault's governor chooses: `lines`, `steep`, `adaptive`, none | borrowed ÷ (cash + borrowed) | the rate contract and its numbers |
| Curve LlamaLend | `steep`, `exponential` or `fixed` | debt ÷ what lenders put in | the contract's answers at five levels, which also show the shape |

A rate contract of an unknown kind is `sampled`: DeFiMon asks it for its rate at thirteen levels and joins the answers with lines. The figure is then marked as an estimate.

Curve's rate contracts answer *borrowing disabled* in markets that take no new loans. Those markets are not suggested for borrowing.

Aave v1 and v2, Fraxlend, MakerDAO, Synthetix and Hyperliquid have their models described with `"suggested": false`: DeFiMon reads them for History or balances and suggests no loans there.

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
