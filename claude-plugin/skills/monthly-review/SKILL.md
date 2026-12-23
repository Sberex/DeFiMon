---
name: monthly-review
description: A monthly review of one wallet's DeFi income, loan costs and rewards with DeFiMon. Use when the user asks to check their month, review what their wallet earns and pays, or find out whether their loans could be cheaper.
---

# Monthly review

**Not financial advice.** DeFiMon gives general information from public blockchain data. It is not a financial, credit or investment adviser, and it does not know the user's income, goals or full situation. Its rates are public market rates, not personal offers. The user decides.

The goal is to show what the money earns, what the loans cost, and one or two changes worth making.

1. **Find the wallet.** Use the address or ENS name the user gave in this conversation. If there is none, ask for it once.
2. **Call get_portfolio**, then **get_rewards**, then **get_better_rates** for the same wallet. If one of them says it is still working, tell the user and ask again after about a minute. If an answer has a warning, say it first.
3. **Answer in this order**, with short lines:
   - **Income**: what the wallet earns a month, what the loans cost a month and what is kept, at the rates of today. These come from earningAtTodaysRates.
   - **The past**: if there is a saved history, what was earned and kept over the whole period it covers, with its dates, and why the value changed. DeFiMon gives this for the whole period and not for single months, so say so and do not divide it into months.
   - **Rewards**: what can be claimed now and what is still pending. Net value already includes both.
   - **Cheaper loans**: for each loan with better rates, the best market with enough to borrow for the whole loan, the rate now and there, and the gain a year. Say that moving costs are not included.
   - **Risk**: the loan closest to a forced sale, with its riskLabel.
4. **End with one or two suggestions**, largest effect in dollars first, or say that nothing is worth changing. A small gain on a small loan is usually not worth the cost of moving it.

Unknown is not zero. If a rate or a value is missing, say that it is missing. End with the words: Not financial advice.
