# Curvance

**Curvance** (`server/adapters/curvance.ts`, address of its helper contract in `server/deployments/curvance.ts`, checked on 28 December 2026) has 31 markets of two coins on Monad, and each wallet has one account in each of them. Both coins are lent out, also those behind a loan. Three things are special:

- **One request adds the open interest first.** The helper contract answers with the figures of the last use of a market. So `exchangeRateUpdated()` of both coins is asked before `getDynamicMarketData()` and `getUserData(wallet)`, in the same `eth_call`, with 60 million gas, because the usual allowance of a node is too small for all markets.
- **The limit has a buffer.** An auction may close a loan when the health factor is 0.1% or 0.5% above the plain limit (`AUCTION_BUFFER()`), and Curvance's own health factor already counts that. DeFiMon's limits do too, and must give the lender's figure to within 0.1%. Else no liquidation price is shown.
- **A forced sale grows** (`closes: 'rising'` in `src/forced-sale.ts`): 40% of the loan right at the limit, all of it at a second limit 0.5% to 4% lower, and the penalty rises between them.

Every deposit is tested like one at Morpho (`server/covered-part.ts`), also a pledged one. Curvance has no list of its loans, so the coins in the vault of the other coin are the upper limit of what stands behind them. In a market that Curvance closed (`closed`), the sale of all of it at once decides: no new lender can pay the old ones out.
