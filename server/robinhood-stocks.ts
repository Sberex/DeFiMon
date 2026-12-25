import parameters from '../config/config.json' with { type: 'json' };
import { isAddress, parseAbi, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import { chainlinkPrices, type OracleQuote, type PriceContext } from './price-oracles.js';
import { makeClient, type ChainClient } from './rpc.js';

/**
 * Robinhood stock tokens stand for a changing number of shares: `uiMultiplier()` is 8 for SNDK, 4 for CRWD, 3 for SOXX and a
 * little above 1 after dividends. DefiLlama and Morpho publish the price of one share, so they undervalue these tokens.
 * Robinhood publishes the price of one token itself; it is used only when it agrees with the multiplier read on chain.
 */
export const ROBINHOOD_PRICES_URL = 'https://api.robinhood.com/rhj/prices';
const CHAIN_ID = 4663, WIDEST = 1 + parameters.prices.stockWidestSpreadPercent / 100;
const stockAbi = parseAbi(['function uiMultiplier() view returns (uint256)']);
interface StockPrice { share: number; token: number; at: number }
const number = (value: unknown) => typeof value === 'string' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : NaN;

/** Middle of bid and ask, or nothing when the quote is halted, crossed, too wide (`prices.stockWidestSpreadPercent`) or not a dollar quote. */
export function parseStockPrices(body: unknown): Map<string, StockPrice> {
  const quotes = (body as { quotes?: unknown })?.quotes, prices = new Map<string, StockPrice>();
  if (!Array.isArray(quotes) || quotes.length > 5000) throw Error('Unexpected Robinhood price response');
  for (const q of quotes) {
    const bid = number(q?.bid), ask = number(q?.ask), tokenBid = number(q?.tokenBid), tokenAsk = number(q?.tokenAsk), at = Date.parse(q?.generatedAt);
    if (q?.currency !== 'USD' || q.isTradingHalt !== false || !Number.isFinite(at) || !(bid > 0) || !(ask >= bid) || !(tokenBid > 0) || !(tokenAsk >= tokenBid) || ask > bid * WIDEST || tokenAsk > tokenBid * WIDEST || !Array.isArray(q.deployments)) continue;
    for (const d of q.deployments) if (d?.chainId === CHAIN_ID && isAddress(d.contractAddress, { strict: false })) prices.set(d.contractAddress.toLowerCase(), { share: (bid + ask) / 2, token: (tokenBid + tokenAsk) / 2, at });
  }
  return prices;
}
export function createRobinhoodStockReader(options: { fetcher?: typeof fetch; clientFor?: (network: NetworkId) => ChainClient; now?: () => number } = {}) {
  const fetcher = options.fetcher ?? ((...args: Parameters<typeof fetch>) => fetch(...args)), clientFor = options.clientFor ?? makeClient, now = options.now ?? Date.now;
  let cached: { expires: number; promise: Promise<Map<string, StockPrice>> } | undefined;
  function official() {
    if (cached && cached.expires > now()) return cached.promise;
    const promise = (async () => {
      const response = await fetcher(ROBINHOOD_PRICES_URL, { signal: AbortSignal.timeout(8000), cache: 'no-store', redirect: 'error' });
      if (!response.ok) throw Error('Robinhood prices are unavailable');
      const text = await response.text();
      if (text.length > 2_000_000) throw Error('Robinhood price response is too large');
      return parseStockPrices(JSON.parse(text));
    })();
    const entry = cached = { expires: now() + 60000, promise };
    promise.catch(() => { entry.expires = now() + 5000; });
    return promise;
  }
  /** Quotes for the stock tokens among these addresses. Tokens without a multiplier are not stock tokens and are left out. */
  return async (network: NetworkId, addresses: string[], context?: PriceContext): Promise<Map<string, OracleQuote>> => {
    const result = new Map<string, OracleQuote>();
    const wanted = network === 'robinhood' ? [...new Set(addresses.map(a => a.toLowerCase()))].filter(a => isAddress(a) && !/^0x0{40}$/.test(a)) as Address[] : [];
    if (!wanted.length) return result;
    const client = context?.client ?? clientFor(network);
    const answers = await client.multicall({ contracts: wanted.map(address => ({ address, abi: stockAbi, functionName: 'uiMultiplier' as const })), allowFailure: true, ...(context ? { blockNumber: context.blockNumber } : {}) })
      .catch(() => null);
    const stocks = wanted.flatMap((address, i): { address: Address; multiplier: number | null }[] => {
      const answer = answers?.[i];
      // When the chain cannot be read, nobody can say which of these are stock tokens. Robinhood's own list then decides.
      return answer === undefined ? [{ address, multiplier: null }] : answer.status === 'success' ? [{ address, multiplier: Number(answer.result) / 1e18 }] : [];
    });
    if (!stocks.length) return result;
    const prices = await official().catch(() => null);
    for (const { address, multiplier } of stocks) {
      const price = prices?.get(address);
      if (multiplier === null && !price) continue;
      const verified = !!price && multiplier !== null && multiplier > 0 && Math.abs(price.token / (price.share * multiplier) - 1) <= parameters.prices.stockDifferencePercent / 100 && now() - price.at <= parameters.prices.stockOldestMinutes * 60_000 && price.at - now() <= 300000;
      result.set(address, {
        priceUsd: verified ? price.token : null,
        source: { kind: 'robinhood', network, address, description: 'Robinhood stock token price', blockNumber: context ? String(context.blockNumber) : null, updatedAt: price ? new Date(price.at).toISOString() : null, status: verified ? 'ok' : 'unavailable' },
      });
    }
    return result;
  };
}
export const robinhoodStockPrices = createRobinhoodStockReader();
/** Reporting prices that win over protocol and market data: Chainlink first, then Robinhood for its own stock tokens. */
export async function preferredUsdPrices(network: NetworkId, addresses: string[], context?: PriceContext): Promise<Map<string, OracleQuote>> {
  const quotes = await chainlinkPrices.read(network, addresses, context);
  if (network !== 'robinhood') return quotes;
  return new Map([...await robinhoodStockPrices(network, addresses.filter(a => !quotes.has(a.toLowerCase())), context), ...quotes]);
}
