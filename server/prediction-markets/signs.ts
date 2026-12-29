import { day, hour, iso } from '../../src/prediction-markets/shared.js';
import { limits, type Facts, type Sale, type SignsAnswer } from '../../src/prediction-markets/signs.js';
import { closedCandles, readAverages, type Candle } from './averages.js';
import { numeric } from './catalog.js';
import { readPublic, type Read } from './sources.js';

/** Polymarket's names of the bets. They end on 31 December 2027: replace them with the bets of a later year then. */
export const bets = {
  btcBroken: 'bitcoin-cryptography-broken-by-december-31-2027',
  ethBroken: 'ethereum-cryptography-broken-by-december-31-2027',
  btcUpgrade: 'bitcoin-quantum-resistant-upgrade-activated-by-december-31-2027',
  ethUpgrade: 'ethereum-quantum-resistant-signature-upgrade-activated-by-december-31-2027',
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
const bitcoinData = 'https://bitcoin-data.com/v1/';
/** The newest sale in the days that count, or else the newest report. */
function newestSale(all: { at: number; change: number }[], now: number): Sale {
  const reports = all
    .filter((r) => Number.isFinite(r.at) && Math.abs(r.change) >= limits.smallestReport)
    .sort((a, b) => b.at - a.at);
  const shown = reports.find((r) => r.change < 0 && r.at > now - limits.saleDays * day) ?? reports[0];
  if (!shown) throw Error('No reports');
  return { date: iso(shown.at).slice(0, 10), change: shown.change, sold: shown.change < 0 };
}
/** Strategy's bitcoin, one number a day. A smaller number than the day before is a sale. */
async function readStrategy(now: number, read: Read, signal: AbortSignal) {
  const raw = (await read(bitcoinData + 'treasury-companies', signal)) as { d: string; strategy: number | null }[];
  const held = raw
    .map((r) => ({ at: Date.parse(r.d), coins: numeric(r.strategy) }))
    .filter((r): r is { at: number; coins: number } => r.coins !== null && r.coins > 0);
  return newestSale(
    held.slice(1).map((r, i) => ({ at: r.at, change: r.coins - held[i].coins })),
    now,
  );
}
async function readBitmine(now: number, read: Read, signal: AbortSignal) {
  const raw = (await read(
    'https://api.coingecko.com/api/v3/public_treasury/bitmine/transaction_history?per_page=50',
    signal,
  )) as { transactions: { date: number; coin_id: string; holding_net_change: number }[] };
  return newestSale(
    raw.transactions
      .filter((t) => t.coin_id === 'ethereum' && numeric(t.holding_net_change) !== null)
      .map((t) => ({ at: t.date, change: t.holding_net_change })),
    now,
  );
}
const readCandles = async (read: Read, signal: AbortSignal) =>
  (await read(
    `https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=1d&limit=${limits.trendAverageDays + 60}`,
    signal,
  )) as Candle[];
/** Net money into all US Bitcoin funds: the bitcoin that came in each day, at the closing price of that day. */
export function fundFlows(raw: unknown, candles: Candle[], now: number): NonNullable<Facts['funds']> {
  const closes = new Map(candles.map((c) => [numeric(c[0]), numeric(c[4])]));
  const days = (raw as { d: string; etfFlow: string }[])
    .map((r) => ({ at: Date.parse(r.d), coins: numeric(r.etfFlow) }))
    .filter((r) => r.at <= now && closes.has(r.at))
    .map((r) => ({ at: r.at, usd: (r.coins ?? NaN) * (closes.get(r.at) ?? NaN) }))
    .sort((a, b) => a.at - b.at);
  const last = days.at(-1);
  if (!last || days.some((r) => !Number.isFinite(r.usd))) throw Error('Unexpected fund data');
  if (last.at < now - limits.fundsOldestDays * day) throw Error('Old fund data');
  const sum = (rows: typeof days) => rows.reduce((total, r) => total + r.usd, 0);
  const date = new Date(now);
  const months = Array.from({ length: limits.inflowMonths }, (_, i) =>
    iso(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - limits.inflowMonths + i, 1)).slice(0, 7),
  ).map((month) => {
    const rows = days.filter((r) => iso(r.at).startsWith(month));
    // A finished month has about 20 trading days. The first ones can lie before the oldest candle.
    if (rows.length < 15) throw Error('Month incomplete');
    return { month, usd: sum(rows) };
  });
  return {
    recent: sum(days.filter((r) => r.at > last.at - limits.outflowDays * day)),
    months,
    through: iso(last.at).slice(0, 10),
  };
}
export function trendOf(raw: Candle[], now: number): NonNullable<Facts['trend']> {
  const span = limits.trendAverageDays;
  const closes = closedCandles(raw, now, day).map((c) => c.close);
  if (closes.length < span + limits.trendDays) throw Error('Incomplete prices');
  const average = (end: number) => closes.slice(end - span, end).reduce((a, c) => a + c, 0) / span;
  // Closed days in a row above the average of their own day.
  let days = 0;
  while (closes.length - days >= span && closes[closes.length - 1 - days] > average(closes.length - days)) days++;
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

type Later = (run: () => void, ms: number) => void;
const later: Later = (run, ms) => void setTimeout(run, ms).unref();
/** The signs and the long averages. Every source is read by itself, so that one outage leaves the others in place. */
export function createSignsService(read: Read = readPublic, clock = Date.now, wait: Later = later) {
  const kept = new Map<string, { at: number; value: unknown }>();
  let answer: { until: number; result: SignsAnswer } | undefined,
    running: Promise<SignsAnswer> | undefined,
    misses = 0;
  async function load(): Promise<SignsAnswer> {
    const now = clock(),
      signal = AbortSignal.timeout(20000);
    let complete = true,
      oldest = now;
    const get = async <T>(key: string, value: () => Promise<T>, slow = false): Promise<T | null> => {
      const old = kept.get(key);
      const reuse = (hours: number) => {
        if (!old || now - old.at >= hours * hour) return false;
        // Fund flows and reports show their own dates.
        if (!slow) oldest = Math.min(oldest, old.at);
        return true;
      };
      // A new try after an outage reads only the sources that failed.
      if (reuse(slow ? limits.slowReuseHours : limits.reuseMinutes / 60)) return old!.value as T;
      try {
        const fresh = await value();
        kept.set(key, { at: now, value: fresh });
        return fresh;
      } catch {
        complete = false;
        return reuse(slow ? limits.slowKeepHours : limits.keepHours) ? (old!.value as T) : null;
      }
    };
    const both = async (btc: string, eth: string) => {
      const [a, b] = await Promise.all([readBet(btc, read, signal), readBet(eth, read, signal)]);
      return { btc: a.percent, eth: b.percent };
    };
    const weekOfBet = async () => readBetWeek(await readBet(bets.btcBroken, read, signal), now, read, signal);
    let candles: Promise<Candle[]> | undefined;
    const prices = () => (candles ??= readCandles(read, signal));
    const flows = async () => {
      const [raw, list] = await Promise.all([read(bitcoinData + 'etf-flow-btc', signal), prices()]);
      return fundFlows(raw, list, now);
    };
    const ether = async () => {
      const raw = await read('https://data-api.binance.vision/api/v3/ticker/price?symbol=ETHBTC', signal);
      const price = numeric((raw as { price: string }).price);
      if (!price || price <= 0) throw Error('No price');
      return price;
    };
    const options = async () => {
      const url = 'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?currency=BTC&kind=option';
      return yearlySwing(((await read(url, signal)) as { result: unknown }).result, now);
    };
    const [broken, brokenBet, strategy, bitmine, funds, ethInBtc, trend, swing, upgrade, ...averages] = await Promise.all([
      get('broken', () => both(bets.btcBroken, bets.ethBroken)),
      get('brokenBet', weekOfBet),
      get('strategy', () => readStrategy(now, read, signal), true),
      get('bitmine', () => readBitmine(now, read, signal), true),
      get('funds', flows, true),
      get('ethInBtc', ether),
      get('trend', async () => trendOf(await prices(), now)),
      get('swing', options),
      get('upgrade', () => both(bets.btcUpgrade, bets.ethUpgrade)),
      get('btcAverages', () => readAverages('BTC', now, read, signal)),
      get('ethAverages', () => readAverages('ETH', now, read, signal)),
    ]);
    const recent = (s: Sale | null) => !!s?.sold && Date.parse(s.date) > now - (limits.saleDays + 1) * day;
    const sales = (strategy || bitmine) && {
      strategy,
      bitmine,
      recent: [...(recent(strategy) ? (['strategy'] as const) : []), ...(recent(bitmine) ? (['bitmine'] as const) : [])],
    };
    const [btcAverages, ethAverages] = averages;
    const result: SignsAnswer = {
      schemaVersion: '1',
      asOfUtc: iso(oldest),
      facts: { broken, brokenBet, sales, funds, ethInBtc, trend, swing, upgrade, btcAverages, ethAverages },
    };
    // Some free sources turn a shared server away for a while: ask again by itself, less often each time.
    misses = complete ? 0 : misses + 1;
    const minutes = complete ? limits.reuseMinutes : Math.min(limits.reuseMinutes, limits.retryMinutes * 2 ** (misses - 1));
    answer = { until: now + minutes * 60000, result };
    if (!complete) wait(() => void refresh().catch(() => {}), minutes * 60000);
    return result;
  }
  const refresh = () => (running ??= load().finally(() => (running = undefined)));
  return async () => (answer && answer.until > clock() ? answer.result : refresh());
}
