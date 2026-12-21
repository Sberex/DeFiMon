# DeFiMon plugin for Claude

Multi-chain DeFi portfolio analytics, liquidation risks, rewards and yield intelligence, from [Sberex DeFiMon](https://app.sberex.com).

The plugin connects Claude to the DeFiMon MCP server at `https://mcp.sberex.com/mcp` (no sign-in) and adds a `defimon` skill that tells Claude how to read the results: risk labels, partial totals, rewards counted once and dated history.

## What you can ask

- "Show the net value and lending risks of 0x…"
- "Check pending and unclaimed Merkl rewards for 0x…"
- "What is the Pharos grade of Ethereum USDC at 0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48?"
- "Show five saved positions above 14% APR with their dates and health factors."

## Tools

| Tool | Result |
| --- | --- |
| `get_portfolio` | Net value across nine networks, supplied and borrowed USD, estimated monthly net interest, coverage and up to 30 lending positions ordered by lowest health factor |
| `get_rewards` | Merkl pending and unclaimed USD by network |
| `get_safety_score` | Pharos grade for a configured stablecoin by network and contract |
| `get_best_positions` | Saved lending positions ranked by observed APR, with dates |

Supported networks: Ethereum, Arbitrum, Base, BNB Chain, Avalanche, Plasma, Arc, Monad and HyperEVM.

## Install

**Claude Code**

```
/plugin marketplace add Sberex/DeFiMon
/plugin install defimon@sberex
```

**Claude Desktop, Cowork or claude.ai**: download [defimon-claude-plugin-1.0.1.zip](https://app.sberex.com/plugin/defimon-claude-plugin-1.0.1.zip) and upload it as a custom plugin, or add `https://mcp.sberex.com/mcp` as a custom connector (Settings → Connectors → Add custom connector, no authentication).

## Privacy and safety

- Read-only. The plugin cannot sign transactions, move funds or claim rewards.
- Only public wallet addresses are needed. Never share a seed phrase or private key.
- Portfolio and rewards checks save the wallet address and latest check time in DeFiMon's wallet history.
- Estimates can change. This monitor does not prevent liquidation.

[Support](https://app.sberex.com/plugin/index.html) · [Privacy](https://app.sberex.com/plugin/privacy.html) · [Terms](https://app.sberex.com/plugin/terms.html)
