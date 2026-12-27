import settings from '../../docs/options/strategy-v1.json' with { type: 'json' };
const { bootstrapSamples, bootstrapWeeks } = settings.evaluation;
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
export function scores(events, start, last) {
  const sample = events.filter((e) => e.pairs.length && e.end >= start && e.end < last);
  const keys = ['market', 'blend', 'flat', 'smile', 'realized', 'derive', 'okx'];
  const loss = {},
    counts = {},
    calibration = {},
    multiclass = {};
  for (const k of keys) {
    const common = sample.filter((e) => e.pairs.every((b) => Number.isFinite(b[k])));
    if (!common.length) continue;
    counts[k] = common.length;
    loss[k] = avg(common.map((e) => avg(e.pairs.map((b) => (b[k] - b.outcome) ** 2))));
    const full = common.filter(
      (e) => e.full && Math.abs(e.pairs.reduce((sum, b) => sum + b.market, 0) - 1) <= 0.1,
    );
    if (full.length)
      multiclass[k] = avg(
        full.map((e) => {
          const scale = k === 'market' ? e.pairs.reduce((sum, b) => sum + b.market, 0) : 1;
          return e.pairs.reduce((sum, b) => sum + (b[k] / scale - b.outcome) ** 2, 0);
        }),
      );
    const buckets = Array.from({ length: 10 }, () => ({ count: 0, wins: 0 }));
    for (const e of common)
      for (const b of e.pairs) {
        const bucket = buckets[Math.min(9, Math.floor(b[k] * 10))];
        bucket.count++;
        bucket.wins += b.outcome;
      }
    calibration[k] = buckets;
  }
  const week = 604800000,
    base = start - ((new Date(start).getUTCDay() + 6) % 7) * 86400000;
  const groups = Array.from({ length: Math.max(0, Math.ceil((last - base) / week)) }, () => ({ n: 0, total: 0 }));
  for (const e of sample) {
    const g = groups[Math.floor((e.end - base) / week)];
    g.n++;
    g.total += avg(e.pairs.map((b) => (b.market - b.outcome) ** 2 - (b.blend - b.outcome) ** 2));
  }
  let improvement95 = null;
  if (groups.length >= 12 && sample.length) {
    let seed = settings.evaluation.seed;
    const draws = [];
    for (let i = 0; i < bootstrapSamples; i++) {
      let n = 0,
        total = 0;
      for (let j = 0; j < groups.length; j += bootstrapWeeks) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        const at = Math.floor((seed / 4294967296) * groups.length);
        for (let k = 0; k < bootstrapWeeks && j + k < groups.length; k++) {
          const g = groups[(at + k) % groups.length];
          n += g.n;
          total += g.total;
        }
      }
      if (n) draws.push(total / n);
    }
    draws.sort((a, b) => a - b);
    if (draws.length === bootstrapSamples) improvement95 = [draws[249], draws[9749]];
  }
  return { events: sample.length, counts, loss, multiclass, calibration, improvement95 };
}
