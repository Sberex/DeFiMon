# Merkl rewards in Wallet overview

“Net value · checked assets” includes the current verified USD value of unclaimed and pending Merkl rewards. Networks breakdown adds the same amounts to their respective chains.

Unclaimed rewards are published rewards minus rewards already claimed. Pending rewards are additional accrued rewards not yet published. Claimed rewards are therefore not added again; any claimed tokens held in the wallet are counted by wallet token discovery.

Only the reward response for the displayed wallet is used. Readable token values from partially checked networks are included even when full network totals are unknown. Unpriced or failed reward reads are excluded and labelled as incomplete. Refresh replaces the previous reward snapshot; it does not accumulate balances across requests.

Accumulated rewards do not enter monthly NPL. Forecast income continues to use matched live Merkl incentive APR. Portfolio APR uses the displayed Net value as its denominator, including these accumulated rewards.

Merkl’s index and prices may lag earnings or claims. Reward values are indicative, not guaranteed immediately claimable amounts.

How the reward rate of a market, pool or vault is found is in the [Merkl rewards specification](merkl-rewards-specification.md), which is for review.
