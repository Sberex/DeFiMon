import type { NetworkId } from '../../src/types.js';
import type { Prices } from '../liquidity/value.js';
/** The names that DefiLlama gives the networks where a share needs a price of an earlier day. */
const NAMES: Partial<Record<NetworkId, string>> = { ethereum: 'ethereum', hyperevm: 'hyperliquid', arbitrum: 'arbitrum', base: 'base', bsc: 'bsc', avalanche: 'avax' };
const KEEP_MS = 600_000, kept = new Map<string, { until: number; prices: Promise<Map<string, number>> }>();
/** Prices of coins at one moment in the past. Only contract addresses are sent, never a wallet. */
export async function pastPrices(network: NetworkId, addresses: string[], time: number, load: typeof fetch = fetch): Promise<Prices> {
  const name = NAMES[network], list = [...new Set(addresses.map(a => a.toLowerCase()))].sort(); if (!name || !list.length) return () => null;
  // Moments of the same hour share their prices, so that every wallet of a day asks once.
  const hour = Math.round(time / 3600) * 3600, key = `${name}:${hour}:${list.join()}`, found = kept.get(key);
  const entry = found && found.until > Date.now() ? found : { until: Date.now() + KEEP_MS, prices: read(name, list, hour, load) };
  if (entry !== found) { kept.set(key, entry); entry.prices.catch(() => { if (kept.get(key) === entry) kept.delete(key); }); }
  const prices = await entry.prices; return address => prices.get(address.toLowerCase()) ?? null;
}
async function read(name: string, list: string[], time: number, load: typeof fetch) {
  const answer = await load(`https://coins.llama.fi/prices/historical/${time}/${list.map(a => `${name}:${a}`).join(',')}?searchWidth=4h`, { signal: AbortSignal.timeout(8000) }); if (!answer.ok) throw new Error(`DefiLlama answered ${answer.status}`);
  const { coins } = await answer.json() as { coins?: Record<string, { price?: number }> };
  return new Map(Object.entries(coins ?? {}).flatMap(([id, c]) => typeof c.price === 'number' && Number.isFinite(c.price) && c.price > 0 ? [[id.slice(name.length + 1).toLowerCase(), c.price] as const] : []));
}
