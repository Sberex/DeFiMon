import type { Portfolio, MerklRewards } from './types';
import { networkNetValues } from './network-net-values';
export { networkNetValues };

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
export function NetworksBreakdown({ portfolio, rewards, partial = false }: { portfolio: Portfolio; rewards?: MerklRewards | null; partial?: boolean }) {
  const rows = networkNetValues(portfolio, rewards);
  const max = Math.max(1, ...rows.map(r => Math.abs(r.netValueUsd)));
  return <section className="networks-breakdown analytics-card" aria-labelledby="networks-breakdown-title">
    <div className="section-label"><h2 id="networks-breakdown-title">Networks breakdown</h2><span>{partial ? 'Known net exposure · partial' : 'Net value · checked assets'}</span></div>
    {rows.length ? <ul className="networks-breakdown-values">{rows.map(row => <li key={row.chain}><div><span>{row.chain}</span><strong>{usd.format(row.netValueUsd)}</strong></div><div className="network-signed-track" aria-hidden="true"><span className={row.netValueUsd < 0 ? 'network-negative' : 'network-positive'} style={{width:`${Math.abs(row.netValueUsd) / max * 50}%`,background: row.netValueUsd < 0 ? 'var(--dm-negative)' : ({Ethereum:'#587ce4',Plasma:'#2196a8',Arbitrum:'#58a7db',Base:'#2457d6','Binance Smart Chain':'#b88b29',Arc:'#68768a',Monad:'#9064d4',Avalanche:'#d76370',HyperEVM:'#3f8f7c','Robinhood Chain':'#7f9a1f',Polygon:'#b0529f',Optimism:'#c9663d',Hyperliquid:'#2f6f60',Lighter:'#4b5563','Lighter on Robinhood Chain':'#8a9a5b',Aster:'#c08a4a',Arcus:'#5b7fa6',GMX:'#4d5fd0',Boros:'#3d8f8f',Veranta:'#a0657d',RISEx:'#6b7a3a',Nado:'#7a6bb0','Polymarket Perps':'#3f7fbf',Gains:'#4f9a6a',Ostium:'#c07a5a'}[row.chain])}} /></div></li>)}</ul> : <p className="muted">No non-zero network Net values available.</p>}
    <small>Signed USD values; bars show magnitude, not allocation percentages. Zero or unknown network checks remain in Data details.</small>
  </section>;
}
