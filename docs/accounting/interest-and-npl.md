# Monthly interest, NPL and APR

How DeFiMon turns rates into monthly income, and that into the APR of a position and of the whole wallet.

## Formulas

Every supplied/borrowed asset row shows **Monthly interest earned** and **Monthly interest paid**, in token units and in USD where a price is known. Calculations use full-precision values before display rounding:

```text
monthly earned tokens = supplied tokens × supply APR / 12
monthly paid tokens   = borrowed tokens × borrow APR / 12
monthly USD amount    = monthly token amount × current USD price
monthly NPL           = total monthly interest earned USD − total monthly interest paid USD
```

APR values are fractions (6% = 0.06). Monthly calculations use the same effective APRs displayed in the asset row: supply APR includes intrinsic yield and verified Merkl incentives once, while borrow APR subtracts verified Merkl rebates. Supply and borrow rates can be signed: a negative earned amount is a supply charge; a negative paid amount is a borrowing incentive/credit. Zero-interest collateral earns zero protocol interest.

Each non-Fluid protocol/network card shows its combined **Net value**, followed by **Monthly NPL** and the earned/paid USD breakdown, summing every checked position in that card. Fluid shows NPL separately inside each vault position; ordinary fToken lending deposits each have their own NPL too, with no Fluid-wide NPL displayed. The fourth portfolio summary card, **Total NPL**, replaces the former Lowest health factor card and sums all protocol/network positions, counting each Fluid vault and lending deposit once. It includes sUSDai intrinsic yield where available and excludes ordinary wallet tokens. A failed protocol reader or unknown active interest component makes the complete total unavailable; partial coverage is labeled when only checked positions can be included. The summary cards appear after loading a wallet or the illustrative example. Health factors remain visible for individual positions. Networks and unrelated protocols remain independent. NPL means the projected net monthly interest result; it does not include token-price gains/losses, gas, liquidation charges, or other unlisted fees/rewards, and it does not change current Net value or health.

Every lending position shows **Supplied → Borrowed → Net value → Monthly NPL → APR → Health factor**. Position Monthly NPL uses the same earned-minus-paid calculation as its APR, including matched rewards and intrinsic yield, with negative values retained and missing inputs labeled Unavailable. This is a display of the existing calculation and is not added to totals a second time.

## Morpho vault deposits

Morpho V1/V2 vault deposit cards use a supply-only table: **Asset**, **Supplied**, **Supply APR**, **Current price**, and **Monthly interest earned**. Vault cards omit Borrowed and Net value; direct Morpho borrowing-market cards retain their lending and risk fields. Monthly token interest is `own supplied tokens × combined Supply APR ÷ 12`; its USD equivalent uses the current token price and enters Total NPL exactly once through the existing protocol total. The combined rate includes verified intrinsic yield and matched Merkl supply incentives. Creator/owner/curator roles do not turn vault-wide assets into personal deposits or earnings. A zero personal deposit contributes zero, even if its APR or price is unknown; an active deposit with a missing rate or required price remains unavailable.

Personal balance discovery and vault-management discovery are tracked separately for Morpho. If all three personal lookups (markets, V1 deposits and V2 deposits) finish without coverage warnings, failed creator/curator/owner listing queries do not invalidate those personal balances or block NPL. Management-query failures remain visible on the Morpho card. An incomplete personal lookup still blocks NPL, even if management queries succeed; unreadable individual positions, active rates and required prices also remain blockers. This covers the reported Arbitrum response where six lookups succeed, all personal holdings are empty, and only the two V2 role queries are rejected. Those empty personal holdings contribute zero, while V2 role coverage remains unknown.

## Partial totals

The overview shows the readable NPL subtotal even when some chains, protocols, tokens, prices or rate components cannot be checked. **Total NPL · partial** is known monthly income minus known monthly costs; unknown components are explicitly excluded, and the complete result may differ. **Portfolio APR · partial** uses this known monthly NPL × 12 ÷ the displayed checked Net value. A **Missing interest data** explanation lists the incomplete protocol, network, position and token checks. Nothing is silently presented as a complete total; missing active amounts remain unavailable at their original rows. If no active interest component can be verified, NPL and APR remain unavailable. Genuine zero and negative subtotals are retained.

To diagnose the same wallet on the computer hosting the app, run:

```sh
npm run diagnose:npl -- 0xYourWallet
```

This checks native lending interest and intrinsic yield across the configured networks, prints the missing inputs, and excludes Merkl incentives. It does not print provider URLs, keys or `.env` contents. Cloud network restrictions can differ from those on the host computer; a cloud lookup cannot establish which source failed locally. The page's explanation uses its currently displayed data, including any applied Merkl APR.

## Position and portfolio APR

A fifth overview card, **Portfolio APR**, appears directly after Total NPL. It uses `Total monthly NPL × 12 ÷ displayed Net value`, expressed as a percentage. The denominator includes the same priced wallet tokens, supplied assets and debt as the Net value card; it is not limited to lending equity. It includes Merkl and intrinsic yield through Total NPL once, uses unrounded values, and follows the same zero/unknown/nonfinite and signed-negative-value rules as position APR. Partial coverage is labeled. For the supplied example, $1,054.76 monthly NPL and $280,096.14 Net value produce approximately **4.52%** annually.

Each position’s summary shows **APR** between Net value and Health factor, calculated as `Monthly NPL × 12 ÷ Net value` and displayed as a percentage. Protocol totals use their combined monthly NPL and net value; Fluid vaults and lending deposits use only their own amounts. The calculation includes any intrinsic yield and matched Merkl incentives already included in NPL. Zero or unknown net value, unknown NPL, and nonfinite results show **Unavailable**. Negative net value follows the signed formula and is explicitly labeled, rather than presented as a return on positive capital. This figure is an annualized NPL estimate, separate from an individual asset’s Supply/Borrow APR, and does not change balances or risk. When own money is less than 1% of what is supplied (`lending.leastOwnPercent`), or below zero, the position shows **Not meaningful** instead of an APR, because interest on a large loan then becomes hundreds of percent, or gets the wrong sign. Monthly NPL stays.

These are estimates for one-twelfth of a year, assuming unchanged balances, APRs and USD prices, without compounding. They refresh with the displayed wallet. The sUSDai intrinsic component retains its past-month observation basis rather than becoming a guaranteed next-month rate. Missing active rates or required USD prices make the affected position/row totals **Unavailable**, while the portfolio summary still sums its readable components and labels them partial; token interest can still be shown when only its USD price is missing. Zero balances require no rate or price to contribute zero. Explicit unreadable positions prevent a complete total; partial coverage is labeled and any displayed subtotal covers checked positions only. All calculations happen in the page using the existing response, without additional network requests or history storage.

## The last 30 days

**Last 30 days** stands beside the APR of a position and of the whole wallet (rule 96, `src/month-figure.ts`): the same balances and prices, with every rate from the same 30 days. Loans and deposits use the lender's own counter now and 30 days ago (`borrowRate30d`, `supplyRate30d`, read by `server/position-pools.ts` through `server/month-rates.ts`), savings coins their measured 30-day growth, wstETH and slisBNB the growth in their own contract (`apr30d`). Pendle names only today's rate, so a position with a PT shows **Not known**, and so does any position with one rate that could not be read: today's rate never takes its place. Rewards are not included. For the wallet the figure covers the positions that are known and names their part of net value; it needs at least `loanRates.monthFigureKnownPercent`. It is also an optional column of the positions table, and `apr30DayPercent` in the answers for ChatGPT and Claude.
