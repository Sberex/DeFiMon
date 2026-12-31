import type { CoinPrice, CoinPrices, Follows, GuardCoin } from './wallet-guard.js';
import { usualDue } from './wallet-guard.js';
/** Prices for the alert "A coin loses its price", from DefiLlama. The questions name coins, never a wallet. */
const HOST = 'https://coins.llama.fi', HOURS = 168, AT_ONCE = 6, IN_ONE = 40;
/** A price older than this says nothing about now. */
const FRESH_MS = 2 * 3_600_000;
const REFERENCE: Record<Exclude<Follows, 'USD'>, string> = { BTC: 'coingecko:bitcoin', ETH: 'coingecko:ethereum' };
const middle = (list: number[]) => { const s = [...list].sort((a, b) => a - b), i = s.length >> 1; return s.length % 2 ? s[i]! : (s[i - 1]! + s[i]!) / 2; };
export async function readCoinPrices(coins: Pick<GuardCoin, 'source' | 'follows' | 'usual'>[], fetcher: typeof fetch = fetch, now: () => number = Date.now): Promise<CoinPrices> {
  const out = { now: new Map<string, CoinPrice>(), usual: new Map<string, number>() }; if (!coins.length) return out;
  const ask = async (path: string): Promise<any> => {
    const r = await fetcher(`${HOST}${path}`, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (!r.ok) throw new Error('Coin prices are not available'); return (await r.json())?.coins ?? {};
  };
  const names = [...new Set([...coins.map(c => c.source), ...coins.flatMap(c => c.follows === 'USD' ? [] : [REFERENCE[c.follows]])])];
  const groups = Array.from({ length: Math.ceil(names.length / IN_ONE) }, (_, i) => names.slice(i * IN_ONE, (i + 1) * IN_ONE));
  const current: Record<string, { price?: number; timestamp?: number }> = Object.assign({}, ...await Promise.all(groups.map(g => ask(`/prices/current/${g.join(',')}?searchWidth=2h`).catch(() => ({})))));
  const priceOf = (name: string) => { const p = current[name]; return p && typeof p.price === 'number' && p.price > 0 && typeof p.timestamp === 'number' && now() - p.timestamp * 1000 < FRESH_MS ? { price: p.price, at: p.timestamp * 1000 } : null; };
  for (const c of coins) {
    const own = priceOf(c.source), base = c.follows === 'USD' ? { price: 1, at: Infinity } : priceOf(REFERENCE[c.follows]);
    if (own && base) out.now.set(c.source, { price: own.price / base.price, at: new Date(Math.min(own.at, base.at)).toISOString() });
  }
  // The usual price changes slowly, so it is asked only every few hours.
  const due = coins.filter(c => usualDue(c, now())), charts = new Map<string, Promise<Map<number, number>>>(), start = Math.floor(now() / 3_600_000) * 3600 - HOURS * 3600;
  const chart = (name: string) => { let c = charts.get(name); if (!c) charts.set(name, c = ask(`/chart/${name}?start=${start}&span=${HOURS}&period=1h&searchWidth=30m`).then(all => new Map((all[name]?.prices ?? []).filter((p: any) => p?.price > 0).map((p: any) => [Math.round(p.timestamp / 3600), p.price] as const)))); return c; };
  const queue = [...due];
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
    for (let c = queue.shift(); c; c = queue.shift()) {
      try {
        const [own, base] = await Promise.all([chart(c.source), c.follows === 'USD' ? null : chart(REFERENCE[c.follows])]);
        const past = [...own].flatMap(([hour, price]) => base ? base.has(hour) ? [price / base.get(hour)!] : [] : [price]);
        if (past.length >= 24) out.usual.set(c.source, middle(past));
      } catch { /* The last usual price stays. */ }
    }
  }));
  return out;
}
