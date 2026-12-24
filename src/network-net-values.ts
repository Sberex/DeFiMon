import { merklBalanceTotals } from './merkl-totals';
import type { Portfolio, ChainName, MerklRewards } from './types';
import { networkNames, portfolioNetwork } from './networks';
import { hyperliquidTotals } from './hyperliquid';
import { ryskTotals } from './rysk';
import { poolTotals } from './pools';
import { allPools } from './uniswap';

/** Hyperliquid's exchange is not one of the networks, but money can be there. */
type Place = ChainName | 'Hyperliquid';
/** Use the same checked balances as the Wallet overview Net value summary. */
export function networkNetValues(portfolio: Portfolio, rewards?: MerklRewards | null) {
  const values = new Map<Place, number>();
  const add = (chain: Place, value: number) => values.set(chain, (values.get(chain) ?? 0) + value);
  const fallback = networkNames[portfolioNetwork(portfolio.chain)];
  for (const protocol of portfolio.protocols) {
    if (protocol.status !== 'ok' && protocol.status !== 'partial') continue;
    for (const position of protocol.positions) {
      if (position.suppliedUsd !== null && position.debtUsd !== null) add(protocol.chain ?? fallback, position.suppliedUsd - position.debtUsd);
    }
  }
  // Wallet pricedValueUsd already excludes protocol receipt tokens and includes Pendle once.
  for (const wallet of portfolio.wallets ?? []) add(wallet.chain, wallet.pricedValueUsd ?? 0);
  for (const result of allPools(portfolio)) add(result.chain, poolTotals([result]).valueUsd);
  for (const result of portfolio.rysk ?? []) add(result.chain, ryskTotals([result]).valueUsd);
  add('Hyperliquid', hyperliquidTotals(portfolio.hyperliquid).valueUsd);
  for (const reward of merklBalanceTotals(rewards, portfolio.address).networks) add(reward.chain, reward.unclaimedUsd + reward.pendingUsd);
  return [...values].map(([chain, netValueUsd]) => ({ chain, netValueUsd }))
    .filter(row => row.netValueUsd !== 0)
    .sort((a, b) => b.netValueUsd - a.netValueUsd || a.chain.localeCompare(b.chain));
}
