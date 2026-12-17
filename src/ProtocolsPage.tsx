import { useEffect, useMemo, useState } from 'react';
import { apiUrl } from './api';
import { networkExplorers, networkNames } from './networks';
import type { NetworkId } from './types';
import { UNSUPPORTED_PROTOCOLS_FILE, parseUnsupportedProtocols, type UnsupportedProtocolEntry, type UnsupportedProtocolsFile } from './unsupported-protocols';
import './styles/history.css';
import './styles/protocols-page.css';

/**
 * Hidden page app.sberex.com/protocols (not in the navigation, not indexed): every protocol DeFiMon does not support,
 * found while rebuilding wallets from their transactions, one row per protocol across all wallets, for manual analysis.
 */
const money = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v);
const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '—';
const chain = (n: NetworkId) => networkNames[n] ?? n;
const explorer = (n: NetworkId) => networkExplorers[networkNames[n] as keyof typeof networkExplorers] ?? null;
const supportText: Record<NonNullable<UnsupportedProtocolEntry['supportedAs']>['status'], string> = {
  rebuilt: 'rebuilt in History', overview: 'shown in Wallet Overview', route: 'a swap or bridge route', infrastructure: 'wallet plumbing (not a protocol)',
};
type Filter = 'unsupported' | 'resolved' | 'all';

export function ProtocolsPage() {
  const [file, setFile] = useState<UnsupportedProtocolsFile | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('unsupported');
  const [query, setQuery] = useState('');
  useEffect(() => {
    document.title = 'Unsupported protocols · DeFiMon';
    const robots = document.createElement('meta'); robots.name = 'robots'; robots.content = 'noindex, nofollow'; document.head.appendChild(robots);
    const controller = new AbortController();
    fetch(apiUrl('/api/unsupported-protocols'), { signal: controller.signal, cache: 'no-store' })
      .then(async r => { const body = await r.json().catch(() => null); if (!r.ok) throw new Error(body?.error ?? 'The list could not be loaded.'); const parsed = parseUnsupportedProtocols(body); if (!parsed) throw new Error('The list has an unexpected format.'); setFile(parsed); })
      .catch(e => { if (!controller.signal.aborted) setError(e instanceof Error && e.message !== 'Failed to fetch' ? e.message : 'The list could not be loaded. Try again in a minute.'); });
    return () => { controller.abort(); robots.remove(); };
  }, []);
  const counts = useMemo(() => ({ unsupported: file?.protocols.filter(p => p.status === 'unsupported').length ?? 0, resolved: file?.protocols.filter(p => p.status === 'resolved').length ?? 0 }), [file]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (file?.protocols ?? []).filter(p => (filter === 'all' || p.status === filter) && (!q || p.protocol.toLowerCase().includes(q) || p.kind.toLowerCase().includes(q) || p.contracts.some(c => c.address.includes(q) || c.name?.toLowerCase().includes(q))));
  }, [file, filter, query]);
  const download = () => {
    if (!file) return;
    const url = URL.createObjectURL(new Blob([JSON.stringify(file, null, 1)], { type: 'application/json' }));
    const a = document.createElement('a'); a.href = url; a.download = UNSUPPORTED_PROTOCOLS_FILE; a.click(); URL.revokeObjectURL(url);
  };
  return <div className="protocols-page">
    <header className="protocols-header"><a className="brand" href={import.meta.env.BASE_URL}>DeFiMon</a><span className="protocols-tag">Internal · not linked</span></header>
    <main>
      <div className="protocols-heading">
        <div>
          <h1>Protocols DeFiMon does not support</h1>
          <p>Found while rebuilding wallets from their transactions. Each protocol is listed once, even when several wallets used it; money sent and received is valued at the time of each transaction.{file && <> {file.wallets.length} rebuilt wallet{file.wallets.length === 1 ? '' : 's'} · updated {day(file.generatedAt)}.</>}</p>
          <p className="protocols-source">Source file: <code>{UNSUPPORTED_PROTOCOLS_FILE}</code> in the Google Drive folder “DeFiMon wallet history months”, refreshed after each daily rebuild (01:17 GMT). Wallet addresses are shortened here; the Drive file has them in full.</p>
        </div>
        <button type="button" className="secondary" disabled={!file} onClick={download}>Download JSON</button>
      </div>
      {error && <p role="alert" className="notice">{error}</p>}
      {!file && !error && <p role="status">Loading the list…</p>}
      {file && <section className="history-log" aria-label="Protocols list">
        <div className="protocols-controls">
          <div className="history-ranges" role="group" aria-label="Show">
            {([['unsupported', `Not supported (${counts.unsupported})`], ['resolved', `Resolved (${counts.resolved})`], ['all', 'All']] as const).map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
          </div>
          <input type="search" aria-label="Search protocols" placeholder="Search name or contract" value={query} onChange={e => setQuery(e.target.value)} />
        </div>
        {!rows.length ? <p className="history-footnote">{filter === 'resolved' ? 'No protocol has been resolved yet.' : 'Nothing matches.'}</p>
          : <div className="table-scroll" role="region" aria-label="Protocols table" tabIndex={0}><table className="months-protocols protocols-table">
            <thead><tr><th scope="col">Protocol</th><th scope="col">Status</th><th scope="col">Networks</th><th scope="col" className="numeric">Wallets</th><th scope="col" className="numeric">Transactions</th><th scope="col" className="numeric">Sent to it</th><th scope="col" className="numeric">Received from it</th><th scope="col">Used</th><th scope="col">Contracts</th></tr></thead>
            <tbody>{rows.map(p => <ProtocolRow key={p.id} p={p} />)}</tbody>
          </table></div>}
        <p className="history-footnote">Positions in these protocols are not replayed in History: money sent to them counts as money out and money back as money in. When support is added (a reader and its name rule), the protocol moves to Resolved with the date it was first recognised.</p>
      </section>}
    </main>
  </div>;
}

function ProtocolRow({ p }: { p: UnsupportedProtocolEntry }) {
  const t = p.totals;
  return <tr className={p.status === 'resolved' ? 'protocols-resolved' : undefined}>
    <th scope="row">{p.protocol}<small className="months-sub">{p.kind} · first recorded {day(p.firstRecordedAt)}</small></th>
    <td>{p.status === 'resolved' && p.supportedAs
      ? <span className="protocols-status resolved">Resolved {day(p.resolvedAt)}<small className="months-sub">now {p.supportedAs.protocol}, {supportText[p.supportedAs.status]}</small></span>
      : <span className="protocols-status open">Not supported</span>}</td>
    <td>{p.networks.map(chain).join(', ')}</td>
    <td className="numeric"><details><summary>{t.wallets}</summary><ul className="protocols-wallets">{p.wallets.map(w => {
      const base = w.exampleNetwork ? explorer(w.exampleNetwork) : null;
      return <li key={w.address}><strong>{w.address}</strong> · {w.transactions} txs · sent {money(w.sentUsd)} · received {money(w.receivedUsd)} · {day(w.firstTime)} – {day(w.lastTime)}{base && w.exampleHash && <> · <a href={`${base}/tx/${w.exampleHash}`} target="_blank" rel="noreferrer">last tx ↗</a></>}</li>;
    })}</ul></details></td>
    <td className="numeric">{t.transactions.toLocaleString('en-US')}</td>
    <td className="numeric">{money(t.sentUsd)}</td>
    <td className="numeric">{money(t.receivedUsd)}{t.unpricedFlows > 0 && <small className="months-sub">+{t.unpricedFlows} unpriced</small>}</td>
    <td>{day(t.firstTime)} – {day(t.lastTime)}</td>
    <td>{p.contracts.map(c => { const base = explorer(c.network), text = `${c.name ?? `${c.address.slice(0, 6)}…${c.address.slice(-4)}`} (${chain(c.network)})`; return <div key={`${c.network}:${c.address}`}>{base ? <a href={`${base}/address/${c.address}`} target="_blank" rel="noreferrer">{text}</a> : text}<small className="months-sub months-hash">{c.address}</small></div>; })}</td>
  </tr>;
}
