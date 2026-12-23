---
name: morning-check
description: A short morning check of one wallet's DeFi positions with DeFiMon. Use when the user asks for a morning or daily check of their wallet, loans or positions, or asks whether anything needs their attention today.
---

# Morning check

**Not financial advice.** DeFiMon gives general information from public blockchain data. It is not a financial, credit or investment adviser, and it does not know the user's income, goals or full situation. Its rates are public market rates, not personal offers. The user decides.

The goal is an answer that takes half a minute to read and says whether anything needs the user today.

1. **Find the wallet.** Use the address or ENS name the user gave in this conversation. If there is none, ask for it once.
2. **Call get_portfolio** for that wallet. If the answer has a warning, say it first and do not call the wallet safe.
3. **Answer in at most six short lines**, in the words of simpleView:
   - what the user has now, and the time of the reading;
   - the loan that is closest to a forced sale: its health factor with the returned riskLabel, and how far prices can fall before it starts (fallToLiquidationPercent);
   - the biggest danger in dollars, and what would help;
   - what the wallet earns or costs a month at the rates of today;
   - one last line: the single most useful thing to do, or that nothing needs attention today.
4. **If a loan is not at Lower risk**, call try_step for it with the step repay, its loanId and a small amount. Report leastAmountToReachItUsd: the smallest repayment that brings it back to Lower risk.
5. **Compare only with real figures.** If an earlier check is in this conversation, say what changed since then. Never guess what the value was yesterday.

Do not list every position, and do not call the other tools unless the user asks for more. End with the words: Not financial advice. Estimates can change, and DeFiMon does not prevent a forced sale.
