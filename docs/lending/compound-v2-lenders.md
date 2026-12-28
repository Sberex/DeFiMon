# Lenders with Compound v2's code

**Lenders with Compound v2's code** are listed in `server/deployments/ctoken-lenders.ts`: Venus, BENQI, Compound v2, Flux and Moonwell. One controller holds a list of markets, and each market lends one coin. All of them share the reader (`server/ctokens.ts`, `server/adapters/ctokens.ts`), the search (`server/market-ctokens.ts`), the rate model (`ctokenLoanRate`), the 30-day counters, the alerts and the tests (`tests/ctokens.test.ts`). What is special about them:

- **Interest.** A market adds interest only when somebody uses it, which can be days ago. So `accrueInterest` is asked first, in the same request and at the same block. Nothing is sent.
- **Rates per block** count with the blocks that the network really makes (`server/block-time.ts`, measured over `loanRates.blockTimeBlocks` blocks).
- **Health factor.** `(debt + room) ÷ debt`, where the room is the lender's own answer (`getAccountLiquidity`). The limits of the coins are read too. When both agree to 0.1%, each coin gets a liquidation price.
- **Collateral.** A coin counts only after the wallet switched it on (`getAssetsIn`), and only when it has a limit. A position names the coins that back nothing.
- **Forced sale.** Half of a loan at a time, at any health factor (`allBelow: 0` in `src/forced-sale.ts`). A loan from a market that the lender closed for good (`isDeprecated`, `isForcedLiquidationEnabled`) can be closed as a whole at any time. It is marked `closableAnyTime` and Liquidatable, and the milder bands for pegged coins don't change that.
- **Rewards.** XVS and Prime, QI and AVAX, COMP, WELL and USDC. The claim is tried in a simulation (`server/ctoken-rewards.ts`), as for COMP at Compound v3.
- **Losses.** Venus on Ethereum and Arbitrum counts them itself (`badDebt`). Moonwell's markets name none, although about $11 million was stolen there on 27 August 2026. Nobody can borrow there since, so all its borrowers are known: `scripts/moonwell-losses.ts` reads every account and works out what each can pay (`server/ctoken-losses.ts`), and the result is saved in `server/deployments/moonwell-losses.ts`. The deposit counts with the covered part while the market has no free coins, and its interest is not income (`asset.paperInterest`). Run the script again when Moonwell changes something.

One more copy of this code needs one more line in the list, a description in `config/protocols/`, a logo and the lender's name in the maps that the tests ask for.
