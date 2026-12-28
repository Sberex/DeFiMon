import {
  day,
  emptyPrices,
  fields,
  hour,
  iso,
  method,
  type Asset,
  type Field,
  type ForecastDate,
  type Pair,
  type Prices,
  type Reliability,
  type Snapshot,
} from '../../src/prediction-markets/shared.js';
import { checkBins } from './curves.js';
import { bands, quantile } from './model.js';

type Metric = Field | 'joint';
const controls = ['direct', 'bins', method, 'spot'] as const;
export type Observation = {
  asset: Asset;
  at: number;
  end: number;
  known?: number;
  close?: number;
  spot: number | null;
  sigma: number | null;
  vol: Pair | null;
  estimates: Record<string, Prices>;
  fallback: Field[];
  missing?: boolean;
};
export function score(p: Prices, metric: Metric, s: number, y: number): number | null {
  if (!s || !y || p.median === null) return null;
  if (metric === 'median') return (100 * Math.abs(y - p.median)) / s;
  if (metric === 'joint') {
    const a = score(p, 'range90', s, y),
      b = score(p, 'range95', s, y);
    if (a === null || b === null) return null;
    return (0.5 * score(p, 'median', s, y)! + 0.05 * a + 0.025 * b) / 2.5;
  }
  const range = p[metric];
  if (!range) return null;
  const [l, u] = range;
  return ((u - l + (metric === 'range90' ? 20 : 40) * Math.max(0, l - y, y - u)) * 100) / s;
}
function adaptive(estimates: Record<string, Prices>, past: Observation[]): Prices {
  const model = estimates[method];
  if (!model.median) return emptyPrices();
  function weights(k: Field) {
    const losses = controls.map(() => 0);
    for (const x of past) {
      if (!x.spot || !x.close || !x.estimates[method]?.median) continue;
      controls.forEach((key, i) => {
        losses[i] +=
          score(x.estimates[key], k, x.spot!, x.close!) ?? score(x.estimates[method], k, x.spot!, x.close!)!;
      });
    }
    const raw = [0.55, 0.15, 0.2, 0.1].map((w, i) => (losses[2] ? w * Math.exp((-2 * losses[i]) / losses[2]) : w));
    return raw.map((w) => w / raw.reduce((a, b) => a + b, 0));
  }
  function combine(k: Field, i: number) {
    const w = weights(k);
    return Math.exp(
      controls.reduce((sum, key, j) => {
        const value = estimates[key][k] ?? model[k]!;
        return sum + w[j] * Math.log(typeof value === 'number' ? value : value[i]);
      }, 0),
    );
  }
  const median = combine('median', 0);
  const range90: Pair = [Math.min(median, combine('range90', 0)), Math.max(median, combine('range90', 1))];
  return {
    median,
    range90,
    range95: [Math.min(range90[0], combine('range95', 0)), Math.max(range90[1], combine('range95', 1))],
  };
}
const utcDate = (t: number) => iso(t).slice(0, 10);
const weekday = (t: number) => new Date(t).getUTCDay();
const lead = (end: number, at: number) => Math.round((end - at) / hour);
export function cohort(records: Observation[], asset: Asset, end: number, at: number) {
  if (iso(at).slice(11, 16) !== '03:00') return [];
  return records.filter(
    (x) =>
      x.asset === asset && x.at < at && weekday(x.end) === weekday(end) && lead(x.end, x.at) === lead(end, at),
  );
}
function errorsOf(past: Observation[], key: string, now: number) {
  return past.flatMap((x) => {
    const median = x.estimates[key]?.median,
      vol = key === 'spot' && x.sigma ? [x.sigma, x.sigma] : x.vol;
    if (!median || !vol || !x.close || !x.known || x.known >= now) return [];
    return [
      Math.abs(Math.log(x.close / median)) / (vol[x.close < median ? 0 : 1] * Math.sqrt((x.end - x.at) / day)),
    ];
  });
}
function plain(p: Prices): Prices {
  return { median: p.median, range90: p.range90, range95: p.range95 };
}

// The shadow interval can widen a frozen base interval. Never train on its own adjusted limits.
function widen(records: Observation[], asset: Asset, r: ForecastDate, s: Snapshot): Prices {
  const f = r.forecast,
    at = Date.parse(s.asOfUtc),
    end = Date.parse(r.settleUtc);
  if (!s.dailyVolatility || !f.median) return emptyPrices();
  const out = emptyPrices();
  for (const k of ['range90', 'range95'] as const) {
    const scores = records
      .filter(
        (x) =>
          x.asset === asset &&
          x.known &&
          x.known < at &&
          x.close &&
          x.sigma &&
          lead(x.end, x.at) === lead(end, at) &&
          x.fallback.includes(k) === f.fallbackFields.includes(k) &&
          x.estimates[method]?.[k],
      )
      .sort((a, b) => a.end - b.end)
      .slice(-180)
      .map((x) => {
        const [l, u] = x.estimates[method][k]!;
        return (
          Math.max(Math.log(l / x.close!), Math.log(x.close! / u)) / (x.sigma! * Math.sqrt((x.end - x.at) / day))
        );
      })
      .sort((a, b) => a - b);
    const rank = Math.ceil((scores.length + 1) * (k === 'range90' ? 0.9 : 0.95));
    if (scores.length < 60 || rank > scores.length || !f[k]) continue;
    const b = Math.max(0, scores[rank - 1]) * s.dailyVolatility * Math.sqrt((end - at) / day);
    out.median = f.median;
    out[k] = [f[k][0] * Math.exp(-b), f[k][1] * Math.exp(b)];
  }
  if (out.range90 && out.range95)
    out.range95 = [Math.min(out.range90[0], out.range95[0]), Math.max(out.range90[1], out.range95[1])];
  return out;
}

export function recordForecast(s: Snapshot, r: ForecastDate, past: Observation[]): Observation {
  const at = Date.parse(s.asOfUtc),
    end = Date.parse(r.settleUtc),
    sigma = s.dailyVolatility;
  const previous = cohort(past, s.asset, end, at).filter((x) => x.known && x.known < at);
  const spot =
    s.spot && sigma
      ? bands(s.spot, [sigma, sigma], (end - at) / day, errorsOf(previous, 'spot', at))
      : emptyPrices();
  const estimates: Record<string, Prices> = {
    direct: plain(r),
    refreshed: plain(r),
    [method]: plain(r.forecast),
    spot,
    bins: checkBins(r.bins).prices,
  };
  estimates.adaptive = adaptive(estimates, previous);
  estimates.widened = widen(past, s.asset, r, s);
  return {
    asset: s.asset,
    at,
    end,
    spot: s.spot,
    sigma,
    vol: r.forecast.volatility,
    estimates,
    fallback: r.forecast.fallbackFields,
    missing: s.status === 'unavailable',
  };
}

// Circular four-week blocks. The same seeded draws are used across assets and leads on the same weekly grid.
export function deltaInterval(deltas: (number | null)[]): Pair | null {
  if (deltas.filter((x) => x !== null).length < 36) return null;
  let seed = 20261228;
  const draws: number[] = [];
  for (let i = 0; i < 10000; i++) {
    let sum = 0,
      n = 0,
      start = 0;
    for (let j = 0; j < deltas.length; j++) {
      if (j % 4 === 0) {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        start = Math.floor((seed / 4294967296) * deltas.length);
      }
      const delta = deltas[(start + (j % 4)) % deltas.length];
      if (delta !== null) {
        sum += delta;
        n++;
      }
    }
    if (n) draws.push(sum / n);
  }
  return [quantile(draws, 0.025), quantile(draws, 0.975)];
}
export function evidence(records: Observation[], asset: Asset, end: number, at: number, withStats = true) {
  const sample = cohort(records, asset, end, at).sort((a, b) => a.end - b.end);
  const settled = sample.filter((x) => x.close && x.known && x.known < at);
  const reliability: Reliability[] = [];
  const calibration = {
    tested: iso(at).slice(11, 16) === '03:00',
    errors: errorsOf(settled, method, at),
    through: settled.length ? iso(settled.at(-1)!.end) : null,
  };
  if (!withStats || !sample.length) return { calibration, reliability };
  for (const name of ['direct', 'refreshed', method, 'spot', 'adaptive', 'widened']) {
    for (const metric of [...fields, 'joint'] as const)
      for (const fallback of [false, true]) {
        const tagged = (x: Observation) =>
          name === method && (metric === 'joint' ? x.fallback.length > 0 : x.fallback.includes(metric));
        const group = sample.filter((x) => tagged(x) === fallback);
        if (!group.length) continue;
        const has = (x: Observation) =>
          metric === 'joint'
            ? !!(x.estimates[name]?.range90 && x.estimates[name]?.range95)
            : !!x.estimates[name]?.[metric];
        const issued = group.filter(has);
        const resolved = issued.filter((x) => x.close && x.known && x.known < at);
        let loss = 0,
          width = 0,
          below = 0,
          above = 0;
        const valid = resolved.filter((x) => x.spot);
        const interval = metric === 'range90' || metric === 'range95';
        if (interval)
          for (const x of resolved) {
            const [l, u] = x.estimates[name][metric]!;
            if (x.close! < l) below++;
            if (x.close! > u) above++;
          }
        for (const x of valid) {
          const p = x.estimates[name];
          loss += score(p, metric, x.spot!, x.close!)!;
          if (metric === 'range90' || metric === 'range95') {
            const [l, u] = p[metric]!;
            width += ((u - l) * 100) / x.spot!;
          }
        }
        for (const benchmark of ['spot', 'refreshed']) {
          if (benchmark === name) continue;
          let total = 0,
            matched = 0,
            delta = 0;
          const diffs = sample.map((x) => {
            if (!valid.includes(x)) return null;
            const base = score(x.estimates[benchmark], metric, x.spot!, x.close!);
            if (base === null) return null;
            const diff = base - score(x.estimates[name], metric, x.spot!, x.close!)!;
            total += base;
            matched++;
            delta += diff;
            return diff;
          });
          reliability.push({
            methodVersion: name,
            sampleType: 'prospective',
            metric,
            firstDate: utcDate(group[0].end),
            lastDate: utcDate(group.at(-1)!.end),
            eligible: group.length,
            issued: issued.length,
            settled: resolved.length,
            matched,
            unresolved: issued.length - resolved.length,
            fallbacks: issued.filter(tagged).length,
            meanLoss: valid.length ? loss / valid.length : null,
            meanWidth: valid.length && interval ? width / valid.length : null,
            hits: interval ? resolved.length - below - above : 0,
            missesBelow: below,
            missesAbove: above,
            benchmark,
            gain: total ? (100 * delta) / total : null,
            deltaCI95: deltaInterval(diffs),
            leadHours: lead(end, at),
            weekday: weekday(end),
            fallback,
          });
        }
      }
  }
  return { calibration, reliability };
}
