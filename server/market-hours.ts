import type { PriceFeed } from './price-oracle-config.js';

/**
 * Chainlink's US equity "24/5" feeds stop while the stock market is closed: from Friday 8 pm to Sunday 8 pm New York time,
 * and from 8 pm to 8 pm around an exchange holiday. A trading day therefore starts at 8 pm New York time the evening before.
 * Checked against the rounds of the SPY and AAPL feeds on Robinhood Chain around Labor Day and Thanksgiving 2026.
 */
const HOUR = 3600;
const newYork = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' });
const day = (year: number, month: number, date: number) => new Date(Date.UTC(year, month - 1, date));
const iso = (d: Date) => d.toISOString().slice(0, 10);
const nthWeekday = (year: number, month: number, weekday: number, nth: number) => day(year, month, 1 + (weekday - day(year, month, 1).getUTCDay() + 7) % 7 + (nth - 1) * 7);
function easter(year: number) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100, d = Math.floor(b / 4), e = b % 4, g = Math.floor((8 * b + 13) / 25);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return day(year, Math.floor(n / 31), n % 31 + 1);
}
/** Regular full-day holidays of the New York Stock Exchange (NYSE rule 7.2). Unscheduled closures are not known here. */
export function exchangeHolidays(year: number): Set<string> {
  const lastMondayOfMay = day(year, 5, 31 - (day(year, 5, 31).getUTCDay() + 6) % 7);
  const goodFriday = new Date(easter(year).getTime() - 2 * 86400000);
  const days = [nthWeekday(year, 1, 1, 3), nthWeekday(year, 2, 1, 3), goodFriday, lastMondayOfMay, nthWeekday(year, 9, 1, 1), nthWeekday(year, 11, 4, 4)];
  for (const d of [day(year, 6, 19), day(year, 7, 4), day(year, 12, 25)]) days.push(new Date(d.getTime() + (d.getUTCDay() === 6 ? -86400000 : d.getUTCDay() === 0 ? 86400000 : 0)));
  // A New Year's Day on a Saturday is not moved to the Friday before.
  const newYear = day(year, 1, 1);
  if (newYear.getUTCDay() !== 6) days.push(newYear.getUTCDay() === 0 ? day(year, 1, 2) : newYear);
  return new Set(days.map(iso));
}
const closedHours = new Map<number, boolean>();
/** Whether the 24/5 market is closed in the UTC hour that contains this time. */
export function usEquitiesClosed(timestamp: number): boolean {
  const hour = Math.floor(timestamp / HOUR), known = closedHours.get(hour);
  if (known !== undefined) return known;
  const part = Object.fromEntries(newYork.formatToParts(new Date(hour * HOUR * 1000)).map(p => [p.type, p.value]));
  const session = new Date(day(Number(part.year), Number(part.month), Number(part.day)).getTime() + (Number(part.hour) >= 20 ? 86400000 : 0));
  const closed = session.getUTCDay() % 6 === 0 || exchangeHolidays(session.getUTCFullYear()).has(iso(session));
  if (closedHours.size > 20000) closedHours.clear();
  closedHours.set(hour, closed);
  return closed;
}
/** Last second at which a feed answer is still fresh. Hours in which the feed's market is closed do not count. */
export function feedValidUntil(feed: Pick<PriceFeed, 'heartbeatSeconds' | 'marketHours'>, updatedAt: number): number {
  let left = feed.heartbeatSeconds + 300, time = updatedAt;
  if (feed.marketHours !== '24/5') return time + left;
  while (left > 0) {
    const next = (Math.floor(time / HOUR) + 1) * HOUR;
    if (usEquitiesClosed(time)) { time = next; continue; }
    const step = Math.min(left, next - time);
    time += step; left -= step;
  }
  return time;
}
