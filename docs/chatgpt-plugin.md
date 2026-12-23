# Sberex DeFiMon for ChatGPT

This version exposes four tools through a stateless Streamable HTTP MCP server. It is disabled by default. Enabling it allows anyone who can reach the endpoint to invoke the tools.

## Run and verify

1. Configure the DeFiMon backend using the [deployment guide](../DEPLOYMENT.md). Install dependencies with `npm ci`.
2. Run `npm test -- tests/chatgpt.test.ts` for the offline MCP client test. Run `npm run build` for the production build and type checks.
3. Start the backend with `DEFIMON_MCP_ENABLED=true npm start`. Use MCP Inspector with Streamable HTTP at `http://127.0.0.1:3001/mcp`. The endpoint accepts POST. Browser GET returns 405. Use the Inspector's proxy mode.
4. For a ChatGPT test, deploy a staging backend with the flag enabled and HTTPS. Register its exact URL ending in `/mcp` in ChatGPT developer mode with no authentication. Use a public test wallet. Disable the flag and restart to remove the endpoint.

| Tool | Inputs | Result |
| --- | --- | --- |
| get_portfolio | address (or ENS name) | All supported networks, known net value including Merkl, supplied and borrowed USD, estimated monthly NPL, coverage and up to 30 positions ordered by lowest health factor, each with its own figures (see below). Includes a collapsible MCP Apps card. `simpleView` holds the page Simple view as data (see below). |
| get_rewards | address (or ENS name) | Merkl unclaimed and pending USD subtotals and incomplete networks. These balances already contribute to net value. |
| get_safety_score | network, contract | Pharos grade for a configured stablecoin by exact chain and contract. Unsupported assets and missing grades are distinct. |
| get_best_positions | all optional: network, coin, risk, minimumAprPercent and limit (1–20) | Lending markets ranked by the highest saved APR, one row per market, with timestamp and verification status (see below). These are saved examples and can be stale. |

Try “Show Ethereum USDC’s safety score for contract 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48” or “Show the five best positions by observed APR above 14% and their dates.”

## Wallet names

`get_portfolio` and `get_rewards` accept an ENS name in `address`. `server/ens.ts` looks it up on Ethereum first ([rules](../README.md#wallet-names-ens)), and the answer starts with `ensName` and the `address` it points at. A name without a wallet, or a lookup that failed, is an error with the reason; no wallet is read or saved then.

## Figures of one position

`server/chatgpt/positions.ts` gives every position of both `get_portfolio` and `get_best_positions` the figures of its card on the page, with the page's own functions:

| Field | Content |
| --- | --- |
| netValueUsd, aprPercent | Supplied minus borrowed, and Monthly NPL × 12 ÷ net value |
| monthlyEarnedUsd, monthlyPaidUsd, monthlyNplUsd | Interest earned, paid, and the difference |
| supplyAprPercent, borrowAprPercent | Per coin, with intrinsic yield and Merkl rewards inside, each once |
| priceUsd, valueUsd | Per coin |
| liquidationPriceUsd | Per collateral coin, while every other price stays the same. Null when DeFiMon has no estimate, such as Aave accounts in efficiency mode |
| fallToLiquidationPercent | How far all collateral can fall together against the loan: 1 − 1 ÷ health factor. It is there whenever the health factor is |
| liquidationRatio | The lender's own ratio now and where liquidation starts (Morpho, Fluid, Lista, Lido Lend). It decides, because the lender's price source can differ from the USD prices |

A missing rate, price or value is null, never zero. New figures are rounded to eight digits; health factors are not rounded.

## Best positions

Saved positions are grouped into one row per market. For lenders where one account holds many coins (Aave, Spark, Euler, Compound), a market is that market with the same coins supplied and borrowed. The row is the position with the highest APR; `savedPositions` says how many were seen. Positions with a net value under $100 are left out and not counted, by the owner's decision of 23 December 2026, because a few cents of leftovers can show any APR. Markets whose Pendle token has matured are left out and counted in `expiredMarketsLeftOut`; `expiresAt` gives the date of the others.

Filters work on single positions before they are grouped, so a market shows its best position at the chosen risk level. `coin` accepts a contract, or a name: the symbol, the coin's name in `config/token-matches.json` (USDT also finds USDT0), the coin inside a Pendle name (reUSD finds PT-reUSD-…), and ETH for WETH. `risk` is a list of `lower`, `watch` and `high`. NFT and account numbers are removed from market names, because they point at one person's position.

## Simple view in get_portfolio

`server/chatgpt/simple-view.ts` returns the page's questions with the same functions and sentences (`src/simple-view.ts`), so both always agree:

| Field | Content |
| --- | --- |
| youHave | Net value, and what could not be read |
| whyItChanged | Status `ready`, `none` (no history started) or `error` (not read), and the lines that explain the change |
| earnedSoFar | Earned, costs and what is kept over the history, or null without one |
| earningAtTodaysRates | Monthly income and costs at today's rates |
| whatCouldGoWrong | Up to three dangers with the possible loss, why, and what would help. They can overlap |
| whatIf | Loss and what is left after falls of 10 to 50%, or after named events |
| whereIsTheMoney | Positions from 1% of net value, with the room before a forced sale |

The history may take 10 seconds, the exit check 5 to 20 (less when the wallet itself was slow to read, so the whole answer stays under about a minute) and Pendle's coin names 5. After that the answer goes out and says what is missing. The exit check shares its limit of three at a time with the website.

## Public release checks

- Use only public EVM addresses. The server sends lookup data to existing blockchain and market data providers. Review provider retention, hosting logs and the privacy policy before release. Avoid logging MCP request bodies.
- Accepted `get_portfolio` and `get_rewards` requests call the dashboard’s `recordCheck` once per lookup, even on cache hits or partial results. The shared store merges by lowercase address in `analysis/wallet-history.json` and updates `lastCheckedAt` and `checkedFrom` (`claude`, `chatgpt` or `other`). Both plugins use one endpoint, so `server/chatgpt/check-source.ts` recognises the application from what each request says about itself (User-Agent, client name, OpenAI metadata keys). This is a usage label, not proof of identity. The server syncs its local copy with the private Google Drive file `DeFiMon data/wallet-history.json`. Without Drive credentials, the server keeps records locally and reports them as unsynced. Failed writes do not block analytics. The plugin skips test-case and saved position writes. Shared provider caches and normal Pendle registry maintenance still operate. No tool returns saved alerts or the transaction ledger, schedules rebuilds, changes alerts, signs messages or submits transactions.
- Keep unknown amounts separate from zero. When coverage is partial, display known subtotals and the affected networks. Inspect per-network timestamps and block numbers before comparing with Wallet overview.
- The backend assumes one trusted proxy hop. Verify forwarding headers and enforce shared quotas at ingress before public access. Per process the endpoint reads two wallets at a time (the same wallet is read once for everyone who asks), five reward lookups and 20 safety grades or saved positions, each with their own room, so a slow wallet never blocks the other questions. A wallet read is stopped after 75 seconds and the parts that are left are reported as not checked. An answer goes out after 55 seconds at the latest: when the wallet is not read by then, it says so, and the finished answer is kept three minutes for the next question. `get_portfolio` returns a `warning` when whole networks, protocols or position values could not be read, because its totals leave them out. The endpoint also allows 60 POSTs per IP per minute and four portfolio calls per IP per minute. Verify costs and timeouts with a large wallet. ChatGPT may share outbound IPs.
- Serve only the MCP route on a dedicated public plugin domain. Verify the sandbox UI in ChatGPT, confirm the app.sberex.com widget origin and complete privacy, support, financial policy and review requirements. This version has no directory listing.
- `simpleView` includes the page's summary of a wallet's rebuilt history (up to 12 months), by the owner's decision of 23 December 2026. A wallet address alone authenticates nobody, so anyone can read that summary, as on the website. Add ownership checks before exposing more of stored History, such as the ledger.

[OpenAI plugin quickstart](https://developers.openai.com/plugins/build/app-quickstart/) · [Submission guide](https://developers.openai.com/plugins/deploy/submission/)

## Directory package 1.0.4

Run `python3 scripts/package-chatgpt.py` to rebuild the ZIP in `public/plugin`. The archive uses OpenAI's Codex plugin format. Screenshots, support, terms, privacy and the silent video walkthrough live at [the plugin guide](https://app.sberex.com/plugin/index.html). The walkthrough displays MCP responses and a rendered widget with illustrative positions. It does not record a signed-in ChatGPT session.

Upload the ZIP at [OpenAI Plugins](https://platform.openai.com/plugins) with the verified Sberex identity. For the domain challenge, set the public verification token as `OPENAI_APPS_CHALLENGE` on the Render service serving mcp.sberex.com. Verify that `https://mcp.sberex.com/.well-known/openai-apps-challenge` returns the exact token, then verify the domain in the portal. Keep the endpoint on that host while verification is required.

### Tool annotations for review

| Tool | Read only | Open world | Destructive |
|---|---|---|---|
| get_portfolio | No. Updates wallet check time | Reads public blockchain providers and protocols | No signing or position changes |
| get_rewards | No. Updates wallet check time | Queries public Merkl data | Cannot claim or transfer rewards |
| get_safety_score | Reads a grade | Queries Pharos for public asset information | Cannot edit ratings |
| get_best_positions | Filters and groups existing observations | Reads a public GitHub-backed dataset | Cannot save or delete entries |

Run the eight manifest cases inside ChatGPT, confirm the tool scan and review the legal pages, publishing identity, country availability and policy attestations before submitting. No OAuth credentials are needed.
