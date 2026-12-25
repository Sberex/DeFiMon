import parameters from '../../config/config.json' with { type: 'json' };
import type { NetworkId } from '../../src/types.js';
import { preferredUsdPrices } from '../robinhood-stocks.js';
import { configuredTokenRegistry } from '../token-registry.js';
import { EXCHANGES, remember } from './client.js';
/** Coins that exchanges count in. Their price is always looked up and never taken as $1. */
export const DOLLAR_COINS = ['USDC', 'USDT', 'USDG', 'USD1', 'USDF', 'U', 'BUSD', 'PUSD'] as const;
export const isDollarCoin = (symbol: string) => (DOLLAR_COINS as readonly string[]).includes(symbol);
export type DollarPrice = (symbol: string) => Promise<number | null>;
/** Networks whose contract of a coin has a public price, in the order they are tried. */
const TRIED: NetworkId[] = ['ethereum', 'robinhood', 'bsc', 'polygon'];
const OLDEST_SECONDS = parameters.prices.oldestMinutes * 60, LEAST_CONFIDENCE = parameters.prices.minimumConfidencePercent / 100;
async function llama(network: NetworkId, address: string, fetcher: typeof fetch): Promise<number | null> {
  const key = `${network}:${address.toLowerCase()}`, response = await fetcher(`https://coins.llama.fi/prices/current/${key}`, { signal: AbortSignal.timeout(8000), cache: 'no-store' }); if (!response.ok) return null;
  const coin = (await response.json() as { coins?: Record<string, { price?: number; timestamp?: number; confidence?: number }> }).coins?.[key], now = Date.now() / 1000;
  return coin && coin.price! > 0 && Number.isFinite(coin.price) && now - coin.timestamp! <= OLDEST_SECONDS && coin.timestamp! <= now + 300 && coin.confidence! >= LEAST_CONFIDENCE ? coin.price! : null;
}
/** Chainlink first, then DefiLlama. Only token contracts are asked for, never a wallet. */
export function createDollarPrices(read = preferredUsdPrices, fetcher: typeof fetch = (...args) => fetch(...args)): DollarPrice {
  const readers = new Map<string, () => Promise<number>>();
  const lookUp = async (symbol: string) => {
    const addresses = configuredTokenRegistry[symbol]?.addresses ?? {}, at = TRIED.flatMap(network => addresses[network] ? [{ network, address: addresses[network]! }] : []);
    for (const { network, address } of at) { const price = (await read(network, [address]).catch(() => null))?.get(address.toLowerCase())?.priceUsd ?? null; if (price !== null) return price; }
    // One missed answer would hide a whole account, so the second source is asked twice.
    for (const { network, address } of [...at, ...at]) { const price = await llama(network, address, fetcher).catch(() => null); if (price !== null) return price; }
    throw new Error(`No price for ${symbol}`);
  };
  return symbol => {
    if (!readers.has(symbol)) readers.set(symbol, remember(EXCHANGES.pricesSeconds * 1000, () => lookUp(symbol), OLDEST_SECONDS * 1000));
    return readers.get(symbol)!().catch(() => null);
  };
}
export const dollarPrices = createDollarPrices();
