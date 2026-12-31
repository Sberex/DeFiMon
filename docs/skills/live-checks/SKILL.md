---
name: live-checks
description: Test DeFiMon on the live site, API and plugins without overloading the server, spending the node allowance or exposing private wallets. Use before and after every deploy, for any script that checks wallets, and when the site is slow, partial or down.
---

# Check DeFiMon live

The live server is small and shares one monthly allowance of node requests with alerts and History. Heavy tests have taken the site
down and used up the month. Do as much as possible locally, then one careful check live.

## Before the merge

1. `npm test`, `npm run build`, and `npm run test:browser` after the build. Leave `ETHEREUM_RPC_URL` unset for the unit tests.
2. **First page, navigation, welcome text or consent banner changed?** Also run the public build and `npx tsx scripts/check-pages.ts` with the
   variables of `.github/workflows/pages.yml`. That check runs only while publishing, so a failure there stops the site from updating.
3. **Server changed?** Time the request locally. More than about 50 ms of pure computing is too much: it takes many times longer live and blocks every other visitor. Count node requests too, not only seconds.
4. Public nodes are enough for local tests. Don't commit files that a local server writes (`analysis/pendle-assets.json`, `analysis/test-cases.json`).
5. Workflow logs and the repository are public. Scripts print counts there, never an address, a figure or a transaction (`scripts/public-log.ts`).

## Rules for a live check

- **Name yourself:** `curl -A Claude-test-script …` or `curl -A ChatGPT-test-script …`, on the API and on `https://mcp.sberex.com/mcp`. Project scripts add it with `testScriptHeaders()`.
- **Address:** `https://defimon-api-2.onrender.com` is the main server. `defimon-api.onrender.com` is the fallback and has been suspended by its owner.
- **Render traffic is limited** (owner's rule, 31 December 2026): test on a local server, `npm run dev`. A check of all networks on the live server sends megabytes. Use the live server only to confirm a deploy, with one or two wallets.
- **Load:** one wallet at a time, two at most. One full Recommendations search per deploy (about 2,700 node requests). None while a History rebuild runs.
- **Wallets:** use the public ones in the specifications. Never write the owner's wallet into the repository, a pull request, a log or a screenshot.
- **Save every wallet you work with** (owner's rule, 29 December 2026), also one you only read locally, in a one-off script or from a list: `npm run save:wallets -- 0xWallet …`. It puts the wallet in the private wallet history, and in test cases when it has enough positions of one kind, and its positions in the public Cookbook when they qualify. The project's `check:*` scripts and borrower scans do it themselves. GitHub Actions does the reading and saving, not Render: look at the last line and check that the run is green. It leaves out the owner's private wallets (`PRIVATE_WALLETS`) by itself.
- **Reading one position cheaply:** `?initiator=monitor&protocols=<ids>` on one network reads positions only and doesn't count as a wallet check. The address is still kept in wallet history.
- An ordinary check of a wallet can add its loans to the public Cookbook, so don't check a private wallet that `PRIVATE_WALLETS` does not hide.

## Is the new version live?

- Website: published by "Deploy GitHub Pages" after its tests. Reload and look for the changed text.
- Server: it restarts after the checks pass, usually within a few minutes, and can answer 502 or 429 for about a minute. `/api/health` shows no version, so test the changed behaviour.
- A new field in a request needs two pull requests, because an older server refuses it with 400. A new query parameter is ignored and needs one.

## Then compare

1. Check the wallet the request was about, and a second public one of another kind.
2. Compare with the protocol's own page or contract at about the same time. State both figures.
3. Look at the page on a computer (1440) and a phone (375): cut-off amounts, squeezed columns, buttons out of line.
4. A pass means the figure was seen live. Say plainly what was only tested locally or not at all.

## Slow, partial or down

| Sign | Likely cause | Look at |
| --- | --- | --- |
| Every request fails, 503 "Service Suspended" | Render stopped the service | The owner's Render dashboard. No code fixes it |
| Many networks can't be read | Monthly node allowance used up | `nodes` in `/api/health` (`main`, `backup`, `public`). A single `eth_blockNumber` with the key gives the exact message |
| One wallet partial, others fine | One provider is throttled, or a coin has no price | The partial reasons in the answer |
| Figures jump between checks | Rebuild or other tests running at the same time | Try again when it is calm, before calling it a fault |
| Website old after a merge | The Pages workflow failed | Its browser tests and `check-pages` |
| No Telegram alerts | The 5-minute workflow or cron-job.org stopped | Runs of `market-liquidity-monitor.yml` |
| Pull request has no checks | `[skip ci]` stands somewhere in the commit message | Start `ci.yml` by hand for the branch |

Any commit to `main` without `[skip render]` restarts the server. Automatic commits carry `[skip ci] [skip render]` unless the server needs the new file.
When a merge changes only documents, tests or skills, put `[skip render]` (never `[skip ci]`) in the title of the merge commit: the owner wants no restarts without a reason.
