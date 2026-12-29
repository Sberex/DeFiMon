import { day, iso } from '../../src/prediction-markets/shared.js';
import { limits, type Facts, type Sale, type SignsAnswer } from '../../src/prediction-markets/signs.js';
import { numeric } from './catalog.js';
import { readPublic, type Read } from './sources.js';

/** Polymarket's names of the bets. They end on 31 December 2027: replace them with the bets of a later year then. */
export const bets = {
  btcBroken: 'bitcoin-cryptography-broken-by-december-31-2027',
  ethBroken: 'ethereum-cryptography-broken-by-december-31-2027',
  btcUpgrade: 'bitcoin-quantum-resistant-upgrade-activated-by-december-31-2027',
  ethUpgrade: 'ethereum-quantum-resistant-signature-upgrade-activated-by-december-31-2027',
};
export type ReadPage = (url: string, signal: AbortSignal) => Promise<string>;
export const readPage: ReadPage = async (url, signal) => {
  // The site turns away clients without a name.
  const headers = { 'User-Agent': 'fund-flow-reader' };
  const response = await fetch(url, { headers, signal, redirect: 'error' });
  if (!response.ok) throw Error('Page unavailable');
  return response.text();
};
const round = (v: number, digits: number) => Number(v.toFixed(digits));
const strings = (v: unknown): unknown[] => {
  const x = typeof v === 'string' ? JSON.parse(v) : v;
  if (!Array.isArray(x)) throw Error('Unexpected bet');
  return x;
};

type Bet = { percent: number; token: string };
async function readBet(slug: string, read: Read, signal: AbortSignal): Promise<Bet> {
  const m = (await read('https://gamma-api.polymarket.com/markets/slug/' + slug, signal)) as Record<string, unknown>;
  const yes = strings(m.outcomes).indexOf('Yes');
  const price = numeric(strings(m.outcomePrices)[yes]);
  const token = strings(m.clobTokenIds)[yes];
  if (m.slug !== slug || price === null || price < 0 || price > 1 || typeof token !== 'string')
    throw Error('Unexpected bet');
  return { percent: round(100 * price, 1), token };
}
/** Prices of the last days. Polymarket leaves out quiet hours, so gaps are normal: the last price stays valid. */
export async function readBetWeek(bet: Bet, now: number, read: Read, signal: AbortSignal) {
  const from = now - limits.brokenBetDays * day;
  const query = new URLSearchParams({
    token_id: bet.token,
    // Some days more, to find the price that was valid when the week started. One call covers 15 days at most.
    start: String(Math.floor(Math.max(from - 7 * day, now - 15 * day) / 1000)),
    end: String(Math.floor(now / 1000)),
    bucketSeconds: '3600',
    limit: '500',
  });
  const raw = (await read('https://data-api.polymarket.com/v2/prices-history?' + query, signal)) as {
    data: { timestamp: number; price: number }[];
  };
  const points = raw.data
    .map((p) => ({ at: 1000 * numeric(p.timestamp)!, percent: 100 * numeric(p.price)! }))
    .filter((p) => p.at <= now && Number.isFinite(p.percent))
    .sort((a, b) => a.at - b.at);
  const before = points.filter((p) => p.at <= from).slice(-1);
  const seen = [...before, ...points.filter((p) => p.at > from)];
  const values = [...seen.map((p) => p.percent), bet.percent];
  return {
    now: bet.percent,
    low: round(Math.min(...values), 1),
    high: round(Math.max(...values), 1),
    wholeWeek: before.length > 0,
  };
}
async function readSales(company: string, coin: string, now: number, read: Read, signal: AbortSignal) {
  const raw = (await read(
    `https://api.coingecko.com/api/v3/public_treasury/${company}/transaction_history?per_page=50`,
    signal,
  )) as { transactions: { date: number; coin_id: string; type: string; holding_net_change: number }[] };
  const all = raw.transactions
    .filter((t) => t.coin_id === coin && numeric(t.date) !== null && numeric(t.holding_net_change) !== null)
    .map((t): Sale & { at: number } => ({
      at: t.date,
      date: iso(t.date).slice(0, 10),
      change: t.holding_net_change,
      sold: t.type === 'sell' || t.holding_net_change < 0,
    }))
    .sort((a, b) => b.at - a.at);
  if (!all.length) throw Error('No reports');
  const sale = all.find((t) => t.sold && t.at > now - limits.saleDays * day);
  const { date, change, sold } = sale ?? all[0];
  return { shown: { date, change, sold }, recent: !!sale };
}
/** Daily net money into all US Bitcoin funds, from the data inside DefiLlama's page about these funds. */
export function parseFunds(html: string, now: number): NonNullable<Facts['funds']> {
  const text = /<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s.exec(html)?.[1];
  const flows = text && JSON.parse(text)?.props?.pageProps?.flows?.data?.flows;
  if (!flows || typeof flows !== 'object') throw Error('Unexpected page');
  const days = Object.values(flows as Record<string, { date: number; Bitcoin?: number }>)
    .map((r) => ({ at: 1000 * r.date, usd: numeric(r.Bitcoin) }))
    .filter((r): r is { at: number; usd: number } => Number.isFinite(r.at) && r.at <= now && r.usd !== null)
    .sort((a, b) => a.at - b.at);
  const last = days.at(-1);
  if (!last || last.at < now - limits.fundsOldestDays * day) throw Error('Old fund data');
  const sum = (rows: typeof days) => rows.reduce((total, r) => total + r.usd, 0);
  const date = new Date(now);
  const months = Array.from({ length: limits.inflowMonths }, (_, i) =>
    iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - limits.inflowMonths + i, 1)).slice(0, 7),
  ).map((month) => {
    const rows = days.filter((r) => iso(r.at).startsWith(month));
    if (!rows.length) throw Error('Month missing');
    return { month, usd: sum(rows) };
  });
  return {
    recent: sum(days.filter((r) => r.at > last.at - limits.outflowDays * day)),
    months,
    through: iso(last.at).slice(0, 10),
  };
}
export async function readTrend(now: number, read: Read, signal: AbortSignal): Promise<NonNullable<Facts['trend']>> {
  const span = limits.trendAverageDays;
  const raw = (await read(
    `https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=${span + 60}`,
    signal,
  )) as unknown[][];
  const today = Math.floor(now / day) * day;
  const closed = raw.filter((r) => numeric(r[6])! < today);
  const closes = closed.map((r) => numeric(r[4]));
  if (
    closes.length < span + limits.trendDays ||
    closes.some((c) => !c || c <= 0) ||
    closed.some((r, i) => i > 0 && numeric(r[0]) !== numeric(closed[i - 1][0])! + day) ||
    numeric(closed.at(-1)![0]) !== today - day
  )
    throw Error('Incomplete prices');
  const average = (end: number) => closes.slice(end - span, end).reduce<number>((a, c) => a + c!, 0) / span;
  // Closed days in a row above the average of their own day.
  let days = 0;
  while (closes.length - days >= span && closes[closes.length - 1 - days]! > average(closes.length - days)) days++;
  return { price: numeric(raw.at(-1)![4])!, average: round(average(closes.length), 0), days };
}
/** The yearly price swing that option traders expect for BTC over the next 12 months, in percent. */
export function yearlySwing(rows: unknown, now: number) {
  const byEnd = new Map<number, { strike: number; iv: number; future: number }[]>();
  for (const x of rows as { instrument_name: string; mark_iv: number; underlying_price: number }[]) {
    const [, end, strike, kind] = x.instrument_name.split('-');
    const at = Date.parse(end.replace(/^(\d+)([A-Z]{3})(\d\d)$/, '$1 $2 20$3 08:00 UTC'));
    if (kind !== 'C' || !Number.isFinite(at) || at <= now || !(x.mark_iv > 0) || !(x.underlying_price > 0)) continue;
    byEnd.set(at, [
      ...(byEnd.get(at) ?? []),
      { strike: Number(strike), iv: x.mark_iv, future: x.underlying_price },
    ]);
  }
  const year = 365 * day;
  const curve = [...byEnd]
    .sort(([a], [b]) => a - b)
    .flatMap(([at, list]) => {
      list.sort((a, b) => a.strike - b.strike);
      const { future } = list[0];
      const below = list.filter((o) => o.strike <= future).at(-1),
        above = list.find((o) => o.strike > future);
      if (!below || !above) return [];
      const iv = below.iv + ((above.iv - below.iv) * (future - below.strike)) / (above.strike - below.strike);
      return [{ years: (at - now) / year, iv }];
    });
  const after = curve.find((c) => c.years >= 1),
    before = curve.filter((c) => c.years < 1).at(-1);
  if (after && before) {
    // Between two dates the variance grows evenly with time.
    const a = before.iv ** 2 * before.years,
      b = after.iv ** 2 * after.years;
    return round(Math.sqrt(a + ((b - a) * (1 - before.years)) / (after.years - before.years)), 1);
  }
  // Deribit lists the next date only a few times a year. Until then the furthest one stands in.
  const furthest = after ?? before;
  if (!furthest || furthest.years < 0.7) throw Error('No options for 12 months');
  return round(furthest.iv, 1);
}

/** Every source is read by itself, so that one outage leaves the other signs in place. */
export function createSignsService(read: Read = readPublic, page: ReadPage = readPage, clock = Date.now) {
  const kept = new Map<keyof Facts, { at: number; value: unknown }>();
  let answer: { until: number; result: SignsAnswer } | undefined,
    running: Promise<SignsAnswer> | undefined;
  async function load(): Promise<SignsAnswer> {
    const now = clock(),
      signal = AbortSignal.timeout(20000);
    let complete = true;
    let oldest = now;
    const get = async <K extends keyof Facts>(key: K, value: () => Promise<Facts[K]>): Promise<Facts[K]> => {
      const old = kept.get(key);
      const reuse = (minutes: number) => {
        if (!old || now - old.at >= minutes * 60000) return false;
        oldest = Math.min(oldest, old.at);
        return true;
      };
      // A new try after an outage reads only the sources that failed.
      if (reuse(limits.reuseMinutes)) return old!.value as Facts[K];
      try {
        const fresh = await value();
        kept.set(key, { at: now, value: fresh });
        return fresh;
      } catch {
        complete = false;
        return (reuse(limits.keepHours * 60) ? old!.value : null) as Facts[K];
      }
    };
    const both = async (btc: string, eth: string) => {
      const [a, b] = await Promise.all([readBet(btc, read, signal), readBet(eth, read, signal)]);
      return { btc: a.percent, eth: b.percent };
    };
    const [broken, brokenBet, sales, funds, ethInBtc, trend, swing, upgrade] = await Promise.all([
      get('broken', () => both(bets.btcBroken, bets.ethBroken)),
      get(
        'brokenBet',
        () => readBet(bets.btcBroken, read, signal).then((bet) => readBetWeek(bet, now, read, signal)),
      ),
      get(
        'sales',
        () => Promise.all([
          readSales('strategy', 'bitcoin', now, read, signal),
          readSales('bitmine', 'ethereum', now, read, signal),
        ]).then(([a, b]) => ({
          strategy: a.shown,
          bitmine: b.shown,
          recent: [...(a.recent ? (['strategy'] as const) : []), ...(b.recent ? (['bitmine'] as const) : [])],
        })),
      ),
      get(
        'funds',
        () => page('https://defillama.com/etfs', signal).then((html) => parseFunds(html, now)),
      ),
      get(
        'ethInBtc',
        () => read('https://data-api.binance.vision/api/v3/ticker/price?symbol=ETHBTC', signal).then((raw) => {
          const price = numeric((raw as { price: string }).price);
          if (!price || price <= 0) throw Error('No price');
          return price;
        }),
      ),
      get('trend', () => readTrend(now, read, signal)),
      get(
        'swing',
        () => read('https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option', signal).then(
          (raw) => yearlySwing((raw as { result: unknown }).result, now),
        ),
      ),
      get('upgrade', () => both(bets.btcUpgrade, bets.ethUpgrade)),
    ]);
    const result: SignsAnswer = {
      schemaVersion: '1',
      asOfUtc: iso(oldest),
      facts: { broken, brokenBet, sales, funds, ethInBtc, trend, swing, upgrade },
    };
    answer = { until: now + (complete ? limits.reuseMinutes : limits.retryMinutes) * 60000, result };
    return result;
  }
  return async () => {
    if (answer && answer.until > clock()) return answer.result;
    running ??= load().finally(() => (running = undefined));
    return running;
  };
}
