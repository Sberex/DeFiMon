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
export function NetworksBreakdown({ portfolio, rewards }: { portfolio: Portfolio; rewards?: MerklRewards | null }) {
  const rows = networkNetValues(portfolio, rewards);
  return <section className="networks-breakdown" aria-labelledby="networks-breakdown-title">
    <div className="section-label"><h2 id="networks-breakdown-title">Networks breakdown</h2><span>Net value · checked assets</span></div>
    {rows.length ? <ul className="networks-breakdown-values">{rows.map(row => <li key={row.chain}><span>{row.chain}</span><strong>{usd.format(row.netValueUsd)}</strong></li>)}</ul> : <p className="muted">No non-zero network Net values available.</p>}
  </section>;
}
