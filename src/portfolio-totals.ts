import type { MerklRewards, Portfolio } from './types';
import { exchangeTotals } from './exchanges';
import { lenderRewards } from './lender-rewards';
import { hyperliquidTotals } from './hyperliquid';
import { ryskTotals } from './rysk';
import { shareRewardsMonthly } from './merkl-wallet';
import { poolRewardsMonthly, poolTotals } from './pools';
import { allPools } from './uniswap';
import { merklBalanceTotals } from './merkl-totals';
import { availableMonthlyInterest } from './monthly-interest';
/**
 * Wallet overview headline totals: Net value, supplied, borrowed, Monthly NPL inputs and partial flags.
 * Shared by the Wallet overview page and the History summaries, so both use exactly the same arithmetic.
 * `data` is the overview portfolio (Merkl APR applied, Bad debt excluded).
 */
export function portfolioTotals(data: Portfolio | null, rewards: MerklRewards | null) {
  const positions = data?.protocols.filter(p => p.status === 'ok' || p.status === 'partial').flatMap(p => p.positions) || [];
  const pricedPositions = positions.filter(p => p.suppliedUsd !== null && p.debtUsd !== null);
  const missingValuations = positions.length - pricedPositions.length;
  const walletValue = data?.wallets?.reduce((sum, wallet) => sum + (wallet.pricedValueUsd ?? 0), 0) ?? 0;
  const hasKnownWallet = data?.wallets?.some(wallet => wallet.pricedValueUsd !== null) ?? false;
  const missingWalletValues = data?.wallets?.reduce((sum, wallet) => sum + wallet.unpricedCount, 0) ?? 0;
  const supplied = pricedPositions.reduce((s, p) => s + p.suppliedUsd!, 0);
  const borrowed = pricedPositions.reduce((s, p) => s + p.debtUsd!, 0);
  const checked = data?.protocols.filter(p => p.status === 'ok').length || 0;
  const hasKnownTotals = checked > 0 || pricedPositions.length > 0 || !!data?.protocols.some(p => p.status === 'partial' && p.balanceDiscoveryComplete === true);
  const options = ryskTotals(data?.rysk);
  const exchange = hyperliquidTotals(data?.hyperliquid);
  const margin = exchangeTotals(data?.exchanges);
  const pools = allPools(data), liquidity = poolTotals(pools);
  const rewardBalances = merklBalanceTotals(rewards, data?.address), ownRewards = lenderRewards(data?.protocols);
  const netPortfolioValue = options.hasKnown || exchange.open && exchange.hasKnown || margin.open || rewardBalances.hasKnown || ownRewards.hasKnown || liquidity.hasKnown || hasKnownWallet || (hasKnownTotals && (pricedPositions.length > 0 || !missingValuations)) ? supplied - borrowed + walletValue + options.valueUsd + exchange.valueUsd + margin.valueUsd + liquidity.valueUsd + rewardBalances.valueUsd + ownRewards.valueUsd : null;
  const totalInterest = data ? availableMonthlyInterest(data.protocols, data.wallets, poolRewardsMonthly(pools) + shareRewardsMonthly(data)) : null;
  const hasLiquidityPositions = pools.some(r => r.positions.length > 0);
  const partialApr = !!(options.open || options.partial || exchange.open || exchange.partial || margin.open || margin.partial || rewardBalances.partial || liquidity.partial || hasLiquidityPositions || totalInterest?.partial || missingValuations > 0 || missingWalletValues > 0 || data?.wallets?.some(w => w.status !== 'ok'));
  const missingReaders = data?.protocols.filter(p => p.status !== 'ok' || p.balanceDiscoveryComplete === false).length ?? 0;
  const partialCoverage = !!data && !!(missingReaders > 0 || partialApr || ownRewards.partial || data.networks?.some(n => n.status !== 'ok') || data.wallets?.some(w => w.pendle?.status !== 'ok' && !!w.pendle));
  return { options, exchange, margin, missingReaders, partialCoverage, positions, pricedPositions, missingValuations, walletValue, hasKnownWallet, missingWalletValues, supplied, borrowed, checked, hasKnownTotals, liquidity, rewardBalances, ownRewards, netPortfolioValue, totalInterest, hasLiquidityPositions, partialApr };
}
