// Market data of the improved method: "above" and range contracts, the whole Deribit chain, order books.
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
import { candleRule, newYorkTime } from '../../../src/prediction-markets/shared.ts';
import { books as verifiedBooks, digest, json, parseEvent, reference } from '../markets.mjs';
import { chances, firstMethod, fitExpiries } from './model.mjs';
const gamma = 'https://gamma-api.polymarket.com/events/keyset?limit=100&closed=false&series_id=',
  clob = 'https://clob.polymarket.com/books',
  deribit = 'https://www.deribit.com/api/v2/public/get_book_summary_by_currency?kind=option&currency=';
const hour = 3600000;
const names = { BTC: 'bitcoin', ETH: 'ethereum' };
const rangeSeries = { BTC: '10041', ETH: '10065' };
export const assets = cfg.assets.map((a) => a.symbol);
function requireData(valid) {
  if (!valid) throw Error('Unsupported or incomplete market data');
}
/** One "Bitcoin above ___ on December 30?" event: every contract pays when the close is higher than its price. */
export function parseAbove(e, asset) {
  const match = e.slug.match(/^([a-z]+)-above-on-([a-z]+)-(\d{1,2})-(\d{4})$/);
  const seriesId = cfg.assets.find((a) => a.symbol === asset).aboveSeriesId;
  requireData(match && match[1] === names[asset] && e.series.some((s) => s.id === seriesId));
  const base = Date.parse(match[2] + ' ' + match[3] + ' ' + match[4] + ' 00:00 UTC');
  const noon = newYorkTime(new Date(base).toISOString().slice(0, 10));
  const rule = e.description,
    candle = candleRule(rule, asset),
    date = match[2] + ' ' + Number(match[3]);
  requireData(noon && candle && /"close" price higher than the price specified/i.test(rule));
  const end = noon + (candle === 'starting' ? 60000 : 0),
    cutoff = Date.parse(e.endDate);
  requireData(cutoff === end || cutoff === noon);
  const bins = e.markets
    .map((m) => {
      const label = m.groupItemTitle,
        low = Number(label.replace(/[$,\s]/g, '')),
        question = m.question.toLowerCase();
      const asked = question.match(/above \$?([\d,.]*\d)/)?.[1].replaceAll(',', '');
      requireData(
        m.description === rule &&
          low > 0 &&
          Number(asked) === low &&
          question.includes(names[asset]) &&
          question.includes(date) &&
          Date.parse(m.endDate) === cutoff &&
          /^0x[\da-f]{64}$/i.test(m.conditionId),
      );
      const tokens = JSON.parse(m.clobTokenIds),
        labels = JSON.parse(m.outcomes).map((x) => x.toUpperCase());
      requireData(
        tokens.length === 2 &&
          tokens.every((t) => /^\d+$/.test(t)) &&
          labels.length === 2 &&
          labels.includes('YES') &&
          labels.includes('NO'),
      );
      const active = m.acceptingOrders === true && m.active && !m.closed && !m.archived;
      return { low, high: null, label: 'Above ' + label, id: m.conditionId, tokens, labels, active };
    })
    .sort((x, y) => x.low - y.low);
  requireData(
    bins.length >= 3 &&
      new Set(bins.map((b) => b.low)).size === bins.length &&
      new Set(bins.map((b) => b.id)).size === bins.length &&
      new Set(bins.flatMap((b) => b.tokens)).size === 2 * bins.length,
  );
  return { id: e.id, slug: e.slug, asset, end, cutoff, hash: digest([rule, bins]), bins };
}
/** Fee, price step and smallest order as listed. The recheck reads them again from the exchange itself. */
function listedRules(m) {
  const f = m.feeSchedule;
  if (m.feesEnabled !== true || f?.exponent !== 1 || f.takerOnly !== true || !(f.rate >= 0 && f.rate <= 1)) return null;
  if (!(m.orderPriceMinTickSize > 0 && m.orderMinSize > 0)) return null;
  return { fee: f.rate, tick: m.orderPriceMinTickSize, min: m.orderMinSize, version: 'v2' };
}
async function listed(asset, kind, now, load) {
  const series = kind === 'above' ? cfg.assets.find((a) => a.symbol === asset).aboveSeriesId : rangeSeries[asset];
  const events = [],
    seen = new Set();
  let cursor = '',
    excluded = 0;
  do {
    requireData(!seen.has(cursor) && seen.size < 20);
    seen.add(cursor);
    const page = await load(gamma + series + (cursor ? '&after_cursor=' + encodeURIComponent(cursor) : ''));
    for (const raw of page.events) {
      try {
        const e = kind === 'above' ? parseAbove(raw, asset) : parseEvent(raw, asset);
        const rules = Object.fromEntries(raw.markets.map((m) => [m.conditionId, listedRules(m)]));
        if (e.cutoff > now && e.end - now <= 168 * hour)
          events.push({
            id: e.id,
            slug: e.slug,
            asset,
            kind,
            end: e.end,
            cutoff: e.cutoff,
            hash: e.hash,
            bins: e.bins,
            rules,
          });
      } catch {
        excluded++;
      }
    }
    cursor = page.next_cursor;
  } while (cursor);
  return { events: events.filter((e) => events.filter((v) => v.end === e.end).length === 1), excluded };
}
/** Both kinds of contracts of one coin that settle within a week. */
export async function discover(asset, now = Date.now(), load = json) {
  const found = await Promise.all(['above', 'range'].map((kind) => listed(asset, kind, now, load)));
  return {
    events: found.flatMap((f) => f.events).sort((a, b) => a.end - b.end || a.kind.localeCompare(b.kind)),
    excluded: found[0].excluded + found[1].excluded,
  };
}
const months = 'JANFEBMARAPRMAYJUNJULAUGSEPOCTNOVDEC';
/** Every Deribit option of one coin in one answer. Prices are in the coin, volatility is Deribit's mark. */
export async function chain(asset, rate, load = json) {
  const rows = (await load(deribit + asset)).result;
  requireData(Array.isArray(rows) && rows.length);
  return rows.flatMap((q) => {
    const m = q.instrument_name?.match(/^([A-Z]+)-(\d{1,2})([A-Z]{3})(\d{2})-(\d+)-([CP])$/);
    if (!m || m[1] !== asset || q.quote_currency !== asset || !(q.mark_iv > 0)) return [];
    const expiry = Date.UTC(2000 + Number(m[4]), months.indexOf(m[3]) / 3, Number(m[2]), 8);
    return [
      {
        id: q.instrument_name,
        expiry,
        strike: Number(m[5]) * rate,
        put: m[6] === 'P',
        time: q.creation_timestamp,
        forward: q.underlying_price * rate,
        index: q.estimated_delivery_price * rate,
        bid: q.bid_price,
        ask: q.ask_price,
        bi: q.mark_iv / 100,
        ai: q.mark_iv / 100,
        // The summary lists only the best prices. A price above zero means that somebody offers it.
        bidSize: 1,
        askSize: 1,
        tick: 0.0001,
        multiplier: 1,
      },
    ];
  });
}
/** Order books of all contracts of one event, both sides. */
async function eventBooks(e, load) {
  const bins = e.bins.filter((b) => b.active && e.rules[b.id]),
    start = Date.now();
  const all = await load(
    clob,
    bins.flatMap((b) => b.tokens.map((token_id) => ({ token_id }))),
  );
  const at = Date.now(),
    result = {};
  requireData(Array.isArray(all) && at - start <= 5000);
  const found = new Map(all.map((a) => [a.asset_id, a]));
  for (const b of bins) {
    const rules = e.rules[b.id],
      book = { rules, at, start };
    for (const [j, t] of b.tokens.entries()) {
      const a = found.get(t);
      if (a?.market !== b.id || +a.tick_size !== rules.tick || +a.min_order_size !== rules.min) continue;
      const levels = (rows) => rows.map((r) => [r.price, r.size]);
      book[b.labels[j]] = { asks: levels(a.asks), bids: levels(a.bids) };
    }
    if (book.YES && book.NO) result[b.id] = book;
  }
  return result;
}
/** Middle of the best YES prices and their distance. Null without both. */
export function middle(book) {
  const ask = Math.min(...(book?.YES?.asks ?? []).map((r) => +r[0])),
    bid = Math.max(...(book?.YES?.bids ?? []).map((r) => +r[0]));
  return bid > 0 && ask < 1 && bid < ask ? { mid: (ask + bid) / 2, spread: ask - bid } : null;
}
/** All readings of one coin. `only` limits a recheck to the events and contracts that wait for it. */
export async function snapshot(asset, only = null, sources = {}) {
  const { load = json, spotOf = reference, check = verifiedBooks, listing } = sources;
  const list = listing ?? (await discover(asset, Date.now(), load));
  const events = only ? list.events.filter((e) => only.some((r) => r.slug === e.slug)) : list.events;
  const ref = await spotOf(asset);
  const [rows, orderBooks] = await Promise.all([
    chain(asset, ref.rate, load),
    Promise.all(
      events.map((e) => {
        if (!only) return eventBooks(e, load).catch(() => ({}));
        // The recheck reads fee, step and smallest order from the exchange, for the contracts it needs.
        const ids = only.filter((r) => r.slug === e.slug).map((r) => r.bin.id);
        return Promise.all([...new Set(ids)].map((id) => check(e, id).catch(() => ({})))).then((all) =>
          Object.assign({}, ...all),
        );
      }),
    ),
  ]);
  const fresh = await spotOf(asset);
  const at = Date.now(),
    fits = fitExpiries(rows, fresh.spot, at);
  const items = events.map((event, i) => {
    const s = { event, at, spot: fresh.spot, books: orderBooks[i], prices: null, first: null };
    if (event.end <= at) return s;
    const context = { asset, spot: fresh.spot, now: at, end: event.end };
    try {
      s.prices = chances(fits, context, event.bins);
      if (!only) s.first = firstMethod(rows, context, fresh.history.rv, event.bins);
    } catch {
      /* No chance is shown when the option prices around this date can't be verified. */
    }
    return s;
  });
  return { asset, at, spot: fresh.spot, rate: fresh.rate, fits, items, excluded: list.excluded, listing: list };
}
/** Binance's one-minute closing prices at the settlement times, to take coin moves out of the results. */
export async function closes(asset, ends, load = json) {
  const result = new Map();
  await Promise.all(
    [...new Set(ends)].map(async (end) => {
      const url = `https://data-api.binance.vision/api/v3/klines?symbol=${asset}USDT&interval=1m&limit=1&startTime=${end - 60000}`;
      const row = (await load(url).catch(() => null))?.[0];
      if (row?.[0] === end - 60000 && row[6] === end - 1 && Number(row[4]) > 0) result.set(end, Number(row[4]));
    }),
  );
  return result;
}
