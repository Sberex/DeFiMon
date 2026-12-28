// Section 6–7. IV is decimal and maturities are milliseconds UTC.
const year = 365 * 86400000;
const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
function check(test) {
  if (!test) throw Error('Insufficient verified curve coverage');
}
/** Cumulative standard normal distribution. */
export function phi(x) {
  const z = Math.abs(x),
    t = 1 / (1 + 0.2316419 * z);
  const tail =
    (Math.exp((-z * z) / 2) / Math.sqrt(2 * Math.PI)) *
    t *
    (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x >= 0 ? 1 - tail : tail;
}
function call(k, v) {
  const s = Math.sqrt(v),
    d = -Math.log(k) / s + s / 2;
  return phi(d) - k * phi(d - s);
}
export function variance(closes) {
  check(closes.length === 43 && closes.every((v) => Number.isFinite(v) && v > 0));
  const r = closes.slice(1).map((v, i) => Math.log(v / closes[i]) ** 2);
  return (365 * (mean(r) + mean(r.slice(-14)))) / 2;
}
/** Fits one expiry. `level` and `curve` describe the fit: iv = level * exp(curve[0] + curve[1] z + curve[2] z²). */
export function smile(rows, spot, now) {
  const T = (rows[0].expiry - now) / year,
    points = new Map();
  for (const q of rows) {
    const { forward: f, index, strike: k, ask, bid, ai, bi, put, tick } = q;
    if (!(
      q.time <= now + 500 &&
      q.time >= now - 15000 &&
      Math.abs(index / spot - 1) <= 0.01 &&
      f > 0 &&
      k > 0 &&
      put === k < f &&
      ask > bid &&
      bid > 0 &&
      q.bidSize > 0 &&
      q.askSize > 0 &&
      ai >= bi &&
      bi >= 0.05 &&
      ai <= 2.5 &&
      ai - bi <= 0.15
    ))
      continue;
    const iv = (ai + bi) / 2,
      x = Math.log(k / f),
      price = (call(k / f, T * iv ** 2) + (put ? k / f - 1 : 0)) * q.multiplier;
    if (!(price >= bid - tick && price <= ask + tick)) continue;
    const old = points.get(k);
    if (!old || old.spread > ai - bi || (old.spread === ai - bi && q.id < old.id))
      points.set(k, { iv, x, spread: ai - bi, id: q.id, basis: Math.log(f / index) });
  }
  const data = [...points.values()].sort((a, b) => Math.abs(a.x) - Math.abs(b.x));
  check(data.length >= 5);
  const r = data
      .slice(0, 5)
      .map((v) => v.iv)
      .sort((a, b) => a - b)[2],
    scale = r * Math.sqrt(T);
  const kept = data.filter((v) => Math.abs(v.x / scale) <= 2.75);
  const xs = kept.map((v) => v.x);
  check(xs.length >= 5 && xs.filter((x) => x > 0).length >= 2 && xs.filter((x) => x < 0).length >= 2);
  const a = [
    [0.25, 0, 0, 0],
    [0, 2, 0, 0],
    [0, 0, 7, 0],
  ];
  for (const p of kept) {
    const z = p.x / scale,
      w = Math.exp(-0.5 * (z / 1.5) ** 2),
      v = [1, z, z * z, Math.log(p.iv / r)];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) a[i][j] += w * v[i] * v[j];
  }
  for (let i = 0; i < 3; i++) {
    const pivot = a[i][i];
    a[i] = a[i].map((v) => v / pivot);
    for (let j = 0; j < 3; j++)
      if (i !== j) {
        const m = a[j][i];
        a[j] = a[j].map((v, k) => v - m * a[i][k]);
      }
  }
  const [b, c, d] = a.map((row) => row[3]);
  return {
    T,
    level: r,
    curve: [b, c, d],
    basis: mean(kept.map((v) => v.basis)),
    inside: (x) => x >= Math.min(...xs) && x <= Math.max(...xs),
    w: (x) => {
      const u = 2.5 * Math.tanh(x / (2.5 * scale));
      return T * (r * Math.exp(b + clamp(c * u + d * u * u, -0.4, 0.4))) ** 2;
    },
  };
}
export function distribution(rows, spot, rv, now, end, bins) {
  const dates = [...new Set(rows.map((q) => q.expiry))].filter((d) => d > now).sort((a, b) => a - b);
  const lo = dates.filter((d) => d <= end).at(-1),
    hi = dates.find((d) => d >= end);
  check(lo && hi && spot > 0 && rv >= 0);
  const left = smile(
      rows.filter((q) => q.expiry === lo),
      spot,
      now,
    ),
    right =
      hi === lo
        ? left
        : smile(
            rows.filter((q) => q.expiry === hi),
            spot,
            now,
          );
  const t = (end - now) / year,
    l = lo === hi ? 0 : (end - lo) / (hi - lo),
    mix = (a, b) => a + (b - a) * l;
  check(left.w(0) <= right.w(0));
  const f = spot * Math.exp(mix(left.basis, right.basis)),
    W = (x) => mix(left.w(x), right.w(x));
  function curve(w) {
    const step = (7 * Math.sqrt(w(0))) / 350;
    check(step > 0);
    const k = Array.from({ length: 701 }, (_, i) => Math.exp((i - 350) * step)),
      calls = k.map((v) => call(v, w(Math.log(v))));
    const raw = k.map((_, i) => {
      const a = Math.max(0, i - 1),
        b = Math.min(700, i + 1);
      return (calls[a] - calls[b]) / (k[b] - k[a]);
    });
    const blocks = [];
    for (const v of raw) {
      let sum = v,
        n = 1;
      while (blocks.length && blocks.at(-1).v < sum / n) {
        const last = blocks.pop();
        sum += last.sum;
        n += last.n;
      }
      blocks.push({ sum, n, v: sum / n });
    }
    const fixed = blocks.flatMap((b) => Array(b.n).fill(clamp(b.v, 0, 1)));
    check(raw.every((v, i) => Math.abs(v - fixed[i]) <= 0.02));
    function survival(price) {
      if (price === null) return 0;
      if (price === 0) return 1;
      const z = Math.log(price / f) / step + 350;
      if (z < 0 || z > 700) return null;
      const i = Math.min(699, Math.floor(z));
      return fixed[i] + (fixed[i + 1] - fixed[i]) * (z - i);
    }
    // Reject unsupported boundaries locally. Only aggregate tail mass is identifiable
    // beyond the grid. Never redistribute it to nearby contracts or quote a merged bin.
    check(
      bins[0].low === 0 && bins.at(-1).high === null && bins.every((b, i) => !i || bins[i - 1].high === b.low),
    );
    const edges = [1, ...bins.map((b) => survival(b.high))];
    const known = edges.filter((x) => x !== null);
    const masses = known.slice(1).map((v, i) => known[i] - v);
    check(masses.every((p) => p >= 0 && p <= 1) && Math.abs(masses.reduce((a, b) => a + b, 0) - 1) < 1e-6);
    const ps = bins.map((_, i) => (edges[i] === null || edges[i + 1] === null ? null : edges[i] - edges[i + 1]));
    check(ps.some((p) => p !== null));
    return ps;
  }
  const blend = curve((x) => 0.7 * W(x) + 0.3 * rv * t);
  const models = { blend };
  for (const [name, w] of Object.entries({ flat: () => W(0), smile: W, realized: () => rv * t })) {
    try {
      models[name] = curve(w);
    } catch {
      /* shadow coverage gap */
    }
  }
  return bins.map(({ low, high }, i) => ({
    p: blend[i],
    covered:
      blend[i] !== null && [low, high].every((k) => !k || [left, right].every((s) => s.inside(Math.log(k / f)))),
    models: Object.fromEntries(Object.entries(models).map(([name, p]) => [name, p[i]])),
  }));
}
