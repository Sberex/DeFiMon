import type { ChainName, MerklRewards } from './types';

/** Accumulated balances only. Live incentive APR belongs in monthly-interest. */
export function merklBalanceTotals(rewards: MerklRewards | null | undefined, wallet: string | undefined) {
  const networks: { chain: ChainName; unclaimedUsd: number; pendingUsd: number }[] = [];
  let partial = !rewards || !wallet || rewards.address.toLowerCase() !== wallet.toLowerCase();
  let hasKnown = false;
  if (!partial && rewards) {
    partial = rewards.status !== 'ok';
    const chains = new Set<ChainName>();
    for (const network of rewards.networks) {
      if (chains.has(network.chain)) { partial = true; continue; }
      chains.add(network.chain);
      if (network.status === 'error') { partial = true; continue; }
      partial ||= network.status !== 'ok';
      let unclaimedUsd = 0, pendingUsd = 0;
      const tokens = new Set<string>();
      // Token values preserve readable amounts when a network total is unknown.
      const balances = network.rewards.length ? network.rewards : [network];
      for (const balance of balances) {
        if ('address' in balance) {
          const key = balance.address.toLowerCase();
          if (tokens.has(key)) { partial = true; continue; }
          tokens.add(key);
        }
        for (const field of ['unclaimedUsd', 'pendingUsd'] as const) {
          const value = balance[field];
          if (value === null || !Number.isFinite(value) || value < 0) { partial = true; continue; }
          hasKnown = true;
          if (field === 'unclaimedUsd') unclaimedUsd += value;
          else pendingUsd += value;
        }
      }
      networks.push({ chain: network.chain, unclaimedUsd, pendingUsd });
    }
  }
  const unclaimedUsd = networks.reduce((sum, n) => sum + n.unclaimedUsd, 0);
  const pendingUsd = networks.reduce((sum, n) => sum + n.pendingUsd, 0);
  return { networks, unclaimedUsd, pendingUsd, valueUsd: unclaimedUsd + pendingUsd, hasKnown, partial };
}
