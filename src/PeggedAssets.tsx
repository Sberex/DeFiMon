import { useEffect, useState } from 'react';
import { apiUrl } from './api';
import { savingsRateLink, type SavingsCatalogRate } from './savings-catalog';
import { LIDO_SOURCE_LINK, networkLabel, peggedCatalogAssets, peggedKinds, type PeggedCatalogAsset } from './pegged-catalog';
const rated = (asset: PeggedCatalogAsset) => asset.lido || asset.sources.length > 0;
export function PeggedAssets() {
  const [rates, setRates] = useState<Record<string, SavingsCatalogRate>>({}), [failures, setFailures] = useState<Record<string, string>>({}), [loading, setLoading] = useState(false), [revision, setRevision] = useState(0), [filter, setFilter] = useState('');
  const [sort, setSort] = useState<{ key: 'name' | 'apr'; direction: 'ascending' | 'descending' }>({ key: 'name', direction: 'ascending' });
  const toggleSort = (key: typeof sort.key) => setSort(old => ({ key, direction: old.key === key ? old.direction === 'ascending' ? 'descending' : 'ascending' : key === 'name' ? 'ascending' : 'descending' }));
  useEffect(() => {
    const request = new AbortController(); let index = 0;
    const assets = peggedCatalogAssets.filter(rated);
    setRates({}); setFailures({}); setLoading(true);
    const run = async () => {
      while (index < assets.length && !request.signal.aborted) {
        const asset = assets[index++];
        try {
          const response = await fetch(apiUrl(`/api/pegged-assets/${encodeURIComponent(asset.id)}`), { cache: 'no-store', signal: AbortSignal.any([request.signal, AbortSignal.timeout(60000)]) });
          if (!response.ok) throw Error(response.status === 429 ? 'Rate calculations are busy. Refresh APRs to retry.' : 'The current and historical rate could not be verified.');
          const result = await response.json() as SavingsCatalogRate;
          if (result.group !== asset.id || !Number.isFinite(Date.parse(result.checkedAt)) || result.quote !== null && (!result.quote || result.quote.apr !== null && (typeof result.quote.apr !== 'number' || !Number.isFinite(result.quote.apr)) || !result.quote.source || typeof result.quote.note !== 'string')) throw Error('Rate response could not be verified.');
          if (!request.signal.aborted) setRates(old => ({ ...old, [asset.id]: result }));
        } catch (error) { if (!request.signal.aborted) setFailures(old => ({ ...old, [asset.id]: error instanceof Error ? error.message : 'Rate unavailable.' })); }
      }
    };
    void Promise.all(Array.from({ length: 3 }, run)).finally(() => { if (!request.signal.aborted) setLoading(false); });
    return () => request.abort();
  }, [revision]);
  const query = filter.trim().toLowerCase();
  const order = (a: PeggedCatalogAsset, b: PeggedCatalogAsset) => {
    const nameOrder = a.name.localeCompare(b.name) || a.id.localeCompare(b.id), direction = sort.direction === 'ascending' ? 1 : -1;
    if (sort.key === 'name') return direction * nameOrder;
    const av = rates[a.id]?.quote?.apr ?? null, bv = rates[b.id]?.quote?.apr ?? null;
    // Unknown values stay below verified values in either direction.
    if (av === null || bv === null) return av === bv ? nameOrder : av === null ? 1 : -1;
    return av !== bv ? direction * (av - bv) : nameOrder;
  };
  const checkable = peggedCatalogAssets.filter(rated).length, calculated = Object.values(rates).filter(r => r.quote?.apr != null).length;
  const header = ([['name', 'Name'], ['apr', 'Intrinsic APR']] as const).map(([key, label]) => <th key={key} aria-sort={sort.key === key ? sort.direction : 'none'}><button type="button" className="savings-sort" onClick={() => toggleSort(key)}>{label}<span aria-hidden="true"> {sort.key === key ? sort.direction === 'ascending' ? '↑' : '↓' : '↕'}</span></button></th>);
  return <section className="savings-stablecoins pegged-assets" aria-label="Pegged assets">
    <div className="section-label"><h2>Pegged assets</h2><span>{peggedCatalogAssets.length} configured assets</span></div>
    <p>All Savings ETH assets, then all Savings BTC assets in the config, one row per configured identity across its networks. APR uses the same verified intrinsic-rate sources as wallet and lending positions: (current rate − rate 30 days ago) × 365 ÷ (30 × rate 30 days ago). wstETH uses Lido’s published staking APR. Assets without a verified source remain Unavailable.</p>
    <div className="savings-catalog-toolbar"><label>Filter assets<input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Asset name…" /></label><button type="button" disabled={loading} onClick={() => setRevision(n => n + 1)}>{loading ? 'Calculating APRs…' : 'Refresh APRs'}</button></div>
    <p role="status">{calculated} APRs available · {Object.keys(rates).length + Object.keys(failures).length} of {checkable} configured sources checked{loading ? ' · Calculations in progress' : ''}.</p>
    {peggedKinds.map(kind => {
      const assets = peggedCatalogAssets.filter(a => a.peg === kind && a.id.toLowerCase().includes(query)).sort(order);
      return <section key={kind} className="pegged-group" aria-label={kind}><h3>{kind} <small>{peggedCatalogAssets.filter(a => a.peg === kind).length} assets</small></h3>
        {assets.length ? <div className="table-wrap"><table><thead><tr>{header[0]}<th>Networks</th>{header[1]}<th>Price oracle / source</th></tr></thead><tbody>{assets.map(asset => {
          const rate = rates[asset.id], quote = rate?.quote, pending = loading && rated(asset) && !rate && !failures[asset.id];
          const link = savingsRateLink(asset, quote?.apr != null ? quote : null) ?? (asset.lido ? LIDO_SOURCE_LINK : null);
          const unavailable = failures[asset.id] ?? quote?.note ?? rate?.reason ?? 'No verified intrinsic-rate source configured.';
          const window = quote?.source.windowDays;
          return <tr key={asset.id} data-asset-id={asset.id}><td><strong>{asset.name}</strong>{asset.id !== asset.name && <small>{asset.id}</small>}</td><td className="pegged-networks">{asset.networks.map(networkLabel).join(', ')}<small>{asset.networks.length} network{asset.networks.length === 1 ? '' : 's'}</small></td><td><strong>{pending ? 'Calculating…' : quote?.apr != null ? `≈ ${(quote.apr * 100).toFixed(2)}%` : 'Unavailable'}</strong>{quote?.apr != null && window != null && window !== 30 && <small>{window}-day average</small>}{quote && <details><summary>Rate details</summary><p>{quote.note}</p>{quote.source.startTimestamp != null && quote.source.endTimestamp != null && <p>Observations: {new Date(quote.source.startTimestamp * 1000).toISOString()} → {new Date(quote.source.endTimestamp * 1000).toISOString()}</p>}</details>}{!pending && quote?.apr == null && <small>{unavailable}</small>}</td><td>{link ? <a href={link.url} target="_blank" rel="noreferrer">{link.label} ↗</a> : <span className="muted">No configured source</span>}{rate && <small>Checked {new Date(rate.checkedAt).toLocaleString('en-GB', { timeZone: 'Europe/Kyiv' })} Kyiv</small>}</td></tr>;
        })}</tbody></table></div> : <p>No matching {kind} assets.</p>}
      </section>;
    })}
  </section>;
}
