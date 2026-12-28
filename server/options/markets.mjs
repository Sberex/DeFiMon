import { createHash } from 'node:crypto';
import { distribution, variance } from './model.mjs';
import cfg from '../../docs/options/strategy-v1.json' with { type: 'json' };
const gamma = 'https://gamma-api.polymarket.com',
  clob = 'https://clob.polymarket.com',
  // Binance's host for public market data. api.binance.com refuses US servers (HTTP 451).
  binance = 'https://data-api.binance.vision/api/v3/';
const hour = 3600000,
  day = 24 * hour;
export const digest = (obj) => createHash('sha256').update(JSON.stringify(obj)).digest('hex');
function requireData(valid) {
  if (!valid) throw Error('Unsupported or incomplete market data');
}
export async function json(url, body) {
  const r = await fetch(url, {
    redirect: 'error',
    signal: AbortSignal.timeout(4500),
    ...(body
      ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }
      : {}),
  });
  if (!r.ok) throw Error(new URL(url).hostname + ' HTTP ' + r.status);
  return r.json();
}
export function parseEvent(e, asset) {
  const name = asset === 'BTC' ? 'bitcoin' : 'ethereum';
  const match = e.slug.match(/^([a-z]+)-price-on-([a-z]+)-(\d{1,2})-(\d{4})$/);
  requireData(
    match &&
      match[1] === name &&
      e.series.some((s) => s.id === cfg.assets.find((a) => a.symbol === asset).rangeSeriesId),
  );
  const base = Date.parse(match[2] + ' ' + match[3] + ' ' + match[4] + ' 00:00 UTC');
  const noon = [16, 17]
    .map((h) => base + h * hour)
    .find(
      (t) =>
        new Date(t).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour12: false }) === '12:00:00',
    );
  const rule = e.description,
    src = rule.toLowerCase(),
    date = match[2] + ' ' + Number(match[3]);
  const ending = /closing at 12:00|ending at 12:00/.test(src),
    starting = /starting at 12:00|opening at 12:00/.test(src);
  requireData(
    noon &&
      ending !== starting &&
      e.title.toLowerCase().includes(date) &&
      src.includes('binance') &&
      rule.includes(asset + '/USDT') &&
      src.includes('1 minute candle') &&
      src.includes('close') &&
      src.includes('higher range bracket') &&
      src.includes('noon') &&
      /\bet\b|eastern time/.test(src),
  );
  const end = noon + (starting ? 60000 : 0),
    cutoff = Date.parse(e.endDate);
  requireData(cutoff === end || cutoff === noon);
  const amount = (v) => Number(v.replace(/k$/i, '')) * (/k$/i.test(v) ? 1000 : 1);
  const bins = e.markets
    .map((m) => {
      const label = m.groupItemTitle,
        v = label.replace(/[$,\s]/g, '');
      requireData(
        m.description === rule &&
          m.question.toLowerCase().includes(date) &&
          m.question.toLowerCase().includes(name) &&
          Date.parse(m.endDate) === cutoff &&
          /^0x[\da-f]{64}$/i.test(m.conditionId),
      );
      requireData(/^(?:[<>]\d+(?:\.\d+)?k?|\d+(?:\.\d+)?k?-\d+(?:\.\d+)?k?)$/i.test(v));
      const [a, b] = v.replace(/[<>]/, '').split('-').map(amount);
      const low = v[0] === '<' ? 0 : a,
        high = v[0] === '>' ? null : (b ?? a);
      const tokens = JSON.parse(m.clobTokenIds),
        labels = JSON.parse(m.outcomes).map((x) => x.toUpperCase());
      requireData(
        tokens.length === 2 &&
          tokens.every((t) => /^\d+$/.test(t)) &&
          labels.length === 2 &&
          labels.includes('YES') &&
          labels.includes('NO') &&
          (high === null || high > low),
      );
      return {
        low,
        high,
        label,
        id: m.conditionId,
        tokens,
        labels,
        active: m.acceptingOrders === true && m.active && !m.closed && !m.archived,
      };
    })
    .sort((x, y) => x.low - y.low);
  requireData(
    bins.length >= 3 &&
      bins[0].low === 0 &&
      bins.at(-1).high === null &&
      bins.every((b, i) => !i || b.low === bins[i - 1].high) &&
      new Set(bins.map((b) => b.id)).size === bins.length &&
      new Set(bins.flatMap((b) => b.tokens)).size === 2 * bins.length,
  );
  return {
    id: e.id,
    slug: e.slug,
    asset,
    end,
    open: end - 60000,
    cutoff,
    eventClose: Date.parse(e.endDate),
    rule,
    hash: digest([rule, bins]),
    bins,
  };
}
export async function discover(asset, now = Date.now()) {
  const series = cfg.assets.find((a) => a.symbol === asset).rangeSeriesId;
  const events = [],
    seen = new Set();
  let cursor = '',
    excluded = 0;
  do {
    requireData(!seen.has(cursor) && seen.size < 20);
    seen.add(cursor);
    const page = await json(
      gamma +
        '/events/keyset?series_id=' +
        series +
        '&limit=100&closed=false' +
        (cursor ? '&after_cursor=' + encodeURIComponent(cursor) : ''),
    );
    for (const event of page.events) {
      try {
        const e = parseEvent(event, asset);
        if (e.cutoff > now && e.end - now <= 168 * hour) events.push(e);
      } catch {
        excluded++;
      }
    }
    cursor = page.next_cursor;
  } while (cursor);
  return {
    events: events.filter((e) => events.filter((v) => v.end === e.end).length === 1).sort((a, b) => a.end - b.end),
    excluded,
  };
}
// Only non-actionable previews reuse market metadata. Never cache order book reads.
const previewRules = new Map();
async function infoFor(id, preview, hash) {
  const cached = previewRules.get(id);
  if (preview && cached?.hash === hash && cached?.until > Date.now()) return cached.data;
  const data = await json(clob + '/clob-markets/' + id);
  if (hash) previewRules.set(id, { data, hash, until: Date.now() + 6 * 3600000 });
  return data;
}
export async function books(e, only, preview = false) {
  for (const [id, value] of previewRules) if (value.until <= Date.now()) previewRules.delete(id);
  const bins = e.bins.filter((b) => !only || b.id === only);
  const start = Date.now();
  const [all, info] = await Promise.all([
    json(
      clob + '/books',
      bins.flatMap((b) => b.tokens.map((token_id) => ({ token_id }))),
    ),
    Promise.all(bins.map((b) => infoFor(b.id, preview, e.hash).catch(() => null))),
  ]);
  const at = Date.now();
  requireData(at - start <= 3000 && Array.isArray(all));
  const result = {};
  bins.forEach((b, i) => {
    const m = info[i];
    if (
      !b.active ||
      m?.c !== b.id ||
      m.ao !== true ||
      m.v !== 'v2' ||
      m.fd?.to !== true ||
      m.fd.e !== 1 ||
      !(typeof m.fd.r === 'number' && m.fd.r >= 0 && m.fd.r <= 1) ||
      !(m.mos > 0 && m.mts > 0)
    )
      return;
    if (!b.tokens.every((t, j) => m.t?.some((v) => v.t === t && v.o.toUpperCase() === b.labels[j]))) return;
    const rules = { fee: m.fd.r, tick: m.mts, min: m.mos, version: m.v };
    const book = { rules, at, start };
    for (const [j, t] of b.tokens.entries()) {
      const a = all.find((v) => v.asset_id === t && v.market === b.id);
      if (
        !a ||
        !Number.isFinite(+a.timestamp) ||
        +a.timestamp > at + 500 ||
        +a.tick_size !== m.mts ||
        +a.min_order_size !== m.mos
      )
        continue;
      const levels = (rows) => rows.map((r) => [r.price, r.size]);
      book[b.labels[j]] = { asks: levels(a.asks), bids: levels(a.bids), time: +a.timestamp };
    }
    result[b.id] = book;
  });
  return result;
}
let candles = new Map();
async function realized(asset) {
  const end = Math.floor(Date.now() / hour) * hour;
  if (candles.get(asset)?.end === end) return candles.get(asset);
  const data = (
    await Promise.all(
      [0, 21].map((i) =>
        json(binance + 'klines?symbol=' + asset + 'USDT&interval=1h&limit=505&endTime=' + (end - i * day - 1)),
      ),
    )
  ).flat();
  const by = new Map(data.map((c) => [+c[6] + 1, +c[4]]));
  const closes = Array.from({ length: 43 }, (_, i) => by.get(end - (42 - i) * day));
  const value = { end, closes, rv: variance(closes) };
  candles.set(asset, value);
  return value;
}
export async function reference(asset) {
  const start = Date.now();
  const [q, fx, clock, history] = await Promise.all(
    [asset + 'USDT', 'USDCUSDT']
      .map((symbol) => json(binance + 'ticker/bookTicker?symbol=' + symbol))
      .concat([json(binance + 'time'), realized(asset)]),
  );
  const at = Date.now();
  requireData(at - start <= 3000 && Math.abs(clock.serverTime - (at + start) / 2) <= 500);
  function mid(b) {
    requireData(+b.askPrice > +b.bidPrice && +b.bidPrice > 0);
    return (+b.askPrice + +b.bidPrice) / 2;
  }
  const rate = mid(fx);
  requireData(Math.abs(rate - 1) < 0.01);
  return { spot: mid(q), rate, at, start, history };
}
export function predict(e, data, options, now = Date.now()) {
  requireData(now - data.at <= 3000 && now - data.start <= 10000);
  return distribution(options, data.spot, data.history.rv, now, e.end, e.bins);
}
// One poll covers all account sizes and scoring. Missing outcomes stay pending.
export async function resolutions(bins, load = json) {
  const unique = [...new Map(bins.map((b) => [b.id, b])).values()];
  const results = new Map();
  for (let i = 0; i < unique.length; i += 20) {
    const group = unique.slice(i, i + 20);
    const url = 'https://data-api.polymarket.com/v2/resolutions?condition=' + group.map((b) => b.id).join(',');
    const response = await load(url).catch(() => null);
    if (!Array.isArray(response?.data)) continue;
    await Promise.all(
      group.map(async (bin) => {
        const matches = response.data.filter((r) => r?.condition_id === bin.id);
        if (matches.length !== 1) return;
        const result = await resolveMarket(bin, matches[0]).catch(() => null);
        if (result) results.set(bin.id, result);
      }),
    );
  }
  return results;
}
async function resolveMarket(bin, row) {
  if (row?.status !== 'resolved' || row.extended_review !== false) return null;
  if (row.payouts != null) {
    const pay = row.payouts.map(Number);
    requireData(
      pay.length === 2 && pay.every((x) => Number.isInteger(x) && x >= 0) && pay[0] + pay[1] === 1000000,
    );
    return { pay, evidence: row };
  }
  const [m, markets] = await Promise.all([
    json(clob + '/markets/' + bin.id),
    json(gamma + '/markets?condition_ids=' + bin.id + '&closed=true'),
  ]);
  const g = markets.find((r) => r.conditionId === bin.id);
  requireData(
    g?.closed &&
      g.umaResolutionStatus === 'resolved' &&
      m.closed &&
      m.condition_id === bin.id &&
      m.tokens.filter((t) => t.winner).length === 1,
  );
  const prices = JSON.parse(g.outcomePrices),
    ids = JSON.parse(g.clobTokenIds);
  const pay = bin.tokens.map((t) => Number(prices[ids.indexOf(t)]) * 1e6);
  requireData(
    pay.every((p, i) => p === (m.tokens.find((t) => t.token_id === bin.tokens[i])?.winner ? 1e6 : 0)) &&
      pay[0] + pay[1] === 1e6,
  );
  return { pay, evidence: { row, prices, ids } };
}
