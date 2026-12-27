# DeFiMon AI agent skills

Skills that AI coding agents (Claude, Codex and others) should read before working on DeFiMon.
Each skill is a `SKILL.md` file with a short front-matter header (`name`, `description`) followed by the instructions.

| Skill | Use it for |
| --- | --- |
| [defimon-dev](defimon-dev/SKILL.md) | Any DeFiMon change: conventions, architecture, formulas, safety rules and workflow. Read this first. |
| [options-operations](options-operations/SKILL.md) | Deploy, verify and recover the paper worker, Drive storage and read-only page. |
| [options-performance](options-performance/SKILL.md) | Evaluate return, capacity, risk and forecast accuracy across four balances. |
| [wallet-history-rebuild](wallet-history-rebuild/SKILL.md) | Wallet history rebuilt from on-chain transactions: backward replay, Months report, ledger, `server/tx-history/`. |

For any website, UI or frontend design work, also follow the
[Institutional UI specification](../institutional-ui-specification.md). Where it conflicts with the UI section of
`defimon-dev`, the specification wins.
