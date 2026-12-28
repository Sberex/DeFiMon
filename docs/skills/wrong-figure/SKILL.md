---
name: wrong-figure
description: Find out why DeFiMon shows a wrong, missing or surprising figure (APR, net value, health factor, reward, alert, recommendation, History amount) and fix the cause. Use when the owner asks "why does it show…", often with a screenshot and a wallet.
---

# Why does DeFiMon show this?

This is the owner's most common request. The first instinct was right most times: 0% APR, false alerts, a stale health factor and
800% suggestions were all real faults. Treat the question as a report of a fault until the chain says otherwise.

## Work in this order

1. **Read the screenshot exactly:** page, protocol, market, network, wallet, coin, date, and the figure the owner expects.
2. **Repeat it:** one check of that wallet ([live-checks](../live-checks/SKILL.md)). Use the public read `initiator=monitor` when only a position is needed.
3. **Ask the source of truth:** the contract at one block, then the protocol's own page. Compare rate with rate of the same form and period (APR against APY has looked like a fault before).
4. **Walk back** from the figure to the first step that is wrong: page → formula → saved copy → reader → node or service.
5. **Fix the cause, not the display,** for every protocol and page with the same fault. Search for its siblings before you open the pull request.
6. **Keep it fixed:** a test with the real reading that failed first and passes now.
7. **Check the same wallet live** after the deploy, and tell the owner the old and the new figure.

For an amount on History follow [wallet-history-rebuild](../wallet-history-rebuild/SKILL.md), section 3. For a coin's yield, price or category follow [token-registry](../token-registry/SKILL.md).

## Usual suspects

| What is seen | Found before |
| --- | --- |
| Supply APR 0% or too low | Merkl rewards missing from one service answer or from a saved copy; a yield feed younger than the period; a staked coin without a yield source |
| APR or reward too high | A pool's average used as one position's rate; parent and child reward programme counted twice; a rate on almost no own money |
| Health factor not moving | Collateral still being activated was left out; the position's own risk setting (`dynamicConfigKey`, efficiency mode) was ignored |
| Position missing | Sub-account or a contract that holds it; a list that shows only the first few; sorting by id instead of risk |
| Counted twice | Receipt coin and position; LP coin in Wallet tokens and in its pool |
| Recommendation can't be used | Supply cap full; too little to borrow; rate before the loan shown instead of after it; collateral nobody buys |
| False alert | One incomplete answer. An alert needs two agreeing checks |
| Alert never came | The rule was saved, but nothing checked it for this protocol (`src/alert-support.ts`), or the monitor had stopped |
| Net value far too high | A thin market's price, an issuer that redeems nothing, a failed market counted at its claim |
| Finished position still open | A slow search for the closing transaction |
| Warning in the wrong section | The coin moved to another section and its messages did not |

## Rules for the fix

- Unknown is never zero, and a missing answer is never "no reward" or "no debt".
- Don't hide a partial notice to make the page look right.
- A fact that never changes (an opening transaction, its block, an entry price) is saved after the first verified read and only re-checked cheaply. Balances and prices are never kept that way.
- If the figure is right, say so and explain it. Don't change code to match an expectation.
- If the cause is not proven, say "likely" and what would prove it.

## The answer to the owner

Lead with the reason in one or two sentences and in dollars: "May shows −$5,000, but only −$1,000 left the wallet. The rest is our
mistake: …". Then what was fixed, when the page shows it (at once, or after the next daily rebuild at 01:17 GMT), and what is still open.
No file names or code words. Never put a private wallet's address, amounts or transactions into a pull request, test or log.
