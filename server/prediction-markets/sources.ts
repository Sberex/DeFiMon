import { setTimeout as wait } from 'node:timers/promises';
import { day, hour, nextSettlements, type Asset } from '../../src/prediction-markets/shared.js';
import { numeric, parseListing, series, type Family, type Listing } from './catalog.js';
import type { RawBook } from './curves.js';

const gamma = 'https://gamma-api.polymarket.com/events/keyset';
const clob = 'https://clob.polymarket.com/books';
const binance = 'https://data-api.binance.vision/api/v3/';
export type Path = { high: number; low: number; start: number; through: number };
export type Capture = {
  asset: Asset;
  at: number;
  listings: Listing[];
  books: Map<string, RawBook>;
  spot: number | null;
  spotTime: number | null;
  closes: number[];
  path: Path | null;
  warnings: string[];
};
export type Read = (url: string, signal: AbortSignal, body?: unknown) => Promise<unknown>;

const pauses = new Map<string, number>();
export const readPublic: Read = async (url, signal, body) => {
  const host = new URL(url).origin;
  for (let attempt = 0; attempt < 2; attempt++) {
    if ((pauses.get(host) ?? 0) > Date.now()) throw Error('Rate limited');
    let response;
    try {
      response = await fetch(url, {
        signal: AbortSignal.any([signal, AbortSignal.timeout(5200)]),
        redirect: 'error',
        ...(body
          ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
          : {}),
      });
      if (response.ok) return await response.json();
    } catch {
      signal.throwIfAborted();
    }
    if (response) {
      await response.body?.cancel().catch(() => {});
      const header = response.headers.get('retry-after');
      if (header || response.status === 429) {
        const until =
          header && !/^\d+$/.test(header) ? Date.parse(header) : Date.now() + 1000 * Number(header ?? 30);
        pauses.set(host, Number.isFinite(until) ? until : Date.now() + 30000);
        throw Error('Rate limited');
      }
      if (response.status < 500 && response.status !== 408) break;
    }
    if (!attempt) await wait(200 + Math.random() * 250, undefined, { signal });
  }
  throw Error('Market source unavailable');
};

// Search only for gaps in the usual series. A search hit must pass the same
// contract, rule and source checks as an event returned by keyset pagination.
async function supplement(asset: Asset, now: number, listings: Listing[], read: Read, signal: AbortSignal) {
  const name = asset === 'BTC' ? 'Bitcoin' : 'Ethereum';
  const ends = nextSettlements(now).map((slot) => Date.parse(slot.settleUtc));
  const queries = (
    [
      ['above', name + ' above'],
      ['range', name + ' price on'],
      ['up', asset + ' up or down'],
      ['weekly', name + ' hit'],
    ] as const
  ).filter(([family]) =>
    ends.some(
      (end) =>
        !listings.some((l) => l.family === family && (family === 'weekly' || family === 'up' || l.end === end)),
    ),
  );
  const results = await Promise.allSettled(
    queries.map(async ([family, q]) => {
      const url =
        'https://gamma-api.polymarket.com/public-search?' +
        new URLSearchParams({ q, events_status: 'active', limit_per_type: '15' });
      const data = (await read(url, signal)) as { events?: { slug?: string }[] };
      if (!Array.isArray(data?.events)) return [];
      const candidates = data.events.filter(
        (e) =>
          typeof e?.slug === 'string' &&
          /^[a-z0-9-]+$/.test(e.slug) &&
          !listings.some((l) => l.url === 'https://polymarket.com/event/' + e.slug),
      );
      const matches = candidates.filter((e) => parseListing(e, asset, family, now)).slice(0, 7);
      return Promise.all(
        matches.map(async (e) => {
          const detail = await read('https://gamma-api.polymarket.com/events/slug/' + e.slug, signal).catch(
            () => null,
          );
          const listing = parseListing(detail, asset, family, now);
          return listing?.url === 'https://polymarket.com/event/' + e.slug ? listing : null;
        }),
      );
    }),
  );
  for (const result of results)
    if (result.status === 'fulfilled')
      for (const l of result.value) {
        if (l && !listings.some((x) => x.url === l.url)) listings.push(l);
      }
}

async function discover(asset: Asset, family: Family, now: number, read: Read, signal: AbortSignal) {
  const found: Listing[] = [],
    seen = new Set<string>();
  let cursor = '',
    rejected = false;
  do {
    const url = new URL(gamma);
    url.search = new URLSearchParams({
      series_id: String(series[asset][family]),
      limit: '30',
      active: 'true',
      closed: 'false',
    }).toString();
    if (cursor) url.searchParams.set('after_cursor', cursor);
    const page = (await read(url.href, signal)) as { events: unknown[]; next_cursor?: string };
    if (!Array.isArray(page?.events)) throw Error('Unexpected catalogue');
    for (const event of page.events) {
      const listing = parseListing(event, asset, family, now);
      if (listing) found.push(listing);
      else if (family === 'above' || family === 'range') rejected = true;
    }
    cursor = page.next_cursor ?? '';
    if (cursor && (seen.has(cursor) || seen.size > 50)) throw Error('Invalid pagination');
    seen.add(cursor);
  } while (cursor);
  return { found, rejected };
}

function candles(raw: unknown, start: number, step: number, through: number) {
  if (!Array.isArray(raw)) throw Error('Missing candle history');
  const result = [];
  for (const row of raw) {
    if (!Array.isArray(row)) throw Error('Invalid candle');
    const open = numeric(row[0]),
      end = numeric(row[6]);
    if (open === null || end === null || end !== open + step - 1) throw Error('Invalid candle duration');
    if (open < start || end >= through) continue;
    const high = numeric(row[2]),
      low = numeric(row[3]),
      close = numeric(row[4]);
    if (
      open !== start + result.length * step ||
      !low ||
      !high ||
      !close ||
      low <= 0 ||
      low > close ||
      high < close
    )
      throw Error('Incomplete candles');
    result.push({ high, low, close });
  }
  if (result.length * step !== through - start) throw Error('Candle gap');
  return result;
}
const klines = (asset: Asset, interval: string, start: number, limit: number) =>
  `${binance}klines?symbol=${asset}USDT&interval=${interval}&startTime=${start}&limit=${limit}`;
export async function closeAt(asset: Asset, end: number, read = readPublic) {
  if (end > Date.now()) throw Error('Pending settlement');
  const start = end - 60000;
  const rows = await read(klines(asset, '1m', start, 1), AbortSignal.timeout(12000));
  return candles(rows, start, 60000, end)[0].close;
}
async function pricePath(
  asset: Asset,
  start: number,
  now: number,
  read: Read,
  signal: AbortSignal,
): Promise<Path> {
  // Completed hourly extremes equal the extrema of their 60 closed minutes.
  const through = Math.floor(now / 60000) * 60000,
    split = Math.floor(now / hour) * hour;
  if (start > through || start % hour || through - start > 8 * day) throw Error('Invalid observation window');
  const chunk = async (a: number, b: number, step: number, label: string) =>
    a === b ? [] : candles(await read(klines(asset, label, a, (b - a) / step), signal), a, step, b);
  const rows = (await Promise.all([chunk(start, split, hour, '1h'), chunk(split, through, 60000, '1m')])).flat();
  if (!rows.length) throw Error('No completed candles');
  return { high: Math.max(...rows.map((x) => x.high)), low: Math.min(...rows.map((x) => x.low)), start, through };
}

export function createCollector(read = readPublic, clock = Date.now) {
  const metadata = new Map<Asset, { expires: number; listings: Listing[]; warnings: string[] }>();
  const daily = new Map<Asset, { through: number; closes: number[] }>();
  return async (asset: Asset): Promise<Capture> => {
    const now = clock(),
      signal = AbortSignal.timeout(15000);
    const warnings: string[] = [];
    const through = Math.floor(now / day) * day;
    const tick = read(binance + 'ticker/24hr?symbol=' + asset + 'USDT', signal)
      .then((raw) => {
        const r = raw as { symbol: string; lastPrice: string; closeTime: number };
        if (r?.symbol !== asset + 'USDT') throw Error();
        return { spot: numeric(r.lastPrice), spotTime: numeric(r.closeTime) };
      })
      .catch(() => ({ spot: null, spotTime: null }));
    const days = async () => {
      const cached = daily.get(asset);
      if (cached?.through === through) return cached.closes;
      const start = through - 43 * day;
      const closes = candles(await read(klines(asset, '1d', start, 43), signal), start, day, through).map(
        (x) => x.close,
      );
      daily.set(asset, { through, closes });
      return closes;
    };
    const history = days().catch(() => [] as number[]);
    let meta = metadata.get(asset);
    if (!meta || meta.expires <= now) {
      const families = Object.keys(series[asset]) as Family[];
      const all = await Promise.allSettled(families.map((f) => discover(asset, f, now, read, signal)));
      const listings: Listing[] = [],
        problems: string[] = [];
      all.forEach((result, i) => {
        if (result.status === 'rejected') problems.push(families[i] + '.SOURCE_DOWN');
        else {
          listings.push(...result.value.found);
          if (result.value.rejected) problems.push(families[i] + '.RULE_MISMATCH');
        }
      });
      if (!signal.aborted)
        await supplement(asset, now, listings, read, AbortSignal.any([signal, AbortSignal.timeout(3000)]));
      const roll = Date.parse(nextSettlements(now)[0].settleUtc);
      meta = {
        listings,
        warnings: problems,
        expires: Math.min(roll, now + (problems.length ? 60000 : 600000), ...listings.map((e) => e.end)),
      };
      metadata.set(asset, meta);
    }
    warnings.push(...meta.warnings);
    const listings = meta.listings.filter((e) => e.end > now);
    const weekly = listings.find((e) => e.family === 'weekly');
    const path = weekly ? pricePath(asset, weekly.start, now, read, signal).catch(() => null) : null;
    const ids = [
      ...new Set(listings.flatMap((e) => e.contracts.filter((c) => !c.reason).map((c) => c.yesTokenId))),
    ];
    const books = new Map<string, RawBook>();
    const batches = Array.from({ length: Math.ceil(ids.length / 80) }, (_, i) => ids.slice(i * 80, i * 80 + 80));
    await Promise.all(
      batches.map(async (batch) => {
        try {
          const raw = await read(
            clob,
            signal,
            batch.map((token_id) => ({ token_id })),
          );
          if (!Array.isArray(raw)) throw Error();
          for (const b of raw as RawBook[]) if (b && batch.includes(b.asset_id)) books.set(b.asset_id, b);
        } catch {
          warnings.push('BOOKS_INCOMPLETE');
        }
      }),
    );
    if (books.size < ids.length) warnings.push('BOOKS_INCOMPLETE');
    const [spot, closes, barriers] = await Promise.all([tick, history, path]);
    const at = clock();
    if (weekly && !barriers) warnings.push('INCOMPLETE_PATH');
    return {
      asset,
      at,
      listings,
      books,
      ...spot,
      closes: at < through + day ? closes : [],
      path: barriers,
      warnings: [...new Set(warnings)],
    };
  };
}
export function spotStatus(c: Capture, now: number) {
  if (!c.spot || c.spot <= 0 || !c.spotTime) return 'unavailable';
  return c.spotTime > c.at || now - c.spotTime >= 300000 ? 'stale' : 'ok';
}
export function volOf(closes: number[]) {
  if (closes.length !== 43 || !closes.every((v) => Number.isFinite(v) && v > 0)) return null;
  const returns = closes.slice(1).map((v, i) => Math.log(v / closes[i]) ** 2);
  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt((mean(returns.slice(-14)) + mean(returns)) / 2) || null;
}
