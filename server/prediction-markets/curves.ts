import {
  emptyPrices,
  iso,
  ordered,
  type Bounds,
  type ForecastDate,
  type Pair,
  type Prices,
  type Quote,
} from '../../src/prediction-markets/shared.js';

export interface Contract {
  conditionId: string;
  yesTokenId: string;
  strike: number;
  url: string;
  high?: number | null;
  invert?: boolean;
  start?: number;
  reason?: string;
  direction?: 'up' | 'down';
}
export type RawBook = { asset_id: string; market: string; timestamp: string; bids: Level[]; asks: Level[] };
type Level = { price: string; size: string };
const epsilon = 1e-10;
function side(levels: Level[], bid: boolean): [number | null, number] {
  if (!Array.isArray(levels)) return [null, 0];
  const entries = levels
    .map((l) => [Number(l?.price), Number(l?.size)])
    .filter(([p, q]) => Number.isFinite(p) && Number.isFinite(q) && q > 0);
  if (!entries.length) return [null, 0];
  const top = entries.reduce((v, [p]) => (bid ? Math.max(v, p) : Math.min(v, p)), entries[0][0]);
  return [top, entries.reduce((n, [p, q]) => n + (Math.abs(top - p) <= 0.01 + epsilon ? q : 0), 0)];
}
export function screenBook(
  contract: Contract,
  book: RawBook | undefined,
  liquidity: number | null,
  now: number,
  captured = now,
): Quote {
  const { conditionId, yesTokenId, strike, high, url } = contract;
  const reasons: string[] = contract.reason ? [contract.reason] : [];
  if (liquidity === null || liquidity < 10000) reasons.push('LOW_LIQUIDITY');
  if (book && (book.asset_id !== yesTokenId || book.market !== conditionId)) {
    reasons.push('WRONG_MARKET');
    book = undefined;
  }
  let [bid, depthBid] = side(book?.bids ?? [], true),
    [ask, depthAsk] = side(book?.asks ?? [], false);
  if (contract.invert) {
    [bid, ask] = [ask === null ? null : 1 - ask, bid === null ? null : 1 - bid];
    [depthBid, depthAsk] = [depthAsk, depthBid];
  }
  const stamp = Number(book?.timestamp);
  const bookUtc = stamp > 0 && stamp <= 8.64e15 ? iso(stamp) : null;
  if (!book) reasons.push('NO_BOOK');
  else if (!bookUtc || stamp > captured || now - stamp >= 300000) reasons.push('STALE_BOOK');
  if (bid === null || ask === null || !(0 < bid && bid < ask && ask < 1)) reasons.push('INVALID_BOOK');
  else if (ask - bid > 0.04 + epsilon) reasons.push('WIDE_SPREAD');
  if (Math.min(depthBid, depthAsk) < 100) reasons.push('THIN_BOOK');
  return {
    conditionId,
    yesTokenId,
    strike,
    high,
    url,
    bid,
    ask,
    depthBid,
    depthAsk,
    bookUtc,
    rawProbability: bid !== null && ask !== null ? (bid + ask) / 2 : null,
    fittedProbability: null,
    reasons,
  };
}

export type Point = { k: number; p: number | null };
export function crossing(points: Point[], target: number) {
  const exact = points.filter((x) => x.p !== null && Math.abs(x.p - target) < epsilon);
  if (exact.length > 1)
    return { reason: 'PLATEAU', low: exact[0].k, high: exact[exact.length - 1].k, price: null };
  if (exact.length === 1) return { reason: null, low: exact[0].k, high: exact[0].k, price: exact[0].k };
  const before = points.filter((x) => x.p !== null && x.p > target).at(-1);
  const after = points.find((x) => x.p !== null && x.p < target);
  if (!before || !after) return { reason: 'TAIL_UNBRACKETED', price: null };
  if (points.indexOf(after) - points.indexOf(before) !== 1) return { reason: 'QUOTE_GAP', price: null };
  return {
    reason: null,
    low: before.k,
    high: after.k,
    price: before.k + ((after.k - before.k) * (before.p! - target)) / (before.p! - after.p!),
  };
}
export function invertQuantiles(points: Point[], quotes: Quote[] = []) {
  const brackets: Bounds = {},
    reasons: string[] = [];
  function get(key: keyof Bounds, p: number) {
    const result = crossing(points, p);
    if (result.reason) reasons.push(key + '.' + result.reason);
    if (result.low !== undefined && result.high !== undefined) {
      const strikes: Pair = [result.low, result.high];
      const linked = quotes.filter((q) => strikes.includes(q.strike) && !q.reasons.length);
      brackets[key] = { strikes, ids: linked.map((q) => q.conditionId) };
      if (key !== 'median' && linked.some((q) => q.ask! - q.bid! > 0.02 + epsilon)) reasons.push('WIDE_TAIL');
    }
    return result.price;
  }
  const median = get('median', 0.5);
  const band = (a: number, l: keyof Bounds, h: keyof Bounds): Pair | null => {
    const low = get(l, 1 - a),
      high = get(h, a);
    return median === null || low === null || high === null ? null : [low, high];
  };
  const prices: Prices = { median, range90: band(0.05, 'lo90', 'hi90'), range95: band(0.025, 'lo95', 'hi95') };
  if (!ordered(prices)) return { prices: emptyPrices(), brackets, reasons: ['INVALID_QUANTILES'] };
  return { prices, brackets, reasons: [...new Set(reasons)] };
}

// Equal-weight bounded pool-adjacent-violators. Keep rejected strikes in the inversion grid.
export function fitSurvival(quotes: Quote[]) {
  const unique = new Map<number, Quote>();
  const rank = (q: Quote) => (q.reasons.length ? Infinity : (q.ask ?? 1) - (q.bid ?? 0));
  for (const q of [...quotes].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      Math.min(b.depthAsk, b.depthBid) - Math.min(a.depthAsk, a.depthBid) ||
      (b.bookUtc ?? '').localeCompare(a.bookUtc ?? ''),
  )) {
    q.fittedProbability = null;
    const prev = unique.get(q.strike);
    if (!prev) unique.set(q.strike, q);
    else if (!prev.reasons.length && !q.reasons.length && (prev.ask! < q.bid! || q.ask! < prev.bid!)) {
      prev.reasons.push('CONFLICT');
      q.reasons.push('CONFLICT');
    } else q.reasons.push('DUPLICATE');
  }
  const grid = [...unique.values()].sort((a, b) => a.strike - b.strike);
  const ok = grid.filter((q) => !q.reasons.length);
  const rejected = (reason: string) => ({
    prices: emptyPrices(),
    brackets: {} as Bounds,
    points: [] as Point[],
    sensitivity: null as Pair | null,
    reasons: [reason],
  });
  if (ok.length < 3) return rejected('INSUFFICIENT_STRIKES');
  const blocks: { n: number; sum: number; lo: number; hi: number; value: number }[] = [];
  for (const q of ok) {
    let b = { n: 1, sum: q.rawProbability!, lo: q.bid!, hi: q.ask!, value: q.rawProbability! };
    while (blocks.length && blocks.at(-1)!.value < b.value) {
      const a = blocks.pop()!;
      b.n += a.n;
      b.sum += a.sum;
      b.lo = Math.max(b.lo, a.lo);
      b.hi = Math.min(b.hi, a.hi);
      if (b.lo > b.hi + epsilon) return rejected('INFEASIBLE_BOOK');
      b.value = Math.min(b.hi, Math.max(b.lo, b.sum / b.n));
    }
    blocks.push(b);
  }
  const fitted = blocks.flatMap((b) => Array<number>(b.n).fill(b.value));
  if (ok.some((q, i) => Math.abs(q.rawProbability! - fitted[i]) > 0.02 + epsilon))
    return rejected('EXCESS_ADJUSTMENT');
  ok.forEach((q, i) => {
    q.fittedProbability = fitted[i];
  });
  const points = grid.map((q) => ({ k: q.strike, p: q.fittedProbability }));
  const envelope = (lower: boolean) =>
    crossing(
      grid.map((q) => ({
        k: q.strike,
        p: q.reasons.length
          ? null
          : lower
            ? Math.max(...ok.filter((o) => o.strike >= q.strike).map((x) => x.bid!))
            : Math.min(...ok.filter((o) => o.strike <= q.strike).map((x) => x.ask!)),
      })),
      0.5,
    ).price;
  const l = envelope(true),
    u = envelope(false);
  const sensitivity: Pair | null = l !== null && u !== null ? [l, u] : null;
  return { ...invertQuantiles(points, grid), points, sensitivity };
}

export function checkBins(input: Quote[], bracket?: Pair) {
  const bins = [...input].sort((a, b) => a.strike - b.strike);
  const check: ForecastDate['binCheck'] = { status: 'inconclusive', cuts: [] };
  const empty = { check, points: [] as Point[], prices: emptyPrices() };
  if (
    bins.length < 3 ||
    bins[0].strike !== 0 ||
    bins.at(-1)?.high !== null ||
    bins.some((x, i) => i > 0 && (x.strike !== bins[i - 1].high || x.strike <= bins[i - 1].strike))
  )
    return empty;
  const sum = (xs: Quote[], lo: boolean) =>
    xs.reduce((n, x) => n + (x.reasons.length ? (lo ? 0 : 1) : lo ? x.bid! : x.ask!), 0);
  if (sum(bins, true) > 1 + epsilon || sum(bins, false) < 1 - epsilon) check.status = 'conflict';
  else {
    for (let i = 1; i < bins.length; i++) {
      const a = bins.slice(0, i),
        b = bins.slice(i);
      check.cuts.push({
        strike: bins[i].strike,
        bounds: [Math.max(sum(a, true), 1 - sum(b, false)), Math.min(sum(a, false), 1 - sum(b, true))],
      });
    }
    if (bracket) {
      const low = check.cuts.find((c) => c.strike === bracket[0]),
        high = check.cuts.find((c) => c.strike === bracket[1]);
      if (low && high && low.bounds[1] < 0.5 && high.bounds[0] > 0.5) check.status = 'confirmed';
      else if ((low && low.bounds[0] > 0.5) || (high && high.bounds[1] < 0.5)) check.status = 'conflict';
    }
  }
  if (bins.some((b) => b.reasons.length)) return empty;
  const total = bins.reduce((sum, b) => sum + b.rawProbability!, 0);
  if (total < 0.7 || total > 1.35) return empty;
  let p = 1;
  const points = bins.slice(1).map((q, i) => ({ k: q.strike, p: (p -= bins[i].rawProbability! / total) }));
  return { check, points, prices: invertQuantiles(points).prices };
}
