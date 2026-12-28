# Cooler Loans

**Cooler Loans** (`server/adapters/cooler.ts`, address in `server/deployments/cooler.ts`, checked on 26 December 2026) is a loan from the treasury of Olympus: USDS against gOHM, one loan for each wallet. **No market price closes it.** Olympus sets how many USDS each gOHM carries and can only raise that number, so only interest brings a loan to its limit. What follows from that (`src/treasury-loan.ts`, `position.debtLimit`):

- **The label counts days, not the health factor.** Every large borrower has a health factor of about 1.01, and interest of 0.50% a year needs about two years to reach the limit. The usual bands are not used. High risk starts at `losses.limits.daysToReact` (7) days and Watch closely at `riskLevels.stricter.watchInterestDays` (30) days. The answer for ChatGPT and Claude has `riskBands` set to null for the same reason.
- **When it is closed, everything is gone.** The treasury keeps all gOHM and the debt ends, however much more the gOHM is worth.
- **Prices still move net value.** The possible-loss tests lower the price of gOHM like any other coin and never call it a forced sale.
- **Growth.** gOHM's own index has not grown for a year, so the collateral earns nothing.
