import type { LedgerRow, RebuildResult } from './rebuild.js';
import { monthOf } from './rebuild.js';
import type { BridgePair } from './bridges.js';
import { isNetworkId, type HistoryPlace } from '../../src/networks.js';
import { registryEntry } from './prices.js';
import { pendleTerm } from './fixed-yield.js';
/** The received token that carries on the gain of a like-for-like swap, or null when the swap is a sale. */
export type SameKind = (network: HistoryPlace, moves: { token: string; delta: number }[]) => string | null;
/**
 * Like for like (DeFiMon Manifest rule 10): one form of BTC for another, one form of ETH for another, a Pendle token split
 * into its PT and YT, or the two put together again.
 */
export const sameKind: SameKind = (network, moves) => {
  const received = moves.filter(m => m.delta > 0), given = moves.filter(m => m.delta < 0); if (!isNetworkId(network) || !received.length || !given.length) return null;
  const kind = (token: string) => token === 'native' ? (['ethereum', 'arbitrum', 'base'].includes(network) ? 'ETH' : null) : registryEntry(network, token)?.token.peg?.replace('Savings ', '') ?? null;
  const kinds = new Set(moves.map(m => kind(m.token))); if (kinds.size === 1 && !kinds.has(null)) return received[0]!.token;
  for (const side of [received, given]) {
    const pendle = side.map(m => ({ token: m.token, term: pendleTerm(network, m.token) })).filter(x => x.term), pt = pendle.find(x => x.term!.kind === 'PT');
    if (pt && pendle.some(x => x.term!.kind === 'YT' && x.term!.pair === pt.term!.pair)) return side === received ? pt.token : received[0]!.token;
  }
  return null;
};

/**
 * Weighted-average economic basis. Store the difference between fair value and basis,
 * so purchases at fair value add zero and selling a fraction releases that same
 * fraction of embedded gain. The transaction's execution difference is booked separately.
 * Price movement excludes accrued interest and intrinsic yield (already income).
 */
export function attributeTrades(results: RebuildResult[], pairs: BridgePair[], options: { /** DeFiMon Manifest: like-for-like swaps are not sales (rule 10), and a swap inside a loan move is one (rule 26). */ sameKind?: SameKind } = {}) {
  const embedded = new Map<string, number>(), realized = new Map<LedgerRow, number>();
  const sends = new Map(pairs.map(p => [p.out, p.in]));
  const transit = new Map<LedgerRow, number>();
  const rows = results.flatMap(r => r.ledger).sort((a, b) => a.time - b.time);
  for (const row of rows) {
    const destination = sends.get(row);
    const nets = (row.basis ?? []).filter(b => !(b.token === 'native' && b.delta < 0 && (row.basis?.length ?? 0) > 2)), swapped = nets.some(b => b.delta > 0) && nets.some(b => b.delta < 0);
    const trading = !row.incomplete && (row.category === 'Swap' || row.notes.includes('Liquidation') || (!!options.sameKind && row.category === 'Position' && swapped));
    // The gain on what was given goes on with what was received, and is realized when that is sold.
    const heir = trading && swapped && options.sameKind && !row.notes.includes('Liquidation') ? options.sameKind(row.network, nets.map(b => ({ token: b.token, delta: b.delta }))) : null;
    let released = 0, carried = 0;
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
      if (trading) { if (heir) carried += removed; else released += removed; }
    }
    if (heir && carried) embedded.set(`${row.network}:${heir}`, (embedded.get(`${row.network}:${heir}`) ?? 0) + carried);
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
