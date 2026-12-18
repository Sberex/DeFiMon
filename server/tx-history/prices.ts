import type { NetworkId } from '../../src/types.js';
import { configuredTokenRegistry, type RegistryToken } from '../token-registry.js';
import type { ChainReads } from './chain-reads.js';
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
const llamaChain: Partial<Record<NetworkId, string>> = { ethereum: 'ethereum', plasma: 'plasma', arbitrum: 'arbitrum', base: 'base', bsc: 'bsc', avalanche: 'avax', monad: 'monad', hyperevm: 'hyperliquid' };
const WETH = 'ethereum:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', WBTC = 'ethereum:0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
const byContract = new Map<string, { group: string; token: RegistryToken }>();
for (const [group, token] of Object.entries(configuredTokenRegistry)) for (const [network, address] of Object.entries(token.addresses)) if (address) byContract.set(`${network}:${address.toLowerCase()}`, { group, token });
export const registryEntry = (network: NetworkId, address: string) => byContract.get(`${network}:${address.toLowerCase()}`);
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
  return (entry.token.intrinsicOracles ?? [])
    .filter(o => o.kind === 'erc4626' && !o.vaultPath && !o.underlyingOracle && !(o.network === primary.network && o.address.toLowerCase() === primary.address))
    .map(o => ({ network: o.network, kind: 'erc4626' as const, address: o.address.toLowerCase(), decimals: 18, label: o.label }));
}
export function seriesKey(network: NetworkId, address: string): string {
  // Arc gas and the ERC-20 facade both represent native Circle USDC.
  if (network === 'arc' && address.toLowerCase() === '0x3600000000000000000000000000000000000000') return 'ethereum:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
  const entry = registryEntry(network, address);
  if (entry?.token.peg === 'BTC') return WBTC;
  if (entry?.token.peg === 'ETH') return WETH;
  return `${llamaChain[network] ?? network}:${address.toLowerCase()}`;
}
async function llamaChart(keys: string[], start: number, end: number, period: '1h' | '4h' | '1d', fetcher: Fetcher): Promise<Map<string, PricePoint[]>> {
  const out = new Map<string, PricePoint[]>(), step = { '1h': 3600, '4h': 14400, '1d': 86400 }[period];
  for (let i = 0; i < keys.length; i += 15) {
    const batch = keys.slice(i, i + 15);
    // DefiLlama caps one request at 500 points in total, across all coins in it.
    const perCoin = Math.floor(500 / batch.length);
    for (let s = start; s < end; s += step * perCoin) {
      const span = Math.min(perCoin, Math.ceil((end - s) / step) + 1);
      const url = `https://coins.llama.fi/chart/${batch.join(',')}?start=${s}&span=${span}&period=${period}&searchWidth=600`;
      let body: { coins?: Record<string, { prices: { timestamp: number; price: number }[] }> } = {};
      for (let attempt = 0; attempt < 4; attempt++) {
        try { const r = await fetcher(url, { signal: AbortSignal.timeout(30_000) }); if (r.ok) { body = await r.json() as typeof body; break; } } catch { /* retry */ }
        await new Promise(r => setTimeout(r, 1000 * 2 ** attempt));
      }
      for (const [k, v] of Object.entries(body.coins ?? {})) { const list = out.get(k) ?? []; list.push(...v.prices.map(x => ({ t: x.timestamp, p: x.price }))); out.set(k, list); }
    }
  }
  for (const list of out.values()) list.sort((a, b) => a.t - b.t);
  return out;
}
export function interpolate(points: PricePoint[], t: number): number | null {
  if (!points.length) return null;
  if (t <= points[0]!.t) return points[0]!.t - t > 3 * 86400 ? null : points[0]!.p;
  const last = points[points.length - 1]!; if (t >= last.t) return t - last.t > 3 * 86400 ? null : last.p;
  let lo = 0, hi = points.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (points[mid]!.t <= t) lo = mid; else hi = mid; }
  const a = points[lo]!, b = points[hi]!; return a.p + (b.p - a.p) * (t - a.t) / (b.t - a.t);
}
export interface PriceBook {
  price(network: NetworkId, token: string, t: number): number | null;
  /** Exchange rate (grows with yield) for yield-bearing tokens, else null. */
  rate(network: NetworkId, token: string, t: number): number | null;
  gaps: { token: string; from: number; to: number; filledWith: string }[];
  rateSources: Record<string, string>;
}
/** Downloads every series the rebuild needs. `tokens` are [network, address] pairs ("native" = wrapped native). */
export async function loadPrices(tokens: [NetworkId, string][], start: number, end: number, options: { wrappedNative: (n: NetworkId) => string; readsFor: (n: NetworkId) => ChainReads; blockAt: (n: NetworkId, t: number) => Promise<number>; fetcher?: Fetcher }): Promise<PriceBook> {
  const fetcher = options.fetcher ?? fetch;
  const norm = (n: NetworkId, a: string) => a === 'native' ? options.wrappedNative(n) : a.toLowerCase();
  const keys = [...new Set(tokens.map(([n, a]) => seriesKey(n, norm(n, a))))];
  const [hourly, coarse4, daily] = await Promise.all([llamaChart(keys, start - 86400, end + 3600, '1h', fetcher), llamaChart(keys, start - 86400, end + 3600, '4h', fetcher), llamaChart(keys, start - 31 * 86400, end + 86400, '1d', fetcher)]);
  const gaps: PriceBook['gaps'] = [], merged = new Map<string, PricePoint[]>();
  for (const key of keys) {
    const h = hourly.get(key) ?? [], f = [...(coarse4.get(key) ?? []), ...(daily.get(key) ?? [])].sort((a, b) => a.t - b.t);
    const firstHourly = h[0]?.t ?? Infinity, points = [...f.filter(p => p.t < firstHourly - 3600), ...h];
    if (firstHourly > start + 6 * 3600 && f.length) gaps.push({ token: key, from: start, to: Math.min(firstHourly, end), filledWith: '4-hour and daily DefiLlama prices' });
    merged.set(key, points.sort((a, b) => a.t - b.t));
  }
  // Exchange rates, sampled once a day on the network of their source.
  const rates = new Map<string, PricePoint[]>(), labels = new Map<string, string>(), rateSources: Record<string, string> = {};
  for (const [n, a] of tokens) {
    const token = norm(n, a), src = rateSourceFor(n, token); if (!src) continue;
    const id = `${src.network}:${src.address}`;
    if (rates.has(id)) { rateSources[`${n}:${token}`] = labels.get(id)!; continue; }
    let label = src.label;
    const sample = async (s: RateSource, time: number) => {
      const reads = options.readsFor(s.network), block = await options.blockAt(s.network, time).catch(() => null); if (block === null) return null;
      const raw = s.kind === 'chainlink' ? await reads.latestAnswer(s.address, block) : s.kind === 'steth' ? await reads.stEthPerToken(s.address, block) : await reads.convertToAssets(s.address, 10n ** 18n, block);
      return raw !== null && raw > 0n ? Number(raw) / 10 ** s.decimals : null;
    };
    const first = start - 30 * 86400, points: PricePoint[] = [];
    for (let t = first; t <= end + 86400; t += 86400) { const time = Math.min(t, end), p = await sample(src, time); if (p !== null) points.push({ t: time, p }); }
    // The source may be younger than the window (it returns nothing before it was deployed): fill the earlier days from
    // the token's own vault, scaled to meet the source on its first day so the joined series has no jump.
    const startsAt = points[0]?.t ?? Infinity;
    if (startsAt > first + 2 * 86400) for (const fb of rateFallbacksFor(n, token)) {
      const joinAt = Math.min(startsAt, end), join = await sample(fb, joinAt).catch(() => null); if (join === null) continue;
      const scale = points.length ? points[0]!.p / join : 1, early: PricePoint[] = [];
      for (let t = first; t < joinAt; t += 86400) { const p = await sample(fb, t).catch(() => null); if (p !== null) early.push({ t, p: p * scale }); }
      if (!early.length) continue;
      points.unshift(...early); label = `${src.label}; before ${iso(startsAt === Infinity ? end : startsAt)}: ${fb.label}`;
      break;
    }
    rates.set(id, points); labels.set(id, label); rateSources[`${n}:${token}`] = label;
  }
  const rateOf = (n: NetworkId, token: string) => { const s = rateSourceFor(n, token); return s ? rates.get(`${s.network}:${s.address}`) ?? null : null; };
  return {
    gaps, rateSources,
    rate(n, a, t) { const r = rateOf(n, norm(n, a)); return r ? interpolate(r, t) : null; },
    price(n, a, t) {
      if (a === 'usd') return 1;
      const token = norm(n, a), series = merged.get(seriesKey(n, token)) ?? [], r = rateOf(n, token);
      if (r?.length) {
        // Anchor the rate-based price to DefiLlama at the end of the window, where its price is current.
        const entry = registryEntry(n, token), kEnd = interpolate(r, end), k = interpolate(r, t);
        if (kEnd && k) {
          if (entry?.token.peg === 'Savings ETH' || entry?.token.peg === 'Savings BTC') {
            const peg = merged.get(entry.token.peg === 'Savings ETH' ? WETH : WBTC) ?? [], pegEnd = interpolate(peg, end), pegT = interpolate(peg, t), pEnd = interpolate(series, end);
            if (pegEnd && pegT && pEnd) return pegT * (pEnd / pegEnd) * (k / kEnd);
          } else { const pEnd = interpolate(series, end); if (pEnd) return pEnd * k / kEnd; }
        }
      }
      return interpolate(series, t);
    },
  };
}
