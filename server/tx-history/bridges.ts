import type { NetworkId } from '../../src/types.js';
import type { LedgerRow } from './rebuild.js';
export interface BridgePair { out: LedgerRow; in: LedgerRow; how: 'guid' | 'amount+time' | 'transfer-leg' }
const walletTokens = (r: LedgerRow) => new Set(r.changes.filter(c => c.location === 'wallet' && c.token !== 'native').map(c => c.token));
/**
 * Pairs money leaving one network with money arriving on another, so bridges count as internal moves, not money in/out.
 * 1. LayerZero OFT guid (same message id on both sides). 2. Bridge legs with the same value (±2%, or $5) within 6 hours.
 * 3. A bridge leg whose other side looks like a plain transfer (e.g. CCIP GHO): ±1% within 3 hours, one-to-one, with a
 * token of the same symbol. Earliest/closest match wins.
 */
export function matchBridges(rows: LedgerRow[], symbolOf: (network: NetworkId, token: string) => string): { pairs: BridgePair[]; unmatched: LedgerRow[] } {
  const legs = rows.filter(r => ['Bridge', 'Transfer in', 'Transfer out'].includes(r.category) && Math.abs(r.valueUsd) >= 1).sort((a, b) => a.time - b.time);
  const bridges = legs.filter(r => r.category === 'Bridge'), outs = bridges.filter(r => r.valueUsd < 0), ins = bridges.filter(r => r.valueUsd > 0);
  const used = new Set<LedgerRow>(), pairs: BridgePair[] = [];
  const byGuid = new Map(ins.filter(r => r.bridgeGuid).map(r => [r.bridgeGuid!, r]));
  for (const o of outs) {
    const g = o.bridgeGuid ? byGuid.get(o.bridgeGuid) : undefined;
    if (g && g.network !== o.network && !used.has(g)) { used.add(g); used.add(o); pairs.push({ out: o, in: g, how: 'guid' }); continue; }
    const best = ins.find(i => !used.has(i) && i.network !== o.network && i.time - o.time >= 0 && i.time - o.time <= 6 * 3600 && Math.abs(i.valueUsd + o.valueUsd) <= Math.max(0.02 * Math.abs(o.valueUsd), 5));
    if (best) { used.add(best); used.add(o); pairs.push({ out: o, in: best, how: 'amount+time' }); }
  }
  const plain = legs.filter(r => r.category !== 'Bridge');
  const symbols = (r: LedgerRow) => new Set([...walletTokens(r)].map(t => symbolOf(r.network, t).toLowerCase()));
  for (const b of bridges.filter(r => !used.has(r))) {
    const candidates = plain.filter(p => !used.has(p) && p.network !== b.network && (p.valueUsd > 0) !== (b.valueUsd > 0)
      && (b.valueUsd > 0 ? b.time - p.time : p.time - b.time) >= 0 && Math.abs(p.time - b.time) <= 3 * 3600
      && Math.abs(p.valueUsd + b.valueUsd) <= Math.max(0.01 * Math.abs(b.valueUsd), 5) && [...symbols(p)].some(s => symbols(b).has(s)));
    const best = candidates.sort((x, y) => Math.abs(x.time - b.time) - Math.abs(y.time - b.time))[0];
    if (best) { used.add(best); used.add(b); pairs.push(b.valueUsd < 0 ? { out: b, in: best, how: 'transfer-leg' } : { out: best, in: b, how: 'transfer-leg' }); }
  }
  return { pairs, unmatched: bridges.filter(r => !used.has(r)) };
}
