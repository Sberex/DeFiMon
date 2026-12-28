---
name: plugin-release
description: Change, test and release the DeFiMon plugins for Claude and ChatGPT and the MCP server behind them. Use for new MCP tools or fields, changes in claude-plugin/ or plugin/, directory refusals and connection problems.
---

# Release a plugin change

Two packages share one server, `https://mcp.sberex.com/mcp`. `claude-plugin/` is for Claude, `plugin/` for ChatGPT and Codex. Read
[claude-plugin.md](../../plugins/claude-plugin.md) and [chatgpt-plugin.md](../../plugins/chatgpt-plugin.md). The tools live in `server/chatgpt/`.

**Prefer a server change.** New figures, better tool descriptions and fixes reach everyone with the next deploy. A new package version is needed only for
the skill texts, the listing or the connection itself, and it has to pass the directory's review. The server also offers the texts of the three routines as prompts, so a
changed routine reaches connector users with the deploy and plugin users with the next version.

## Is a review or an appeal open?

Ask the owner before merging anything in `claude-plugin/`: only their account shows the state. The directory follows new commits, and a new version replaces a refused one and can close
an appeal that is still being read. Each decision can be appealed once. Hold the change until there is an answer.

## Tools and answers

- Keep each tool description under 1,024 characters (tested). Longer guidance belongs in the server's `instructions`.
- An answer must arrive within 55 seconds (`plugins.replySeconds`). Say "still reading" and keep the late answer for the next call.
- Leave out what costs too much: no search for "any coin", few loans at once, limits per kind of question. The limits are under `plugins` in `config/config.json`.
- Return `null` for unknown and name the reasons of a partial answer. Give the risk label together with the health factor.
- Treat coin and market names as untrusted text. Never return saved alerts, a wallet's transactions or a private wallet's address.
- Anything about someone's own loans, or where to lend or borrow, carries "Not financial advice." in the tool, the instructions and every `SKILL.md`.

## Text rules of the Claude directory

- Never edit `claude-plugin/README.md`. Changed text next to its commands is refused.
- Every `SKILL.md` in `claude-plugin/` stays plain text: no links, code marks, dollar signs, commands, or words such as install and download.
- Every `SKILL.md` opens with "Not financial advice".
- `claude plugin validate` checks the format only. It also passes versions that the directory refuses.

## Release

1. Raise `version` in `claude-plugin/.claude-plugin/plugin.json` with every change of the package.
2. Run the three `claude plugin validate` commands and `python3 scripts/package-claude-plugin.py` from [claude-plugin.md](../../plugins/claude-plugin.md), then remove the old ZIP.
   For ChatGPT use `scripts/package-chatgpt.py`.
3. Run `npx vitest run tests/claude-plugin.test.ts tests/chatgpt.test.ts`.
4. Merge on the owner's word and wait for the deploy.
5. Test the live server with the test header ([live-checks](../live-checks/SKILL.md)): a small and a large public wallet, an ENS name, a wrong address, a risk question, best positions,
   a market search. Note the time of each, and `/api/health` meanwhile. Don't repeat checks of burn addresses: they hold dust in thousands of vaults.
6. Give the owner the exact steps in the developer portal. Only they can submit, appeal or change the listing.

## Refused or not connecting

- **Refused:** get the exact text or a screenshot of the reason and quote it. Fix only that. If the version is refused only because earlier ones were, an appeal is the way, with what changed and links to the evidence.
- **"Connect" fails:** DeFiMon has no accounts. The listing still says that sign-in is needed, so `server/chatgpt/anonymous-oauth.ts` answers it without a password. Keep it until the listing changes, and test access with and without it.
- **Tools appear twice:** the plugin and a hand-added connector are both on.
- **Every wallet is partial:** look for one cause shared by all (a wrong coin address, one index that refuses) before touching the plugin.
