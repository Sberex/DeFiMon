/** Price against the average of its last 200 days and of its last 200 weeks. */
import config from '../../config/config.json' with { type: 'json' };
import { day, iso, type Asset } from '../../src/prediction-markets/shared.js';
import { limits, type Averages } from '../../src/prediction-markets/signs.js';
import { numeric } from './catalog.js';
import type { Read } from './sources.js';

export type Candle = unknown[];
const week = 7 * day;
const pageSize = 1000;
/** The first moment of the running day or week. Binance starts a week on Monday, and 1 January 1970 was a Thursday. */
const startOf = (now: number, step: number) => {
  const monday = step === week ? 4 * day : 0;
  return Math.floor((now - monday) / step) * step + monday;
};
/** Finished days or weeks, oldest first and without a gap up to now. */
export function closedCandles(raw: Candle[], now: number, step: number) {
  const running = startOf(now, step);
  const closed = raw.map((r) => ({ at: numeric(r[0])!, close: numeric(r[4])! })).filter((c) => c.at < running);
  if (
    closed.some((c, i) => !(c.close > 0) || (i > 0 && c.at !== closed[i - 1].at + step)) ||
    closed.at(-1)?.at !== running - step
  )
    throw Error('Incomplete prices');
  return closed;
}
export function averagesOf(daily: Candle[], weekly: Candle[], now: number): Averages {
  const days = closedCandles(daily, now, day),
    weeks = closedCandles(weekly, now, week);
  const mean = (list: { close: number }[], span: number, end: number) => {
    if (end < span) throw Error('Incomplete prices');
    return Math.round(list.slice(end - span, end).reduce((sum, c) => sum + c.close, 0) / span);
  };
  const dayMean = (end: number) => mean(days, limits.trendAverageDays, end),
    weekMean = (end: number) => mean(weeks, config.longAverages.weeks, end);
  // The chart starts at the first week for which both averages exist.
  const shown = weeks
    .map((w, i) => ({ close: w.close, end: i + 1, days: (w.at + week - days[0].at) / day }))
    .filter((w) => w.end >= config.longAverages.weeks && w.days >= limits.trendAverageDays);
  if (shown.length < 2) throw Error('Incomplete prices');
  return {
    price: numeric(daily.at(-1)![4])!,
    day: dayMean(days.length),
    week: weekMean(weeks.length),
    weeks: {
      through: iso(weeks.at(-1)!.at + 6 * day).slice(0, 10),
      price: shown.map((w) => Math.round(w.close)),
      day: shown.map((w) => dayMean(w.days)),
      week: shown.map((w) => weekMean(w.end)),
    },
  };
}
export async function readAverages(asset: Asset, now: number, read: Read, signal: AbortSignal) {
  const url = `https://data-api.binance.vision/api/v3/klines?symbol=${asset}USDT&interval=`;
  const shown = Math.round((config.longAverages.chartYears * 365.25) / 7);
  // Up to the last day of the first week that is shown, the daily average needs all its days.
  const from = startOf(now, week) - (shown - 1) * week - limits.trendAverageDays * day;
  const pages = Math.ceil((startOf(now, day) - from + day) / (pageSize * day));
  const [weekly, ...daily] = (await Promise.all([
    read(`${url}1w&limit=${Math.min(pageSize, config.longAverages.weeks + shown)}`, signal),
    ...Array.from({ length: pages }, (_, i) =>
      read(`${url}1d&startTime=${from + i * pageSize * day}&limit=${pageSize}`, signal),
    ),
  ])) as Candle[][];
  return averagesOf(daily.flat(), weekly, now);
}
