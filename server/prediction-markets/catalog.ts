import {
  candleRule,
  day,
  hour,
  iso,
  newYorkTime,
  safeMarketUrl,
  zone,
  type Asset,
} from '../../src/prediction-markets/shared.js';
import type { Contract } from './curves.js';

export const series = {
  BTC: { above: 45, range: 10041, up: 41, weekly: 10151, touch: 10016 },
  ETH: { above: 42, range: 10065, up: 40, weekly: 10152, touch: 10017 },
};
export type Family = keyof typeof series.BTC;
export type Listing = {
  family: Family;
  end: number;
  start: number;
  url: string;
  rule: string;
  source: string;
  volume: number | null;
  liquidity: number | null;
  contracts: Contract[];
};
export function numeric(v: unknown) {
  return (typeof v === 'number' || (typeof v === 'string' && v.trim())) && Number.isFinite(Number(v))
    ? Number(v)
    : null;
}
function list(x: unknown): unknown[] {
  if (typeof x === 'string')
    try {
      x = JSON.parse(x);
    } catch {
      return [];
    }
  return Array.isArray(x) ? x : [];
}
function dict(x: unknown): Record<string, unknown> {
  return x && typeof x === 'object' ? (x as Record<string, unknown>) : {};
}
const price = (s: string) => Number(s.replace(/k$/i, '')) * (/k$/i.test(s) ? 1000 : 1);
function dateLabel(t: number) {
  return new Date(t).toLocaleString('en-US', { month: 'long', day: 'numeric', timeZone: zone }).toLowerCase();
}
function parseLeg(m: Record<string, unknown>, eventUrl: string, family: Family, strike: number, invert: boolean) {
  const outcomes = list(m.outcomes).map((x) => String(x).toLowerCase());
  const tokens = list(m.clobTokenIds),
    yes = family === 'up' ? 'up' : 'yes',
    no = family === 'up' ? 'down' : 'no';
  const index = outcomes.indexOf(yes);
  const valid =
    index >= 0 &&
    outcomes.includes(no) &&
    outcomes.length === 2 &&
    tokens.length === 2 &&
    tokens[0] !== tokens[1] &&
    tokens.every((t) => typeof t === 'string' && /^\d+$/.test(t)) &&
    /^0x[a-fA-F\d]{64}$/.test(String(m.conditionId));
  const child = eventUrl + '/' + m.slug;
  const leg: Contract = {
    strike,
    invert,
    url: safeMarketUrl(child) ? child : eventUrl,
    conditionId: valid ? String(m.conditionId) : '',
    yesTokenId: valid ? String(tokens[index]) : '',
  };
  if (!valid) leg.reason = 'INVALID_OUTCOME';
  else if (m.closed !== false || m.active !== true || m.enableOrderBook !== true || m.acceptingOrders !== true)
    leg.reason = 'NOT_TRADING';
  return leg;
}

/** A series is a discovery hint. Require the matching title, each child's rule, cutoff and oracle. */
export function parseListing(raw: unknown, asset: Asset, family: Family, now: number): Listing | null {
  const e = dict(raw),
    url = 'https://polymarket.com/event/' + e.slug;
  const title = String(e.title).toLowerCase(),
    name = asset === 'BTC' ? 'bitcoin' : 'ethereum';
  const end = Date.parse(String(e.endDate)),
    markets = list(e.markets).map(dict);
  if (
    !safeMarketUrl(url) ||
    !title.includes(name) ||
    e.active !== true ||
    e.closed !== false ||
    !(end > now) ||
    !markets.length ||
    markets.length > 200 ||
    !list(e.series).some((s) => String(dict(s).id) === String(series[asset][family]))
  )
    return null;
  const tags = list(e.tags).map((t) => dict(t).slug);
  if (tags.length && (!tags.includes('crypto') || !tags.includes('crypto-prices'))) return null;
  const contracts: Contract[] = [];
  const listing: Listing = {
    family,
    start: 0,
    end,
    url,
    contracts,
    liquidity: numeric(e.liquidity),
    volume: numeric(e.volume24hr),
    source: 'Binance ' + asset + '/USDT',
    rule: 'Close of the minute ending at noon New York',
  };
  const label = dateLabel(end);
  if (family === 'above' || family === 'range') {
    if (newYorkTime(iso(end).slice(0, 10)) !== end || !title.includes(label) || end > now + 8 * day) return null;
    const slugDate = label.replace(' ', '-') + '-' + iso(end).slice(0, 4);
    if (!String(e.slug).endsWith('-' + slugDate)) return null;
  }
  if (family === 'weekly') {
    const date = iso(end).slice(0, 10);
    listing.start = newYorkTime(iso(Date.parse(date) - 7 * day).slice(0, 10), true);
    if (
      end !== newYorkTime(date, true) ||
      listing.start > now ||
      !title.includes(dateLabel(listing.start)) ||
      (!title.endsWith(dateLabel(end - 1) + '?') &&
        !title.endsWith('-' + new Date(end - 1).toLocaleString('en-US', { day: 'numeric', timeZone: zone }) + '?'))
    )
      return null;
  }
  for (const m of markets) {
    const desc = String(m.description),
      question = String(m.question).toLowerCase();
    const item = String(m.groupItemTitle ?? '').replace(/[$,\s]/g, '');
    if (Date.parse(String(m.endDate)) !== end || !question.includes(name)) return null;
    if (family === 'up') {
      const start = Date.parse(String(m.eventStartTime)),
        level = numeric(dict(e.eventMetadata).priceToBeat);
      const chainlink = desc.includes('Chainlink') && /60-second/.test(desc) && desc.includes(asset + '/USD');
      if (
        markets.length !== 1 ||
        !level ||
        level <= 0 ||
        !(start <= now && end - start >= 23 * hour && end - start <= 25 * hour && end - now <= 26 * hour) ||
        !/resolve to "Up" if/i.test(desc) ||
        !/greater than|higher than/i.test(desc) ||
        !(chainlink || (desc.includes('Binance') && desc.includes(asset + '/USDT')))
      )
        return null;
      listing.start = start;
      listing.source = chainlink ? 'Chainlink ' + asset + '/USD 60s TWAP' : listing.source;
      listing.rule = 'Daily direction';
      contracts.push(parseLeg(m, url, family, level, false));
    } else if (family === 'above' || family === 'range') {
      if (!question.includes(label) || candleRule(desc, asset) !== 'ending') return null;
      if (family === 'above') {
        const below = /lower than or equal to|less than or equal to|at or below/i.test(desc);
        const above = /higher than the price|strictly above/i.test(desc);
        if (
          above === below ||
          !/^[<>≤]?\d+(\.\d+)?k?$/i.test(item) ||
          (below ? item.startsWith('>') || !/(below|less than|lower than)/.test(question) : /^[<≤]/.test(item))
        )
          return null;
        const strike = price(item.replace(/^[<>≤]/, ''));
        const stated = question.match(/\$([\d,.]+k?)/);
        if (!(strike > 0) || !stated || price(stated[1].replaceAll(',', '')) !== strike) return null;
        contracts.push(parseLeg(m, url, family, strike, below));
      } else {
        if (
          !/higher range bracket/i.test(desc) ||
          !/^([<>]\d+(\.\d+)?k?|\d+(\.\d+)?k?-\d+(\.\d+)?k?)$/i.test(item)
        )
          return null;
        const [a, b] = item.replace(/[<>]/, '').split('-').map(price);
        const leg = parseLeg(m, url, family, item[0] === '<' ? 0 : a, false);
        leg.high = item[0] === '>' ? null : (b ?? a);
        if (leg.high !== null && leg.high <= leg.strike) return null;
        contracts.push(leg);
      }
    } else {
      if (
        !/^([↑↓])\d+(\.\d+)?k?$/i.test(item) ||
        !desc.includes(asset + '/USDT') ||
        !desc.includes('Binance') ||
        !/1[ -]minute candle/i.test(desc) ||
        !desc.includes('11:59 PM ET')
      )
        continue;
      const up = item[0] === '↑';
      if (!(up ? /High"? price equal to or greater/i : /Low"? price equal to or lower/i).test(desc)) continue;
      const leg = parseLeg(m, url, family, price(item.slice(1)), false);
      leg.direction = up ? 'up' : 'down';
      if (family === 'weekly') {
        if (!desc.includes('12:00 AM ET on the first date')) continue;
      } else if (desc.includes('month specified')) {
        leg.start = newYorkTime(iso(end - day).slice(0, 7) + '-01', true);
      } else if (desc.includes('creation of this market')) leg.start = Date.parse(String(m.createdAt));
      else continue;
      if (!Number.isFinite(leg.start ?? listing.start) || (leg.start ?? listing.start) > now) continue;
      contracts.push(leg);
    }
  }
  return contracts.length ? listing : null;
}
