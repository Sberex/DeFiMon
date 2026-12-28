import config from '../../config/config.json' with { type: 'json' };
import {
  assets,
  day,
  historyMethods,
  iso,
  method,
  type Accuracy,
  type Asset,
  type ForecastHistory,
  type HistoryMethod,
  type HistoryRow,
  type Pair,
  type Prices,
} from '../../src/prediction-markets/shared.js';
import type { Observation } from './scoring.js';

/** The names of the saved estimates behind the names on the page. "refreshed" equals "direct" when the forecast is made. */
const saved: Record<HistoryMethod, string> = {
  model: method,
  market: 'direct',
  spot: 'spot',
  bins: 'bins',
  adaptive: 'adaptive',
  widened: 'widened',
};
const dayOf = (t: number) => Math.floor(t / day);
const daysAhead = (r: Observation) => dayOf(r.end) - dayOf(r.at);
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : null);
const short = (v: number) => Number(v.toPrecision(6));
const pair = (p: Pair | null): Pair | null => p && [short(p[0]), short(p[1])];
const inside = (p: Pair, close: number) => close >= p[0] && close <= p[1];

function accuracyOf(rows: Observation[], key: HistoryMethod, days: number): Accuracy | null {
  const settled = rows.filter((r) => daysAhead(r) === days && r.close && r.estimates[saved[key]]?.median);
  if (!settled.length) return null;
  const of = (r: Observation) => r.estimates[saved[key]];
  const missOf = (p: Prices, close: number) => (100 * Math.abs(p.median! - close)) / close;
  const range = (k: 'range90' | 'range95') => settled.filter((r) => of(r)[k]);
  const with90 = range('range90'),
    with95 = range('range95');
  // "No change" means the price at the forecast. It counts only when it is known for every compared date.
  const spots = settled.filter((r) => r.spot).map((r) => (100 * Math.abs(r.spot! - r.close!)) / r.close!);
  return {
    method: key,
    days,
    settled: settled.length,
    miss: mean(settled.map((r) => missOf(of(r), r.close!)))!,
    spotMiss: spots.length === settled.length ? mean(spots) : null,
    in90: with90.filter((r) => inside(of(r).range90!, r.close!)).length,
    of90: with90.length,
    in95: with95.filter((r) => inside(of(r).range95!, r.close!)).length,
    of95: with95.length,
    width90: mean(
      with90.filter((r) => r.spot).map((r) => (100 * (of(r).range90![1] - of(r).range90![0])) / r.spot!),
    ),
  };
}
function rowOf(r: Observation): HistoryRow {
  const prices: HistoryRow['prices'] = {};
  for (const key of historyMethods) {
    const p = r.estimates[saved[key]];
    if (p?.median) prices[key] = { median: short(p.median), range90: pair(p.range90), range95: pair(p.range95) };
  }
  return {
    date: iso(r.end).slice(0, 10),
    madeUtc: iso(r.at),
    settleUtc: iso(r.end),
    days: daysAhead(r),
    spot: r.spot,
    close: r.close ?? null,
    missed: !!r.missing,
    prices,
  };
}
export const emptyHistory = (asset: Asset): ForecastHistory => ({
  schemaVersion: '1',
  asset,
  status: 'empty',
  generatedUtc: null,
  firstDay: null,
  rows: [],
  accuracy: [],
});
/** What the page may show: recent forecasts, and accuracy over everything saved. Raw order books stay on Drive. */
export function buildHistory(
  records: Observation[],
  now: number,
  daysShown = config.predictionHistory.daysShown,
): Record<Asset, ForecastHistory> {
  const of = (asset: Asset): ForecastHistory => {
    const rows = records.filter((r) => r.asset === asset).sort((a, b) => a.end - b.end || a.at - b.at);
    if (!rows.length) return emptyHistory(asset);
    return {
      ...emptyHistory(asset),
      status: 'ok',
      generatedUtc: iso(now),
      firstDay: iso(Math.min(...rows.map((r) => r.at))).slice(0, 10),
      rows: rows.filter((r) => r.end >= now - daysShown * day).map(rowOf),
      accuracy: historyMethods.flatMap((key) =>
        [0, 1, 2, 3, 4, 5, 6].flatMap((days) => accuracyOf(rows, key, days) ?? []),
      ),
    };
  };
  return Object.fromEntries(assets.map((a) => [a, of(a)])) as Record<Asset, ForecastHistory>;
}
