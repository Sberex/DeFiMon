# History → Months: wallet history rebuilt from transactions

History's **Months** view shows, for each calendar month, how a wallet's Net value moved: money in and out, market
moves, income (interest, savings-token yield, rewards, swaps, gas and bridge costs) and what is left unexplained. It is
not built from snapshots but from the wallet's own transactions, replayed backward from the latest saved check.

Code: `server/tx-history/` (engine), `scripts/rebuild-wallet-history.ts` (job), `src/wallet-months.ts` (report
format), `server/wallet-months-store.ts` and `GET /api/wallet-history/:address/months` / `.../ledger` (API).

## Which wallets, how far back

- Only wallets with the **history box** checked (`historySchedule.enabled` in `wallet-history.json`; owner decision,
  16 Dec 2026).
- From the **1st of the month three months back** (on 16 Dec: from 1 Sep) to the time of the latest saved snapshot.
- Networks: Ethereum, Plasma, Arbitrum, and Base when the owner's Alchemy key is set (GitHub secret `BASE_ALCHEMY_URL`,
  or `ALCHEMY_API_KEY`). Networks DeFiMon does not check (Optimism) are not rebuilt; their value is not in the figures,
  and the report says so.

## How it works

1. **Anchor.** The newest snapshot in the Drive folder "DeFiMon wallet history" gives exact balances today: every
   lending position (Aave v3/v4, Compound v3, Morpho, Lido Lend, Fluid), wallet tokens, and vault deposits (as
   shares). Positions the engine cannot replay yet are listed as *not rebuilt*.
2. **Transactions.** Every log with the wallet in an indexed topic (`eth_getLogs`, windows that shrink when a provider
   refuses the range), then each transaction's receipt. Top-level calls are not used: smart-wallet batches and bundlers
   hide what happened, the event logs do not.
3. **Spam.** Look-alike and unpriced unknown tokens (`server/spam-tokens.ts`) are dropped, with address-poisoning
   transactions.
4. **Interpretation.** Each transaction becomes changes per position and token: transfers, wrap/unwrap, Aave v3/v4
   supply/withdraw/borrow/repay/liquidation, Compound v3, Morpho/Lido Lend, Fluid vaults (from the Liquidity layer
   events), ERC‑7540 redemption requests (kept as a *redemption pending* position, valued as the savings token), bridge
   messages (LayerZero, CCTP, CCIP), reward claims and gas. ETH that a contract pays the wallet inside a transaction
   (no log) is found by reading the wallet's balance before and after the block.
5. **Backward replay.** Starting from the anchor, each transaction is undone newest first. Between transactions, debts
   and deposits grow at the rate seen **at the start** of the interval (Aave `ReserveDataUpdated`, Aave v4 hub
   `UpdateAsset`, Morpho `AccrueInterest`, Fluid Liquidity `LogOperate`; Compound rates are read on chain once a week).
6. **Prices.** DefiLlama hourly prices (4‑hour and daily where hourly are missing; the gaps are listed). Savings
   tokens (sUSDai, wstETH, …) are valued by their **on-chain exchange rate** × the underlying's price, because
   DefiLlama's price lags the rate; the rate's growth counts as yield, the rest as market. BTC and ETH variants use one
   BTC or ETH series, so a cbBTC→WBTC swap is not a fake gain.
7. **Swaps that settle later** (an order filled in a later transaction) are held as *Other* until they settle; what
   is left then is swap gain or loss.
8. **Bridges** between rebuilt networks are paired (LayerZero guid, else same token and amount within hours) and
   count as internal moves; the pair's difference is the bridge cost. Money in transit at a month start is added to
   the sending network.
9. **Checks.** The native balance is read on chain at each month start; any difference shows as unexplained.

## Alchemy

Base makes about five blocks a second, and its public nodes read only 2,000 blocks per request, so three months
cannot be scanned for free. With the owner's Alchemy key (one key serves every network; the engine builds
`arb-mainnet`, `base-mainnet`, `bnb-mainnet`, … from the Base URL), the wallet's transactions on Base and Arbitrum are
listed with `alchemy_getAssetTransfers` (every token, NFT and native transfer to or from the wallet, both directions),
and Alchemy serves their receipts and archive reads. Ethereum keeps its public log scan (fast, and it also finds wallet
events without a token transfer) and uses Alchemy for archive reads.

## Fluid smart vaults

Smart (DEX) vault positions hold pool shares whose token value moves with pool trades. At every month start the engine
reads the position on chain (vault resolver `positionByNftId`, DEX resolver tokens per share) and replaces the
replayed amounts with it; the difference is what the position earned in that month and shows under Rewards.

## Scanning only new blocks

Each run keeps what it has scanned, per wallet and network, as `<wallet>-scan-<network>.json` in the Drive folder
"DeFiMon wallet history months" (and in `--cache` when given): the wallet's logs from the start block up to the
network's **finalized** block. The next run reuses those logs and scans only the blocks after it, so a daily run takes
minutes instead of the first run's hour on Arbitrum (the free Arbitrum node reads 30,000 blocks per request). A scan is
saved only when it finished without an error, and only up to a finalized block (where the network has no `finalized`
tag, blocks older than an hour), so a saved range can never change later. When the three-month window moves forward,
older logs are dropped; if the saved scan does not reach back to the new start, or belongs to another wallet, the
network is scanned again in full. Receipts are kept per transaction in the workflow cache (`.tx-cache`).

## The report

Each wallet gets two files in the Drive folder **"DeFiMon wallet history months"**:

- `<wallet>-months.json`: months (start/end Net value, money in/out, market, income split, unexplained, APR,
  expected vs earned), Net value by network, holdings per position and token at each month start, rates by position
  each month, transaction counts, bridge pairs and coverage notes.
- `<wallet>-ledger.json`: one row per transaction (time, network, hash, category, USD value, changes, notes).

Per month: `end = start + money in/out + market + income + unexplained`. APR = income × 365 / days /
(start + money in/out ÷ 2). **Expected** is the forecast made on the 1st (balances × that day's rates, savings tokens
at their 30‑day trailing growth, rewards excluded); compare it with **earned from rates** (interest earned + interest
paid + savings yield).

## Running it

- Daily at 01:17 UTC by the workflow [Rebuild wallet history from transactions](../.github/workflows/wallet-history-rebuild.yml)
  (also by hand, optionally for one wallet). It needs the `GDRIVE_*` secrets.
- Locally: `npm run rebuild:wallet-history -- --wallet 0x… [--anchor portfolio.json] [--networks ethereum,plasma]
  [--from 2026-09-01] [--out dir] [--cache dir] [--publish]`. `--anchor` takes a saved snapshot or a
  `/api/portfolio/<wallet>?chain=all` response; `--cache` keeps logs and receipts between runs.
- RPCs (override with `<CHAIN>_LOGS_RPC_URL`, `<CHAIN>_ARCHIVE_RPC_URL`, `<CHAIN>_LOGS_MAX_RANGE`): logs from
  rpc.mevblocker.io (Ethereum, 10k blocks), rpc.plasma.to, arb1.arbitrum.io; archive reads from eth.drpc.org and
  arbitrum-one.public.blastapi.io.

## Known limits

- wstETH is valued with Lido's `stEthPerToken` on Ethereum on every network.
- Merkl reward APR per position comes from the campaigns saved with the latest snapshot, so it is shown for the latest
  month only (earlier months show “—”; rewards claimed then still count under Rewards).
- Positions in protocols the engine does not replay (Spark, Euler, Pendle, Uniswap liquidity) are listed as not
  rebuilt.
