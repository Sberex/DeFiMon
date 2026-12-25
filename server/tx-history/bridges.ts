import { isExchangeId, isNetworkId, type HistoryPlace } from '../../src/networks.js';
import type { LedgerRow } from './rebuild.js';
import { isExchangeAccount } from './types.js';
export interface BridgePair { out: LedgerRow; in: LedgerRow; how: 'guid' | 'amount+time' | 'order' | 'transfer-leg' | 'relay' | 'exchange' }
// Gas is an operating expense on its own network, including on an unmatched transfer.
export const principal = (row: LedgerRow) => row.principalUsd ?? row.valueUsd;
const MINUTE = 60, HOUR = 3600, DAY = 24 * HOUR;
/** Hyperliquid writes a withdrawal down when it is final, seconds after the money arrived. */
const waits = (out: LedgerRow) => out.network === 'hyperliquid' ? -120 : 0;
/**
 * Pairs money leaving one network with money arriving on another, so bridges count as internal moves, not money in/out.
 * 1. The same message number on both sides (LayerZero, Chainlink CCIP, Circle CCTP v1). 2. Bridge legs with the same value
 * (±2%, or $5) within 6 hours. 3. An order filled on another network: what comes back arrives where it was sent from, often
 * as another coin (PYUSD sent to Arbitrum returns as sUSDai). Never on a trading exchange: what differs there is a trade's
 * result, not the cost of a move. 4. A bridge leg whose other side looks like a plain transfer:
 * ±1% within 3 hours, with a coin of the same symbol. 5. A relay: the coin goes to a contract on one network, and somebody
 * pays the same coin out on another within an hour (±1%, or $3). A named destination must fit, and the closest match wins.
 * 6. Trading exchanges write down their own side: the same transaction, or the same amount (±1%, or $5) of a dollar coin
 * within a day, because some exchanges name only the day and a withdrawal can wait for hours.
 */
export function matchBridges(rows: LedgerRow[], symbolOf: (network: HistoryPlace, token: string) => string): { pairs: BridgePair[]; unmatched: LedgerRow[] } {
  const legs = rows.filter(r => !r.incomplete && ['Bridge', 'Transfer in', 'Transfer out'].includes(r.category) && Math.abs(principal(r)) >= 1).sort((a, b) => a.time - b.time);
  const bridges = legs.filter(r => r.category === 'Bridge'), outs = bridges.filter(r => principal(r) < 0), ins = bridges.filter(r => principal(r) > 0);
  const used = new Set<LedgerRow>(), pairs: BridgePair[] = [];
  const pair = (out: LedgerRow, back: LedgerRow, how: BridgePair['how']) => { used.add(out); used.add(back); pairs.push({ out, in: back, how }); };
  const free = (list: LedgerRow[]) => list.filter(r => !used.has(r));
  // Circle's messages name HyperEVM for Hyperliquid's exchange as well.
  const named = (network: string | undefined, place: HistoryPlace) => !network || network === place || network === 'hyperevm' && place === 'hyperliquid';
  const fits = (a: LedgerRow, b: LedgerRow) => named(a.otherNetwork, b.network) && named(b.otherNetwork, a.network);
  const gap = (out: LedgerRow, back: LedgerRow) => Math.abs(principal(back) + principal(out)), near = (out: LedgerRow, back: LedgerRow, share: number, usd: number) => gap(out, back) <= Math.max(share * Math.abs(principal(out)), usd);
  const closest = (to: LedgerRow, list: LedgerRow[]) => list.sort((x, y) => Math.abs(x.time - to.time) - Math.abs(y.time - to.time))[0];
  const byGuid = new Map(ins.filter(r => r.bridgeGuid).map(r => [r.bridgeGuid!, r]));
  for (const o of outs) {
    const g = o.bridgeGuid ? byGuid.get(o.bridgeGuid) : undefined;
    if (g && g.network !== o.network && g.time >= o.time && !used.has(g)) pair(o, g, 'guid');
  }
  const symbols = (r: LedgerRow) => { const own = r.changes.filter(c => c.location === 'wallet' || isExchangeAccount(c.location)), coins = own.filter(c => c.token !== 'native'); return new Set((coins.length ? coins : own).map(c => symbolOf(r.network, c.token).toLowerCase())); };
  const onNetworks = legs.filter(r => isNetworkId(r.network)), dollars = (r: LedgerRow) => [...symbols(r)].some(s => s.includes('usd'));
  for (const same of [true, false]) for (const b of bridges.filter(r => isExchangeId(r.network) && !used.has(r))) {
    const leaves = principal(b) < 0, best = closest(b, free(onNetworks).filter(p => (principal(p) > 0) === leaves && near(b, p, 0.01, Math.min(5, Math.abs(principal(b)) / 10)) && (same ? p.hash.toLowerCase() === b.hash.toLowerCase()
      : !isNetworkId(p.otherNetwork) && !(isExchangeId(p.otherNetwork) && p.otherNetwork !== b.network) && dollars(p) && p.time >= b.time - (b.within ?? 0) - (leaves ? 2 * MINUTE : DAY) && p.time <= b.time + (leaves ? DAY : 2 * MINUTE))));
    if (best) { if (leaves) pair(b, best, 'exchange'); else pair(best, b, 'exchange'); }
  }
  // Reserve exact pairs before any amount-based guess can consume their receipts.
  for (const o of free(outs)) {
    const best = closest(o, free(ins).filter(i => !(o.bridgeGuid && i.bridgeGuid) && i.network !== o.network && fits(o, i) && i.time - o.time >= waits(o) && i.time - o.time <= 6 * HOUR && near(o, i, 0.02, 5)));
    if (best) pair(o, best, 'amount+time');
  }
  for (const o of free(outs).filter(o => o.otherNetwork && !isExchangeId(o.otherNetwork))) {
    const best = closest(o, free(ins).filter(i => i.network === o.network && i.otherNetwork === o.otherNetwork && i.time >= o.time && i.time - o.time <= 6 * HOUR && near(o, i, 0.02, 5)));
    if (best) pair(o, best, 'order');
  }
  const plain = legs.filter(r => r.category !== 'Bridge');
  const sameCoin = (a: LedgerRow, b: LedgerRow) => { const list = symbols(b); return [...symbols(a)].some(s => list.has(s)); };
  for (const b of free(bridges)) {
    const leaves = principal(b) < 0, best = closest(b, free(plain).filter(p => p.network !== b.network && fits(p, b) && (principal(p) > 0) === leaves
      && (leaves ? p.time - b.time : b.time - p.time) >= waits(leaves ? b : p) && Math.abs(p.time - b.time) <= 3 * HOUR && near(b, p, 0.01, 5) && sameCoin(p, b)));
    if (best) { if (leaves) pair(b, best, 'transfer-leg'); else pair(best, b, 'transfer-leg'); }
  }
  for (const o of free(plain).filter(r => principal(r) < 0 && r.party?.contract)) {
    const best = closest(o, free(plain).filter(i => principal(i) > 0 && i.network !== o.network && i.time >= o.time && i.time - o.time <= HOUR && near(o, i, 0.01, 3) && sameCoin(o, i)));
    if (best) pair(o, best, 'relay');
  }
  return { pairs, unmatched: bridges.filter(r => !used.has(r)) };
}
