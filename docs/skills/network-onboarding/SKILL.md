---
name: network-onboarding
description: Add an EVM network to DeFiMon end to end (reader, coins, History, plugins, docs, live check). Use when the owner sends a DefiLlama chain link or asks for support of a chain.
---

# Add a network

The owner usually sends a DefiLlama chain page and "add relevant new tokens". HyperEVM, Robinhood Chain, Polygon and Optimism were
added this way. Use [polygon-support.md](../../networks/polygon-support.md) and [optimism-support.md](../../networks/optimism-support.md) as models. Their
pull requests, [132](https://github.com/Sberex/DeFiMon/pull/132) and [148](https://github.com/Sberex/DeFiMon/pull/148), show nearly every file to touch (about 60).

## 1. Find out what is there

1. Chain id, native coin and its wrapped form, explorer, block time.
2. Which supported protocols are deployed there, how much money each holds, and which are not. Take the addresses from official
   address books and verify each on chain. Never reuse an Ethereum address.
3. The largest protocols DeFiMon does not support: name them for the owner, don't build them in the same pull request.

## 2. Test the nodes first

| Need | Test |
| --- | --- |
| Current reads | `eth_chainId` and a multicall |
| Past blocks | Read a balance that is known to have changed at a block 30 days ago. Some nodes silently answer with today's state |
| Logs | The largest `eth_getLogs` range that is accepted: free nodes differ from 100 to 50,000 blocks |
| Old software | Whether blocks before the chain's own upgrades can be read (Optimism Bedrock, Arbitrum Nitro) |

Write the findings with the date into `docs/networks/<network>-support.md`. `<CHAIN>_RPC_URL`, `_LOGS_RPC_URL` and `_ARCHIVE_RPC_URL` override the defaults.

## 3. Wire it in

- **Core:** `src/types.ts`, `src/networks.ts`, `server/networks.ts` (refuse a wrong chain id), `server/nodes.ts` (free nodes, only such that refuse an old block they don't have), `server/rpc.ts`, `server/app.ts` (health), `src/NetworksBreakdown.tsx`, `src/main.tsx`.
- **Settings:** `.env.example`, `render.yaml`, the workflows `market-liquidity-monitor.yml`, `uniswap-v2-pools.yml`, `pool-catalog.yml` and `wallet-history-rebuild.yml`, `config/bridge-networks.json`, and `check:<network>` in `package.json`.
- **Protocols:** `server/deployments/*`, `server/uniswap/deployments.ts`, `server/morpho-factories.ts`, `server/aave-discovery-modes.ts`, `src/morpho-vault-actions.ts`, `server/protocol-descriptions.ts`, and the addresses in `config/protocols/*.json`.
- **Saved lists:** `npm run refresh:morpho-vaults`, `refresh:uniswap-v2-pools` and `refresh:pool-catalog` for the new network.
- **Prices, search and exits:** `server/token-discovery.ts`, `server/market-discovery.ts`, `server/exits.ts`, `server/lido-rates.ts`, `src/MarketDiscovery.tsx`, `src/merkl-rates.ts`, `src/pegged-catalog.ts`, `src/pendle-safety.ts`.
- **History:** `server/tx-history/chains.ts`, `alchemy.ts` and `prices.ts`. Leave the network out of the replay, and say so, when past prices or logs can't be trusted.
- **Plugins:** the network lists in `claude-plugin/skills/defimon/SKILL.md` (a test fails until they match). This changes the Claude plugin: read [plugin-release](../plugin-release/SKILL.md) before you merge.
- **Scripts:** `check-wallet.ts`, `check-uniswap.ts`, `check-savings-apr.ts`, `refresh-uniswap-v2-pools.ts`, `refresh-pool-catalog.ts`, `savings-borrower-hints.ts` and `discover-chainlink-prices.py` in `scripts/`.
- **Tests:** a test of its own (`tests/optimism.test.ts` is the model). `tests/combined-portfolio.test.ts`, `tests/api.test.ts` and `e2e/dashboard.spec.ts` list every network.
- **Docs:** `docs/networks/<network>-support.md`, `docs/networks/README.md`, `docs/README.md`, the network list of the main README, `docs/lending/protocol-coverage.md`, the network list of `docs/website/institutional-ui-specification.md`.

New lists appear all the time, so don't trust this one alone. `git grep -l optimism -- ':!analysis'` names every file that knows the newest network.

## 4. Coins

Follow [token-registry](../token-registry/SKILL.md). Give every coin of the network's real lending markets and pools a group, or a
written reason for leaving it out (`analysis/<network>-review-<date>.json`). Watch for:

- one token that stands for several units (Robinhood's stock tokens stand for 1 to 8 shares, while price services quote one share);
- a native coin that also shows up as an ERC-20 token (Arc's USDC with other decimals, Polygon's POL at `0x…1010`): count it once;
- the same address holding a different coin than on Ethereum.

## 5. Check and finish

1. `npm run check:<network> -- 0xWallet` for at least two real wallets with different protocols. Compare with each protocol's own page.
2. If History replays the network, start the test on the 1st of a month: a start in mid-month gives false "Not classified" amounts.
3. Measure the time of a full wallet check before and after. One slow node must not hold back the others.
4. After the deploy, check the same wallets live ([live-checks](../live-checks/SKILL.md)) and write block and date into the document.
5. Tell the owner which protocols and how many coins are read, what is missing, and which choices were yours.
