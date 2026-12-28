/** The public response and the settlement clock. All timestamps are UTC except date, a New York calendar date. */
export const assets = ['BTC', 'ETH'] as const;
export type Asset = (typeof assets)[number];
export const rule = 'binance-1m-close-noon-ny-v1';
export const method = 'blend-1.1';
export const zone = 'America/New_York';
export const hour = 3600000;
export const day = 24 * hour;
export const iso = (t: number) => new Date(t).toISOString();
const ny = new Intl.DateTimeFormat('en-GB', {
  timeZone: zone,
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
export function newYorkTime(date: string, midnight = false) {
  const base = Date.parse(date + 'T00:00:00Z');
  if (!Number.isFinite(base) || iso(base).slice(0, 10) !== date) return NaN;
  return (
    (midnight ? [4, 5] : [16, 17])
      .map((h) => base + h * hour)
      .find((t) => ny.format(t) === (midnight ? '00:00' : '12:00')) ?? NaN
  );
}
export function nextSettlements(now: number) {
  if (!Number.isFinite(now)) throw Error('Invalid clock');
  const result: { date: string; settleUtc: string }[] = [];
  for (let d = Math.floor(now / day) * day; result.length < 7; d += day) {
    const date = iso(d).slice(0, 10),
      noon = newYorkTime(date);
    if (noon > now) result.push({ date, settleUtc: iso(noon) });
  }
  return result;
}
export function candleRule(description: string, asset: Asset) {
  const src = description.toLowerCase();
  const end = /closing at 12:00|ending at 12:00/.test(src);
  const start = /starting at 12:00|opening at 12:00/.test(src);
  if (
    end === start ||
    !src.includes('binance') ||
    !description.includes(asset + '/USDT') ||
    !src.includes('1 minute candle') ||
    !src.includes('close') ||
    !src.includes('noon') ||
    !/\bet\b|eastern time/.test(src)
  )
    return null;
  return end ? 'ending' : 'starting';
}
export const fields = ['median', 'range90', 'range95'] as const;
export type Field = (typeof fields)[number];
export type Pair = [number, number];
export type Prices = { median: number | null; range90: Pair | null; range95: Pair | null };
export const emptyPrices = (): Prices => ({ median: null, range90: null, range95: null });
export function ordered(p: Prices) {
  const m = p.median;
  if (m === null) return p.range90 === null && p.range95 === null;
  if (!Number.isFinite(m) || m <= 0) return false;
  let low = m,
    high = m;
  for (const r of [p.range90, p.range95]) {
    if (r === null) continue;
    if (!Array.isArray(r) || r.length !== 2 || !(r[0] > 0 && r[0] <= low && high <= r[1] && Number.isFinite(r[1])))
      return false;
    [low, high] = r;
  }
  return true;
}
export function safeMarketUrl(value: unknown): value is string {
  return (
    typeof value === 'string' && /^https:\/\/polymarket\.com\/event\/[a-z0-9-]+(?:\/[a-z0-9-]+)?$/.test(value)
  );
}
export interface Quote {
  conditionId: string;
  yesTokenId: string;
  strike: number;
  high?: number | null;
  url: string;
  bid: number | null;
  ask: number | null;
  depthBid: number;
  depthAsk: number;
  bookUtc: string | null;
  rawProbability: number | null;
  fittedProbability: number | null;
  reasons: string[];
}
export type Bracket = { strikes: Pair; ids: string[] };
export type Bounds = Partial<Record<'median' | 'lo90' | 'hi90' | 'lo95' | 'hi95', Bracket>>;
export interface Touch {
  direction: 'up' | 'down';
  level: number;
  startUtc: string;
  endUtc: string;
  rule: string;
  quote: Quote;
  url: string;
  status: 'eligible' | 'crossed' | 'excluded';
  weekly: boolean;
}
export type ModelInput = {
  family: string;
  source: string;
  outcome: string;
  tokenId: string;
  observedUtc: string | null;
  url: string;
  used: boolean;
  reasons: string[];
};
export interface Forecast extends Prices {
  methodVersion: string;
  status: 'unavailable' | 'fallback' | 'estimated';
  calibrationStatus: 'untested' | 'uncalibrated' | 'matched';
  calibrationCount: number;
  calibrationThroughUtc: string | null;
  leadHours: number;
  fallbackFields: Field[];
  reasons: string[];
  inputs: ModelInput[];
  volatility: Pair | null;
}
export interface Reliability {
  methodVersion: string;
  sampleType: 'prospective';
  metric: Field | 'joint';
  firstDate: string;
  lastDate: string;
  eligible: number;
  issued: number;
  settled: number;
  matched: number;
  unresolved: number;
  fallbacks: number;
  meanLoss: number | null;
  meanWidth: number | null;
  hits: number;
  missesBelow: number;
  missesAbove: number;
  benchmark: string;
  gain: number | null;
  deltaCI95: Pair | null;
  leadHours: number;
  weekday: number;
  fallback: boolean;
}
export interface ForecastDate extends Prices {
  date: string;
  settleUtc: string;
  rule: string;
  quality: 'ok' | 'caution' | 'unavailable';
  reasons: string[];
  aboveUrl: string | null;
  binUrl: string | null;
  volume24h: number | null;
  liquidity: number | null;
  quotes: Quote[];
  bins: Quote[];
  brackets: Bounds;
  sensitivity: Pair | null;
  binCheck: { status: 'confirmed' | 'conflict' | 'inconclusive'; cuts: { strike: number; bounds: Pair }[] };
  forecast: Forecast;
  reliability: Reliability[];
  scheduledReliability?: Reliability[];
}
export interface Snapshot {
  schemaVersion: '1.2';
  snapshotId: string;
  methodVersion: string;
  asset: Asset;
  pair: string;
  timezone: typeof zone;
  asOfUtc: string;
  servedUtc: string;
  expiresUtc: string;
  status: 'ok' | 'partial' | 'delayed' | 'unavailable';
  spot: number | null;
  spotAsOfUtc: string | null;
  spotSource: string;
  spotStatus: 'ok' | 'stale' | 'unavailable';
  dates: ForecastDate[];
  touches: Touch[];
  warnings: string[];
  dailyVolatility: number | null;
}
export function unavailable(leadHours: number, reason: string): Forecast {
  return {
    ...emptyPrices(),
    methodVersion: method,
    status: 'unavailable',
    calibrationStatus: 'untested',
    calibrationCount: 0,
    calibrationThroughUtc: null,
    leadHours,
    fallbackFields: [],
    reasons: [reason],
    inputs: [],
    volatility: null,
  };
}
export function emptyDate(slot: { date: string; settleUtc: string }, now: number, reason: string): ForecastDate {
  return {
    ...slot,
    ...emptyPrices(),
    rule,
    quality: 'unavailable',
    reasons: [reason],
    aboveUrl: null,
    binUrl: null,
    binCheck: { status: 'inconclusive', cuts: [] },
    volume24h: null,
    liquidity: null,
    quotes: [],
    bins: [],
    brackets: {},
    sensitivity: null,
    forecast: unavailable((Date.parse(slot.settleUtc) - now) / hour, reason),
    reliability: [],
  };
}
export function missing(asset: Asset, now: number, reason = 'SOURCE_DOWN'): Snapshot {
  return {
    asset,
    pair: asset + 'USDT',
    timezone: zone,
    schemaVersion: '1.2',
    methodVersion: method,
    snapshotId: asset + '-' + now,
    asOfUtc: iso(now),
    servedUtc: iso(now),
    expiresUtc: iso(now + 60000),
    status: 'unavailable',
    spot: null,
    spotAsOfUtc: null,
    spotSource: 'Binance',
    spotStatus: 'unavailable',
    dailyVolatility: null,
    touches: [],
    warnings: [reason],
    dates: nextSettlements(now).map((slot) => emptyDate(slot, now, reason)),
  };
}
