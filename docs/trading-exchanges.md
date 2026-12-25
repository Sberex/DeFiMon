# Lighter, Aster and Arcus in DeFiMon

Exchanges where a wallet trades with margin, beside [Hyperliquid](hyperliquid.md). Wallet overview shows a card for each one where the wallet has something: open positions, coins, pools, vaults and staking.
Net value, Networks breakdown, Net position, Risk assessment and Simple view count the same figures. The reasons and the measurements are in the [specification](derivatives-specification.md).

## What is asked, and what an exchange sees

DeFiMon asks the public service of each exchange, without a signature, for the wallet's address. **So each exchange sees every address that is checked.** The owner allowed this on 24 December 2026, with an off switch for each one:
`exchanges.ask` in [`config/config.json`](../config/config.json). An exchange that is switched off is never asked.

Lists that are the same for every wallet (markets, limits, funding, pools) are kept for 5 minutes. A wallet without an account costs one question for each exchange, and the exchanges are asked at the same time as the networks.
An exchange that fails, or needs longer than both `exchanges.giveUpSeconds` and the reading of the networks, is named on the page, its money is left out and the totals are marked partial.

| Exchange | Questions about a wallet | Lists |
| --- | --- | --- |
| Lighter, `mainnet.zklighter.elliot.ai` | `account?by=l1_address`, and `pnl` for each account in use | `orderBookDetails`, `assetDetails`, `funding-rates`, `systemConfig`, `publicPoolsMetadata`, the staking pool's account |
| Lighter on Robinhood Chain, `api.rh.lighter.xyz` | the same | the same |
| Aster, `tapi.asterdex.com` | `aster_getBalance` | `exchangeInfo`, `premiumIndex`, `fundingInfo`, `assetIndex`, the limits of each market, spot prices |
| Arcus, `api.arcus.xyz` | `account` for account 0, for 1 to 4 when 0 is in use, `portfolio` | `markets`, `spotAssets`; pTokens on chain through Robinhood Chain's node |

Lighter answers about 60 questions a minute from one address on the internet. "Too many requests" is tried again after 1 and 3 seconds.

## How the value is counted

Net value = coins less loans + unrealized P&L at the exchange's mark price + funding that is not booked yet + pools, vaults and stakes. The size of a position is never net value. An account that owes more than it holds counts as zero.
USDC, USDT, USDG and USD1 count at their market price (Chainlink, then DefiLlama), never at an assumed $1.

| Exchange | What needs care |
| --- | --- |
| **Lighter** | Its `total_asset_value` leaves out pool shares, staked LIT and coins that back no positions. `locked_balance` is already inside the other two balances. `index_price` already holds the coin's `multiplier`. Pools that the wallet runs are left out, because their money belongs to everyone who paid in |
| Lighter's pools | Share × (`total_asset_value` + `total_spot_value`), less the manager's part of the profit. The first figure alone leaves out the pool's coins and was 4.5% too low for LLP |
| Staked LIT | The wallet's part of the LIT in the staking pool × price. What is above the LIT put in are rewards |
| **Aster** | It gives no total, entry price, funding paid or 30-day record. The entry price follows from size, mark price and unrealized P&L. A negative balance is a loan. AFEE and BONUSUSD are vouchers and not counted |
| **Arcus** | Its `equity` leaves out funding since the last change of each position (`sinceChange`, plus when received). DeFiMon adds it and says so |
| Arcus pTokens | The wallet's part of the account that trades for the token, now. The contract's own `convertToAssets` stands still between deposits: up to 12% away |

Every account of Lighter and Arcus is compared with the exchange's own total. More than 2% and $25 apart marks the card "Partially checked" and shows both figures. On 25 December 2026 ten of eleven public accounts were equal to the cent, and one of $3.8M was $1.75 apart.

## Forced close

The distance and its bands are worked out as for [any exchange](derivatives-specification.md#1-how-far-to-a-forced-close). Lighter names the price of a forced close; the formula gave the same price for all 45 positions with such a price in six test wallets.
Aster and Arcus name none, so the page works it out and says "Worked out by DeFiMon". Coins behind the positions count for the part the exchange accepts: 80% for ASTER on Aster, 85% for a share of a company on Arcus.

## What is not known

- **A private Aster account looks the same as no account.** Aster answers `accountPrivacy: enabled` for both, so the page says nothing about either. Whoever hides an account there does not see it here.
- Aster does not say which positions have their own margin. All its margin coins are taken to back all positions. If a position has less money of its own, its forced close is nearer than shown.
- Shares of Aster's vaults and of its pool ALP cannot be found by address. Staked ASTER is read, but no staker was found to test it with.
- Yes/no bets on Lighter are named as not counted.
- History has no past values of these exchanges yet. Their money stands in the last column only, as "no history yet".
- Trading results, funding, pool results and staking rewards are not in APR and Monthly NPL. That was the owner's decision.

Code: `server/exchanges/` reads, `src/exchanges.ts` holds the common form and the formulas, `src/Exchanges.tsx` is the card. Tests: `tests/exchange-readers.test.ts` with saved answers, `tests/exchanges.test.ts`, `e2e/exchanges.spec.ts`.
