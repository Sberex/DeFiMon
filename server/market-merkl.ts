import type { DiscoveryMarket, DiscoveryResult } from '../src/market-discovery.js';
import type { MarketAlternative } from '../src/market-comparison.js';
import { onAaveV3 } from '../src/aave-lenders.js';
import { marketRewards } from '../src/merkl-programmes.js';
import type { NetworkId } from '../src/types.js';
import { merklList, type MerklList } from './merkl-list.js';
import { networks } from './networks.js';
import type { ChainClient } from './rpc.js';
type Coverage = DiscoveryResult['coverage'][number];
/** The coins of a market are known from the reader's `marketTokens`, or from the search that found it. */
export type RewardPair = { supplied?: string; borrowed?: string };
const time = (at: string) => `${at.slice(0, 16).replace('T', ' ')} UTC`;
/** Adds what Merkl pays in each market, on the supply and on the borrow side. The lender's own rates stay as they are. */
export function createMarketRewards(list: Pick<MerklList, 'lookup'> = merklList) {
  return async function withRewards<T extends MarketAlternative>(markets: T[], pairOf: (market: T) => RewardPair, client: ChainClient, network: NetworkId): Promise<{ markets: T[]; coverage: Coverage[] }> {
    if (!markets.length) return { markets, coverage: [] };
    const found = await list.lookup(network, client), protocol = 'Merkl incentives';
    if (found.status === 'missing') return { markets, coverage: [{ protocol, network, status: 'error', message: 'Merkl programs could not be checked; rates exclude unverified incentives.' }] };
    const result = markets.map(m => {
      const pair = pairOf(m), { open, others } = marketRewards(networks[network].id, m, pair, found.at);
      if (!open.length && !others.length) return m;
      const total = (side: 'supply' | 'borrow') => open.filter(p => p.side === side).reduce((sum, p) => sum + p.apr, 0);
      return { ...m, ...(open.length ? { merklSupplyApr: total('supply'), merklBorrowApr: total('borrow'), merklPrograms: open } : {}), ...(others.length ? { otherRewards: others } : {}) };
    });
    return { markets: result, coverage: [{ protocol, network, status: found.status === 'old' ? 'partial' : 'ok', message: found.status === 'old' ? `Merkl does not answer now. Its list of ${time(found.readAt!)} is used.` : undefined }] };
  };
}
export const marketsWithRewards = createMarketRewards();
/** Market discovery shows one total for each side, with the rewards in it. */
export function createMarketMerkl(rewards: ReturnType<typeof createMarketRewards> = marketsWithRewards) {
  return async (markets: DiscoveryMarket[], client: ChainClient, network: NetworkId): Promise<{ markets: DiscoveryMarket[]; coverage: Coverage[]; messages: string[] }> => {
    const { markets: found, coverage } = await rewards(markets, m => ({ supplied: m.supplyAsset.address, borrowed: m.borrowAsset?.address }), client, network);
    return {
      markets: found.map(m => {
        if (!m.merklPrograms?.length) return m;
        const supply = m.merklSupplyApr ?? 0, borrow = m.merklBorrowApr ?? 0;
        const nativeApy = m.borrowApy ?? (onAaveV3(m.protocol) && m.borrowApr !== null ? Math.expm1(m.borrowApr) : undefined);
        return {
          ...m, protocolBorrowApr: m.borrowApr, protocolBorrowApy: nativeApy, borrowApr: m.borrowApr === null ? null : m.borrowApr - borrow,
          // Rewards are paid out and not added to the loan, so they don't compound.
          ...(nativeApy === undefined ? {} : { borrowApy: nativeApy - borrow }),
          totalSupplyApr: m.totalSupplyApr === null ? null : m.totalSupplyApr + supply,
        };
      }),
      coverage, messages: coverage.some(c => c.status === 'error') ? [`${networks[network].name}: Merkl incentives unavailable; displayed rates exclude unverified rewards.`] : [],
    };
  };
}
export const applyMarketMerkl = createMarketMerkl();
