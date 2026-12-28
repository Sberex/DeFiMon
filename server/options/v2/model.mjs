// The improved method: chances from option prices alone, with time counted by market activity.
// Method, test on history and limits: docs/options/improved-method.md.
import { distribution, phi, smile } from '../model.mjs';
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
const hour = 3600000;
const { activity, minExpiryMinutes, minForwardVarianceShare } = cfg.model;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const density = (z) => Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI);
const newYork = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York',
  weekday: 'short',
  hour: '2-digit',
  hourCycle: 'h23',
});
const firstHour = { Sat: 24, Sun: 48 };
/** Place in the 72 hourly weights: 0-23 on weekdays, 24-47 on Saturday, 48-71 on Sunday, New York time. */
export function activityIndex(t) {
  const parts = Object.fromEntries(newYork.formatToParts(t).map((p) => [p.type, p.value]));
  return (firstHour[parts.weekday] ?? 0) + Number(parts.hour);
}
/** Hours between two moments, each weighted by how much the coin usually moves in it (1 = average hour). */
export function activeHours(asset, from, to) {
  let sum = 0;
  for (let t = Math.floor(from / hour) * hour; t < to; t += hour)
    sum += activity[asset][activityIndex(t)] * ((Math.min(to, t + hour) - Math.max(from, t)) / hour);
  return sum;
}
/** Every expiry with enough verified strikes, nearest first. */
export function fitExpiries(rows, spot, now) {
  const fits = [];
  for (const expiry of [...new Set(rows.map((q) => q.expiry))].sort((a, b) => a - b)) {
    if (expiry <= now + minExpiryMinutes * 60000) continue;
    try {
      const { T, level, curve, basis } = smile(
        rows.filter((q) => q.expiry === expiry),
        spot,
        now,
      );
      fits.push({ expiry, T, level, curve, basis });
    } catch {
      /* The next expiry can still be used. */
    }
  }
  return fits;
}
/**
 * Chance that the coin closes above a price at `end`, from the fitted expiries around it.
 * Without a usable earlier expiry the later one is scaled down to `end`.
 */
export function survival(fits, { asset, spot, now, end }) {
  const near = fits.findLast((f) => f.expiry <= end),
    far = fits.find((f) => f.expiry >= end);
  if (!far || !(spot > 0) || end <= now) throw Error('Insufficient verified curve coverage');
  const atMoney = (f) => f.T * f.level ** 2 * Math.exp(2 * f.curve[0]);
  const start = near ? activeHours(asset, now, near.expiry) : 0,
    stop = activeHours(asset, now, far.expiry),
    here = activeHours(asset, now, end);
  const share = clamp((here - start) / Math.max(stop - start, 1e-9), 0, 1);
  const w1 = near ? atMoney(near) : 0,
    w2 = atMoney(far);
  // Total variance can't fall with time: keep a small part of the later expiry for the hours between.
  const w0 = w1 + share * Math.max(w2 - w1, minForwardVarianceShare * w2 * (1 - start / stop));
  const mix = (get) => (near ? (1 - share) * get(near) + share * get(far) : get(far));
  const basis = mix((f) => f.basis) * (near ? 1 : (end - now) / (far.expiry - now)),
    slope = mix((f) => f.curve[1]),
    bend = mix((f) => f.curve[2]),
    scale = Math.sqrt(w0);
  return (price, move = 0) => {
    if (price === null) return 0;
    if (price === 0) return 1;
    const x = Math.log(price / spot) - move - basis,
      t = Math.tanh(x / (2.5 * scale)),
      u = 2.5 * t,
      g = slope * u + bend * u * u;
    const w = w0 * Math.exp(2 * clamp(g, -0.4, 0.4)),
      dw = Math.abs(g) < 0.4 ? (2 * w * (slope + 2 * bend * u) * (1 - t * t)) / scale : 0;
    const s = Math.sqrt(w),
      d = -x / s - s / 2;
    return clamp(phi(d) - (density(d) * dw) / (2 * s), 0, 1);
  };
}
/** Chance of each contract, and how far it moves when the coin rises by 1 (100%) in logarithms. */
export function chances(fits, context, bins) {
  const above = survival(fits, context);
  return bins.map(({ low, high }) => {
    const p = (move) => Math.max(0, above(low, move) - above(high, move));
    return { p: p(0), sensitivity: (p(0.001) - p(-0.001)) / 0.002 };
  });
}
/** The first method's chances for the same contracts, for comparison only. Null where it has none. */
export function firstMethod(rows, { spot, now, end }, rv, bins) {
  try {
    const cuts = [...new Set(bins.flatMap((b) => [b.low, b.high]).filter((k) => k))].sort((a, b) => a - b);
    const parts = [0, ...cuts].map((low, i) => ({ low, high: cuts[i] ?? null }));
    const mass = distribution(rows, spot, rv, now, end, parts).map((v) => v.p);
    return bins.map(({ low, high }) => {
      const inside = parts.map((b, i) => (b.low >= low && (high === null || b.low < high) ? mass[i] : 0));
      return inside.some((v) => v === null) ? null : inside.reduce((a, b) => a + b, 0);
    });
  } catch {
    return bins.map(() => null);
  }
}
