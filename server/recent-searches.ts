import parameters from '../config/config.json' with { type: 'json' };
import { marketSearch } from '../src/app-config.js';
import type { ComparisonTarget, MarketSearch } from '../src/market-comparison.js';
/**
 * Keeps what a market search found for each coin or pair, and gives it to everybody who asks for the same within some minutes: a page
 * that is opened again, another wallet with the same pair, the plugins. A search for a large wallet asks the data providers a few
 * thousand questions, and they count each one.
 */
type Found = Omit<MarketSearch, 'targetIds'>;
interface Kept { /** Still running while this is infinite. */ until: number; readAt: number; failed: boolean; found: Promise<Found> }
/** A search where many lenders could not be read is worth repeating sooner. One that failed among fifty is common and no reason to ask all of them again. */
const FAILED_MS = parameters.marketSearch.failedReuseMinutes * 60_000, FAILED_SHARE = parameters.marketSearch.failedLendersPercent / 100;
/** Rates that are younger than this are not read again, even when new ones are asked for. */
const FRESH_MS = parameters.marketSearch.refreshAfterMinutes * 60_000;
const MOST_KEPT = parameters.marketSearch.mostKept;

/** The same coins in the same roles, whoever asks. Two deposits count as one when they differ by about 0.1%, as with a few minutes of interest. */
function keyOf({ id: _id, deposit, ...target }: ComparisonTarget): string {
  const parts = Object.entries(target).filter(([, value]) => value !== undefined).map(([name, value]) => [name, Array.isArray(value) ? [...new Set(value.map(v => String(v).toLowerCase()))].sort() : typeof value === 'string' ? value.toLowerCase() : value]);
  return JSON.stringify([parts.sort(([a], [b]) => String(a) < String(b) ? -1 : 1), deposit === undefined ? null : Math.round(Math.log(deposit) * 1000)]);
}
function partOf(result: MarketSearch, target: ComparisonTarget): Found {
  const coins = new Set([target.supplied, target.borrowed, ...target.supplyBasket ?? [], ...target.borrowBasket ?? []].map(a => a?.toLowerCase()));
  return {
    checkedAt: result.checkedAt, coverage: result.coverage, alternatives: result.alternatives.filter(a => a.targetId === target.id), leftOut: result.leftOut?.filter(m => m.targetId === target.id),
    // Only the coins of this target: the others belong to somebody else's search.
    tokenDiscovery: result.tokenDiscovery?.filter(r => r.network === target.network && coins.has(r.token.toLowerCase())),
  };
}
const WORSE = { ok: 0, unsupported: 0, partial: 1, error: 2 };
/** Searches of different moments: a lender counts as read only when every one of them could read it. */
function oneCoverage(parts: Found[]): MarketSearch['coverage'] {
  const different = [...new Set(parts.map(p => p.coverage))]; if (different.length === 1) return different[0]!;
  const lenders = new Map<string, MarketSearch['coverage'][number]>();
  for (const row of different.flat()) {
    const key = `${row.protocol}:${row.network}`, known = lenders.get(key); if (!known) { lenders.set(key, row); continue; }
    const message = [...new Set([known.message, row.message].filter(Boolean))].join(' ');
    lenders.set(key, { ...known, status: WORSE[row.status] > WORSE[known.status] ? row.status : known.status, ...(message ? { message } : {}) });
  }
  return [...lenders.values()];
}
function mostlyRead({ coverage }: Found): boolean {
  const asked = coverage.filter(c => c.status !== 'unsupported');
  return asked.filter(c => c.status === 'error').length <= asked.length * FAILED_SHARE;
}
export function createRecentSearches(search: (targets: ComparisonTarget[]) => Promise<MarketSearch>, { now = Date.now, keepMs = marketSearch.reuseMinutes * 60_000 } = {}) {
  const kept = new Map<string, Kept>();
  /** `fresh`: somebody asked for new rates. A search that is running now counts as new. */
  return async (targets: ComparisonTarget[], fresh = false): Promise<MarketSearch> => {
    for (const [key, entry] of kept) if (entry.until <= now()) kept.delete(key);
    const usable = (entry: Kept | undefined) => entry !== undefined && (entry.until === Infinity || !fresh || !entry.failed && now() - entry.readAt < FRESH_MS);
    const asked = targets.map(target => ({ target, key: keyOf(target) }));
    const missing = new Map(asked.filter(({ key }) => !usable(kept.get(key))).map(({ key, target }) => [key, target]));
    // Held here, so that making room below can't take away what this request uses.
    const used = new Map(asked.map(({ key }) => [key, kept.get(key)]));
    if (missing.size) {
      const result = search([...missing.values()]);
      for (const [key, target] of missing) {
        const entry: Kept = { until: Infinity, readAt: 0, failed: false, found: result.then(r => partOf(r, target)) };
        kept.delete(key); kept.set(key, entry); used.set(key, entry);
        entry.found.then(found => {
          entry.readAt = now(); entry.failed = !mostlyRead(found); entry.until = entry.readAt + (entry.failed ? Math.min(FAILED_MS, keepMs) : keepMs);
        }, () => { if (kept.get(key) === entry) kept.delete(key); });
      }
      for (const [key, entry] of kept) { if (kept.size <= MOST_KEPT) break; if (entry.until !== Infinity) kept.delete(key); }
    }
    const parts = await Promise.all(asked.map(async ({ target, key }) => ({ target, found: await used.get(key)!.found })));
    const leftOut = parts.flatMap(({ target, found }) => (found.leftOut ?? []).map(m => ({ ...m, targetId: target.id })));
    const coins = new Map(parts.flatMap(({ found }) => (found.tokenDiscovery ?? []).map(r => [`${r.network}:${r.token.toLowerCase()}`, r] as const)));
    return {
      tokenDiscovery: [...coins.values()], targetIds: targets.map(t => t.id), checkedAt: parts.map(p => p.found.checkedAt).sort()[0]!,
      alternatives: parts.flatMap(({ target, found }) => found.alternatives.map(a => ({ ...a, targetId: target.id }))), ...(leftOut.length ? { leftOut } : {}), coverage: oneCoverage(parts.map(p => p.found)),
    };
  };
}
