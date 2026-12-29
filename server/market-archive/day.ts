export { blockAt } from '../savings-rates.js';
export const dayOf = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);
export function planned(day: string) {
  const t = Date.parse(day + 'T12:00:00Z');
  if (!Number.isFinite(t) || dayOf(t) !== day) throw Error('Invalid archive date');
  return t / 1000;
}
export const shift = (day: string, n: number) => dayOf((planned(day) + 86400 * n) * 1000);
/** Hours (UTC) in which the day is read. Each later one is for what is still missing. */
const windows = [12, 14, 18, 22];
export const due = (date: Date) => windows.includes(date.getUTCHours()) && date.getUTCMinutes() < 10;
export const lastWindow = (time: number) => new Date(time).getUTCHours() >= windows.at(-1)!;
