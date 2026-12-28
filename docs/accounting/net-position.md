# Net position, Stablecoin leverage and Net LBS

The formulas of the Net position page.

## Net position

**Wallet overview → Net position**, below Alerts, calculates USD exposure as supplied Stablecoin + supplied Savings stablecoin − supplied Other − borrowed Stablecoin − borrowed Savings stablecoin + borrowed Other + wallet Stablecoin + wallet Savings stablecoin − wallet Other. Exact chain/contract matches in `config/token-matches.json` determine classification; unlisted contracts are Other. Wallet balances are included according to their classification. Bad debt follows the overview exclusion. The page shows nine signed calculation terms and every active asset's classification, supplied/borrowed values and contribution. Unreadable protocol balances or prices produce an explicitly partial known subtotal; unreadable wallet balances and prices also make the result partial.

Net position classifies Pendle PT/YT using the verified catalog `underlyingAsset` chain/contract and its token-config category, independently of the accounting currency or displayed ticker. Unresolved PT/YT classifications stay visible as Unavailable and are excluded from the known subtotal until resolved. Its adjacent **Stablecoin leverage** summary is a USD amount: supplied Stablecoin + supplied Savings stablecoin − borrowed Stablecoin − borrowed Savings stablecoin + wallet Stablecoin + wallet Savings stablecoin; Other assets are excluded. Both formulas appear above the summary cards.

## Net LBS position and LBS APR

**Net LBS position** follows Stablecoin leverage in the Net position summary. It sums supplied stablecoin/savings-stablecoin USD values minus borrowed stablecoin/savings-stablecoin USD values within each position whose pledged collateral consists entirely of those categories, including verified Pendle base classifications. Any Other collateral excludes the entire position. Noncollateral assets do not determine eligibility; their stablecoin supplies/debts still enter the formula in qualifying positions. Wallet-only holdings and positions without pledged collateral are excluded. Unknown eligible values or collateral classifications produce a partial known subtotal.

**Monthly LBS NPL** sums `positionMonthlyInterest` for the same LBS-eligible positions, using the exact Wallet overview earnings/cost calculation including verified intrinsic yield and matched Merkl rates. It includes each qualifying position once, excludes wallet income and nonqualifying positions, and shows a known subtotal if inputs are incomplete. **LBS APR** is Monthly LBS NPL × 12 ÷ Net LBS position, displayed as a percentage. Missing eligible borrowing costs or denominator values and zero denominators leave APR unavailable; negative returns remain negative. Partial discovery is labelled as a known subtotal.
