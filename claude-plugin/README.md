# DeFiMon plugin for Claude

Multi-chain DeFi portfolio analytics, liquidation risks, rewards and yield intelligence, from Sberex DeFiMon.

The plugin connects Claude to the DeFiMon server (no sign-in needed) and adds a DeFiMon skill that tells Claude how to read the results: risk labels, partial totals with their reasons, rewards counted once and dated history.

## What you can ask

- "Show the net value and lending risks of my wallet 0x…"
- "Check pending and unclaimed Merkl rewards for 0x…"
- "What is the Pharos grade of USDC on Ethereum?"
- "Show five saved positions above 14% APR with their dates and health factors."

## Tools

| Tool | Result |
| --- | --- |
| get_portfolio | Net value across nine networks, supplied and borrowed USD, estimated monthly net interest and up to 30 lending positions ordered by lowest health factor |
| get_rewards | Merkl pending and unclaimed USD by network |
| get_safety_score | Pharos grade for a configured stablecoin by network and contract |
| get_best_positions | Saved lending positions ranked by observed APR, with dates |

Supported networks: Ethereum, Arbitrum, Base, BNB Chain, Avalanche, Plasma, Arc, Monad and HyperEVM.

## Where to find it

Find DeFiMon in the Claude plugin directory and add it. It works in Claude Code, Cowork and the Claude apps.

## Privacy and safety

- Read-only. The plugin cannot sign transactions, move funds or claim rewards.
- Only public wallet addresses are needed. Never share a seed phrase or private key.
- Portfolio and rewards checks save the wallet address and latest check time in DeFiMon's wallet history.
- Estimates can change. This monitor does not prevent liquidation.

Support, privacy policy and terms are on the DeFiMon plugin page by Sberex, linked from this listing.
