import { historicalChainlinkPrices } from '../chainlink-history.js';
import { isAddress, zeroAddress, type Address, type Hex } from 'viem';
import { makeClient, type ChainClient } from '../rpc.js';
import { networks } from '../networks.js';
import { robinhoodStockPrices } from '../robinhood-stocks.js';
import type { NetworkId } from '../../src/types.js';
import { uniswapDeployments } from './deployments.js';
export type HistoryBlock = { number: bigint; timestamp: number; hash: Hex };
export const WINDOW_SECONDS = 30 * 86400;
const readSlots = new Map<string, number>();
async function pace(key: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const at = Math.max(Date.now(), readSlots.get(key) ?? 0); readSlots.set(key, at + 250);
  if (at > Date.now()) await new Promise<void>((resolve, reject) => {
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, at - Date.now());
    signal.addEventListener('abort', abort, { once: true });
  });
}
export async function workers<T, R>(items: T[], run: (value: T, index: number) => Promise<R>, count = 4): Promise<R[]> {
  const output: R[] = new Array(items.length); let next = 0;
  const settled = await Promise.allSettled(Array.from({ length: Math.min(count, items.length) }, async () => {
    while (next < items.length) { const index = next++; output[index] = await run(items[index], index); }
  }));
  const failed = settled.find(r => r.status === 'rejected');
  if (failed?.status === 'rejected') throw failed.reason;
  return output;
}
export class HistoryUnavailable extends Error {}
export class FeeHistory {
  readonly client: ChainClient;
  readonly logsClient: ChainClient;
  readonly traceClient: ChainClient;
  readonly blockClient: ChainClient;
  readonly signal = AbortSignal.timeout(20 * 60000);
  private blocks = new Map<string, Promise<HistoryBlock>>();
  private known: HistoryBlock[] = [];
  private fallback?: ChainClient;
  private fallbackVerified?: Promise<void>;
  private preferFallback = false;
  private real: boolean;
  private stateKey: string;
  private blockKey: string;
  private logsKey: string;
  private indexedAnchors = new Map<string, Promise<void>>();
  private nativeAnchors = new Map<string, Promise<void>>();
  constructor(readonly network: NetworkId, client?: ChainClient) {
    const archive = process.env[`${network.toUpperCase()}_ARCHIVE_RPC_URL`] || process.env[networks[network].rpcVariable] || (network === 'ethereum' ? 'https://eth.drpc.org' : undefined);
    this.real = !client;
    this.stateKey = archive || process.env[networks[network].rpcVariable] || networks[network].defaultRpc || network;
    this.blockKey = process.env[networks[network].rpcVariable] || networks[network].defaultRpc || network;
    this.client = client ?? makeClient(network, archive, this.signal, { retryCount: 1 });
    this.blockClient = client ?? makeClient(network, undefined, this.signal, { retryCount: 1 });
    const logsUrl = process.env[`${network.toUpperCase()}_LOGS_RPC_URL`] || (network === 'ethereum' ? 'https://rpc.mevblocker.io' : networks[network].defaultRpc);
    this.logsKey = logsUrl || this.blockKey;
    this.logsClient = client ?? makeClient(network, logsUrl, this.signal, { retryCount: 1 });
    this.traceClient = client ?? makeClient(network, process.env[`${network.toUpperCase()}_TRACE_RPC_URL`], this.signal, { retryCount: 1 });
    if (!client && network === 'ethereum' && archive !== 'https://eth.drpc.org') this.fallback = makeClient(network, 'https://eth.drpc.org', this.signal, { retryCount: 1 });
  }
  private async archiveRead<T>(read: (client: ChainClient) => Promise<T>): Promise<T> {
    if (this.preferFallback) return read(this.fallback!);
    try { return await read(this.client); }
    catch (error) {
      if (!this.fallback) throw error;
      this.fallbackVerified ??= (async () => {
        if (await this.fallback!.getChainId() !== networks[this.network].id) throw new HistoryUnavailable('The archive fallback returned the wrong chain.');
        const anchor = this.known[0];
        if (!anchor || (await this.fallback!.getBlock({ blockNumber: anchor.number })).hash !== anchor.hash) throw new HistoryUnavailable('The archive provider does not match the analysis block.');
      })();
      await this.fallbackVerified;
      const result = await read(this.fallback); this.preferFallback = true; return result;
    }
  }
  code(address: Address, blockNumber: bigint) { return this.archiveRead(client => client.getCode({ address, blockNumber })); }
  async block(number: bigint) {
    this.signal.throwIfAborted();
    const key = String(number);
    if (!this.blocks.has(key)) {
      const promise = (async () => {
        if (this.real) await pace(this.blockKey, this.signal);
        try { return await this.blockClient.getBlock({ blockNumber: number }); }
        catch { throw new HistoryUnavailable('Historical block metadata is unavailable from this chain’s RPC. Retry with a reliable block-history provider.'); }
      })().then(b => {
        if (b.number !== number || !b.hash || !Number.isSafeInteger(Number(b.timestamp))) throw new HistoryUnavailable('Historical block identity is unavailable.');
        const value = { number, timestamp: Number(b.timestamp), hash: b.hash };
        this.known.push(value); return value;
      });
      this.blocks.set(key, promise); promise.catch(() => this.blocks.delete(key));
    }
    return this.blocks.get(key)!;
  }
  async atTime(timestamp: number, end: HistoryBlock): Promise<HistoryBlock> {
    this.signal.throwIfAborted();
    let low: HistoryBlock | undefined, high: HistoryBlock = end;
    for (const b of this.known) {
      if (b.number > end.number) continue;
      if (b.timestamp <= timestamp && (!low || b.number > low.number)) low = b;
      if (b.timestamp > timestamp && b.number < high.number) high = b;
    }
    // Multiple L2 blocks may share one second. Any verified state at the exact
    // hourly timestamp is a valid sample; do not scan subsecond block siblings.
    if (low?.timestamp === timestamp || low?.number === end.number) return low;
    if (!low) {
      const seconds = this.network === 'ethereum' ? 12 : this.network === 'arbitrum' ? .25 : this.network === 'monad' ? .4 : this.network === 'robinhood' ? .11 : this.network === 'polygon' ? 1.5 : 2;
      let step = BigInt(Math.max(1, Math.ceil((high.timestamp - timestamp) / seconds)));
      for (let i = 0; i < 25; i++) {
        const n = high.number > step ? high.number - step : 0n, b = await this.block(n);
        if (b.timestamp <= timestamp) { low = b; break; }
        if (n === 0n) throw new HistoryUnavailable('This chain does not have the required 30-day block history.');
        high = b; step *= 2n;
      }
    }
    if (!low || high.timestamp <= timestamp) throw new HistoryUnavailable('The historical observation boundary could not be verified.');
    for (let i = 0; high.number - low.number > 1n && i < 64; i++) {
      const span = high.number - low.number;
      let guess = low.number + BigInt(Math.floor(Number(span) * (timestamp - low.timestamp) / (high.timestamp - low.timestamp)));
      if (guess <= low.number) guess = low.number + 1n;
      if (guess >= high.number) guess = high.number - 1n;
      const b = await this.block(guess);
      if (b.timestamp <= timestamp) low = b; else high = b;
    }
    if (high.number - low.number !== 1n || timestamp - low.timestamp > 3600) throw new HistoryUnavailable('Historical block coverage is incomplete.');
    return low;
  }
  async calls(block: bigint, contracts: any[]): Promise<any[]> {
    this.signal.throwIfAborted();
    return this.archiveRead(async client => {
    let rows: any[];
    try { if (this.real) await pace(this.preferFallback ? 'https://eth.drpc.org' : this.stateKey, this.signal); rows = await client.multicall({ contracts, blockNumber: block, allowFailure: true, batchSize: 8192 }); }
    catch { if (this.real) await pace(this.preferFallback ? 'https://eth.drpc.org' : this.stateKey, this.signal); rows = await client.multicall({ contracts, blockNumber: block, allowFailure: true, batchSize: 2048 }); }
    if (rows.length !== contracts.length) throw new HistoryUnavailable('A historical contract response is incomplete.');
    return Promise.all(rows.map(async (r, i) => {
      if (r.status === 'success') return r.result;
      try { return await client.readContract({ ...contracts[i], blockNumber: block, batch: false }); }
      catch { throw new HistoryUnavailable('Historical contract state could not be read. An archive-capable RPC is required for this chain.'); }
    }));
    });
  }
  async logs(address: Address, topics: (Hex | Hex[] | null)[], from: bigint, to: bigint): Promise<any[]> {
    const base = uniswapDeployments[this.network]?.indexer;
    if (base && topics[0]) {
      try {
        const headers = { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (compatible; DeFiMon/0.1)' };
        const anchorKey = `${base}:${to}`;
        if (!this.indexedAnchors.has(anchorKey)) {
          const value = (async () => {
            if (this.real) await pace(base, this.signal);
            const anchorResponse = await fetch(`${base}/api/v2/blocks/${to}`, { signal: AbortSignal.any([this.signal, AbortSignal.timeout(15000)]), redirect: 'error', headers });
            if (!anchorResponse.ok) throw Error('Indexed history has not reached the requested block');
            const anchorText = await anchorResponse.text(); if (anchorText.length > 200000) throw Error('Invalid indexed block');
            const anchor = JSON.parse(anchorText), canonical = await this.block(to);
            if (BigInt(anchor.height) !== to || typeof anchor.hash !== 'string' || anchor.hash.toLowerCase() !== canonical.hash.toLowerCase()) throw Error('The event index does not match the canonical analysis block');
          })();
          this.indexedAnchors.set(anchorKey, value); value.catch(() => this.indexedAnchors.delete(anchorKey));
        }
        await this.indexedAnchors.get(anchorKey);
        const selectors = Array.isArray(topics[0]) ? topics[0] : [topics[0]], output: any[] = [];
        const queue = selectors.map(selector => ({ from, to, selector })); let requests = 0;
        while (queue.length) {
          this.signal.throwIfAborted(); if (++requests > 1024) throw Error('Indexed history limit');
          const range = queue.pop()!, params: Record<string, string> = { module: 'logs', action: 'getLogs', address, fromBlock: String(range.from), toBlock: String(range.to), topic0: range.selector };
          for (let i = 1; i < topics.length; i++) if (topics[i]) { if (Array.isArray(topics[i])) throw Error('Unsupported indexed topic'); params[`topic${i}`] = topics[i] as string; params[`topic0_${i}_opr`] = 'and'; }
          for (let i = 1; i < topics.length; i++) for (let j = i + 1; j < topics.length; j++) if (topics[i] && topics[j]) params[`topic${i}_${j}_opr`] = 'and';
          if (this.real) await pace(base, this.signal);
          const response = await fetch(`${base}/api?${new URLSearchParams(params)}`, { signal: AbortSignal.any([this.signal, AbortSignal.timeout(20000)]), redirect: 'error', headers });
          if (!response.ok) throw Error('Indexed history unavailable');
          const text = await response.text(); if (text.length > 4000000) throw Error('Indexed history too large');
          const data = JSON.parse(text); if (!['0', '1'].includes(data.status) || !Array.isArray(data.result)) throw Error('Invalid indexed history');
          if (data.result.length >= 1000) { if (range.from === range.to) throw Error('Indexed history truncated'); const mid = (range.from + range.to) / 2n; queue.push({ ...range, to: mid }, { ...range, from: mid + 1n }); continue; }
          for (const log of data.result) {
            // The legacy Blockscout endpoint pads unused topic slots with null.
            // Only trailing padding is removable; missing indexed identities fail.
            if (Array.isArray(log.topics)) while (log.topics.at(-1) === null) log.topics.pop();
            if (typeof log.address !== 'string' || log.address.toLowerCase() !== address.toLowerCase() || log.removed === true || !/^0x[\da-f]+$/i.test(log.blockNumber) || BigInt(log.blockNumber) < range.from || BigInt(log.blockNumber) > range.to || !Array.isArray(log.topics) || !log.topics.every((t: unknown) => typeof t === 'string' && /^0x[\da-f]{64}$/i.test(t)) || !/^0x[\da-f]+$/i.test(log.logIndex) || !/^0x[\da-f]{64}$/i.test(log.transactionHash) || log.topics[0].toLowerCase() !== range.selector.toLowerCase() || topics.some((topic, i) => i > 0 && topic !== null && typeof topic === 'string' && log.topics[i]?.toLowerCase() !== topic.toLowerCase())) throw Error('Unverified indexed event');
            output.push(log);
          }
          if (output.length > 150000) throw Error('Indexed history too large');
        }
        output.sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
        if (new Set(output.map(l => `${l.blockNumber}:${l.transactionHash}:${l.logIndex}`)).size !== output.length) throw Error('Duplicate indexed events');
        return output;
      } catch { /* Unavailable or rate-limited indexes fall back to native logs. */ }
    }
    if (!this.nativeAnchors.has(String(to))) {
      const value = (async () => {
        if (await this.logsClient.getChainId() !== networks[this.network].id || (await this.logsClient.getBlock({ blockNumber: to })).hash !== (await this.block(to)).hash) throw new HistoryUnavailable('Historical event discovery returned a different chain or block.');
      })();
      this.nativeAnchors.set(String(to), value); value.catch(() => this.nativeAnchors.delete(String(to)));
    }
    try { await this.nativeAnchors.get(String(to)); }
    catch { throw new HistoryUnavailable('Historical event discovery could not verify this chain’s log provider.'); }
    const queue = [{ from, to }], logs: any[] = []; let requests = 0;
    while (queue.length) {
      this.signal.throwIfAborted();
      if (++requests > 4096) throw new HistoryUnavailable('The historical log provider has insufficient range coverage for this 30-day window.');
      const range = queue.pop()!;
      let data: any;
      try {
        if (this.real) await pace(this.logsKey, this.signal);
        data = await this.logsClient.request({ method: 'eth_getLogs', params: [{ address, topics, fromBlock: `0x${range.from.toString(16)}`, toBlock: `0x${range.to.toString(16)}` }] });
      } catch (error) {
        if (range.from === range.to || /429|rate.limit|unauthor|forbidden|personal token|archive requests|method.*(?:not found|not supported|unavailable)/i.test(String(error)) || (/invalid parameters/i.test(String(error)) && !/block.*(?:range|limit)|too many|response.*(?:large|size)/i.test(String(error)))) throw new HistoryUnavailable('Historical event discovery is unavailable from this chain’s log provider.');
        const mid = (range.from + range.to) / 2n;
        queue.push({ from: range.from, to: mid }, { from: mid + 1n, to: range.to }); continue;
      }
      if (!Array.isArray(data) || data.length >= 10000) {
        if (range.from === range.to) throw new HistoryUnavailable('Historical events exceed the provider’s complete response limit.');
        const mid = (range.from + range.to) / 2n; queue.push({ from: range.from, to: mid }, { from: mid + 1n, to: range.to }); continue;
      }
      for (const log of data) {
        if (!isAddress(log.address, { strict: false }) || log.address.toLowerCase() !== address.toLowerCase() || log.removed || !/^0x[\da-f]+$/i.test(log.blockNumber) || BigInt(log.blockNumber) < range.from || BigInt(log.blockNumber) > range.to || !Array.isArray(log.topics) || !log.topics.every((t: unknown) => typeof t === 'string' && /^0x[\da-f]{64}$/i.test(t)) || !/^0x[\da-f]+$/i.test(log.logIndex) || !/^0x[\da-f]{64}$/i.test(log.transactionHash)) throw new HistoryUnavailable('Historical event identities could not be verified.');
        logs.push(log);
      }
      if (logs.length > 150000) throw new HistoryUnavailable('This pool’s historical event volume exceeds the bounded analysis limit.');
    }
    logs.sort((a, b) => Number(BigInt(a.blockNumber) - BigInt(b.blockNumber)) || Number(BigInt(a.logIndex) - BigInt(b.logIndex)));
    if (new Set(logs.map(l => `${l.blockNumber}:${l.transactionHash}:${l.logIndex}`)).size !== logs.length) throw new HistoryUnavailable('The historical log provider returned duplicate events.');
    return logs;
  }
}
export type HistoricalPrice = { timestamp: number; price: number; source?: 'chainlink'; validUntil?: number };
export function historicalPriceAt(points: HistoricalPrice[], timestamp: number): number {
  let lo = 0, hi = points.length - 1;
  while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (points[mid].timestamp <= timestamp) lo = mid; else hi = mid - 1; }
  const a = points[lo], b = points[lo + 1];
  if (a?.source === 'chainlink') { if (timestamp < a.timestamp || timestamp > (a.validUntil ?? a.timestamp)) throw new HistoryUnavailable('Fresh Chainlink rounds do not cover the historical valuation window.'); return a.price; }
  if (!a || timestamp < a.timestamp || timestamp - a.timestamp > 3600 || (b && timestamp !== a.timestamp && b.timestamp - timestamp > 3600)) throw new HistoryUnavailable('Hourly historical USD prices do not cover the complete observation window.');
  if (timestamp === a.timestamp) return a.price;
  if (!b) return a.price; // Last completed hourly quote, at most one hour old.
  return a.price + (b.price - a.price) * (timestamp - a.timestamp) / (b.timestamp - a.timestamp);
}
const priceCache = new Map<string, { at: number; value: Promise<HistoricalPrice[]> }>();
export async function historicalPrices(network: NetworkId, address: Address, decimals: number, start: number, end: number, fetcher: typeof fetch = fetch) {
  try { const preferred = await historicalChainlinkPrices(network, address, start, end); if (preferred) return preferred; } catch { throw new HistoryUnavailable('Configured Chainlink USD price history could not be verified. Historical fee APR is unknown; another chain or market-price source was not substituted.'); }
  const native = address.toLowerCase() === zeroAddress;
  // DefiLlama's past prices are for one share, not for one stock token, which can stand for several.
  if (network === 'robinhood' && !native && (await robinhoodStockPrices(network, [address])).size) throw new HistoryUnavailable('Past prices of this Robinhood stock token are not available. Historical fee APR is unknown.');
  const key = native && network === 'arc' ? 'coingecko:usd-coin' : `${network === 'avalanche' ? 'avax' : network}:${(native ? networks[network].wrappedNative : address).toLowerCase()}`;
  const first = Math.floor(start / 3600) * 3600 - 3600, span = Math.ceil((end - first) / 3600) + 2, cacheKey = `${key}:${first}:${span}`;
  const cached = priceCache.get(cacheKey); if (cached && Date.now() - cached.at < 600000) return cached.value;
  const value = (async () => {
    const points: HistoricalPrice[] = [];
    // The public chart endpoint permits at most 500 observations per request.
    for (let offset = 0; offset < span; offset += 480) {
      let response: Response | undefined;
      for (let attempt = 0; attempt < 2; attempt++) {
        response = await fetcher(`https://coins.llama.fi/chart/${key}?start=${first + offset * 3600}&span=${Math.min(480, span - offset)}&period=1h&searchWidth=1h`, { signal: AbortSignal.timeout(30000), redirect: 'error' });
        if (response.ok || (response.status !== 429 && response.status < 500)) break;
        await response.body?.cancel();
      }
      if (!response?.ok) throw new HistoryUnavailable('The historical USD price service is unavailable.');
      const text = await response.text(); if (text.length > 2000000) throw new HistoryUnavailable('Historical price data exceeds its bounded response size.');
      const coin = JSON.parse(text)?.coins?.[key];
      if (!coin || typeof coin.confidence !== 'number' || coin.confidence < .9 || (!native && coin.decimals !== decimals) || !Array.isArray(coin.prices) || coin.prices.length > 500) throw new HistoryUnavailable('The historical USD price identity or confidence could not be verified.');
      points.push(...coin.prices.filter((p: HistoricalPrice) => p.timestamp <= Date.now() / 1000));
    }
    if (points.some((p, i) => !Number.isSafeInteger(p.timestamp) || !Number.isFinite(p.price) || p.price <= 0 || (i > 0 && p.timestamp <= points[i - 1].timestamp))) throw new HistoryUnavailable('Historical USD price observations are invalid.');
    historicalPriceAt(points, start); historicalPriceAt(points, end); return points;
  })();
  if (priceCache.size >= 64) priceCache.delete(priceCache.keys().next().value!);
  priceCache.set(cacheKey, { at: Date.now(), value }); value.catch(() => priceCache.delete(cacheKey)); return value;
}
