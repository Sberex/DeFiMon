import {
  day,
  fields,
  hour,
  method,
  ordered,
  unavailable,
  type Forecast,
  type ModelInput,
  type Pair,
  type Prices,
  type Quote,
  type Touch,
} from '../../src/prediction-markets/shared.js';
import type { Point } from './curves.js';

export function quantile(values: number[], p: number) {
  const xs = [...values].sort((a, b) => a - b),
    i = (xs.length - 1) * p;
  return xs[Math.floor(i)] + (xs[Math.ceil(i)] - xs[Math.floor(i)]) * (i - Math.floor(i));
}
// Acklam's rational approximation for the standard normal inverse CDF.
export function z(p: number): number {
  if (!(p > 0 && p < 1)) return NaN;
  if (p > 0.5) return -z(1 - p);
  const poly = (x: number, coeff: number[]) => coeff.reduce((v, c) => v * x + c, 0);
  if (p < 0.02425) {
    const x = Math.sqrt(-2 * Math.log(p));
    return (
      poly(
        x,
        [
          -0.007784894002430293, -0.3223964580411365, -2.400758277161838, -2.549732539343734, 4.374664141464968,
          2.938163982698783,
        ],
      ) / poly(x, [0.007784695709041462, 0.3224671290700398, 2.445134137142996, 3.754408661907416, 1])
    );
  }
  const q = p - 0.5,
    r = q * q;
  return (
    (q *
      poly(
        r,
        [
          -39.69683028665376, 220.9460984245205, -275.9285104469687, 138.357751867269, -30.66479806614716,
          2.506628277459239,
        ],
      )) /
    poly(r, [-54.47609879822406, 161.5858368580409, -155.6989798598866, 66.80131188771972, -13.28068155288572, 1])
  );
}

export type Calibration = { errors: number[]; through: string | null; tested: boolean };
export function bands(median: number, scale: Pair, t: number, errors: number[]): Prices {
  const interval = (c: number): Pair => {
    const normal = z((1 + c) / 2);
    const k = (errors.length >= 36 ? 0.6 * normal + 0.4 * quantile(errors, c) : normal) * Math.sqrt(t);
    return [median * Math.exp(-k * scale[0]), median * Math.exp(k * scale[1])];
  };
  return { median, range90: interval(0.9), range95: interval(0.95) };
}
type Curve = { points: Point[]; prices: Prices };
export type Direction = { quote: Quote; end: number; source: string };
export type Context = {
  now: number;
  spot: number | null;
  spotStatus: string;
  vol: number | null;
  up?: Direction;
  touches: Touch[];
};
export function estimateBlend(
  ctx: Context,
  end: number,
  above: Curve,
  range: Curve,
  input: ModelInput[],
  calibration?: Calibration,
): Forecast {
  const { now, spot, vol, up } = ctx,
    t = (end - now) / day,
    leadHours = t * 24;
  const fail = (code: string) => ({
    ...unavailable(leadHours, code),
    inputs: input.map((i) => ({ ...i, used: false })),
  });
  if (!(t > 0)) return fail('SETTLED');
  if (!(spot && spot > 0 && ctx.spotStatus === 'ok'))
    return fail(ctx.spotStatus === 'stale' ? 'STALE_SPOT' : 'NO_SPOT');
  if (!(vol && vol > 0 && Number.isFinite(vol))) return fail('INCOMPLETE_HISTORY');
  const cap = (x: number, time = t) => Math.sign(x) * Math.min(Math.abs(x), 0.5 * vol * Math.sqrt(time));
  const shift = (curve: Curve) => cap(Math.log((curve.prices.median ?? spot) / spot));
  const direction = up?.quote;
  const p = direction?.rawProbability,
    tu = up ? (up.end - now) / day : 0;
  const useDirection =
    !!direction && !direction.reasons.length && p != null && p >= 0.01 && p <= 0.99 && tu > 0 && tu <= 26 / 24;
  const d = useDirection
    ? cap(Math.log(direction.strike / spot) + vol * Math.sqrt(tu) * z(p), Math.min(tu, t))
    : 0;
  const median = spot * Math.exp(0.3 * shift(above) + 0.2 * shift(range) + 0.05 * d);
  const hits = ctx.touches.filter(
    (h) =>
      h.weekly &&
      h.status === 'eligible' &&
      Date.parse(h.endUtc) > now &&
      (h.direction === 'up' ? h.level > spot : h.level < spot),
  );
  if (!above.prices.median && !range.prices.median && !useDirection && !hits.length) return fail('NO_SIGNAL');
  const toVol = (xs: number[]) => (xs.length ? Math.max(0.5 * vol, Math.min(2 * vol, quantile(xs, 0.5))) : vol);
  const side = (s: number) => {
    const fromCurve = (c: Curve) => {
      const m = c.prices.median;
      if (!m) return vol;
      const values = c.points.flatMap(({ k, p }) => {
        if (p === null || s * (k - m) <= 0 || s * (0.5 - p) < 0.1 - 1e-10 || s * (0.5 - p) > 0.48 + 1e-10)
          return [];
        return [Math.abs(Math.log(k / m)) / (Math.sqrt(t) * Math.abs(z(p)))];
      });
      return toVol(values);
    };
    const hit = toVol(
      hits
        .filter((h) => s * (h.level - spot) > 0)
        .map(
          (h) =>
            Math.abs(Math.log(h.level / spot)) /
            (Math.sqrt((Date.parse(h.endUtc) - now) / day) * z(1 - h.quote.rawProbability! / 2)),
        ),
    );
    return 0.35 * vol + 0.3 * fromCurve(above) + 0.2 * fromCurve(range) + 0.15 * hit;
  };
  const volatility: Pair = [side(-1), side(1)];
  const errors = calibration?.tested ? calibration.errors : [];
  const values = bands(median, volatility, t, errors);
  if (!ordered(values)) return fail('INVALID_QUANTILES');
  const fallbackFields = fields.filter((k) => above.prices[k] === null);
  const inputs = input.map((i) => {
    const used =
      i.family === 'Up/Down'
        ? useDirection
        : i.family === 'Hit price'
          ? hits.some((h) => h.quote.yesTokenId === i.tokenId)
          : i.used;
    return { ...i, used, reasons: !used && !i.reasons.length ? ['NOT_ELIGIBLE'] : i.reasons };
  });
  const calibrationStatus = !calibration?.tested ? 'untested' : errors.length >= 36 ? 'matched' : 'uncalibrated';
  return {
    ...values,
    volatility,
    methodVersion: method,
    status: fallbackFields.length ? 'fallback' : 'estimated',
    leadHours: (end - now) / hour,
    calibrationCount: errors.length,
    calibrationStatus,
    calibrationThroughUtc: calibration?.through ?? null,
    inputs,
    fallbackFields,
    reasons: calibrationStatus === 'untested' ? ['UNTESTED_LEAD'] : [],
  };
}
