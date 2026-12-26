import parameters from '../config/config.json' with { type: 'json' };
import type { NetworkId, UsdPriceSource } from '../src/types.js';
import { networks } from './networks.js';
import { llamaCoin } from './tx-history/prices.js';
/**
 * What coins cost on the market now, from DefiLlama: one question for all coins of a wallet check on a network, kept for a
 * minute. The questions name coins, never a wallet. A price that is old or uncertain is left out, never guessed.
 */
export interface MarketPrice { priceUsd: number; source: UsdPriceSource }
export type MarketPriceReader = (network: NetworkId, addresses: string[]) => Promise<Map<string, MarketPrice>>;
const OLDEST_SECONDS = parameters.prices.oldestMinutes * 60, LEAST_CONFIDENCE = parameters.prices.minimumConfidencePercent / 100, KEEP_MS = 60_000, AT_ONCE = 60, MOST_KEPT = 2_000;
const positive = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;
const ownCoin = (address: string) => address === 'native' || /^0x(?:0{40}|e{40})$/i.test(address);
export function createMarketPrices(fetcher: typeof fetch = fetch, now: () => number = Date.now): MarketPriceReader {
  const saved = new Map<string, { until: number; price: MarketPrice | null }>();
  return async (network, addresses) => {
    const found = new Map<string, MarketPrice>(), coins = new Map<string, string>();
    for (const address of new Set(addresses.map(a => a.toLowerCase()))) if (ownCoin(address) || /^0x[0-9a-f]{40}$/.test(address)) coins.set(address, llamaCoin(network, ownCoin(address) ? networks[network].wrappedNative : address));
    const missing = [...new Set(coins.values())].filter(coin => !((saved.get(coin)?.until ?? 0) > now()));
    await Promise.all(Array.from({ length: Math.ceil(missing.length / AT_ONCE) }, async (_, i) => {
      const asked = missing.slice(i * AT_ONCE, (i + 1) * AT_ONCE);
      try {
        const response = await fetcher(`https://coins.llama.fi/prices/current/${asked.join(',')}`, { signal: AbortSignal.timeout(8_000), cache: 'no-store' });
        if (!response.ok) return;
        const answer = (await response.json() as { coins?: Record<string, { price?: unknown; timestamp?: unknown; confidence?: unknown }> }).coins ?? {}, at = now() / 1000;
        for (const coin of asked) {
          const c = answer[coin], good = c && positive(c.price) && positive(c.timestamp) && at - c.timestamp <= OLDEST_SECONDS && c.timestamp <= at + 300 && positive(c.confidence) && c.confidence >= LEAST_CONFIDENCE;
          saved.set(coin, { until: now() + KEEP_MS, price: good ? { priceUsd: c.price as number, source: { kind: 'market', network, address: coin.split(':')[1]!, description: 'DefiLlama', blockNumber: null, updatedAt: new Date(c.timestamp as number * 1000).toISOString(), status: 'ok' } } : null });
        }
      } catch { /* No answer leaves the lender's own price in place. */ }
    }));
    for (const [address, coin] of coins) { const price = saved.get(coin)?.price; if (price) found.set(address, price); }
    if (saved.size > MOST_KEPT) for (const [coin, s] of saved) if (s.until < now()) saved.delete(coin);
    return found;
  };
}
export const marketPrices = createMarketPrices();
