# Sberex DeFiMon for ChatGPT

This version exposes seven tools and three prompts through a stateless Streamable HTTP MCP server. It is disabled by default. Enabling it allows anyone who can reach the endpoint to invoke the tools.

## Run and verify

1. Configure the DeFiMon backend using the [deployment guide](../operations/deployment.md). Install dependencies with `npm ci`.
2. Run `npm test -- tests/chatgpt.test.ts` for the offline MCP client test. Run `npm run build` for the production build and type checks.
3. Start the backend with `DEFIMON_MCP_ENABLED=true npm start`. Use MCP Inspector with Streamable HTTP at `http://127.0.0.1:3001/mcp`. The endpoint accepts POST. Browser GET returns 405. Use the Inspector's proxy mode.
4. For a ChatGPT test, deploy a staging backend with the flag enabled and HTTPS. Register its exact URL ending in `/mcp` in ChatGPT developer mode with no authentication. Use a public test wallet. Disable the flag and restart to remove the endpoint.

| Tool | Inputs | Result |
| --- | --- | --- |
| get_portfolio | address (or ENS name) | All supported networks, known net value including Merkl, supplied and borrowed USD, estimated monthly NPL, coverage and up to 30 positions ordered by lowest health factor, each with its own figures (see below). Includes a collapsible MCP Apps card. `simpleView` holds the page Simple view as data (see below). |
| get_rewards | address (or ENS name) | Merkl unclaimed and pending USD subtotals and incomplete networks. These balances already contribute to net value. |
| get_better_rates | address; optional: loan, anyNetwork | Cheaper markets for the loans of the wallet, with the gain a year (see below). |
| try_step | address, step (borrow, loop, repay, add, take), amountUsd; optional: loan, fallPercent | The same fall in prices with the step and without it (see below). |
| find_markets | supply; optional: borrow, amountUsd, network, limit (1–20) | Live markets to lend a coin, or to borrow one coin against another. No wallet is needed (see below). |
| get_safety_score | network, contract | Pharos grade for a configured stablecoin by exact chain and contract. Unsupported assets and missing grades are distinct. |
| get_best_positions | all optional: network, coin, risk, minimumAprPercent and limit (1–20) | Lending markets ranked by the highest saved APR, one row per market, with timestamp and verification status (see below). These are saved examples and can be stale. |

Try “Show Ethereum USDC’s safety score for contract 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48” or “Show the five best positions by observed APR above 14% and their dates.”

## Wallet names

Every tool with an `address` accepts an ENS name there. `server/ens.ts` looks it up on Ethereum first ([rules](../website/dashboard.md#wallet-names-ens)), and the answer starts with `ensName` and the `address` it points at. A name without a wallet, or a lookup that failed, is an error with the reason; no wallet is read or saved then.

## Figures of one position

`server/chatgpt/positions.ts` gives every position of both `get_portfolio` and `get_best_positions` the figures of its card on the page, with the page's own functions:

| Field | Content |
| --- | --- |
| netValueUsd, aprPercent | Supplied minus borrowed, and Monthly NPL × 12 ÷ net value |
| monthlyEarnedUsd, monthlyPaidUsd, monthlyNplUsd | Interest earned, paid, and the difference |
| supplyAprPercent, borrowAprPercent | Per coin, with intrinsic yield and Merkl rewards inside, each once |
| ofWhichRewards | The part of the rate beside it that Merkl pays: `aprPercent`, and `firstEndsAt` when the first of these programmes ends. Left out without a reward |
| borrowApr30DayAveragePercent | What the loan's market charged on average over the last 30 days, before rewards. Null when it is not known, for example for a market younger than that |
| priceUsd, valueUsd | Per coin |
| liquidationPriceUsd | Per collateral coin, while every other price stays the same. Null when DeFiMon has no estimate, such as an Aave account whose limits in efficiency mode do not add up to its own limit |
| fallToLiquidationPercent | How far all collateral can fall together against the loan: 1 − 1 ÷ health factor. It is there whenever the health factor is |
| depositNotPaidBackInFull | Only for a deposit that its borrowers can't pay back in full: the coins owed on paper, and the part that can be paid back (null when it is not known). The other figures hold only that part, and the interest on paper is not in them |
| liquidationRatio | The lender's own ratio now and where liquidation starts (Morpho, Fluid, Lista, Lido Lend). It decides, because the lender's price source can differ from the USD prices |

A missing rate, price or value is null, never zero. New figures are rounded to eight digits; health factors are not rounded.

**Pools and exchanges.** `liquidityPools` names the largest positions in liquidity pools (`plugins.poolsListed`, 20): network, exchange, coins, the number of the position, value, and whether it is staked, locked or out of range. `liquidityPoolCount` says how many there are. `poolsWithMerklRewards` lists up to 10 liquidity pools that Merkl pays for now, and `poolsAndStakes` of an exchange has the same fields: `merklAprPercent`, `merklMonthlyUsd` and `merklFirstEndsAt`. These rewards are in `estimatedMonthlyNplUsd`. Trading fees and price results are not.

**Saved positions.** When the programme of a saved reward has ended, `get_best_positions` leaves the reward out of the APR. `rewardsEndedAt` says since when, and `aprPercentAtSnapshot` what the APR was when the position was saved.

## Questions about one loan

`get_portfolio` gives every position with a debt a `loanId`. `get_better_rates` and `try_step` take it as `loan`. The loans of a wallet are kept in the server's memory for five minutes after a reading (30 seconds when something could not be read), so the next question about them answers at once. Without a kept reading these two tools read only the lending protocols that the market search covers, with the pool of each loan, not the coins outside lenders. Code: `server/chatgpt/loans.ts`.

### Better rates for my loans

`get_better_rates` uses the comparison of the page Recommendations. It compares up to four of the largest loans on their own networks. One loan, or `anyNetwork: true`, is compared on all networks and takes longer.

A loan raises the rate of the pool it is taken from, so alternatives are compared by the rate with the whole loan in it ([how it is calculated](../lending/interest-rate-models.md)).

| Field | Content |
| --- | --- |
| borrowAprPercent (of an alternative) | The rate there once the whole loan is taken. Null when it is not known, or when only a part of the loan fits |
| borrowAprBeforeLoanPercent | The rate there now |
| borrowAprLater | For rates that move by themselves: the rate some days after the loan if nothing else changes |
| overLimits | The limits for one lending pool that the loan would cross there: the pool gets into the steep part of its curve, or the loan is more than 35% of everything lent out ([limits](../accounting/defimon-manifest.md#how-a-loan-rate-is-tested-rules-36-to-38)). Such a market comes after those within the limits. Left out when none is crossed |
| cheaperForUpToUsd | Only where the whole loan doesn't fit: the part that can be borrowed there below the present rate |
| gainPerYearUsd | Debt × the difference in borrow rate (with the loan in it), plus, when one coin backs one debt, the difference in what the collateral earns at the lender. Costs of moving are not inside. Null when a part is unknown |
| enoughToBorrowForWholeLoan | False when less can be borrowed there than the loan, or when a supply cap leaves room for a part only. Markets with less than a tenth of it are left out. Null when unknown |
| limitedBySupplyCap, collateralToMove, healthFactorOfTheRest | Only where the lender accepts too little more of the collateral for the whole loan. The rate, gain and health factor there are for the part in cheaperForUpToUsd |
| supplyCapNotKnown | True when the lender's supply cap could not be read |
| healthFactorThere, riskLabelThere | The health factor times the new liquidation limit ÷ the present one. Only for one coin against one debt |
| comparedByLargestCollateralOnly | The loan has several collateral coins and only the largest was compared |
| leftOut | How many cheaper markets were not shown, because they are only cheaper before the loan (`cheaperOnlyBeforeTheLoan`), the move would lose money, the loan is too large for the limit there, or too little can be borrowed |

### Try a step first

`try_step` is “Try a step before you take it” of the page “What could you lose?” (`src/planned-step.ts`) with the same sentences. It tests a fall of 20%, or 2% when both coins follow the same thing, unless `fallPercent` says otherwise. `lowerRisk` says how much can be borrowed, looped or taken out while the loan stays at Lower risk, or how much to repay or add to get there. A step the lender would refuse comes back with `possible: false` and the reason. Without `loan` it takes the largest loan and lists the others.

The interest is worked out at the rate the step leads to, on everything the wallet owes in that pool, and the summary says what the step costs in a year. `daysToForcedSaleIfPoolStaysFull` is a number of days, `never`, or `not known`. `overLimits` names the limits for one pool that the step would cross.

## Where to lend or borrow

`find_markets` is Market discovery with one coin to lend (`supply`), or one coin to borrow against another (`supply` and `borrow`). Code: `server/chatgpt/markets.ts`.

- A coin is found by its symbol, by its name in `config/token-matches.json`, by its contract, by ETH for WETH and so on, or by its Pendle name. When several coins fit, the answer names them instead of guessing.
- Borrowing always needs the coin that backs the loan. A search for any coin reads thousands of markets and is too heavy for the small server.
- Lending shows the highest rate first. On Morpho and Euler only the largest vaults that take the coin are read: anyone can open a vault, and every rate takes many requests. On Morpho they are vaults that Morpho itself lists.
- With `amountUsd`, `borrowAprPercent` is the rate with that loan taken there, and `borrowAprBeforeLoanPercent` the rate now. An unknown rate is null and comes last. `overLimits` names the limits for one pool that the loan would cross. Without an amount it is the rate now, and the answer asks for the amount.
- Borrowing shows the lowest rate first, and one row per market: of Aave's borrowing modes the one with the highest liquidation limit.
- Markets with less to borrow or take out than `amountUsd`, or than the minimum in `config/config.json` ([marketSearch](../operations/settings.md)), are left out and counted in `leftOutAsTooSmall`. An unknown amount is null and stays in the list.
- `loop` is the model of the page Leveraged strategies for dollar coins, with its health factor.

## Routines

The server offers three prompts: `morning-check`, `monthly-review` and `before-you-borrow`. Their text is that of the Claude plugin's skills ([details](claude-plugin.md)).

## Best positions

Saved positions are grouped into one row per market. For lenders where one account holds many coins (Aave, Spark, Euler, Compound), a market is that market with the same coins supplied and borrowed. The row is the position with the highest APR; `savedPositions` says how many were seen. Positions with a net value under $100 are left out and not counted, by the owner's decision of 23 December 2026, because a few cents of leftovers can show any APR. Markets whose Pendle token has matured are left out and counted in `expiredMarketsLeftOut`; `expiresAt` gives the date of the others.

Filters work on single positions before they are grouped, so a market shows its best position at the chosen risk level. `coin` accepts a contract, or a name: the symbol, the coin's name in `config/token-matches.json` (USDT also finds USDT0), the coin inside a Pendle name (reUSD finds PT-reUSD-…), and ETH for WETH. `risk` is a list of `lower`, `watch` and `high`. NFT and account numbers are removed from market names, because they point at one person's position.

## Simple view in get_portfolio

`server/chatgpt/simple-view.ts` returns the page's questions with the same functions and sentences (`src/simple-view.ts`), so both always agree:

| Field | Content |
| --- | --- |
| youHave | Net value, and what could not be read |
| whyItChanged | Status `ready`, `none` (no history started), `private` (the owner chose "Only me") or `error` (not read), and the lines that explain the change |
| earnedSoFar | Earned, costs and what is kept over the history, or null without one |
| earningAtTodaysRates | Monthly income and costs at today's rates. `ofWhichRewardsUsd` is the part that Merkl pays, for loans, coins, pools and shares of exchanges |
| whatCouldGoWrong | Up to three dangers with the possible loss, why, and what would help. They can overlap |
| whatIf | Loss and what is left after falls of 10 to 50%, or after named events |
| whereIsTheMoney | Positions from 1% of net value, with the room before a forced sale. The smaller ones share one line, and its `inside` lists them by protocol and network |

The history may take 10 seconds, the exit check 5 to 20 (less when the wallet itself was slow to read, so the whole answer stays under about a minute) and Pendle's coin names 5. After that the answer goes out and says what is missing. The exit check shares its limit of three at a time with the website.

## Public release checks

- Use only public EVM addresses. The server sends lookup data to existing blockchain and market data providers. Review provider retention, hosting logs and the privacy policy before release. Avoid logging MCP request bodies.
- Accepted requests of every tool with a wallet address call the dashboard’s `recordCheck` once per lookup, even on cache hits or partial results. The shared store merges by lowercase address in `analysis/wallet-history.json` and updates `lastCheckedAt` and `checkedFrom` (`claude`, `chatgpt`, `claude-test-script`, `chatgpt-test-script` or `other`), and a new wallet's `firstSeen`, with the name of the program and the tool it asked for ([where people come from](../website/where-people-come-from.md)). Both plugins use one endpoint, so `server/chatgpt/check-source.ts` recognises the application from what each request says about itself (User-Agent, client name, OpenAI metadata keys). Tests against the live server must send `User-Agent: Claude-test-script` (run by Claude) or `User-Agent: ChatGPT-test-script` (run by ChatGPT or Codex) on every request (MCP SDK: `new StreamableHTTPClientTransport(url, { requestInit: { headers: { 'User-Agent': 'Claude-test-script' } } })`), so they are marked as tests. This is a usage label, not proof of identity. The server syncs its local copy with the private Google Drive file `DeFiMon data/wallet-history.json`. Without Drive credentials, the server keeps records locally and reports them as unsynced. Failed writes do not block analytics. Portfolio checks, rate comparisons for existing loans and loan simulations can save qualifying positions with their addresses, rates and timestamps to the public Cookbook. They can also save private test cases. Rewards-only checks do neither. Shared provider caches and normal Pendle registry maintenance still operate. No tool returns saved alerts or the transaction ledger, schedules rebuilds, changes alerts, signs messages or submits transactions.
- Keep unknown amounts separate from zero. When coverage is partial, display known subtotals and the affected networks. Inspect per-network timestamps and block numbers before comparing with Wallet overview.
- The backend assumes one trusted proxy hop. Verify forwarding headers and enforce shared quotas at ingress before public access. Per process the endpoint reads two wallets at a time (the same wallet is read once for everyone who asks), five reward lookups and 20 safety grades or saved positions, each with their own room, so a slow wallet never blocks the other questions. Four step tests and two market searches (better rates, or where to lend or borrow) run at a time; a market search also counts in the website's limit of two. A wallet read is stopped after 75 seconds and the parts that are left are reported as not checked. An answer goes out after 55 seconds at the latest: when the wallet is not read by then, it says so, and the finished answer is kept three minutes for the next question. The same holds for the three tools about loans and markets. `get_portfolio` returns a `warning` when whole networks, protocols or position values could not be read, because its totals leave them out. The endpoint also allows 60 POSTs per IP per minute four portfolio calls per IP per minute, and eight calls per IP per minute of the three tools about loans and markets together. Verify costs and timeouts with a large wallet. ChatGPT may share outbound IPs.
- Serve only the MCP route on a dedicated public plugin domain. Verify the sandbox UI in ChatGPT, confirm the app.sberex.com widget origin and complete privacy, support, financial policy and review requirements. The [public DeFiMon listing](https://chatgpt.com/plugins/plugin_asdk_app_6b28b92c2e1c8191a7031d5a87c9a923) belongs to Sberex in Finance.
- `simpleView` includes the page's summary of a wallet's rebuilt history (up to 12 months), by the owner's decision of 23 December 2026. Anyone can read that summary, as on the website, until the wallet's owner [signs in](../operations/wallet-sign-in.md) on the website and chooses "Only me". The plugin can't sign in, so it then says only that the history is private. Only describe a history summary when the server returns one. A private or unavailable history does not imply zero income. Never add more of stored History, such as the ledger or the saved answers.

[OpenAI plugin quickstart](https://developers.openai.com/plugins/build/app-quickstart/) · [Submission guide](https://developers.openai.com/plugins/deploy/submission/)

## Directory package 1.1.1

The ChatGPT listing was at 1.0.2 on 2 January 2027. This package adds three capabilities to its description and starter prompts. A user can compare existing loans, test a change under a price drop or search markets without a wallet. The five positive review cases cover all seven MCP tools. Three negative cases cover transfers, private records and unrelated requests. The identifier, icon, MCP URL and authentication stay the same.

Run `npx vitest run tests/chatgpt.test.ts tests/plugin-questions.test.ts tests/claude-plugin.test.ts` to compare the manifest with the server and check the shared tools. Before uploading, confirm the current network count with the MCP schema and check that the public guide, privacy policy and demo are accessible.

Run `python3 scripts/package-chatgpt.py` to rebuild the ZIP in `public/plugin`. The archive uses OpenAI's Codex plugin format. Screenshots, support, terms, privacy and the silent video walkthrough live at [the plugin guide](https://app.sberex.com/plugin/index.html). The 81-second walkthrough shows all seven tools using local MCP results, a rendered portfolio widget and illustrative inputs. Its last screen explains the three no-call cases. It does not record a signed-in ChatGPT session. The ZIP links to the walkthrough. Publish the matching guide and video on the website and verify playback at the linked URL before sending the update for review.

In [OpenAI Plugins](https://platform.openai.com/plugins), open the existing DeFiMon plugin under the verified Sberex identity. Choose **Upload new version** or **Create draft from ZIP**. Confirm 1.1.1 in **Metadata & skills**. Review the imported cases and automated checks. Check the MCP scan separately, since publishing the listing does not approve new tools. For the domain challenge, set the public verification token as `OPENAI_APPS_CHALLENGE` on the Render service serving mcp.sberex.com. Verify that `https://mcp.sberex.com/.well-known/openai-apps-challenge` returns the exact token, then verify the domain in the portal. Keep the endpoint on that host while verification is required.

### Tool annotations for review

| Tool | Read only | Open world | Destructive |
|---|---|---|---|
| get_portfolio | No. Updates wallet check time | Reads public blockchain providers and protocols | No signing or position changes |
| get_rewards | No. Updates wallet check time | Queries public Merkl data | Cannot claim or transfer rewards |
| get_better_rates | No. Updates wallet check time | Reads public blockchain providers and protocols | Cannot move a loan |
| try_step | No. Updates wallet check time | Reads public blockchain providers and protocols | Only calculates |
| find_markets | Yes | Reads public blockchain providers and protocols | No signing or position changes |
| get_safety_score | Reads a grade | Queries Pharos for public asset information | Cannot edit ratings |
| get_best_positions | Filters and groups existing observations | Reads a public GitHub-backed dataset | Cannot save or delete entries |

Run the eight manifest cases inside ChatGPT, confirm the tool scan and review the legal pages, publishing identity, country availability and policy attestations before submitting. No OAuth credentials are needed.
