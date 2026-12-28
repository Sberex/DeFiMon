# Sberex DeFiMon for Claude

The Claude plugin lives in [`claude-plugin/`](../../claude-plugin). It connects Claude to the same MCP server as the ChatGPT version (`https://mcp.sberex.com/mcp`, works without authentication, seven tools, [described here](chatgpt-plugin.md)) and adds a `defimon` skill with DeFiMon's reporting rules (risk labels, partial totals, rewards counted once, dated history) and three ready-made routines.

## Routines

| Skill | Someone asks | What it does |
| --- | --- | --- |
| `morning-check` | “Do my morning check” | Six short lines: what the wallet has, the loan closest to a forced sale, the biggest danger, and the one thing to do |
| `monthly-review` | “Check my month” | Income, loan costs and rewards, and which loans could be cheaper |
| `before-you-borrow` | “I want to borrow $10,000” | Tests the step on an existing loan, or compares markets for a new one |

`server/chatgpt/routines.ts` reads the same files and offers them as MCP prompts, so people who added only the connector have them too. A changed routine therefore reaches the prompts with the next server deploy, and the Claude plugin with its next version.

The ChatGPT/Codex package in `plugin/` is separate. The two are kept apart because Claude needs `"type": "http"` in `.mcp.json` and the OpenAI file carries its own `extensions` block.

## Files

| File | Purpose |
| --- | --- |
| `.claude-plugin/marketplace.json` | Marketplace `sberex`, so Claude Code users can run `/plugin marketplace add Sberex/DeFiMon` then `/plugin install defimon@sberex` |
| `claude-plugin/.claude-plugin/plugin.json` | Plugin manifest (name, version, description, privacy link) |
| `claude-plugin/.mcp.json` | Remote HTTP MCP server |
| `claude-plugin/skills/defimon/SKILL.md` | How Claude should use the tools and present results |
| `claude-plugin/skills/<routine>/SKILL.md` | The three routines above |
| `claude-plugin/README.md` | Listing text, install steps, privacy. Never edit it: the directory refuses any change next to its commands |

## Check and package

```sh
claude plugin validate --strict claude-plugin
claude plugin validate --strict .                      # marketplace
claude plugin validate --profile directory claude-plugin
python3 scripts/package-claude-plugin.py               # public/plugin/defimon-claude-plugin-<version>.zip
```

When DeFiMon adds a network, add it to the network lists in `claude-plugin/skills/defimon/SKILL.md` too; `tests/claude-plugin.test.ts` fails until they match.

All SKILL.md files stay plain text without links, code marks or commands, because the directory refuses changed text next to them (tested).

Every `SKILL.md` opens with **Not financial advice** and tells Claude to end answers about the user's own loans with that line. On 23 December 2026 the directory refused a version without it, because the plugin speaks about people's own borrowing. The tools and the server instructions say it too. `tests/claude-plugin.test.ts` and `tests/chatgpt.test.ts` check it.

Bump `version` in `plugin.json` with every change so installed copies update, then rebuild the ZIP. The ZIP is served by GitHub Pages at `https://app.sberex.com/plugin/`, so it does not use Render bandwidth.

To list it in Anthropic's public plugin directory, submit the repository with `claude-plugin/` as the plugin folder. The directory runs a safety scan and policy review on top of the local checks.

## Sign-in

DeFiMon has no accounts and `/mcp` answers without a token. The Claude directory lists the connector as OAuth with dynamic client registration, and changing that needs Anthropic's approval. Until then `server/chatgpt/anonymous-oauth.ts` offers an automatic sign-in on `mcp.sberex.com` so that **Connect** works: it approves every request at once, stores nothing, and issues tokens that grant nothing. It redirects only to Claude's callback or a local client. If the listing is changed to no authentication, remove that file and its line in `server/app.ts`; the discovery paths then return 404 again.
