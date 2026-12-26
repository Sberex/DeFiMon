import { ProtocolLogo } from './ProtocolLogo';
import { AssetName } from './SafetyScore';
import { cookbookMinimumAprPercent, cookbookSavingsBtcMinimumAprPercent, cookbookSavingsEthMinimumAprPercent } from './app-config';
import { networkExplorers as explorers } from './networks';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { apiUrl, COOKBOOK_GITHUB_URL, cookbookFromGitHub } from './api';
import { cookbookPositions, cookbookPositionGroups, cookbookSuppliedAssets, parseCookbook, type CookbookResponse } from './cookbook';

function ExternalLinkIcon() { return <svg className="arrow-icon" width="13" height="13" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M4 12 12 4M4 4h8v8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" /></svg>; }
type Entry = ReturnType<typeof cookbookPositions>[number];
function GroupAssets({ assets, empty }: { assets: ReturnType<typeof cookbookPositionGroups>[number]['supplies']; empty: string }) {
  return assets.length ? <>{assets.map((asset, index) => <Fragment key={asset.id}>{index > 0 && ' + '}<AssetName symbol={asset.symbol} address={asset.address} chain={asset.chain} /></Fragment>)}</> : <>{empty}</>;
}
export function Cookbook({ revision, renderPosition }: { revision: object | null; renderPosition: (entry: Entry, snapshot: object) => ReactNode }) {
  const [result, setResult] = useState<CookbookResponse | null>(null);
  const [loading, setLoading] = useState(true), [error, setError] = useState(''), [retry, setRetry] = useState(0);
  useEffect(() => {
    const request = new AbortController(); setLoading(true); setError('');
    void (async () => {
      try {
        // no-cache revalidates with the ETag: an unchanged file is not downloaded again.
        const response = await fetch(cookbookFromGitHub ? COOKBOOK_GITHUB_URL : apiUrl('/api/cookbook'), { cache: 'no-cache', signal: request.signal });
        if (!response.ok) throw new Error();
        const raw = await response.json();
        // The GitHub file is the Cookbook itself; it is updated by the server within about 10 minutes of a wallet check.
        const body: CookbookResponse = cookbookFromGitHub ? { data: raw, persistence: { mode: 'github', synced: true } } : raw;
        if (!body.persistence || !['github', 'local'].includes(body.persistence.mode) || typeof body.persistence.synced !== 'boolean') throw new Error();
        const next: CookbookResponse = { data: parseCookbook(body.data), persistence: body.persistence };
        if (!request.signal.aborted) setResult(next);
      } catch { if (!request.signal.aborted) setError('Cookbook snapshots could not be loaded. Reload snapshots to try again.'); }
      finally { if (!request.signal.aborted) setLoading(false); }
    })();
    return () => request.abort();
  }, [revision, retry]);
  // Derived lists are computed once per loaded file, not on every render (e.g. opening a group).
  const entries = useMemo(() => result ? cookbookPositions(result.data) : [], [result]);
  const suppliedAssets = useMemo(() => cookbookSuppliedAssets(entries), [entries]);
  const groups = useMemo(() => cookbookPositionGroups(entries), [entries]);
  // Full position cards are rendered only for expanded groups: drawing every card up front (hundreds of
  // tables inside closed drop-downs) is what made the Cookbook slow, while the download itself is small.
  const [openGroups, setOpenGroups] = useState<ReadonlySet<string>>(() => new Set());
  const toggleGroup = (id: string, open: boolean) => setOpenGroups(old => { if (old.has(id) === open) return old; const next = new Set(old); if (open) next.add(id); else next.delete(id); return next; });
  const addresses = new Set(entries.map(entry => entry.address.toLowerCase())).size;
  const totalNetValue = entries.reduce((total, entry) => total + entry.netValueUsd, 0);
  const highestApr = entries.reduce<number | null>((highest, entry) => highest === null ? entry.apr : Math.max(highest, entry.apr), null);
  const thresholdPercent = cookbookMinimumAprPercent.toString();
  const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(value);
  const intrinsicApr = (value: number | null) => value === null ? 'Unavailable' : value === 0 ? '0%' : `${(value * 100).toFixed(2)}%`;
  const tokenLink = (asset: { address: string; chain: keyof typeof explorers }) => /^0x[\da-f]{40}$/i.test(asset.address) ? <a href={`${explorers[asset.chain]}/token/${asset.address}`} target="_blank" rel="noreferrer" title={asset.address}>{asset.address.slice(0, 8)}…{asset.address.slice(-6)} <ExternalLinkIcon /></a> : asset.address;
  return <section className="cookbook" aria-label="Cookbook">
    <div className="section-label"><h2>Cookbook</h2><span>Position APR &gt; {thresholdPercent}% stablecoins · {cookbookSavingsEthMinimumAprPercent}% Savings ETH / ETH · {cookbookSavingsBtcMinimumAprPercent}% Savings BTC / BTC · Health factor &gt; 1</span></div>
    <section className="summary-grid cookbook-summary" aria-label="Cookbook summary">
      <div className="summary"><span>Number of positions</span><strong>{result ? entries.length.toLocaleString('en-US') : '—'}</strong><small>Saved position snapshots</small></div>
      <div className="summary"><span>Number of collateral assets</span><strong>{result ? suppliedAssets.length.toLocaleString('en-US') : '—'}</strong><small>Unique assets across configured networks</small></div>
      <div className="summary"><span>Number of addresses</span><strong>{result ? addresses.toLocaleString('en-US') : '—'}</strong><small>Unique wallets with saved positions</small></div>
      <div className="summary cookbook-total-value"><span>Total net value</span><strong>{result ? money(totalNetValue) : '—'}</strong><small>Sum of saved position net values</small></div>
      <div className="summary"><span>Highest APR</span><strong>{highestApr === null ? '—' : `${(highestApr * 100).toFixed(2)}%`}</strong><small>Among saved snapshots</small></div>
      <div className="summary"><span>Threshold minimum APR</span><strong>{thresholdPercent}%</strong><small>Stablecoin and savings stablecoin supply; Savings ETH supply with ETH borrow {cookbookSavingsEthMinimumAprPercent}%; Savings BTC supply with BTC borrow {cookbookSavingsBtcMinimumAprPercent}%</small></div>
    </section>
    {result && <section className="cookbook-assets" aria-label="Cookbook supplied assets">
      <h3>Supplied assets</h3>
      <p>Sorted by intrinsic APR from each asset’s latest saved snapshot, including Pendle PTs at their Implied APY as a simple yearly rate. Configured cross-network matches count once; expand additional networks to see their saved rates. Number of positions counts Cookbook positions supplying each asset across all matched networks. Assets without intrinsic yield show 0%.</p>
      {suppliedAssets.length ? <div className="table-wrap"><table><thead><tr><th>Asset</th><th>Network</th><th>Number of positions</th><th>Intrinsic APR ↓</th></tr></thead><tbody>{suppliedAssets.map(asset => <tr key={asset.id}>
        <td><strong><AssetName symbol={asset.symbol} address={asset.address} chain={asset.chain} /></strong><small>{tokenLink(asset)}</small>{asset.additionalNetworks.length > 0 && <details className="cookbook-asset-networks"><summary>Additional networks ({asset.additionalNetworks.length})</summary><ul>{asset.additionalNetworks.map(network => <li key={`${network.chain}:${network.address}`}><strong>{network.chain}</strong><span>{tokenLink(network)}</span><span title={`Snapshot: ${network.snapshotAt}`}>{intrinsicApr(network.intrinsicApr)}</span></li>)}</ul></details>}</td>
        <td>{asset.chain}</td><td>{asset.positionCount.toLocaleString('en-US')}</td><td title={`Snapshot: ${asset.snapshotAt}`}><strong>{intrinsicApr(asset.intrinsicApr)}</strong></td>
      </tr>)}</tbody></table></div> : <p>No supplied assets in the saved positions.</p>}
    </section>}
    <p className="recommendations-intro">Snapshots of lending positions from analysed wallets. APR is monthly NPL × 12 ÷ net value, including the verified intrinsic yield and matched rewards shown in the snapshot. A Merkl reward that has ended since is taken out. Only positions with a known Health factor strictly above 1 qualify. Rates, balances and risk can change after the snapshot.</p>
    <div className="cookbook-toolbar"><button type="button" className="secondary" disabled={loading} onClick={() => setRetry(n => n + 1)}>{loading ? 'Loading snapshots…' : 'Reload snapshots'}</button></div>
    {result?.persistence.message && <p className="notice cookbook-persistence" role="status">{result.persistence.message}</p>}
    {error && <p className="notice" role="alert">{error}</p>}
    {!loading && !error && !entries.length && <p className="recommendations-empty">No saved positions currently meet the Cookbook threshold. Analyse a wallet to capture positions above {thresholdPercent}% APR with Health factor above 1.</p>}
    <p className="cookbook-group-help">Grouped by supplied collateral / borrowed assets. Groups and positions are ordered by highest APR first.</p>
    <div className="cookbook-groups">{groups.map(group => <details className="cookbook-position-group" key={group.id} open={openGroups.has(group.id)} onToggle={event => toggleGroup(group.id, event.currentTarget.open)}>
      <summary><span className="cookbook-group-name"><GroupAssets assets={group.supplies} empty="No supplied assets" /> / <GroupAssets assets={group.borrows} empty="No borrowed assets" /></span><span className="cookbook-group-meta">{group.entries.length} position{group.entries.length === 1 ? '' : 's'} · Highest APR {(group.entries[0].apr * 100).toFixed(2)}%</span></summary>
      {openGroups.has(group.id) && <div className="protocol-list">{group.entries.map(entry => <article className={`protocol cookbook-entry ${entry.protocolId}`} key={`${entry.address}:${entry.chain}:${entry.protocolId}:${entry.position.id}`}>
      <div className="cookbook-source"><div><strong className="logo-line"><ProtocolLogo id={entry.protocolId} name={entry.protocolName} small /><span>{entry.protocolName} · {entry.chain}</span></strong><p>Source wallet: <a className="cookbook-wallet" href={`${explorers[entry.chain]}/address/${entry.address}`} target="_blank" rel="noreferrer"><code>{entry.address}</code> <ExternalLinkIcon /></a></p><p>Snapshot: <time dateTime={entry.snapshotAt} title={entry.snapshotAt}>{new Date(entry.snapshotAt).toLocaleString(undefined, { timeZone: 'UTC' })} GMT</time>{entry.blockNumber && ` · Block ${entry.blockNumber}`}</p></div><strong className="cookbook-apr">{(entry.apr * 100).toFixed(2)}% APR</strong></div>
      {entry.verification === 'unavailable' && <p className="notice">The latest check could not verify this position’s balances or APR. Showing its last verified snapshot above; it has not been confirmed as closed.</p>}
      {entry.ended && <p className="notice">{entry.ended.names.length === 1 ? `The Merkl reward “${entry.ended.names[0]}” ended` : `${entry.ended.names.length} Merkl rewards ended`} on {new Date(entry.ended.endedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })}, so the rates here leave {entry.ended.names.length === 1 ? 'it' : 'them'} out. At the snapshot the position earned {(entry.ended.savedApr * 100).toFixed(2)}% APR.</p>}
      {renderPosition(entry, result!.data)}
    </article>)}</div>}
    </details>)}</div>
  </section>;
}
