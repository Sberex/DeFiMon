import type { NetworkId } from '../../src/types.js';
import type { LedgerRow } from './rebuild.js';
export interface BridgePair { out: LedgerRow; in: LedgerRow; how: 'guid' | 'amount+time' | 'transfer-leg' }
// Gas is an operating expense on its own network, including on an unmatched transfer.
export const principal = (row: LedgerRow) => row.principalUsd ?? row.valueUsd;
const walletTokens = (r: LedgerRow) => new Set(r.changes.filter(c => c.location === 'wallet' && c.token !== 'native').map(c => c.token));
/**
 * Pairs money leaving one network with money arriving on another, so bridges count as internal moves, not money in/out.
 * 1. LayerZero OFT guid (same message id on both sides). 2. Bridge legs with the same value (±2%, or $5) within 6 hours.
 * 3. A bridge leg whose other side looks like a plain transfer (e.g. CCIP GHO): ±1% within 3 hours, one-to-one, with a
 * token of the same symbol. Earliest/closest match wins.
 */
export function matchBridges(rows: LedgerRow[], symbolOf: (network: NetworkId, token: string) => string): { pairs: BridgePair[]; unmatched: LedgerRow[] } {
  const legs = rows.filter(r => !r.incomplete && ['Bridge', 'Transfer in', 'Transfer out'].includes(r.category) && Math.abs(principal(r)) >= 1).sort((a, b) => a.time - b.time);
  const bridges = legs.filter(r => r.category === 'Bridge'), outs = bridges.filter(r => principal(r) < 0), ins = bridges.filter(r => principal(r) > 0);
  const used = new Set<LedgerRow>(), pairs: BridgePair[] = [];
  const byGuid = new Map(ins.filter(r => r.bridgeGuid).map(r => [r.bridgeGuid!, r]));
  for (const o of outs) {
    const g = o.bridgeGuid ? byGuid.get(o.bridgeGuid) : undefined;
    if (g && g.network !== o.network && g.time >= o.time && !used.has(g)) { used.add(g); used.add(o); pairs.push({ out: o, in: g, how: 'guid' }); continue; }
  }
  // Reserve exact pairs before any amount-based guess can consume their receipts.
  for (const o of outs.filter(o => !used.has(o))) {
    const best = ins.find(i => !used.has(i) && !(o.bridgeGuid && i.bridgeGuid) && i.network !== o.network && i.time - o.time >= 0 && i.time - o.time <= 6 * 3600 && Math.abs(principal(i) + principal(o)) <= Math.max(0.02 * Math.abs(principal(o)), 5));
    if (best) { used.add(best); used.add(o); pairs.push({ out: o, in: best, how: 'amount+time' }); }
  }
  const plain = legs.filter(r => r.category !== 'Bridge');
  const symbols = (r: LedgerRow) => new Set([...walletTokens(r)].map(t => symbolOf(r.network, t).toLowerCase()));
  for (const b of bridges.filter(r => !used.has(r))) {
    const candidates = plain.filter(p => !used.has(p) && p.network !== b.network && (principal(p) > 0) !== (principal(b) > 0)
      && (principal(b) > 0 ? b.time - p.time : p.time - b.time) >= 0 && Math.abs(p.time - b.time) <= 3 * 3600
      && Math.abs(principal(p) + principal(b)) <= Math.max(0.01 * Math.abs(principal(b)), 5) && [...symbols(p)].some(s => symbols(b).has(s)));
    const best = candidates.sort((x, y) => Math.abs(x.time - b.time) - Math.abs(y.time - b.time))[0];
    if (best) { used.add(best); used.add(b); pairs.push(principal(b) < 0 ? { out: b, in: best, how: 'transfer-leg' } : { out: best, in: b, how: 'transfer-leg' }); }
  }
  return { pairs, unmatched: bridges.filter(r => !used.has(r)) };
}
