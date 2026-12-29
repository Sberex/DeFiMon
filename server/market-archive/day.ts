export { blockAt } from '../savings-rates.js';
export const dayOf = (time = Date.now()) => new Date(time).toISOString().slice(0, 10);
export function planned(day: string) {
  const t = Date.parse(day + 'T12:00:00Z');
  if (!Number.isFinite(t) || dayOf(t) !== day) throw Error('Invalid archive date');
  return t / 1000;
}
export const shift = (day: string, n: number) => dayOf((planned(day) + 86400 * n) * 1000);
export const due = (date: Date) => [12, 14, 18, 22].includes(date.getUTCHours()) && date.getUTCMinutes() < 10;
