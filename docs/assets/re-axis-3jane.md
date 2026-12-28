# Re Protocol, Axis and 3Jane

Wallet overview reads these Ethereum deployments at the portfolio block. Direct receipt tokens move into protocol totals once. The existing 30-day intrinsic sources apply to reUSD, sUSDx and USD3. Missing prices leave token quantities visible. History identifies the contracts as Overview support and retains their transfers without reconstructing historical vault P&L.

- **Re Protocol** checks the Insurance Capital Layer share token. Off-chain redemption requests are outside coverage.
- **Axis** separates sUSDx shares from pending and claimable USDx after burning. Axis Origin values ogUSDx and escrowed shares with the standard redemption preview after fees. Its withdrawal ledger is keyed by receiver and UTC date, so discovery covers the 30 days before and after the snapshot and the snapshot day. Older unclaimed requests may be absent.
- **3Jane** converts sUSD3 into USD3 and reads active, pending and claimable margin from every LCC factory vault. The exit bucket overlaps active margin. Funding commitments are contingent and excluded from wallet value. Additional staking yield, credit lines, rewards and capital call obligations are outside the estimate.

Contract addresses are in `server/deployments/stable-vaults.ts`. Run `npx vitest run tests/stable-vaults.test.ts` for coverage.
