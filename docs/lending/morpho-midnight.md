# Morpho Midnight

**Morpho Midnight** (`server/adapters/midnight.ts`, addresses in `server/deployments/midnight.ts`, checked on 26 December 2026) is the first lender here with an end date. One contract for each network holds all markets. A market is one coin borrowed until one day, against one or more coins. Morpho's lookup service (`/v0/midnight/…`) names the wallet's markets and the offers of others. Balances, prices and limits are read from the contract at one block. What is special about it (`src/fixed-term.ts`, `position.term`):

- **Value.** A claim or a loan is worth the amount due, less the interest until that day (Manifest rule 97). The rate is the one at which others now lend this whole amount until that day. When nobody offers that much, it is the rate that the wallet locked in, and the position says "Estimated".
- **Health factor.** Collateral × the lender's price × limit, divided by the **whole amount due**, because the contract counts all of it from the first day on. DeFiMon calculates it: the contract answers only yes or no.
- **The date closes a loan too** (rule 98). The label is at least Watch closely when `riskLevels.stricter.watchInterestDays` (30) days are left, High risk under `losses.limits.daysToReact` (7) days, and Liquidatable after the day, whatever the health factor is. Simple view and the health tests name the date as well.
- **Forced sale.** `1 ÷ (1 − 0.3 × (1 − limit)) − 1`, 4.4% at a limit of 86%. Before the day only as much is closed as brings the loan back to its limit, or all of it when little would be left (`rcfThreshold`). After the day all of it.
- **A claim that borrowers can't pay back.** Tested when the day has passed, a price source is silent, or its price is above the market's. A loan can have several coins behind it, so all of them are asked on the exchanges (`server/midnight-cover.ts`).
- **Locked.** Recommendations leaves such a position alone until its last day. The exit check says how much of a claim others would buy today, and which part has to wait.

A vault at Morpho that lends on Midnight is read with its value, and its rate is Unknown for now.
