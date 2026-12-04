import type { NetworkId } from "../../src/types.js";
/** Remember identities only. Every later use must recheck ownerOf and read balances at the new block. */
export function createNftHintCache(now = Date.now) {
  const entries = new Map<string, { ids: bigint[]; expires: number }>();
  const key = (network: NetworkId, wallet: string) =>
    `${network}:${wallet.toLowerCase()}`;
  return {
    get(network: NetworkId, wallet: string) {
      const id = key(network, wallet),
        entry = entries.get(id);
      if (!entry || entry.expires <= now()) {
        entries.delete(id);
        return [];
      }
      return [...entry.ids];
    },
    remember(network: NetworkId, wallet: string, ids: bigint[]) {
      for (const [id, entry] of entries)
        if (entry.expires <= now()) entries.delete(id);
      const id = key(network, wallet);
      entries.delete(id);
      if (entries.size >= 200) entries.delete(entries.keys().next().value!);
      entries.set(id, {
        ids: [...new Set(ids)].slice(0, 500),
        expires: now() + 3600000,
      });
    },
  };
}
export const uniswapNftHints = createNftHintCache();
