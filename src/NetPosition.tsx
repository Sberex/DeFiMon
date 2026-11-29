import { useMemo } from 'react';
import { netPositionSummary } from './net-position';
import { networkExplorers } from './networks';
import type { Portfolio } from './types';
const money = (n: number) => new Intl.NumberFormat('en-US', {style:'currency',currency:'USD',maximumFractionDigits:2}).format(n);
export function NetPosition({portfolio, loading}: {portfolio: Portfolio | null; loading: boolean}) {
  const summary = useMemo(() => portfolio ? netPositionSummary(portfolio) : null, [portfolio]);
  return <section className="net-position" aria-label="Net Position"><div className="section-label"><h2>Net Position</h2></div>
    <p>Net stablecoin position = Supplied stablecoins + Supplied savings stablecoins − Supplied other assets − Borrowed stablecoins − Borrowed savings stablecoins + Borrowed other assets.</p>
    <p>Classification uses the exact network and contract in the token config. Unlisted assets are treated as Other. Wallet balances are displayed separately and do not enter the formula. Bad Debt positions are excluded, as in Wallet Overview.</p>
    {loading ? <p role="status">Checking positions…</p> : !summary ? <p>Check a wallet address to calculate its net stablecoin position.</p> : <>
      <div className="net-position-total"><span>{summary.incomplete ? 'Net stablecoin position · known subtotal' : 'Net stablecoin position'}</span><strong>{money(summary.netUsd)}</strong></div>
      {summary.incomplete && <p className="notice">Partial calculation: some protocol checks or asset USD prices are unavailable. Unknown values are excluded from the known subtotal; they are not assumed to be zero.</p>}
      <div className="table-wrap"><table><caption>Calculation in USD</caption><thead><tr><th>Classification</th><th>Supplied</th><th>Borrowed</th><th>Contribution</th></tr></thead><tbody>{summary.buckets.map(b => <tr key={b.category}><th>{b.category}</th><td>{b.category === 'Other' ? '−' : '+'}{money(b.suppliedUsd)}</td><td>{b.category === 'Other' ? '+' : '−'}{money(b.borrowedUsd)}</td><td>{money((b.category === 'Other' ? -1 : 1)*(b.suppliedUsd-b.borrowedUsd))}</td></tr>)}</tbody></table></div>
      <div className="table-wrap"><table><caption>All assets and classifications</caption><thead><tr><th>Asset</th><th>Network</th><th>Classification</th><th>Wallet balance (USD)</th><th>Supplied (USD)</th><th>Borrowed (USD)</th><th>Net contribution</th></tr></thead><tbody>{summary.rows.map(row => <tr key={row.key}><td><strong>{row.symbol}</strong>{row.address === 'native' ? <small>Native asset</small> : <small><a href={`${networkExplorers[row.chain]}/address/${row.address}`} target="_blank" rel="noreferrer">{row.address} ↗</a></small>}{row.locations.length > 0 && <details><summary>Positions</summary>{[...new Set(row.locations)].map(location => <p key={location}>{location}</p>)}</details>}</td><td>{row.chain}</td><td>{row.category}<small>{row.group ? `Config: ${row.group}` : 'Not listed in config'}</small></td><td>{money(row.walletUsd)}{row.unpricedWallet > 0 && <small>+ Unavailable</small>}</td><td>{money(row.suppliedUsd)}{row.unpricedSupplied > 0 && <small>+ Unavailable</small>}</td><td>{money(row.borrowedUsd)}{row.unpricedBorrowed > 0 && <small>+ Unavailable</small>}</td><td>{money(row.contributionUsd)}{row.unpricedSupplied + row.unpricedBorrowed > 0 && <small>Known subtotal only</small>}</td></tr>)}</tbody></table></div>
      {!summary.rows.length && <p>No checked assets found.</p>}
    </>}
  </section>;
}
