import parameters from '../../config/config.json' with { type: 'json' };
import type { MarketFacts } from '../../src/bad-day.js';
/** Public read-only services of exchanges. They get a wallet address and nothing else, and only while their switch is on. */
export const EXCHANGES = parameters.exchanges;
/** The exchange answered, but not with data. `body` tells "no such account" from a fault. */
export class Refused extends Error { constructor(readonly status: number, readonly body: string) { super(`The exchange answered ${status}`); } }
export type Ask = <T>(url: string, body?: unknown) => Promise<T>;
const pause = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms)), LARGEST = 20_000_000;
/** "Too many requests" and faults of the service are tried again after each of these waits. */
export function createAsk(fetcher: typeof fetch = (...args) => fetch(...args), waits: readonly number[] = [1_000, 3_000], timeoutMs = EXCHANGES.timeoutSeconds * 1000): Ask {
  return async <T>(url: string, body?: unknown) => {
    for (let attempt = 0; ; attempt++) {
      try {
        const response = await fetcher(url, { ...(body === undefined ? {} : { method: 'POST', body: JSON.stringify(body) }), headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) }, signal: AbortSignal.timeout(timeoutMs) });
        const text = await response.text(); if (text.length > LARGEST) throw new Refused(413, 'Answer too large');
        if (!response.ok) throw new Refused(response.status, text.slice(0, 500));
        return JSON.parse(text) as T;
      } catch (error) {
        const again = !(error instanceof Refused) || error.status === 429 || error.status >= 500, wait = waits[attempt];
        if (!again || wait === undefined) throw error;
        await pause(wait);
      }
    }
  };
}
/** Keeps an answer that is the same for every wallet. After a failed read the last good one still counts for `staleMs`. */
export function remember<T>(ms: number, read: () => Promise<T>, staleMs = 0, now: () => number = Date.now): () => Promise<T> {
  let saved: { at: number; value: T } | null = null, busy: Promise<T> | null = null;
  return () => {
    if (saved && now() - saved.at < ms) return Promise.resolve(saved.value);
    return busy ??= read().then(value => { saved = { at: now(), value }; return value; }, error => { if (saved && now() - saved.at < ms + staleMs) return saved.value; throw error; }).finally(() => { busy = null; });
  };
}
/** An amount in words the exchanges use: a text or a number. Anything else is not a number, never zero. */
export const num = (value: unknown): number => typeof value === 'number' ? value : typeof value === 'string' && value.trim() !== '' ? Number(value) : NaN;
/** For amounts that an exchange leaves out when there are none. */
export const amount = (value: unknown): number => value === undefined || value === null || value === '' ? 0 : num(value);
export const known = (value: number): number | null => Number.isFinite(value) ? value : null;
/** What a market trades in a day, in dollars, and its price against the price outside. Both prices come from one answer, so they are of the same moment. */
export const factsOf = (day: number, mark: number, outside: number): MarketFacts => ({ day: known(day), apart: mark > 0 && outside > 0 ? mark / outside - 1 : null });
/** Something that has to be a number for the total to be right. */
export function need(value: unknown, what: string): number { const n = num(value); if (!Number.isFinite(n)) throw new Error(`The exchange gave no number for ${what}`); return n; }
export const differs = (ours: number, theirs: number) => Math.abs(ours - theirs) > EXCHANGES.differenceUsd && Math.abs(ours - theirs) > Math.abs(theirs) * EXCHANGES.differencePercent / 100;
export const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;
/** Names from an exchange are other people's words: short, on one line. */
export const label = (value: unknown) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 64);
