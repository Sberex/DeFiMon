---
name: wallet-history-rebuild
description: Rebuild, debug or extend DeFiMon wallet history from on-chain transactions (backward replay, Months report, ledger). Use when running the rebuild, explaining a month's numbers, fixing Not classified amounts, or adding a protocol/network to server/tx-history.
---

# Wallet history rebuild (AI agent skill)

Use this skill for any work on DeFiMon's History page or `server/tx-history/`: running a rebuild for a wallet,
explaining why a month gained or lost, chasing "Not classified" (field `unexplained`) or "Other", or teaching the engine a new protocol or
network. Read [../../wallet-history-rebuild-algorithm.md](../../history/wallet-history-rebuild-algorithm.md) first: it is the
full algorithm. The lines of the statement and what counts as income are set by the [Manifest](../../accounting/defimon-manifest.md). [../../wallet-history-months.md](../../history/wallet-history-months.md) describes the feature as users see it.
All general DeFiMon rules (defimon-dev skill) still apply.

## Ground rules

- **Unknown is never zero, never assume $1.** An unpriced token or unread position is listed as such, not valued.
- **Identity is contract + chain.** Holding keys are `network|location|token` with lower-case addresses.
- **Count everything once.** Every USD change goes to exactly one bucket; a protocol position that is also a wallet
  token is counted once.
- **Trust the chain.** When a price feed, an explorer or a document disagrees with an on-chain read, use the read.
- **The repository is public.** Never commit ledgers, wallet reports, scan files or keys. Results live in the Drive
  folder "DeFiMon wallet history months"; keys are the secrets `BASE_ALCHEMY_URL` / `ALCHEMY_API_KEY` and `GDRIVE_*`.
  Never ask for a key in chat and never print one in logs or PRs.
- **Do not run `server/portfolio.ts` readers at a past block.** Use the month-start readers in `server/tx-history/`.
- **Update docs with every behaviour change:** `docs/history/wallet-history-months.md`, the algorithm doc.

## 1. Run a rebuild

Locally, for one wallet (needs network access; the "DeFiMon" cloud environment has it):

```sh
# Anchor: a fresh wallet check, saved to a file (or let the script fetch it from the API)
curl -s -A Claude-test-script "https://defimon-api-2.onrender.com/api/portfolio/<wallet>?chain=all" > /tmp/anchor.json

npm run rebuild:wallet-history -- --wallet <wallet> --anchor /tmp/anchor.json \
  --networks ethereum,plasma,arbitrum --cache .tx-cache --out /tmp/rebuild
```

- Without `--anchor` the script makes the fresh check itself (`WALLET_HISTORY_API_BASE_URL`, then defaults).
- `--from 2026-09-01` overrides the window start (default: the wallet's `historyFrom`, else the 1st of the previous month; wallets from before 21 December 2026 without `historyFrom` keep three months).
- `--cache` keeps scan state and receipts: the second run takes seconds per network. Keep it outside the repo or in
  an ignored folder.
- Output: `/tmp/rebuild/<wallet>-months.json` and `<wallet>-ledger.json`.
- First Arbitrum scan without Alchemy takes ~80 min; Base needs the Alchemy key. Run long scans in the background
  and log progress to a file.

On GitHub: workflow `wallet-history-rebuild.yml` runs daily at 01:17 UTC for every wallet whose history is on ("Add one more
month" on History), looks for missed wallets at 07:17, 13:17 and 19:17, and can be dispatched by hand (optionally for one wallet).
Only one run can wait: starting another cancels the waiting one. History uses the main and the backup node key, never public
nodes in their place, so without a working key the last good report stays:

```sh
gh api -X POST repos/sberex/defimon/actions/workflows/wallet-history-rebuild.yml/dispatches -f ref=main
gh api "repos/sberex/defimon/actions/workflows/wallet-history-rebuild.yml/runs?per_page=3"
gh api repos/sberex/defimon/actions/jobs/<job_id>/logs     # per-network progress and coverage notes
```

The job log is public, because the repository is. With `--publish` the script names wallets as "Wallet 2 of 5" and prints no
address, amount, transaction or block (`scripts/public-log.ts`); a wallet given as an input is masked. Keep it that way in every
script a workflow runs, and read the figures in the saved report or in a local run.

## 2. Read the result

In `<wallet>-months.json`:

1. `months[]`: check `unexplained` (shown as Not classified) against the month's size. Within tens of dollars is good; hundreds or more means
   something is not modelled.
2. `coverage`: `notRebuilt` (positions left out, with value), unpriced tokens, `unmodeledRates` (borrows with no
   rate), price gaps, networks covered.
3. `netValueByChain[].other`: pending swaps and money in transit at each month start. Large "Other" that does not
   go back to zero = a leg that never paired.
4. `holdings`: per position and token at each month start; compare with on-chain reads.
5. `protocols`: protocols the wallet used. Large money sent to an `unsupported` or `overview` protocol with nothing
   back usually means a position the rebuild cannot see; it shows as money out. When a protocol is mis-grouped, fix
   the name rules in `server/tx-history/protocols.ts` (and its test), not the report.

In `<wallet>-ledger.json`: filter by month and category; sort by |valueUsd|; read `description`, `events` and
`tokens` to see what the engine thought a transaction did.

The saved reports of a wallet are at `/api/wallet-history/<wallet>/months` and `/ledger` on `https://defimon-api-2.onrender.com`.

## 3. Debug a Not classified amount

Causes found before, worth checking first:

| Sign | Cause |
| --- | --- |
| A large payment out right before a position appears | Shares went to a sub-account or a contract of the wallet's own (Euler) |
| Native coin more or less than the replay says | It arrived inside a call, without a log |
| Income too low while a reward programme runs | Rewards not claimed yet were left out |
| 0% yield in an old month | The rate feed is younger than that month |
| Negative rows without a price | Airdropped junk that the spam filter missed |
| Interest far too high | A pool share's price jump read as interest |
| Everything wrong in the first month only | The test started in the middle of a month. Start on the 1st |

Work from the biggest number down. `npm run check:history -- <new months.json> [earlier months.json]` lists what does not add up
and every finished month that changed; run it after each change of the engine, on reports kept outside the repository.

1. **Find the month and network.** Per-network results are in `netValueByChain`; a local run also prints them.
2. **Check the anchor.** Is every position of the wallet check in the holdings, or in `notRebuilt`? A position that
   is neither is invisible to the rebuild.
3. **Check holdings at the boundary against the chain.** Read balances, debts and positions at the boundary block
   with an archive RPC (`eth_call` with a block tag). Wallet tokens and collateral should match exactly, debts within
   ~0.1%. The first holding that differs points to the transaction that was misread: look at the ledger rows for that
   location and token between the two boundaries.
4. **Look for pending that never closed.** A Swap/Position row with |valueUsd| > $50 whose other leg is missing
   (an order filled by a third party, a protocol the interpreter does not decode). Read the receipt; decide whether
   it is a new protocol event or a pairing problem.
5. **Check prices.** A flat stretch or jump in a token's hourly price (DefiLlama gaps, especially Pendle PT/YT and new
   savings tokens) creates fake market or swap amounts. Compare with the token's on-chain exchange rate.
6. **Check rates.** Borrows in `unmodeledRates` accrue no interest; find the protocol's rate event or an on-chain rate
   read and add it.
7. **LP and smart vaults.** Their month differences land in swaps (Uniswap) or rewards (Fluid smart vaults). If a
   month-start read failed, the log says "could not be read on chain"; the position is then valued from
   transactions only.

Write down what you find; if the owner should know it, say it in plain words with the dollar amount.

## 4. Add a protocol

Try the description file first: a contract that only keeps coins needs `heldIn`, `holds` and `balance` in
`config/protocols/<id>.json` and no code ([Manifest](../../accounting/defimon-manifest.md#adding-a-protocol)). Otherwise:

1. Get a real transaction of the wallet with that protocol and its receipt (`eth_getTransactionReceipt`).
2. Add the event ABI to `server/tx-history/abi.ts` (or compute the topic with `keccak256(toHex(signature))`; never
   type hashes by hand).
3. In `interpret.ts`, book the wallet's change as deltas on a new location id (`<protocol>:<market or id>`), set
   `kinds.add('position')`, register the location with a readable label (`labels.ts`), and push any rate the event
   carries (`rates`, APR as a fraction).
4. If the position's value moves without transactions (pool shares, LP, rebasing), add a month-start reader that
   returns token → amount (empty map if it does not exist yet, `null` on failure) and wire it into `smartIds` in
   `engine.ts`; decide in `rebuild.ts` `atBoundary` which bucket gets the difference.
5. Teach `anchor.ts` to map the wallet check's position to the same location id, and remove it from `notRebuilt`.
6. Add a test in `tests/tx-history.test.ts` with the trimmed real receipt; assert deltas, category and rates.
7. Re-run the wallet locally with `--cache`; confirm Not classified dropped and holdings match the chain at a boundary.
8. Update the docs (protocol tables in the algorithm doc, limits in wallet-history-months.md).

## 5. Add a network

1. Add the network to `defaults` in `server/tx-history/chains.ts`: a logs RPC and its maximum `eth_getLogs` range,
   an archive RPC, DefiLlama chain key, block time. Test the range limit and archive reads first (a public RPC that
   silently answers historical calls with the latest state is worse than none).
2. If no free provider can scan the needed months, rely on Alchemy (`alchemy.ts` subdomain map) and keep the network out
   of the defaults unless the key is set.
3. Check that bridges to and from the network pair (LayerZero guid, or value and time).
4. Run one wallet, check Not classified and boundary holdings, update docs.

## 6. Before opening a PR

- `npm run typecheck` and `npx vitest run tests/tx-history.test.ts tests/wallet-months.test.ts` (full `npm test` when
  shared code changed).
- For page changes, render History with a local report (vite + Playwright route for the API) and look at it.
- PR text in plain language: what the owner will see change, with a verified number from a real wallet.
- Never include wallet ledgers or keys in the PR.

## 7. Explaining results to the owner

The owner is not a developer. Lead with the dollar result and the reason ("September lost $300 because the loan
cost $1,000 while the savings coin earned $700"), then what is still uncertain. Name protocols and tokens, not code.
