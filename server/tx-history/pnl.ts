import type { LedgerRow, RebuildResult } from './rebuild.js';
import { monthOf } from './rebuild.js';
import type { BridgePair } from './bridges.js';

/**
 * Weighted-average economic basis. Store the difference between fair value and basis,
 * so purchases at fair value add zero and selling a fraction releases that same
 * fraction of embedded gain. The transaction's execution difference is booked separately.
 * Price movement excludes accrued interest and intrinsic yield (already income).
 */
export function attributeTrades(results: RebuildResult[], pairs: BridgePair[]) {
  const embedded = new Map<string, number>(), realized = new Map<LedgerRow, number>();
  const sends = new Map(pairs.map(p => [p.out, p.in]));
  const transit = new Map<LedgerRow, number>();
  const rows = results.flatMap(r => r.ledger).sort((a, b) => a.time - b.time);
  for (const row of rows) {
    const destination = sends.get(row);
    const trading = !row.incomplete && (row.category === 'Swap' || row.notes.includes('Liquidation'));
    let released = 0;
    for (const { token, before, delta, marketSinceLastMove } of row.basis ?? []) {
      const key = `${row.network}:${token}`;
      const gain = (embedded.get(key) ?? 0) + marketSinceLastMove;
      // Net same-token wallet and protocol moves cancel. A sale or short cover
      // closes at most the existing exposure, even if the trade reverses it.
      const fraction = before * delta < 0 ? Math.min(1, Math.abs(delta / before)) : 0;
      const removed = fraction * gain;
      embedded.set(key, gain - removed);
      if (destination && delta < 0 && (token !== 'native' || row.changes.length === 1))
        transit.set(destination, (transit.get(destination) ?? 0) + removed);
      if (trading) released += removed;
    }
    const received = row.basis?.filter(b => b.delta > 0);
    if (received?.length === 1 && transit.has(row)) {
      const key = `${row.network}:${received[0].token}`;
      embedded.set(key, (embedded.get(key) ?? 0) + transit.get(row)!);
    }
    if (trading) realized.set(row, released);
  }
  const byMonth = new Map<string, number>();
  for (const [row, value] of realized) {
    const month = monthOf(row.time);
    byMonth.set(month, (byMonth.get(month) ?? 0) + value);
  }
  return { realized, byMonth };
}
