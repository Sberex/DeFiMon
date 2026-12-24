import parameters from '../../config/config.json' with { type: 'json' };
import type { Address } from 'viem';
/** How the plugins' tools answer: always within about a minute, with a bounded amount of work, and never with an internal error. */

export const error = (text: string) => ({ isError: true, content: [{ type: 'text' as const, text }] });
export const reply = (structuredContent: Record<string, unknown>) => ({ structuredContent, content: [{ type: 'text' as const, text: JSON.stringify(structuredContent) }] });
export type Answer = ReturnType<typeof error> | ReturnType<typeof reply>;

/** An error whose text is written for the person who asks. Every other error stays private. */
export class Told extends Error {}

/** Only so many at a time. Shared across connections, including callers who left before the work finished. */
export function room(most: number) {
  let active = 0;
  return async <T>(work: () => Promise<T>): Promise<T> => {
    if (active >= most) throw new Told('DeFiMon is busy with other questions. Ask again in a minute.');
    active++;
    try { return await work(); } finally { active--; }
  };
}
type Work = () => Promise<Record<string, unknown>>;
export const answered = async (work: Work): Promise<Answer> => {
  try { return reply(await work()); }
  catch (e) { return error(e instanceof Told ? e.message : 'DeFiMon could not verify this data. Retry later.'); }
};

/** An answer must come within about a minute. Work that needs longer goes on, and its answer is kept for the next question. */
export const REPLY_MS = parameters.plugins.replySeconds * 1000;
const KEEP_LATE_MS = parameters.plugins.keepLateMinutes * 60_000;
/** The same question is worked on once for everyone who asks it. An answer that came too late for its asker is kept. */
export function askOnce(run: (work: Work) => Promise<Answer>, late: string) {
  const open = new Map<string, { until: number; late: boolean; value: Promise<Answer> }>();
  return async (key: string, work: Work): Promise<Answer> => {
    for (const [k, r] of open) if (r.until < Date.now()) open.delete(k);
    let entry = open.get(key);
    if (!entry) {
      const created = entry = { until: Infinity, late: false, value: run(work) };
      open.set(key, created);
      void created.value.then(answer => { if (created.late && !('isError' in answer)) created.until = Date.now() + KEEP_LATE_MS; else open.delete(key); });
    }
    const current = entry;
    let timer: NodeJS.Timeout;
    const tooLate = new Promise<Answer>(resolve => { timer = setTimeout(() => { current.late = true; resolve(error(late)); }, REPLY_MS); });
    return Promise.race([current.value, tooLate]).finally(() => clearTimeout(timer));
  };
}

/** Each kind of question has its own room, so slow wallets never block a safety grade or a saved position. All wallet readings share one. */
export const limits = () => {
  const wallets = room(parameters.plugins.walletsAtOnce), inRoom = (most: number) => { const enter = room(most); return (work: Work) => answered(() => enter(work)); };
  return {
    wallets,
    portfolios: askOnce(work => answered(() => wallets(work)), 'This wallet is very large and DeFiMon is still reading it. Nothing is known about it yet. Ask again in a minute.'),
    steps: askOnce(inRoom(parameters.plugins.stepsAtOnce), 'This wallet is very large and DeFiMon is still reading its loans. Nothing is known about them yet. Ask again in a minute.'),
    searches: askOnce(inRoom(parameters.plugins.searchesAtOnce), 'DeFiMon is still comparing the markets. Ask the same question again in a minute, and the answer will be ready.'),
    rewards: inRoom(parameters.plugins.rewardsAtOnce), saved: inRoom(parameters.plugins.savedAtOnce),
  };
};
export type Limits = ReturnType<typeof limits>;

const KEEP_READING_MS = parameters.plugins.keepReadingMinutes * 60_000, KEEP_GAPS_MS = parameters.plugins.keepPartialSeconds * 1000, MOST_READINGS = 20;
/** What was read of a wallet is kept for five minutes, so a question about one of its loans doesn't read the whole wallet again. A reading that partly failed is soon tried again. */
export function recentReadings<T extends { failed: boolean }>(now = Date.now) {
  const kept = new Map<Address, { until: number; value: Promise<T> }>();
  const keep = (owner: Address, value: Promise<T>) => {
    for (const [k, r] of kept) if (r.until < now()) kept.delete(k);
    kept.delete(owner);
    if (kept.size >= MOST_READINGS) kept.delete(kept.keys().next().value!);
    const entry = { until: Infinity, value }; kept.set(owner, entry);
    value.then(found => { entry.until = now() + (found.failed ? KEEP_GAPS_MS : KEEP_READING_MS); }, () => { if (kept.get(owner) === entry) kept.delete(owner); });
    return value;
  };
  return { keep, get: (owner: Address, read: () => Promise<T>): Promise<T> => { const entry = kept.get(owner); return entry && entry.until >= now() ? entry.value : keep(owner, read()); } };
}
