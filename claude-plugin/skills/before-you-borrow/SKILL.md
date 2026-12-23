---
name: before-you-borrow
description: A check before the user takes, raises or changes a DeFi loan, with DeFiMon. Use when the user plans to borrow, borrow more, loop, or take out collateral, and wants to know where it is cheapest and what could go wrong.
---

# Before you borrow

**Not financial advice.** DeFiMon gives general information from public blockchain data. It is not a financial, credit or investment adviser, and it does not know the user's income, goals or full situation. Its rates are public market rates, not personal offers. The user decides.

The goal is to show what a loan could cost before it is taken. DeFiMon only calculates: it cannot take the loan.

1. **Ask what is missing**, in one message: the coin and the amount to borrow, the coin that backs the loan, and the wallet address if the user already has loans.
2. **If the user already has a loan and wants to change it**, call try_step with the wallet, the step (borrow, loop, repay, add or take) and the amount in dollars. If there are several loans, ask which one is meant and pass its loanId. Say:
   - the health factor and the riskLabel before and after;
   - what is lost in this loan if prices fall by the tested part, with the step and without it;
   - mostAmountToStayThereUsd: how much can be borrowed while the loan stays at Lower risk.
3. **If it is a new loan**, call find_markets with the coin that backs it as supply and the coin to borrow as borrow, and the amount in dollars as amountUsd, so that markets without enough are left out. Show at most three markets: the rate, how much can be borrowed there now, and the liquidation limit.
4. **Name the risk of the coins.** Give the safety grade of each stablecoin when there is one, and say that a grade is not a promise.
5. **Finish with a plain summary**: the cost a year, the fall in price that leads to a forced sale, and the smaller amount that would keep the loan at Lower risk. Leave the decision to the user, and end with the words: Not financial advice.

Never ask for a seed phrase, a private key or a signature, and never say that a loan is safe.
