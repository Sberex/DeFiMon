# Sberex DeFiMon for ChatGPT

This development version exposes four read-only tools through a stateless Streamable HTTP MCP server. It is disabled by default. Enabling it allows anyone who can reach the endpoint to invoke the tools.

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
| get_cookbook | optional minimumAprPercent and limit (1–20) | Observed APR percentages in descending order with timestamp and verification status. These are saved examples and can be stale. |

Try “Show Ethereum USDC’s safety score for contract 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48” or “Show the five highest APR Cookbook snapshots above 14% and their dates.”

## Public release checks

- Use only public EVM addresses. The server sends lookup data to existing blockchain and market data providers. Review provider retention, hosting logs and the privacy policy before release. Avoid logging MCP request bodies.
- The plugin bypasses the dashboard's wallet recording, test-case and Cookbook writes. Shared provider caches and normal Pendle registry maintenance still operate. No tool reads private saved history, schedules rebuilds, changes alerts, signs messages or submits transactions.
- Keep unknown amounts separate from zero. When coverage is partial, display known subtotals and the affected networks. Inspect per-network timestamps and block numbers before comparing with Wallet Overview.
- The backend assumes one trusted proxy hop. Verify forwarding headers and enforce shared quotas at ingress before public access. Per process the endpoint allows two simultaneous reads, 60 POSTs per IP per minute and four portfolio calls per IP per minute. Verify costs and timeouts with a large wallet. ChatGPT may share outbound IPs.
- Serve only the MCP route on a dedicated public plugin domain. Verify the sandbox UI in ChatGPT, configure its dedicated widget domain for publication, and complete privacy, support, financial policy and review requirements. This version has no directory listing.
- Add authenticated account ownership checks before exposing stored History and P&L. A wallet address alone authenticates nobody.

[OpenAI plugin quickstart](https://developers.openai.com/plugins/build/app-quickstart/) · [Submission guide](https://developers.openai.com/plugins/deploy/submission/)
