import { merklBalanceTotals } from './merkl-totals';
import type { Portfolio, ChainName, MerklRewards } from './types';
import { networkNames, portfolioNetwork } from './networks';
import { uniswapTotals } from './uniswap';

/** Use the same checked balances as the Wallet Overview Net value summary. */
export function networkNetValues(portfolio: Portfolio, rewards?: MerklRewards | null) {
  const values = new Map<ChainName, number>();
  const add = (chain: ChainName, value: number) => values.set(chain, (values.get(chain) ?? 0) + value);
  const fallback = networkNames[portfolioNetwork(portfolio.chain)];
  for (const protocol of portfolio.protocols) {
    if (protocol.status !== 'ok' && protocol.status !== 'partial') continue;
    for (const position of protocol.positions) {
      if (position.suppliedUsd !== null && position.debtUsd !== null) add(protocol.chain ?? fallback, position.suppliedUsd - position.debtUsd);
    }
  }
  // Wallet pricedValueUsd already excludes protocol receipt tokens and includes Pendle once.
  for (const wallet of portfolio.wallets ?? []) add(wallet.chain, wallet.pricedValueUsd ?? 0);
  for (const result of portfolio.uniswap ?? []) add(result.chain, uniswapTotals([result]).valueUsd);
  for (const reward of merklBalanceTotals(rewards, portfolio.address).networks) add(reward.chain, reward.unclaimedUsd + reward.pendingUsd);
  return [...values].map(([chain, netValueUsd]) => ({ chain, netValueUsd }))
    .filter(row => row.netValueUsd !== 0)
    .sort((a, b) => b.netValueUsd - a.netValueUsd || a.chain.localeCompare(b.chain));
}

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
export function NetworksBreakdown({ portfolio, rewards, partial = false }: { portfolio: Portfolio; rewards?: MerklRewards | null; partial?: boolean }) {
  const rows = networkNetValues(portfolio, rewards);
  const max = Math.max(1, ...rows.map(r => Math.abs(r.netValueUsd)));
  return <section className="networks-breakdown analytics-card" aria-labelledby="networks-breakdown-title">
    <div className="section-label"><h2 id="networks-breakdown-title">Networks breakdown</h2><span>{partial ? 'Known net exposure · partial' : 'Net value · checked assets'}</span></div>
    {rows.length ? <ul className="networks-breakdown-values">{rows.map(row => <li key={row.chain}><div><span>{row.chain}</span><strong>{usd.format(row.netValueUsd)}</strong></div><div className="network-signed-track" aria-hidden="true"><span className={row.netValueUsd < 0 ? 'network-negative' : 'network-positive'} style={{width:`${Math.abs(row.netValueUsd) / max * 50}%`,background: row.netValueUsd < 0 ? 'var(--dm-negative)' : ({Ethereum:'#587ce4',Plasma:'#2196a8',Arbitrum:'#58a7db',Base:'#2457d6','Binance Smart Chain':'#b88b29',Arc:'#68768a',Monad:'#9064d4',Avalanche:'#d76370',HyperEVM:'#3f8f7c'}[row.chain])}} /></div></li>)}</ul> : <p className="muted">No non-zero network Net values available.</p>}
    <small>Signed USD values; bars show magnitude, not allocation percentages. Zero or unknown network checks remain in Data details.</small>
  </section>;
}
