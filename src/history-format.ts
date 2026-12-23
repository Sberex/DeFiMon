import { placeNames, type HistoryPlace } from './networks';
/** How the History page writes money, percentages, dates and networks. */
export const cents = (n: number) => Math.round(n * 100);
const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
export const money = (n: number | null | undefined, signed = false) => {
  if (n === null || n === undefined) return 'Unavailable';
  const text = currency.format(Math.abs(cents(n) / 100));
  return cents(n) < 0 ? `−${text}` : signed && cents(n) > 0 ? `+${text}` : text;
};
export const pctText = (n: number | null | undefined, signed = true) => n === null || n === undefined ? '—' : `${n < 0 ? '−' : signed && cents(n) > 0 ? '+' : ''}${Math.abs(n).toFixed(2)}%`;
export const tone = (n: number | null | undefined) => !n || !cents(n) ? '' : n > 0 ? 'positive' : 'negative';
export const monthName = (m: string, long = false) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: long ? 'long' : 'short', year: 'numeric', timeZone: 'UTC' });
export const dayText = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
export const dateText = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
/** Dates of a period: with the year where the period runs from one year into another, so that no two of them read the same. */
export const dayFormat = (columns: string[]) => columns[0]?.slice(0, 4) === columns.at(-1)?.slice(0, 4) ? dayText : dateText;
export const utcTime = (stamp: string) => !Number.isFinite(Date.parse(stamp)) ? 'Time unavailable' : new Date(stamp).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
/** A figure known only roughly gets the sign for “about”. */
export const roughly = (rough: unknown, text: string) => rough ? `≈ ${text}` : text;
export const chain = (n: HistoryPlace) => placeNames[n] ?? n;
