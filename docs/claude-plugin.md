# Sberex DeFiMon for Claude

The Claude plugin lives in [`claude-plugin/`](../claude-plugin). It connects Claude to the same MCP server as the ChatGPT version (`https://mcp.sberex.com/mcp`, works without authentication, four tools: `get_portfolio`, `get_rewards`, `get_safety_score`, `get_best_positions`) and adds a `defimon` skill with DeFiMon's reporting rules (risk labels, partial totals, rewards counted once, dated history).

The ChatGPT/Codex package in `plugin/` is unchanged. The two are kept apart because Claude needs `"type": "http"` in `.mcp.json` and the OpenAI file carries its own `extensions` block.

## Files

| File | Purpose |
| --- | --- |
| `.claude-plugin/marketplace.json` | Marketplace `sberex`, so Claude Code users can run `/plugin marketplace add Sberex/DeFiMon` then `/plugin install defimon@sberex` |
| `claude-plugin/.claude-plugin/plugin.json` | Plugin manifest (name, version, description, privacy link) |
| `claude-plugin/.mcp.json` | Remote HTTP MCP server |
| `claude-plugin/skills/defimon/SKILL.md` | How Claude should use the tools and present results |
| `claude-plugin/README.md` | Listing text, install steps, privacy |

## Check and package

```sh
claude plugin validate --strict claude-plugin
claude plugin validate --strict .                      # marketplace
claude plugin validate --profile directory claude-plugin
python3 scripts/package-claude-plugin.py               # public/plugin/defimon-claude-plugin-<version>.zip
```

When DeFiMon adds a network, add it to the network lists in `claude-plugin/skills/defimon/SKILL.md` too; `tests/claude-plugin.test.ts` fails until they match.

Bump `version` in `plugin.json` with every change so installed copies update, then rebuild the ZIP. The ZIP is served by GitHub Pages at `https://app.sberex.com/plugin/`, so it does not use Render bandwidth.

To list it in Anthropic's public plugin directory, submit the repository with `claude-plugin/` as the plugin folder. The directory runs a safety scan and policy review on top of the local checks.

## Sign-in

DeFiMon has no accounts and `/mcp` answers without a token. The Claude directory lists the connector as OAuth with dynamic client registration, and changing that needs Anthropic's approval. Until then `server/chatgpt/anonymous-oauth.ts` offers an automatic sign-in on `mcp.sberex.com` so that **Connect** works: it approves every request at once, stores nothing, and issues tokens that grant nothing. It redirects only to Claude's callback or a local client. If the listing is changed to no authentication, remove that file and its line in `server/app.ts`; the discovery paths then return 404 again.
