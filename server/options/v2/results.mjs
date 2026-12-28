// What the paper test has shown so far: money, accuracy of the chances, and how much of the advantage is real.
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
import { day } from '../engine.mjs';
import { account, inWindow } from './engine.mjs';
const { evaluation, order } = cfg;
const dayMs = 86400000,
  week = 7 * dayMs;
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;
const total = (rows, get) => rows.reduce((x, r) => x + get(r), 0);
/** Weeks start on Monday, UTC. */
const weekOf = (t) => Math.floor((t - 4 * dayMs) / week);
/** 95% range of a ratio of sums, drawing blocks of neighbouring weeks: bets of the same weeks win and lose together. */
export function blockRange(weeks) {
  if (weeks.length < evaluation.minWeeks) return null;
  let seed = evaluation.seed;
  const draws = [];
  for (let i = 0; i < evaluation.bootstrapSamples; i++) {
    let top = 0,
      bottom = 0;
    for (let j = 0; j < weeks.length; j += evaluation.bootstrapWeeks) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const at = Math.floor((seed / 4294967296) * weeks.length);
      for (let k = 0; k < evaluation.bootstrapWeeks && j + k < weeks.length; k++) {
        const w = weeks[(at + k) % weeks.length];
        top += w[0];
        bottom += w[1];
      }
    }
    if (bottom) draws.push(top / bottom);
  }
  draws.sort((a, b) => a - b);
  return [draws[Math.floor(draws.length * 0.025)], draws[Math.ceil(draws.length * 0.975) - 1]];
}
function weekly(rows, time, top, bottom) {
  const weeks = new Map();
  for (const r of rows) {
    const w = weeks.get(weekOf(time(r))) ?? [0, 0];
    w[0] += top(r);
    w[1] += bottom(r);
    weeks.set(weekOf(time(r)), w);
  }
  return [...weeks].sort((a, b) => a[0] - b[0]).map(([, w]) => w);
}
/** Money result through the last full UTC day, idle days included. */
export function performance({ journal, marks, firstDay }, now) {
  const last = day(now - dayMs);
  if (firstDay > last) return null;
  const start = Date.parse(firstDay),
    days = (Date.parse(last) - start) / dayMs + 1,
    cash = Number(account.initialCash);
  const filled = journal.filter((r) => r.fillUtc && day(r.fillUtc) <= last);
  const settled = filled.filter((r) => r.settledUtc && day(r.settledUtc) <= last);
  const profit = total(settled, (r) => Number(r.profit)),
    cost = total(settled, (r) => Number(r.cost));
  const daily = Array.from({ length: days }, (_, i) => {
    const date = day(start + i * dayMs);
    return {
      date,
      net: total(
        settled.filter((r) => day(r.settledUtc) === date),
        (r) => Number(r.profit),
      ),
    };
  });
  let sum = 0,
    peak = cash,
    maxDrawdown = 0,
    missingMarks = 0;
  const curve = daily.map(({ date, net }) => {
    sum += net;
    const open = filled.filter((r) => day(r.fillUtc) <= date && !(r.settledUtc && day(r.settledUtc) <= date));
    const known = !open.length || marks[date] !== undefined;
    if (!known) missingMarks++;
    const equity = known ? cash + sum - total(open, (r) => Number(r.cost)) + Number(marks[date] ?? 0) : null;
    if (equity !== null) {
      peak = Math.max(peak, equity);
      maxDrawdown = Math.max(maxDrawdown, (peak - equity) / peak);
    }
    return { date, profit: sum.toFixed(2), equity: equity?.toFixed(2) ?? null };
  });
  const yearly = (net, n) => (net * 365) / (n * cash);
  const byWeek = weekly(
    daily,
    (d) => Date.parse(d.date),
    (d) => d.net,
    () => 1,
  );
  const perShare = (rows) =>
    rows.length ? total(rows, (r) => Number(r.profit)) / (rows.length * account.shares) : null;
  const groups = Object.fromEntries(
    [
      ['above', (r) => r.kind === 'above'],
      ['range', (r) => r.kind === 'range'],
      ['BTC', (r) => r.asset === 'BTC'],
      ['ETH', (r) => r.asset === 'ETH'],
    ].map(([name, test]) => {
      const rows = settled.filter(test);
      return [name, { bets: rows.length, profit: total(rows, (r) => Number(r.profit)), perShare: perShare(rows) }];
    }),
  );
  return {
    firstDay,
    lastDay: last,
    days,
    settled: settled.length,
    settledProfit: profit,
    settledCost: cost,
    tradingRoi: cost ? profit / cost : null,
    portfolioApr: yearly(profit, days),
    apr95: blockRange(byWeek)?.map((v) => (v * 365) / cash) ?? null,
    perShare: perShare(settled),
    perShare95: blockRange(
      weekly(
        settled,
        (r) => r.end,
        (r) => Number(r.profit) / account.shares,
        () => 1,
      ),
    ),
    maxDrawdown: missingMarks === days ? null : maxDrawdown,
    missingMarks,
    groups,
    reviewDay: day(start + evaluation.reviewAfterDays * dayMs),
    curve,
  };
}
const methods = ['market', 'options', 'average', 'first'];
const chance = ([p, first, mid], name) => ({ market: mid, options: p, average: (p + mid) / 2, first })[name];
/** Average squared error of each forecast, on the contracts for which all of them had a value. Lower is better. */
export function accuracy(scores) {
  const events = scores
    .map((s) => ({ ...s, rows: s.rows.filter((r) => r.slice(0, 3).every(Number.isFinite)) }))
    .filter((s) => s.rows.length);
  if (!events.length) return { events: 0, loss: {}, better: {} };
  const loss = {},
    better = {};
  for (const name of methods) {
    loss[name] = avg(events.map((e) => avg(e.rows.map((r) => (chance(r, name) - r[3]) ** 2))));
    if (name === 'market') continue;
    // `coin` is the part of the outcome that only follows the coin's price. Without it the comparison is steadier.
    const gain = (e) =>
      avg(
        e.rows.map((r) => {
          const [, , mid, outcome, coin] = r,
            p = chance(r, name);
          return (mid - outcome) ** 2 - (p - outcome) ** 2 + 2 * (mid - p) * coin;
        }),
      );
    better[name] = blockRange(
      weekly(
        events,
        (e) => e.end,
        gain,
        () => 1,
      ),
    );
  }
  return { events: events.length, loss, better };
}
/**
 * How much of the gap between our chance and the market price shows up in results: 1 = all of it, 0 = none.
 * A regression of (outcome - price - coin move) on the gap, with an error that counts each week once.
 */
export function advantage(scores) {
  const { minPrice, maxPrice, minWeeks } = evaluation;
  const rows = scores
    .filter((s) => inWindow({ kind: s.kind, end: s.end, cutoff: s.end }, s.time))
    .flatMap((s) =>
      s.rows
        .filter(
          ([p, , mid, , , spread]) =>
            p !== null && mid >= minPrice && mid <= maxPrice && spread <= Number(order.maxSpread) + 1e-9,
        )
        .map(([p, , mid, outcome, coin]) => ({
          x: Math.max(-0.15, Math.min(0.15, p - mid)),
          y: outcome - mid - coin,
          week: weekOf(s.end),
        })),
    );
  const weeks = new Set(rows.map((r) => r.week)).size;
  if (weeks < minWeeks) return { contracts: rows.length, weeks, needed: minWeeks, share: null, range: null };
  const mx = avg(rows.map((r) => r.x)),
    my = avg(rows.map((r) => r.y)),
    sxx = total(rows, (r) => (r.x - mx) ** 2);
  const share = total(rows, (r) => (r.x - mx) * (r.y - my)) / sxx;
  const byWeek = new Map();
  for (const r of rows) byWeek.set(r.week, (byWeek.get(r.week) ?? 0) + (r.x - mx) * (r.y - my - share * (r.x - mx)));
  const error = Math.sqrt((weeks / (weeks - 1)) * total([...byWeek.values()], (v) => v * v)) / sxx;
  return { contracts: rows.length, weeks, needed: minWeeks, share, range: [share - 2 * error, share + 2 * error] };
}
