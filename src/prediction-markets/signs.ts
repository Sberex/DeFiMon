/** The long-term stop signs and good signs: what the API answers, and when a sign is on. */
import config from '../../config/config.json' with { type: 'json' };

export const limits = config.outlookSigns;
/** One coin against the average closing price of its last 200 days and of its last 200 weeks. */
export type Averages = {
  price: number;
  day: number;
  week: number;
  /** One value for every finished week, oldest first. `through` is the last day of the newest one. */
  weeks: { through: string; price: number[]; day: number[]; week: number[] };
};
export type Sale = { date: string; change: number; sold: boolean };
export type Facts = {
  /** Chance in percent that the protection is broken, or an upgrade is active, by the end of the year of the bet. */
  broken: { btc: number; eth: number } | null;
  brokenBet: { now: number; low: number; high: number; wholeWeek: boolean } | null;
  /** The newest report of each company, and its newest sale in the days that count. */
  sales: { strategy: Sale | null; bitmine: Sale | null; recent: ('strategy' | 'bitmine')[] } | null;
  /** Net money into the US Bitcoin funds, in dollars. A minus is money that left. */
  funds: { recent: number; months: { month: string; usd: number }[]; through: string } | null;
  ethInBtc: number | null;
  trend: { price: number; average: number; days: number } | null;
  swing: number | null;
  upgrade: { btc: number; eth: number } | null;
  /** No signs, only shown. An API that is older than the page does not send them. */
  btcAverages?: Averages | null;
  ethAverages?: Averages | null;
};
export const stopSigns = ['broken', 'brokenBet', 'sales', 'outflow', 'ethInBtc'] as const;
export const goodSigns = ['trend', 'inflow', 'swing', 'upgrade'] as const;
export type SignId = (typeof stopSigns)[number] | (typeof goodSigns)[number];
/** `asOfUtc` is when the oldest value was read. Fund flows and company reports have their own dates. */
export type SignsAnswer = { schemaVersion: '1'; asOfUtc: string; facts: Facts };

/** Whether each sign is on. Null means that its source could not be read, which is never the same as off. */
export function judge(f: Facts): Record<SignId, boolean | null> {
  const happened = (b: { btc: number; eth: number } | null) =>
    b && (b.btc >= limits.happenedPercent || b.eth >= limits.happenedPercent);
  return {
    broken: happened(f.broken),
    // High all the time, but the start of the week is missing: nobody can say that it held for all of it.
    brokenBet: f.brokenBet && (f.brokenBet.low <= limits.brokenBetPercent ? false : f.brokenBet.wholeWeek || null),
    // One company without news says nothing about the other one.
    sales: f.sales && (f.sales.recent.length > 0 || (f.sales.strategy && f.sales.bitmine ? false : null)),
    outflow: f.funds && f.funds.recent < -limits.outflowUsd,
    ethInBtc: f.ethInBtc === null ? null : f.ethInBtc < limits.ethInBtc,
    trend: f.trend && f.trend.days >= limits.trendDays,
    inflow: f.funds && f.funds.months.length >= limits.inflowMonths && f.funds.months.every((m) => m.usd > 0),
    swing: f.swing === null ? null : f.swing < limits.swingPercent,
    upgrade: happened(f.upgrade),
  };
}

/**
 * Where a price stands against an average. `share` is the percent of past weeks on the same side of the average,
 * `further` the percent of them that was even further away.
 */
export function place(price: number, average: number, prices: number[], averages: number[]) {
  const gap = price / average - 1,
    side = gap < 0 ? -1 : 1;
  const past = prices.map((p, i) => side * (p / averages[i] - 1));
  const percent = (test: (g: number) => boolean) => (100 * past.filter(test).length) / past.length;
  return { gap, share: percent((g) => g > 0), further: percent((g) => g > side * gap) };
}
const isAverages = (a: Averages | null | undefined) => {
  if (!a) return true;
  const good = (v: unknown) => typeof v === 'number' && Number.isFinite(v) && v > 0;
  const lists = [a.weeks?.price, a.weeks?.day, a.weeks?.week];
  return (
    [a.price, a.day, a.week].every(good) &&
    Number.isFinite(Date.parse(a.weeks?.through)) &&
    lists.every((l) => Array.isArray(l) && l.length > 1 && l.length === lists[0].length && l.every(good))
  );
};

export function isSigns(a: SignsAnswer) {
  const n = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
  const f = a?.facts;
  if (a?.schemaVersion !== '1' || !Number.isFinite(Date.parse(a.asOfUtc)) || !f) return false;
  const pair = (b: Facts['broken']) => b === null || (n(b?.btc) && n(b?.eth));
  return (
    pair(f.broken) &&
    pair(f.upgrade) &&
    (f.brokenBet === null || (n(f.brokenBet?.now) && n(f.brokenBet.low) && n(f.brokenBet.high))) &&
    (f.sales === null ||
      (Array.isArray(f.sales?.recent) && [f.sales.strategy, f.sales.bitmine].every((s) => s === null || n(s?.change)))) &&
    (f.funds === null ||
      (n(f.funds?.recent) && Array.isArray(f.funds.months) && f.funds.months.every((m) => n(m?.usd)))) &&
    (f.ethInBtc === null || n(f.ethInBtc)) &&
    (f.trend === null || (n(f.trend?.price) && n(f.trend.average) && n(f.trend.days))) &&
    (f.swing === null || n(f.swing)) &&
    isAverages(f.btcAverages) &&
    isAverages(f.ethAverages)
  );
}
