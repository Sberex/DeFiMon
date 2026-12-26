import { merklBalanceTotals } from './merkl-totals';
import { lenderRewards } from './lender-rewards';
import { exchangeNames, exchangeTotals } from './exchanges';
import type { Portfolio, MerklRewards } from './types';
import { networkNames, portfolioNetwork, type PlaceName } from './networks';
import { hyperliquidTotals } from './hyperliquid';
import { ryskTotals } from './rysk';
import { poolTotals } from './pools';
import { allPools } from './uniswap';

/** Use the same checked balances as the Wallet overview Net value summary. */
export function networkNetValues(portfolio: Portfolio, rewards?: MerklRewards | null) {
  const values = new Map<PlaceName, number>();
  const add = (chain: PlaceName, value: number) => values.set(chain, (values.get(chain) ?? 0) + value);
  const fallback = networkNames[portfolioNetwork(portfolio.chain)];
  for (const protocol of portfolio.protocols) {
    if (protocol.status !== 'ok' && protocol.status !== 'partial') continue;
    for (const position of protocol.positions) {
      if (position.suppliedUsd !== null && position.debtUsd !== null) add(protocol.chain ?? fallback, position.suppliedUsd - position.debtUsd);
    }
  }
  for (const reward of lenderRewards(portfolio.protocols).rows) add(reward.chain ?? fallback, reward.valueUsd ?? 0);
  // Wallet pricedValueUsd already excludes protocol receipt tokens and includes Pendle once.
  for (const wallet of portfolio.wallets ?? []) add(wallet.chain, wallet.pricedValueUsd ?? 0);
  for (const result of allPools(portfolio)) add(result.chain, poolTotals([result]).valueUsd);
  for (const result of portfolio.rysk ?? []) add(result.chain, ryskTotals([result]).valueUsd);
  // Exchanges are not networks, but money can be there.
  add('Hyperliquid', hyperliquidTotals(portfolio.hyperliquid).valueUsd);
  for (const result of portfolio.exchanges ?? []) add(exchangeNames[result.exchange], exchangeTotals([result]).valueUsd);
  for (const reward of merklBalanceTotals(rewards, portfolio.address).networks) add(reward.chain, reward.unclaimedUsd + reward.pendingUsd);
  return [...values].map(([chain, netValueUsd]) => ({ chain, netValueUsd }))
    .filter(row => row.netValueUsd !== 0)
    .sort((a, b) => b.netValueUsd - a.netValueUsd || a.chain.localeCompare(b.chain));
}
