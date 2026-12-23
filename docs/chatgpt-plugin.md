# Sberex DeFiMon for ChatGPT

This version exposes four tools through a stateless Streamable HTTP MCP server. It is disabled by default. Enabling it allows anyone who can reach the endpoint to invoke the tools.

## Run and verify

1. Configure the DeFiMon backend using the [deployment guide](../DEPLOYMENT.md). Install dependencies with `npm ci`.
2. Run `npm test -- tests/chatgpt.test.ts` for the offline MCP client test. Run `npm run build` for the production build and type checks.
3. Start the backend with `DEFIMON_MCP_ENABLED=true npm start`. Use MCP Inspector with Streamable HTTP at `http://127.0.0.1:3001/mcp`. The endpoint accepts POST. Browser GET returns 405. Use the Inspector's proxy mode.
4. For a ChatGPT test, deploy a staging backend with the flag enabled and HTTPS. Register its exact URL ending in `/mcp` in ChatGPT developer mode with no authentication. Use a public test wallet. Disable the flag and restart to remove the endpoint.

| Tool | Inputs | Result |
| --- | --- | --- |
| get_portfolio | address | All supported networks, known net value including Merkl, supplied and borrowed USD, estimated monthly NPL, coverage and up to 30 positions ordered by lowest health factor. Includes a collapsible MCP Apps card. |
| get_rewards | address | Merkl unclaimed and pending USD subtotals and incomplete networks. These balances already contribute to net value. |
| get_safety_score | network, contract | Pharos grade for a configured stablecoin by exact chain and contract. Unsupported assets and missing grades are distinct. |
| get_best_positions | optional minimumAprPercent and limit (1–20) | Best positions ranked by observed APR in descending order with timestamp and verification status. These are saved examples and can be stale. |

Try “Show Ethereum USDC’s safety score for contract 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48” or “Show the five best positions by observed APR above 14% and their dates.”

## Public release checks

- Use only public EVM addresses. The server sends lookup data to existing blockchain and market data providers. Review provider retention, hosting logs and the privacy policy before release. Avoid logging MCP request bodies.
- Accepted `get_portfolio` and `get_rewards` requests call the dashboard’s `recordCheck` once per lookup, even on cache hits or partial results. The shared store merges by lowercase address in `analysis/wallet-history.json` and updates `lastCheckedAt` and `checkedFrom` (`claude`, `chatgpt` or `other`). Both plugins use one endpoint, so `server/chatgpt/check-source.ts` recognises the application from what each request says about itself (User-Agent, client name, OpenAI metadata keys). This is a usage label, not proof of identity. The server syncs its local copy with the private Google Drive file `DeFiMon data/wallet-history.json`. Without Drive credentials, the server keeps records locally and reports them as unsynced. Failed writes do not block analytics. The plugin skips test-case and saved position writes. Shared provider caches and normal Pendle registry maintenance still operate. No tool returns private saved history, schedules rebuilds, changes alerts, signs messages or submits transactions.
- Keep unknown amounts separate from zero. When coverage is partial, display known subtotals and the affected networks. Inspect per-network timestamps and block numbers before comparing with Wallet overview.
- The backend assumes one trusted proxy hop. Verify forwarding headers and enforce shared quotas at ingress before public access. Per process the endpoint allows two simultaneous reads, 60 POSTs per IP per minute and four portfolio calls per IP per minute. Verify costs and timeouts with a large wallet. ChatGPT may share outbound IPs.
- Serve only the MCP route on a dedicated public plugin domain. Verify the sandbox UI in ChatGPT, confirm the app.sberex.com widget origin and complete privacy, support, financial policy and review requirements. This version has no directory listing.
- Add authenticated account ownership checks before exposing stored History and P&L. A wallet address alone authenticates nobody.

[OpenAI plugin quickstart](https://developers.openai.com/plugins/build/app-quickstart/) · [Submission guide](https://developers.openai.com/plugins/deploy/submission/)

## Directory package 1.0.3

Run `python3 scripts/package-chatgpt.py` to rebuild the ZIP in `public/plugin`. The archive uses OpenAI's Codex plugin format. Screenshots, support, terms, privacy and the silent video walkthrough live at [the plugin guide](https://app.sberex.com/plugin/index.html). The walkthrough displays MCP responses and a rendered widget with illustrative positions. It does not record a signed-in ChatGPT session.

Upload the ZIP at [OpenAI Plugins](https://platform.openai.com/plugins) with the verified Sberex identity. For the domain challenge, set the public verification token as `OPENAI_APPS_CHALLENGE` on the Render service serving mcp.sberex.com. Verify that `https://mcp.sberex.com/.well-known/openai-apps-challenge` returns the exact token, then verify the domain in the portal. Keep the endpoint on that host while verification is required.

### Tool annotations for review

| Tool | Read only | Open world | Destructive |
|---|---|---|---|
| get_portfolio | No. Updates wallet check time | Reads public blockchain providers and protocols | No signing or position changes |
| get_rewards | No. Updates wallet check time | Queries public Merkl data | Cannot claim or transfer rewards |
| get_safety_score | Reads a grade | Queries Pharos for public asset information | Cannot edit ratings |
| get_best_positions | Filters existing observations | Reads a public GitHub-backed dataset | Cannot save or delete entries |

Run the eight manifest cases inside ChatGPT, confirm the tool scan and review the legal pages, publishing identity, country availability and policy attestations before submitting. No OAuth credentials are needed.
