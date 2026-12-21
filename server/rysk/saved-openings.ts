import type { RyskOpening } from '../../src/wallet-history.js';
// Wallets with history on keep their verified Rysk opening transactions in private wallet history,
// so later checks read one receipt instead of searching event logs. Set once by the API at startup.
export interface SavedOpenings {
  ryskOpenings?(address: string): Promise<RyskOpening[] | null>;
  saveRyskOpenings?(address: string, openings: RyskOpening[]): Promise<void>;
}
let store: SavedOpenings | null = null;
export function useSavedRyskOpenings(value: SavedOpenings | null) {
  store = value;
}
/** Saved openings by position ID; empty when history is off, unavailable or slow (the search still runs). */
export async function savedOpenings(owner: string, waitMs = 3000): Promise<Map<string, RyskOpening>> {
  if (!store?.ryskOpenings) return new Map();
  let timer: NodeJS.Timeout | undefined;
  const list = await Promise.race([
    store.ryskOpenings(owner).catch(() => null),
    new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), waitMs))),
  ]).finally(() => clearTimeout(timer));
  return new Map((list ?? []).map((o) => [o.positionId, o]));
}
export function rememberOpenings(owner: string, openings: RyskOpening[]) {
  if (openings.length && store?.saveRyskOpenings) void store.saveRyskOpenings(owner, openings).catch(() => {});
}
