import { openPriceCache, steps, type Period, type PriceCache, type PriceStore } from './price-cache.js';
import { isNetworkId, type HistoryPlace } from '../../src/networks.js';
import type { NetworkId } from '../../src/types.js';
import { configuredTokenRegistry, type RegistryToken } from '../token-registry.js';
import type { ChainReads } from './chain-reads.js';
import config from '../../config/config.json' with { type: 'json' };
import { SHARE_READS, protocolDescriptions } from '../protocol-descriptions.js';
/**
 * USD prices for the rebuild.
 * - Market prices: DefiLlama hourly charts; where DefiLlama has no hourly points (it keeps them for a limited time),
 *   its 4-hour and daily series fill the gap, and the stretch is listed in `gaps` (never a silent flat price).
 * - BTC- and ETH-pegged tokens use one BTC (WBTC) or ETH (WETH) series, so switching between wrappers is not booked as profit.
 * - Yield-bearing tokens with an on-chain exchange rate (config/token-matches.json `_intrinsicOracles`, or a Chainlink
 *   "Exchange Rate" price oracle) are priced from that rate, sampled daily: DefiLlama's price for them lags the rate.
 *   Their growth is reported as yield, separately from market moves.
 */
const iso = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);
export interface PricePoint { t: number; p: number }
type Fetcher = typeof fetch;
const llamaChain: Partial<Record<NetworkId, string>> = { ethereum: 'ethereum', plasma: 'plasma', arbitrum: 'arbitrum', base: 'base', bsc: 'bsc', avalanche: 'avax', monad: 'monad', hyperevm: 'hyperliquid', robinhood: 'robinhood', polygon: 'polygon', optimism: 'optimism' };
const WETH = 'ethereum:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', WBTC = 'ethereum:0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
const byContract = new Map<string, { group: string; token: RegistryToken }>();
for (const [group, token] of Object.entries(configuredTokenRegistry)) for (const [network, address] of Object.entries(token.addresses)) if (address) byContract.set(`${network}:${address.toLowerCase()}`, { group, token });
export const registryEntry = (network: HistoryPlace, address: string) => byContract.get(`${network}:${address.toLowerCase()}`);
/** Exchange-rate source for a yield-bearing token: an on-chain value that only grows with the token's yield. */
export interface RateSource { network: NetworkId; kind: 'chainlink' | 'erc4626' | 'steth'; address: string; decimals: number; label: string }
export function rateSourceFor(network: NetworkId, address: string): RateSource | null {
  const entry = registryEntry(network, address); if (!entry) return null;
  // wstETH on every network: Lido's own stEthPerToken on Ethereum (archive reads there are reliable; L2 exchange-rate
  // feeds update about once a day and some L2 RPCs lag).
  if (entry.group === 'wstETH') return { network: 'ethereum', kind: 'steth', address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', decimals: 18, label: 'Lido wstETH stEthPerToken on Ethereum' };
  const savings = entry.token.category === 'Savings stablecoin' || entry.token.peg === 'Savings ETH' || entry.token.peg === 'Savings BTC';
  if (!savings) return null;
  for (const o of entry.token.intrinsicOracles ?? []) {
    if (o.kind === 'chainlink' && o.decimals !== undefined && !o.computed) return { network: o.network, kind: 'chainlink', address: o.address.toLowerCase(), decimals: o.decimals, label: o.label };
    if (o.kind === 'erc4626' && !o.vaultPath && !o.underlyingOracle) return { network: o.network, kind: 'erc4626', address: o.address.toLowerCase(), decimals: 18, label: o.label };
  }
  for (const o of entry.token.priceOracles ?? []) {
    const p = o as unknown as { network: NetworkId; kind: string; address: string; description?: string; decimals?: number; label: string };
    if (p.kind === 'chainlink' && /exchange rate/i.test(p.description ?? '') && p.decimals !== undefined) return { network: p.network, kind: 'chainlink', address: p.address.toLowerCase(), decimals: p.decimals, label: p.label };
  }
  return null;
}
/**
 * Earlier exchange-rate sources for when the first configured one did not exist yet (sUSDai's Chainlink exchange-rate
 * feed was deployed on 18 Jun 2026): the token's other `_intrinsicOracles` that read a plain ERC-4626 vault
 * (`convertToAssets`), such as the sUSDai vault on Arbitrum.
 */
export function rateFallbacksFor(network: NetworkId, address: string): RateSource[] {
  const entry = registryEntry(network, address), primary = rateSourceFor(network, address);
  if (!entry || !primary) return [];
  const others = (entry.token.intrinsicOracles ?? [])
    .filter(o => o.kind === 'erc4626' && !o.vaultPath && !o.underlyingOracle && !(o.network === primary.network && o.address.toLowerCase() === primary.address))
    .map(o => ({ network: o.network, kind: 'erc4626' as const, address: o.address.toLowerCase(), decimals: 18, label: o.label }));
  // Without one, the token's own contract, when it is a vault that says what a share is worth.
  const own = { network, kind: 'erc4626' as const, address: address.toLowerCase(), decimals: 18, label: 'the token’s own redemption rate' };
  return others.length || primary.kind === 'steth' || (primary.network === own.network && primary.address === own.address) ? others : [own];
}
export function seriesKey(network: NetworkId, address: string): string {
  // Arc gas and the ERC-20 facade both represent native Circle USDC.
  if (network === 'arc' && address.toLowerCase() === '0x3600000000000000000000000000000000000000') return 'ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const entry = registryEntry(network, address);
  if (entry?.token.peg === 'BTC') return WBTC;
  if (entry?.token.peg === 'ETH') return WETH;
  return llamaCoin(network, address);
}
/** The name DefiLlama knows a coin by. */
export const llamaCoin = (network: NetworkId, address: string) => `${llamaChain[network] ?? network}:${address.toLowerCase()}`;
/** A stretch of time one series is needed for. */
interface Window { key: string; from: number; to: number }
/** Requests that got an answer only later, and the stretches nobody answered for at all. */
interface Unanswered { later: number; lost: Window[] }
/** Waits before the second round of a request that failed four times: a busy provider needs longer than a few seconds. */
const LATER_WAITS = [5_000, 15_000, 30_000, 60_000];
async function llamaChart(windows: Window[], period: Period, fetcher: Fetcher, cache: PriceCache, unanswered: Unanswered) {
  const out = new Map<string, PricePoint[]>(), step = steps[period];
  const ranges = new Map<string, { from: number; until: number; keys: string[] }>();
  // Group identical missing intervals so new tokens never force a refetch of existing ones.
  for (const { key, from: start, to: end } of windows) {
    const until = start + (Math.ceil((end - start) / step) + 1) * step, list = out.get(key) ?? [];
    out.set(key, list);
    let from: number | undefined;
    for (let t = start; t <= until; t += step) {
      if (t < until) {
        const item = cache.get(period, key, t);
        if (!item) { from ??= t; continue; }
        if (item[1] !== null) list.push({ t: item[0], p: item[1] });
      }
      if (from !== undefined) {
        const id = from + ':' + t;
        const range = ranges.get(id) ?? { from, until: t, keys: [] };
        range.keys.push(key);
        ranges.set(id, range);
        from = undefined;
      }
    }
  }
  const requests: ((waits: number[]) => Promise<Window[]>)[] = [];
  for (const range of ranges.values()) for (let i = 0; i < range.keys.length; i += 15) {
    const batch = range.keys.slice(i, i + 15);
    // DefiLlama caps one request at 500 points in total, across all coins in it.
    const perCoin = Math.floor(500 / batch.length);
    for (let s = range.from; s < range.until; s += step * perCoin) requests.push(async waits => {
      const span = Math.min(perCoin, (range.until - s) / step);
      const url = `https://coins.llama.fi/chart/${batch.join(',')}?start=${s}&span=${span}&period=${period}&searchWidth=600`;
      let coins: Record<string, { prices: { timestamp: number; price: number }[] }> | undefined;
      for (let attempt = 0; attempt <= waits.length; attempt++) {
        try {
          const response = await fetcher(url, { signal: AbortSignal.timeout(30_000) });
          if (response.ok) {
            const body = await response.json();
            if (body?.coins && typeof body.coins === 'object' && !Array.isArray(body.coins)) { coins = body.coins; break; }
          }
        } catch { /* retry */ }
        if (attempt < waits.length) await new Promise(r => setTimeout(r, waits[attempt]));
      }
      if (!coins) return batch.map(key => ({ key, from: s, to: s + span * step })); // Never cache failed requests as empty history.
      for (const key of batch) {
        // DefiLlama omits unsupported coins from successful chart responses.
        const prices = Object.hasOwn(coins, key) ? coins[key]?.prices : [];
        if (!Array.isArray(prices)) continue;
        const slots = new Map<number, [number, number]>();
        let valid = true;
        for (const point of prices) {
          const t = s + Math.round((point?.timestamp - s) / step) * step;
          if (!Number.isInteger(point?.timestamp) || !Number.isFinite(point.price) || point.price <= 0 ||
              t < s || t >= s + span * step || Math.abs(t - point.timestamp) > 600) { valid = false; continue; }
          slots.set(t, [point.timestamp, point.price]);
        }
        for (let t = s; t < s + span * step; t += step) {
          const point = slots.get(t);
          if (point) out.get(key)!.push({ t: point[0], p: point[1] });
          if (point || valid) cache.put(period, key, t, point ?? null);
        }
      }
      return [];
    });
  }
  // A few at a time: a long history needs thousands of requests.
  const failed: typeof requests = [];
  await Promise.all(Array.from({ length: Math.min(4, requests.length) }, async () => { for (let next = requests.shift(); next; next = requests.shift()) if ((await next([1000, 2000, 4000])).length) failed.push(next); }));
  // What failed is asked again one by one, with longer pauses. Without an answer even then the provider is down: the rest gets one try each.
  let down = false;
  for (const next of failed) { const lost = await next(down ? [] : LATER_WAITS); if (lost.length) { down = true; unanswered.lost.push(...lost); } else unanswered.later++; }
  for (const [key, list] of out) out.set(key, list.sort((a, b) => a.t - b.t).filter((p, i) => p.t !== list[i - 1]?.t));
  return out;
}
const DAY = 86_400, dayOf = (t: number) => Math.floor(t / DAY) * DAY;
/** The coins themselves: quoted from 2013 on, years before their wrapped tokens on Ethereum existed. */
const COIN_ITSELF: Record<string, string> = { [WETH]: 'coingecko:ethereum', [WBTC]: 'coingecko:bitcoin' };
const FINE_DAYS = config.manifest.finePriceDays;
/** A coin with prices before and after, but none for longer than this, is asked for those days once more. */
const HOLE_DAYS = config.manifest.priceHoleDays;
const LEVEL_DAYS = config.manifest.savingsPriceDays, FIRST_DAYS = config.manifest.stablecoinFirstPriceDays;
const YEAR = 31_536_000, JUMP = config.manifest.maxRateJumpPercent / 100, MAX_APR = config.manifest.maxInterestAprPercent / 100;
/** Most a rate may rise between two samples: a small step (rates are updated in steps) plus the highest believed yield. */
const mostGrowth = (seconds: number) => 1 + JUMP + MAX_APR * Math.max(0, seconds) / YEAR;
/**
 * Exchange-rate samples a yield can explain (DeFiMon Manifest rule 12). A feed that was not live yet, or one wrong
 * answer, would otherwise turn into a huge false yield: single spikes are dropped, and going back from the newest
 * sample, so are samples the rate could not have grown from. A fall is kept, because a write-down is real.
 */
export function believableRates(points: PricePoint[]): PricePoint[] {
  const sorted = points.filter(p => Number.isFinite(p.p) && p.p > 0).sort((a, b) => a.t - b.t);
  const far = (a: PricePoint, b: PricePoint) => Math.max(a.p, b.p) / Math.min(a.p, b.p) > mostGrowth(b.t - a.t);
  const calm = sorted.filter((p, i) => { const a = sorted[i - 1], b = sorted[i + 1]; return !(a && b && far(a, p) && far(p, b) && !far(a, b)); });
  const kept: PricePoint[] = [];
  for (let i = calm.length - 1; i >= 0; i--) { const p = calm[i]!, next = kept[0]; if (!next || next.p / p.p <= mostGrowth(next.t - p.t)) kept.unshift(p); }
  return kept;
}
/** Market prices without one-sample spikes: a point more than half away from both neighbours, which agree with each other. */
export function withoutSpikes(points: PricePoint[]): PricePoint[] {
  const off = (a: number, b: number, limit: number) => Math.max(a, b) / Math.min(a, b) > limit;
  return points.filter((p, i) => { const a = points[i - 1], b = points[i + 1]; return !(a && b && off(p.p, a.p, 1.5) && off(p.p, b.p, 1.5) && !off(a.p, b.p, 1.1)); });
}
/** Tokens the wallet itself exchanged for each other (`<network>:<token>` → counter-token → the rates it got): the only ones a share value is read for. */
export type Exchanged = Map<string, Map<string, PricePoint[]>>;
/** When the wallet moved each token (`<network>:<token>`) and from when to when it had some: old prices are loaded for that time only. */
export type TokenUse = Map<string, { first: number; last: number; times: number[] }>;
/** What one token cost or paid in each of the wallet's own exchanges, in every coin on the other side (`<network>:<token>` → exchanges in time order). */
export type OwnTrades = Map<string, { t: number; bought: boolean; amount: number; per: Map<string, number> }[]>;
/** A share token without a market price, valued by what one share is worth in its underlying token. */
interface ShareSource { network: NetworkId; token: string; underlying: string; read: string; /** The contract that knows the worth of a share. */ at: string; label: string }
export function describedShare(network: NetworkId, token: string): ShareSource | null {
  for (const d of protocolDescriptions) for (const i of d.instruments) {
    const underlying = i.shareOf?.underlying[network];
    if (underlying && i.tokens?.[network]?.includes(token)) return { network, token, underlying, read: i.shareOf!.perShare, at: i.shareOf!.at?.[network] ?? token, label: `${d.name}: ${i.shareOf!.perShare} × underlying price` };
  }
  return null;
}
export function interpolate(points: PricePoint[], t: number): number | null {
  if (!points.length) return null;
  if (t <= points[0]!.t) return points[0]!.t - t > 3 * 86400 ? null : points[0]!.p;
  const last = points[points.length - 1]!; if (t >= last.t) return t - last.t > 3 * 86400 ? null : last.p;
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid]!.t <= t) lo = mid; else hi = mid; }
  const a = points[lo]!, b = points[hi]!; return a.p + (b.p - a.p) * (t - a.t) / (b.t - a.t);
}
/**
 * A dollar coin the wallet held a few days before anyone quoted it: its first quote (never an assumed $1), or null when
 * that came later than `manifest.stablecoinFirstPriceDays`. Other coins can move a lot before their first quote.
 */
export function firstQuote(points: PricePoint[], t: number): number | null {
  const first = points[0]; return first && t < first.t && first.t - t <= FIRST_DAYS * 86_400 ? first.p : null;
}
export interface PriceBook {
  price(network: HistoryPlace, token: string, t: number): number | null;
  /** Exchange rate (grows with yield) for yield-bearing tokens, else null. */
  rate(network: HistoryPlace, token: string, t: number): number | null;
  gaps: { token: string; from: number; to: number; filledWith: string }[];
  rateSources: Record<string, string>;
}
/** Downloads every series the rebuild needs. `tokens` are [network, address] pairs ("native" = wrapped native). */
export async function loadPrices(tokens: [NetworkId, string][], start: number, end: number, options: { wrappedNative: (n: NetworkId) => string; readsFor: (n: NetworkId) => ChainReads; blockAt: (n: NetworkId, t: number) => Promise<number>; fetcher?: Fetcher; priceStore?: PriceStore; log?: (message: string) => void;
  exchanged?: Exchanged; use?: TokenUse; trades?: OwnTrades }): Promise<PriceBook> {
  const fetcher = options.fetcher ?? fetch;
  const norm = (n: NetworkId, a: string) => a === 'native' ? options.wrappedNative(n) : a.toLowerCase();
  const described = new Map(tokens.flatMap(([n, a]) => { const s = describedShare(n, norm(n, a)); return s ? [[`${n}:${s.token}`, s] as const] : []; }));
  tokens = [...tokens, ...[...described.values()].map(s => [s.network, s.underlying] as [NetworkId, string])];
  const keys = [...new Set(tokens.map(([n, a]) => seriesKey(n, norm(n, a))))];
  const cache = await openPriceCache(options.priceStore, start - 31 * 86400, end + 2 * 86400, options.log ?? console.warn);
  // Hourly prices of many years and a hundred coins would take a day to download. Before the last `manifest.finePriceDays`
  // days a token gets one price a day while the wallet had it, and hourly prices on the days it moved.
  const fineFrom = Math.max(start, dayOf(end) - FINE_DAYS * DAY), long = fineFrom > start;
  const use = new Map(long ? options.use : []);
  const widen = (id: string, by: { first: number; last: number; times: number[] } | undefined) => { const own = use.get(id); if (by) use.set(id, { first: Math.min(own?.first ?? Infinity, by.first), last: Math.max(own?.last ?? 0, by.last), times: [...own?.times ?? [], ...by.times] }); };
  for (const s of described.values()) widen(`${s.network}:${s.underlying}`, use.get(`${s.network}:${s.token}`));
  /** From when to when a token's price is needed. A token whose moves are not known: for the whole history. */
  const spanOf = (n: NetworkId, token: string) => { const u = use.get(`${n}:${token}`); return { first: Math.max(start, dayOf(u?.first ?? start)), last: Math.min(end, u?.last ?? end), times: u?.times ?? [] }; };
  const spans = new Map<string, ReturnType<typeof spanOf>>();
  const need = (key: string, span: ReturnType<typeof spanOf>) => { const s = spans.get(key); spans.set(key, s ? { first: Math.min(s.first, span.first), last: Math.max(s.last, span.last), times: [...s.times, ...span.times] } : span); };
  for (const [n, a] of tokens) {
    const token = norm(n, a), span = spanOf(n, token), peg = registryEntry(n, token)?.token.peg; need(seriesKey(n, token), span);
    if (peg === 'Savings ETH' && keys.includes(WETH)) need(WETH, span); if (peg === 'Savings BTC' && keys.includes(WBTC)) need(WBTC, span);
  }
  if (long) for (const [key, coin] of Object.entries(COIN_ITSELF)) { const s = spans.get(key); if (s && s.first < fineFrom) spans.set(coin, { ...s, last: Math.min(s.last, fineFrom) }); }
  const fine = (span: ReturnType<typeof spanOf>) => span.last > fineFrom - 3 * DAY;
  const recent = [...spans].filter(([, s]) => fine(s)).map(([key, s]) => ({ key, from: Math.max(fineFrom, s.first) - DAY, to: Math.min(end, s.last + 2 * DAY) + 3600 }));
  const moved = [...spans].flatMap(([key, s]) => [...new Set(s.times.map(dayOf))].filter(d => d >= start && d < fineFrom).map(d => ({ key, from: d, to: d + DAY })));
  const unanswered: Unanswered = { later: 0, lost: [] };
  const days = [...spans].map(([key, s]) => ({ key, from: long ? s.first - 2 * DAY : start - 31 * DAY, to: long ? Math.min(end + DAY, s.last + 3 * DAY) : end + DAY }));
  const [hourly, coarse4, daily] = await Promise.all([llamaChart([...recent, ...moved], '1h', fetcher, cache, unanswered), llamaChart(recent, '4h', fetcher, cache, unanswered), llamaChart(days, '1d', fetcher, cache, unanswered)]);
  const join = (key: string, list: PricePoint[]) => daily.set(key, [...daily.get(key) ?? [], ...list].sort((a, b) => a.t - b.t).filter((p, i, l) => p.t !== l[i - 1]?.t));
  // An answer without prices is kept for a week, and a busy provider can give one by mistake. A coin with prices elsewhere
  // and none for a month is asked for that month again in every rebuild; only prices found this way are kept.
  const holes = days.flatMap(({ key, from, to }) => {
    const known = [hourly, coarse4, daily].flatMap(s => (s.get(key) ?? []).map(p => p.t)).filter(t => t > from && t < to).sort((a, b) => a - b), edges = [from, ...known, Math.min(to, end)];
    return known.length ? edges.slice(1).flatMap((t, i) => t - edges[i]! > HOLE_DAYS * DAY ? [{ key, from: dayOf(edges[i]!) + DAY, to: dayOf(t) - DAY }] : []) : [];
  });
  let filled = 0;
  for (const [key, list] of await llamaChart(holes, '1d', fetcher, { ...cache, get: () => undefined, put: (period, id, t, point) => { if (point) cache.put(period, id, t, point); } }, unanswered)) { if (list.length) filled++; join(key, list); }
  // Shares nobody quoted when the wallet got them (a lending vault's receipt, for example): worth what the contract pays per
  // share. Only for a token the wallet itself exchanged for that underlying, so an airdropped token cannot name its own price.
  const shares = new Map<string, ShareSource>(described);
  for (const [n, a] of tokens) {
    const token = norm(n, a), id = `${n}:${token}`, counter = options.exchanged?.get(id);
    if (!counter || shares.has(id) || rateSourceFor(n, token)) continue;
    const span = spanOf(n, token);
    const quotedFrom = Math.min(...[hourly, daily].map(s => s.get(seriesKey(n, token))?.[0]?.t ?? Infinity)), usedFrom = Math.min(...[...counter.values()].flat().map(p => p.t), end);
    if (quotedFrom <= Math.max(start, usedFrom, span.first)) continue;
    const reads = options.readsFor(n), underlying = await reads.erc4626Asset(token).catch(() => null);
    if (!underlying || !counter.has(underlying)) continue;
    for (const read of SHARE_READS) if (await reads.shareAssets(token, read, 10n ** 18n, 'latest').catch(() => null)) { shares.set(id, { network: n, token, underlying, read, at: token, label: `${read} × underlying price` }); break; }
  }
  // A token nobody quoted at all is worth what the wallet itself paid and got for it, so the coins it paid with need a price
  // for as long as the wallet had the token.
  const quoted = (key: string, t: number) => [hourly, daily].some(s => { const list = s.get(key) ?? []; return list.some(p => Math.abs(p.t - t) < 2 * DAY); });
  const own = new Map<string, NonNullable<ReturnType<OwnTrades['get']>>>(), counters: Window[] = [];
  for (const [n, a] of tokens) {
    const token = norm(n, a), id = `${n}:${token}`; if (own.has(id) || shares.has(id)) continue;
    const all = options.trades?.get(id) ?? [], most = Math.max(...all.map(x => x.amount), 0), list = all.filter(x => x.amount > most / 1000);
    if (!list.some(x => x.bought) || !list.some(x => !x.bought) || list.every(x => quoted(seriesKey(n, token), x.t))) continue;
    own.set(id, list); if (long) for (const coin of new Set(list.flatMap(x => [...x.per.keys()]))) counters.push({ key: seriesKey(n, norm(n, coin)), from: dayOf(list[0]!.t) - DAY, to: list.at(-1)!.t + DAY });
  }
  for (const [key, list] of await llamaChart(counters, '1d', fetcher, cache, unanswered)) join(key, list);
  await cache.flush();
  options.log?.(`Price requests: ${unanswered.later} answered only at a later try, ${unanswered.lost.length} coin stretches without an answer; ${holes.length} long holes asked again, ${filled} of them now have prices`);
  const gaps: PriceBook['gaps'] = [], merged = new Map<string, PricePoint[]>();
  for (const key of new Set(unanswered.lost.map(w => w.key))) {
    const own = unanswered.lost.filter(w => w.key === key);
    gaps.push({ token: key, from: Math.min(...own.map(w => w.from)), to: Math.min(end, Math.max(...own.map(w => w.to))), filledWith: 'the nearest known prices: DefiLlama did not answer, the next rebuild asks again' });
  }
  for (const key of keys) {
    const h = hourly.get(key) ?? [], f = [...(coarse4.get(key) ?? []), ...(daily.get(key) ?? [])].sort((a, b) => a.t - b.t);
    // Days with hourly prices in the old part of a long history are islands: daily prices stay between them.
    const hours = new Set(long ? h.map(p => Math.round(p.t / 3600)) : []), firstHourly = h.find(p => p.t >= fineFrom - DAY)?.t ?? Infinity, points = [...f.filter(p => p.t < firstHourly - 3600 && !hours.has(Math.round(p.t / 3600))), ...h];
    const coin = COIN_ITSELF[key], early = coin ? [...hourly.get(coin) ?? [], ...daily.get(coin) ?? []] : [];
    if (early.length) { const near = new Set(points.map(p => Math.round(p.t / 21_600))); points.push(...early.filter(p => ![-1, 0, 1].some(d => near.has(Math.round(p.t / 21_600) + d)))); }
    if (!long && firstHourly > start + 6 * 3600 && f.length) gaps.push({ token: key, from: start, to: Math.min(firstHourly, end), filledWith: '4-hour and daily DefiLlama prices' });
    merged.set(key, withoutSpikes(points.sort((a, b) => a.t - b.t)));
  }
  // Exchange rates, sampled once a day on the network of their source.
  const sourceSpans = new Map<string, { first: number; last: number }>();
  for (const [n, a] of tokens) { const token = norm(n, a), src = rateSourceFor(n, token); if (!src) continue; const id = `${src.network}:${src.address}`, s = spanOf(n, token), o = sourceSpans.get(id); sourceSpans.set(id, { first: Math.min(s.first, o?.first ?? Infinity), last: Math.max(s.last, o?.last ?? 0) }); }
  const rates = new Map<string, PricePoint[]>(), labels = new Map<string, string>(), rateSources: Record<string, string> = {};
  for (const [n, a] of tokens) {
    const token = norm(n, a), src = rateSourceFor(n, token); if (!src) continue;
    const id = `${src.network}:${src.address}`;
    if (rates.has(id)) { rateSources[`${n}:${token}`] = labels.get(id)!; continue; }
    let label = src.label;
    // A past day's exchange rate never changes, so it is kept with the shared price files.
    const sample = async (s: RateSource, time: number) => {
      const key = `rate@checked-block:${s.network}:${s.address}`, whole = time % 86400 === 0, saved = whole ? cache.get('1d', key, time) : undefined; if (saved) return saved[1];
      const reads = options.readsFor(s.network), block = await options.blockAt(s.network, time).catch(() => null); if (block === null) return null;
      const raw = s.kind === 'chainlink' ? await reads.latestAnswer(s.address, block) : s.kind === 'steth' ? await reads.stEthPerToken(s.address, block) : await reads.convertToAssets(s.address, 10n ** 18n, block);
      const value = raw !== null && raw > 0n ? Number(raw) / 10 ** s.decimals : null;
      if (whole) cache.put('1d', key, time, value === null ? null : [time, value]);
      return value;
    };
    // One sample a day, one a week in the old part of a long history, read together (the RPC client limits how many run at once).
    const daysOf = (from: number, until: number) => { const out: number[] = []; for (let t = from; t < until; t += t < fineFrom - 30 * DAY ? 7 * DAY : DAY) out.push(t); return out; };
    const known = async (s: RateSource, times: number[], read = sample) => (await Promise.all(times.map(async t => ({ t, p: await read(s, t) })))).filter((x): x is PricePoint => x.p !== null);
    const span = sourceSpans.get(id)!, first = long ? Math.max(start - 30 * DAY, span.first - 2 * DAY) : start - 30 * DAY, closing = Math.min(end, span.last + (long ? 3 * DAY : 0));
    let points = await known(src, [...new Set(daysOf(first, closing + 86400 + 1).map(t => Math.min(t, closing)))]);
    const believed = believableRates(points);
    if (believed.length < points.length) { label = `${label}; ${points.length - believed.length} impossible values left out`; options.log?.(`${n}:${token}: ${points.length - believed.length} exchange-rate values left out (${src.label})`); points = believed; }
    // The source may be younger than the window (it returns nothing before it was deployed): fill the earlier days from
    // the token's own vault, scaled to meet the source on its first day so the joined series has no jump.
    const startsAt = points[0]?.t ?? Infinity;
    if (startsAt > first + 2 * 86400) for (const fb of rateFallbacksFor(n, token)) {
      const joinAt = Math.min(startsAt, closing), join = await sample(fb, joinAt).catch(() => null); if (join === null) continue;
      const scale = points.length ? points[0]!.p / join : 1, early = (await known(fb, daysOf(first, joinAt), (s, t) => sample(s, t).catch(() => null))).map(x => ({ t: x.t, p: x.p * scale }));
      if (!early.length) continue;
      points = believableRates([...early, ...points]); label = `${src.label}; before ${iso(startsAt === Infinity ? end : startsAt)}: ${fb.label}`;
      break;
    }
    rates.set(id, points); labels.set(id, label); rateSources[`${n}:${token}`] = label;
  }
  await cache.flush();
  // Share values change slowly: one sample a week, the first and last day, and what the wallet itself got per share. A small
  // vault's value per share can double when its only depositor leaves and comes back; the wallet's own rate proves that.
  const shareRates = new Map<string, PricePoint[]>();
  await Promise.all([...shares].map(async ([id, s]) => {
    const reads = options.readsFor(s.network), unit = 10 ** ((await reads.token(s.token)).decimals), assetUnit = 10 ** ((await reads.token(s.underlying)).decimals);
    const span = spanOf(s.network, s.token), times: number[] = []; for (let t = span.first - 7 * DAY; t < span.last + 7 * DAY; t += 7 * DAY) times.push(Math.min(t, end));
    const points = (await Promise.all([...new Set(times)].map(async t => {
      const block = await options.blockAt(s.network, t).catch(() => null), raw = block === null ? null : await reads.shareAssets(s.at, s.read, BigInt(unit), block).catch(() => null);
      return raw ? [{ t, p: Number(raw) / assetUnit }] : [];
    }))).flat();
    const got = options.exchanged?.get(id)?.get(s.underlying) ?? [], series = got.length ? [...points, ...got].sort((a, b) => a.t - b.t) : believableRates(points);
    if (series.length) { shareRates.set(id, series); rateSources[id] = s.label; }
  }));
  const rateOf = (n: NetworkId, token: string) => { const share = shareRates.get(`${n}:${token}`); if (share) return share; const s = rateSourceFor(n, token); return s ? rates.get(`${s.network}:${s.address}`) ?? null : null; };
  /** What a Savings ETH or BTC token's rate is counted in; dollar tokens need none. */
  const pegSeries = (n: NetworkId, token: string) => { const peg = registryEntry(n, token)?.token.peg; return peg === 'Savings ETH' ? merged.get(WETH) ?? [] : peg === 'Savings BTC' ? merged.get(WBTC) ?? [] : null; };
  /**
   * How a savings token's market price compares with its exchange rate: the middle value of the last days, not the
   * closing sample. DefiLlama can jump between the redemption value and a thin pool's price from hour to hour (USD3:
   * $1.197 and $1.176), and the whole history hangs on this one figure.
   */
  const levels = new Map<string, number | null>();
  const levelOf = (id: string, end: number, series: PricePoint[], r: PricePoint[], peg: PricePoint[] | null) => {
    if (!levels.has(id)) {
      const ratio = (x: PricePoint) => { const k = interpolate(r, x.t), b = peg ? interpolate(peg, x.t) : 1; return k && b ? x.p / (k * b) : null; };
      const last = interpolate(series, end), recent = series.filter(x => x.t > end - LEVEL_DAYS * 86_400 && x.t <= end), middle = (points: PricePoint[]) => { const found = points.map(ratio).filter((v): v is number => v !== null).sort((a, b) => a - b); return found.length ? found[Math.floor((found.length - 1) / 2)]! : null; };
      // Nobody quoted it in those days (sfrxETH, for one): what it was quoted at while the wallet
      // had it. With hardly a quote at all, a share of ETH or BTC is worth its exchange rate.
      const ever = series.filter(x => x.t <= end);
      levels.set(id, middle(recent.length ? recent : last ? [{ t: end, p: last }] : []) ?? (ever.length >= LEVEL_DAYS ? middle(ever) : peg ? 1 : null));
    }
    return levels.get(id)!;
  };
  /** A token without any quote: what the wallet itself paid and got per token, in the coins on the other side at their price of that moment. Between two exchanges it moves evenly from the one to the other. */
  const ownValue = (n: NetworkId, token: string, t: number, asking: Set<string>): number | null => {
    const id = `${n}:${token}`, list = own.get(id); if (!list || asking.has(id) || t < list[0]!.t - DAY || t > list.at(-1)!.t + DAY) return null;
    const inside = new Set(asking).add(id), worth = (x: (typeof list)[number]) => { let sum = 0; for (const [coin, amount] of x.per) { const p = quote(n, coin, t, inside); if (p === null) return null; sum += amount * p; } return sum; };
    let next = list.findIndex(x => x.t >= t); if (next < 0) next = list.length - 1;
    const b = list[next]!, a = list[Math.max(0, next - 1)]!, before = worth(a), after = worth(b);
    if (before === null || after === null) return before ?? after;
    return b.t === a.t ? after : before + (after - before) * Math.min(1, Math.max(0, (t - a.t) / (b.t - a.t)));
  };
  for (const id of own.keys()) rateSources[id] ??= 'what the wallet itself paid and got for it';
  const book: PriceBook = {
    gaps, rateSources,
    rate(n, a, t) { if (!isNetworkId(n)) return null; const r = rateOf(n, norm(n, a)); return r ? interpolate(r, t) : null; },
    price(n, a, t) { return a === 'usd' ? 1 : !isNetworkId(n) ? null : quote(n, a, t, new Set()); },
  };
  function quote(n: NetworkId, a: string, t: number, asking: Set<string>): number | null {
    const token = norm(n, a), share = shareRates.get(`${n}:${token}`);
    if (share) { const k = interpolate(share, t), p = quote(n, shares.get(`${n}:${token}`)!.underlying, t, asking); return k === null || p === null ? null : k * p; }
    const series = merged.get(seriesKey(n, token)) ?? [], r = rateOf(n, token);
    if (r?.length) {
      const k = interpolate(r, t), peg = pegSeries(n, token), pegT = peg ? interpolate(peg, t) : 1, level = levelOf(`${n}:${token}`, spanOf(n, token).last, series, r, peg);
      if (k && pegT && level) return level * k * pegT;
    }
    return interpolate(series, t) ?? (registryEntry(n, token)?.token.category === 'Stablecoin' ? firstQuote(series, t) : null) ?? ownValue(n, token, t, asking);
  }
  return book;
}
