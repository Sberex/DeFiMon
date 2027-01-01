---
name: protocol-onboarding
description: Specify and build support for a new DeFi protocol or a whole family (lenders, AMM pools, perps, vaults, rewards) in DeFiMon. Use when the owner asks for a specification, a "universal approach", or to add a protocol or exchange.
---

# Add a protocol or a family of protocols

The owner's requests follow one path: **specification → owner's review → Manifest rules → build in steps → live checks → test
wallets saved**. Interest rate models, AMM pools, Yieldbasis, perps, Merkl rewards and lending all went this way. Read the
`defimon-dev` skill first, then the specification of the family the protocol belongs to:

| Family | Specification |
| --- | --- |
| Lenders | [lending-specification.md](../../lending/lending-specification.md), [interest-rate-models.md](../../lending/interest-rate-models.md) |
| Pools and exchanges (LP) | [amm-pool-specification.md](../../amms/amm-pool-specification.md), [liquidity-pools.md](../../amms/liquidity-pools.md) |
| Perps, their vaults and staking | [derivatives-specification.md](../../derivatives/derivatives-specification.md), [trading-exchanges.md](../../derivatives/trading-exchanges.md) |
| Shares with a loan inside | [yieldbasis-specification.md](../../amms/yieldbasis-specification.md) |
| Rewards | [merkl-rewards-specification.md](../../rewards/merkl-rewards-specification.md) |
| Everything | [defimon-manifest.md](../../accounting/defimon-manifest.md): blocks, rules, "Adding a protocol" |

A protocol that fits an existing family needs no new specification: go to section 3 and add a row to the family's tables.

## 1. Research before writing

1. Read the protocol's own documents and contracts, and what DeFiMon already does nearby. When they disagree, the chain decides.
2. Find real wallets: the protocol's largest users, holders of its receipt coins, or its own leaderboard. Take different sizes
   and kinds of position. Only public wallets go into the repository, never the owner's.
3. Read each test wallet at **one block** and compare your net value with the protocol's own total or with a simulated exit.
   A formula that was not compared with anything is marked "not tested".
4. Work at least two accounts out by hand, from deposit to today, and explain why each earned or lost.
5. Look for what already went wrong there: failed markets, thefts, closed withdrawals, stale prices.

## 2. Write the specification

Save it as `docs/<topic>/<name>-specification.md` (lending, amms, derivatives …) and list it in `docs/README.md`. Use the parts of the existing ones:

- Summary in plain words, then **What the owner decided** (or should decide, with your recommendation for each choice).
- **Net value**: what one position is worth if it is closed now, what is counted once, and what happens when a read fails.
- **Profit**: what is income and what is only a price move. Two readings (now and 30 days ago) are better than scanning logs.
- **Risk**: how far prices can move before a forced sale, what it costs, who can block a withdrawal.
- Differences from what DeFiMon does today, and which protocols are worth adding, with their size.
- Public test wallets with block, date and figures. Numbered acceptance tests. "Not covered" and "Traps". Sources.
- **Building it**: a table of small steps. Each step is one pull request that is useful without the next.

Put the new rules into the Manifest as *proposed*, with new numbers after the last one. Then ask for the review and wait.
Approving the specification does not approve building all of it: ask which steps, and record the answer in the file. "Build all steps" also covers merging each one after its checks.

**Ask before an outside service receives checked wallet addresses.** A new exchange or index that must be asked by address needs
the owner's yes and an off switch in `config/config.json` (`exchanges.ask`).

## 3. Build one step

1. `config/protocols/<id>.json`: blocks, `risk`, evidence links, and `loanRates` + `lending` (lender) or `pools` (exchange).
   Holdings that sit in a contract without a receipt coin need only `heldIn`, `holds` and `balance`, no code in History.
2. Reader under `server/` with pinned contracts in `server/deployments/`. It returns positions and says what it could not read.
   Read rate and risk facts together at the end of a reader: single reads between batches doubled the requests before.
3. Wire it in. The build and the tests find many of these places, not all:
   - **always:** `server/portfolio.ts`, `src/SupportedProtocols.tsx`, a 96×96 `public/protocol-logos/<id>.webp` with its id in
     `src/ProtocolLogo.tsx`, and the number of protocols in `e2e/simple-view.spec.ts`. A new kind of position also needs
     `server/protocol-descriptions.ts` (`POSITIONS`);
   - **lender:** `server/adapters/<id>.ts`, `server/networks.ts` (`protocolIds`), `server/loan-rate-models.ts`, `server/month-rates.ts`,
     `server/position-pools.ts`, `src/position-links.ts`, `src/merkl-wallet.ts`, the name in `server/telegram-alerts.ts`,
     `server/tx-history/protocol-deployments.ts`, and the protocol lists in `tests/combined-portfolio.test.ts`;
   - **alert about free money:** `server/free-money-reader.ts` and `src/alert-support.ts` together. A deposit is read without the
     borrowing cap. Without a reader the page must not offer the alert. "You can borrow more" also needs the loan
     to pass through `loans(…)` there, with a position that `server/position-pools.ts` can read;
   - **alert about room under a cap:** a lender with caps whose list of coins can be read from the market itself gets a line in the
     list and a reader in `server/market-room.ts`. Copies of Aave v3 and of Compound v2 are in it without further work;
   - **copy of Aave v3:** one line in `server/deployments/aave-pools.ts` lets rates, markets and alerts know the pool. A short adapter,
     the names and the other places above are still needed ([HyperLend](https://github.com/Sberex/DeFiMon/pull/219) is the model);
   - **perp exchange:** a reader in `server/exchanges/`, its id in `src/exchanges.ts`, the switch in `exchanges.ask`, its color in `src/NetworksBreakdown.tsx`.

   The pull request of the last protocol of the same kind shows every file. Look at it first
   ([lender](https://github.com/Sberex/DeFiMon/pull/226), [exchanges](https://github.com/Sberex/DeFiMon/pull/190), [product with a loan inside](https://github.com/Sberex/DeFiMon/pull/174)).
4. Use the shared cards and tables (`src/Pools.tsx`, `src/Exchanges.tsx`, the lending card). A card with its own style was sent back.
5. New limits go into `config/config.json` with an explanation. New coins go into `config/token-matches.json`
   ([token-registry](../token-registry/SKILL.md)).
6. History next ([wallet-history-rebuild](../wallet-history-rebuild/SKILL.md)). Until it replays the protocol, it must name the position as not rebuilt.
7. Recommendations last (`server/market-search.ts`, `src/merkl-programmes.ts`), after the checks for safe places to lend (Manifest rules 48 to 53).

## 4. Tests

- Saved real answers as fixtures, with the results worked out on paper. Cover a failed read, a coin without a price and a zero position.
- `tests/manifest-protocols.test.ts` runs six checks for every protocol, and `tests/lenders.test.ts` the common ones for every lender.
- Compare a rate with the protocol's page over the same period and in the same form (yearly without compounding).
- For anything that trades: change of net value = price moves + funding + fees + deposits. A rest means a wrong sign or a missed account.

## 5. Finish

1. After the deploy, check two or more test wallets on the live site ([live-checks](../live-checks/SKILL.md)).
2. Save all wallets you worked with: `npm run save:wallets -- 0xWallet …` puts them in wallet history, and those with three positions of one kind in test cases. After the deploy, because only then does the server count the new protocol's positions. If you saved them before it, delete `.tx-cache/remembered-wallets.json` first.
3. Update the step's state in "Building it", the page of the topic (for a lender `docs/lending/protocol-coverage.md`), `docs/README.md` and the Manifest's list of protocols.
4. Tell the owner what changed on the page, with a verified figure and a link to a public wallet, then what is not covered.

## Traps that came back in several protocols

- A position can belong to a sub-account, a proxy or a contract of its own. Ask the contract who owns it now.
- Book values (`pricePerShare`, "fundamental" value, equity) can be far above what an exit pays.
- A full market can hide a loss: high shown rates, no free coins, collateral nobody buys.
- "Funding" and "interest" have opposite signs at different exchanges. Prove the sign with single payments.
- `max*` functions returning 0, or a refused preview, mean "not known", not "no value".
- DefiLlama's TVL leaves out what is lent. Compare lenders by TVL plus borrowed.
