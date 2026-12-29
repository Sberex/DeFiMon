# DeFiMon AI agent skills

Skills that AI coding agents (Claude, Codex and others) should read before working on DeFiMon.
Each skill is a `SKILL.md` file with a short front-matter header (`name`, `description`) followed by the instructions.
Skills say how to work. Facts and rules stay in the specifications ([docs](../README.md)), so update those first.

| Skill | Use it for |
| --- | --- |
| [defimon-dev](defimon-dev/SKILL.md) | Any DeFiMon change: conventions, architecture, formulas, safety rules and workflow. Read this first. |
| [protocol-onboarding](protocol-onboarding/SKILL.md) | Specify and build a new protocol or a whole family of protocols. |
| [network-onboarding](network-onboarding/SKILL.md) | Add a network, from node tests to the live check. |
| [token-registry](token-registry/SKILL.md) | Add, classify and review coins, pegs, prices and yield sources. |
| [wrong-figure](wrong-figure/SKILL.md) | Find out why a figure, alert or suggestion is wrong, and fix the cause. |
| [live-checks](live-checks/SKILL.md) | Test on the live site without overloading it, confirm a deploy, read an outage. |
| [plugin-release](plugin-release/SKILL.md) | Change and release the Claude and ChatGPT plugins. |
| [wallet-history-rebuild](wallet-history-rebuild/SKILL.md) | Wallet history rebuilt from on-chain transactions: backward replay, Months report, ledger, `server/tx-history/`. |
| [token-analysis](token-analysis/SKILL.md) | Estimate what a token, BTC or ETH can be worth in 12 months (BTC and ETH also in 3 years), and the prices to buy it. Analysis only. |
| [options-operations](options-operations/SKILL.md) | Deploy, verify and recover the paper worker, Drive storage and read-only page. |
| [options-performance](options-performance/SKILL.md) | Evaluate return, capacity, risk and forecast accuracy across four balances. |
| [options-replay](options-replay/SKILL.md) | Verify saved paper decisions and cash from a pinned private run. |

For any website, UI or frontend design work, also follow the
[Institutional UI specification](../website/institutional-ui-specification.md). Where it conflicts with the UI section of
`defimon-dev`, the specification wins.
