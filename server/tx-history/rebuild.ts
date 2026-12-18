import type { NetworkId } from '../../src/types.js';
import type { AnchorRate } from './anchor.js';
import type { PriceBook } from './prices.js';
import { MERKL_LOCATION as MERKL, holdingKey, splitKey, type InterpretedTx, type Location } from './types.js';
const YEAR = 31_536_000, DAY = 86_400;
export const monthOf = (t: number) => new Date(t * 1000).toISOString().slice(0, 7);
/** Money buckets per month (USD). Positive = gain. */
export interface MonthBuckets {
  interestEarned: number; interestPaid: number; savingsYield: number; market: number; moneyInOut: number; rewards: number; swaps: number; gas: number;
  /** Native-token balance difference found when checking the rebuilt balance against the chain at a month start. */
  nativeCheck: number;
  liquidationUsd: number;
  unresolved: number;
  poolAdjustments: { location: string; change: number; closed: boolean }[];
  /** Fluid smart (DEX) vaults: trading fees and pool moves, found by reading the position on chain at month starts. */
  smartVault: number;
  counts: Record<string, number>; liquidations: number;
}
const emptyMonth = (): MonthBuckets => ({ interestEarned: 0, interestPaid: 0, savingsYield: 0, market: 0, moneyInOut: 0, rewards: 0, swaps: 0, gas: 0, liquidationUsd: 0, unresolved: 0, poolAdjustments: [], nativeCheck: 0, smartVault: 0, counts: {}, liquidations: 0 });
export interface HoldingsSnapshot { time: number; holdings: Record<string, number>; valueUsd: number; unpriced: string[] }
/** Net exposure immediately before the trade, and price P&L since the last movement. */
export interface BasisChange { token: string; before: number; delta: number; marketSinceLastMove: number }
export interface LedgerRow { basis?: BasisChange[]; gasUsd?: number; principalUsd?: number; incomplete?: boolean; network: NetworkId; hash: string; time: number; category: string; valueUsd: number; changes: { location: string; token: string; amount: number }[]; notes: string[]; bridgeGuid?: string }
/** Per month, position and token: USD-seconds held (signed: debt negative) and USD earned (+) or paid (−). */
export interface PositionUsage { month: string; network: NetworkId; location: string; token: string; usdSeconds: number; earnedUsd: number; yieldUsd: number }
export interface RebuildInput {
  network: NetworkId; events: InterpretedTx[]; holdings: Map<string, number>; anchorTime: number; boundaries: number[];
  prices: PriceBook; anchorRates: Map<string, AnchorRate>; rateLinks: Map<string, string>; locations: Map<string, Location>;
  /** Extra rate samples (e.g. Compound read on chain at month starts): rate key → points. */
  sampledRates?: Map<string, { t: number; supply: number | null; borrow: number | null }[]>;
  /** Real native balances at month starts (archive reads), when the snapshot tracks the native token. */
  nativeAt?: Map<number, number>;
  /** Comet base tokens: collateral in a Compound market earns nothing; only the base token does. */
  cometBase?: Map<string, string>;
  /** Fluid smart-vault positions read on chain at month starts: time → location → token → amount (debt negative). */
  smartAt?: Map<number, Map<string, Map<string, number>>>;
  /** Merkl campaign APR (percent) on each position's supplied side at the anchor: `${network}|${location}` → APR. */
  rewardsApr?: Map<string, number>;
}
export interface RebuildResult {
  network: NetworkId; snapshots: HoldingsSnapshot[]; months: Record<string, MonthBuckets>; ledger: LedgerRow[]; usage: PositionUsage[];
  /** Forecast at each month start, as yearly USD: balances × rates that day; yield-bearing tokens at their last-30-day growth. */
  expected: Record<string, { supply: number; borrow: number; yield: number }>;
  unmodeledRates: Record<string, number>; snapped: { location: string; token: string; amount: number; time: number }[]; unpricedTokens: string[];
}
type Obs = { t: number; supply: number | null; borrow: number | null };
/**
 * Backward rebuild of one network: start from the snapshot holdings at `anchorTime`, then undo every transaction from
 * newest to oldest. Between transactions, interest is removed at the rate last seen in the logs (or the snapshot's
 * rate), and price changes are recorded as market moves, except the exchange-rate growth of yield-bearing tokens,
 * which is yield. Holdings are captured at every month start in `boundaries`.
 */
export function rebuildNetwork(input: RebuildInput): RebuildResult {
  const { network: net, prices } = input, H = new Map(input.holdings), M: Record<string, MonthBuckets> = {};
  const month = (t: number) => (M[monthOf(t)] ??= emptyMonth());
  const laterMarket = new Map<string, number>();
  const obs = new Map<string, Obs[]>();
  const push = (k: string, o: Obs) => { const l = obs.get(k) ?? []; l.push(o); obs.set(k, l); };
  for (const e of input.events) for (const r of e.rates) push(`${r.location}|${r.token}`, { t: e.timestamp, supply: r.side === 'supply' ? r.apr : null, borrow: r.side === 'borrow' ? r.apr : null });
  for (const [k, l] of input.sampledRates ?? []) for (const o of l) push(k, o);
  for (const l of obs.values()) l.sort((a, b) => a.t - b.t);
  const unmodeled: Record<string, number> = {}, unpriced = new Set<string>(), usage = new Map<string, PositionUsage>();
  const lookup = (k: string, t: number, side: 'supply' | 'borrow') => {
    const l = obs.get(k); if (!l) return null;
    let best: number | null = null, after: number | null = null;
    for (const o of l) { const v = o[side]; if (v === null) continue; if (o.t <= t) best = v; else if (after === null) after = v; }
    return best ?? after;
  };
  function rate(key: string, t: number, v: number): number {
    const { location, token } = splitKey(key);
    if (location.startsWith('univ3:') || location === 'wallet' || location === 'pending' || location === MERKL || location.startsWith('redeem:')) return 0;
    const side = v > 0 ? 'supply' : 'borrow';
    if (location.startsWith('comet:') && side === 'supply' && input.cometBase?.get(location) !== token) return 0;
    const candidates = [`${location}|${token}`, `${location}|*`];
    const link = input.rateLinks.get(key); if (link) candidates.unshift(`${link}|*`);
    if (location.startsWith('fluid-nft-') && side === 'borrow') candidates.push(`fluidliq:${token}|${token}`);
    for (const c of candidates) { const r = lookup(c, t, side); if (r !== null) return r; }
    const a = input.anchorRates.get(key)?.[side]; if (a !== null && a !== undefined) return a;
    if (side === 'supply') return 0; // collateral that earns no protocol interest (BTC, AAVE, UNI in isolated markets)
    unmodeled[key] = (unmodeled[key] ?? 0) + 1; return 0;
  }
  const price = (token: string, t: number) => { const p = prices.price(net, token, t); if (p === null) unpriced.add(token); return p; };
  const value = (h: Map<string, number>, t: number) => { let s = 0; const miss = new Set<string>(); for (const [k, v] of h) { if (Math.abs(v) < 1e-12) continue; const { token } = splitKey(k); const p = price(token, t); if (p === null) miss.add(token); else s += v * p; } return { s, miss: [...miss] }; };
  const snapshots: HoldingsSnapshot[] = [];
  const expected: RebuildResult['expected'] = {};
  const forecast = (t: number) => {
    const out = { supply: 0, borrow: 0, yield: 0 };
    for (const [k, v] of H) {
      const { location, token } = splitKey(k); if (Math.abs(v) < 1e-12 || token === 'usd') continue;
      const p = prices.price(net, token, t); if (p === null) continue;
      const r = rate(k, t, v); if (v > 0) out.supply += v * p * r; else out.borrow += v * p * r;
      const k1 = prices.rate(net, token, t), k0 = prices.rate(net, token, t - 30 * DAY);
      if (v > 0 && k1 && k0 && location !== 'pending') out.yield += v * p * (k1 / k0 - 1) * 365 / 30;
    }
    expected[monthOf(t)] = out;
  };
  const snap = (t: number) => { if (t !== input.anchorTime) forecast(t); const { s, miss } = value(H, t); snapshots.push({ time: t, holdings: Object.fromEntries([...H].filter(([, v]) => Math.abs(v) > 1e-9)), valueUsd: s, unpriced: miss }); };
  // Merkl rewards not claimed yet (USD, at the anchor) built up over time: going back, they shrink at the rate the
  // rewarded positions earn (their campaign APR on what they supply), down to zero, and what they shrink by is the
  // month's rewards. Without a known campaign APR they are spread evenly over the anchor's month.
  const merklKey = holdingKey(net, MERKL, 'usd'), merklAtAnchor = input.holdings.get(merklKey) ?? 0;
  const anchorMonthStart = Date.UTC(new Date(input.anchorTime * 1000).getUTCFullYear(), new Date(input.anchorTime * 1000).getUTCMonth(), 1) / 1000;
  const rewardRate = (t: number) => {
    let usdPerYear = 0;
    for (const [k, v] of H) {
      if (v <= 0) continue; const { location, token } = splitKey(k), apr = input.rewardsApr?.get(`${net}|${location}`);
      if (!apr) continue; const p = prices.price(net, token, t); if (p !== null) usdPerYear += v * p * apr / 100;
    }
    return usdPerYear > 0 ? usdPerYear / YEAR : merklAtAnchor / Math.max(input.anchorTime - anchorMonthStart, DAY);
  };
  function stepBack(t1: number, t0: number) {
    let t = t1;
    while (t > t0) {
      const ta = Math.max(t0, t - DAY), dt = t - ta, m = month(t - 1), mo = monthOf(t - 1);
      const unclaimed = H.get(merklKey) ?? 0;
      if (unclaimed > 1e-9) { const earned = Math.min(unclaimed, rewardRate(t) * dt); H.set(merklKey, unclaimed - earned); m.rewards += earned; }
      for (const [k, v] of H) {
        if (Math.abs(v) < 1e-12) continue;
        const { location, token } = splitKey(k);
        if (token === 'usd') continue;
        const r = rate(k, ta, v), vb = v / (1 + r * dt / YEAR), p1 = price(token, t), p0 = price(token, ta);
        if (p1 !== null) {
          const interest = (v - vb) * p1;
          if (v > 0) m.interestEarned += interest; else m.interestPaid += interest;
          let yieldPart = 0;
          if (p0 !== null) {
            const k1 = prices.rate(net, token, t), k0 = prices.rate(net, token, ta);
            if (k1 && k0) yieldPart = vb * p1 * (1 - k0 / k1);
            const change = vb * (p1 - p0) - yieldPart;
            m.savingsYield += yieldPart; m.market += change;
            laterMarket.set(token, (laterMarket.get(token) ?? 0) + change);
          }
          if (location !== 'wallet' && location !== 'pending') {
            const u = usage.get(`${mo}|${location}|${token}`) ?? { month: mo, network: net, location, token, usdSeconds: 0, earnedUsd: 0, yieldUsd: 0 };
            u.usdSeconds += v * p1 * dt; u.earnedUsd += interest + yieldPart; u.yieldUsd += yieldPart; usage.set(`${mo}|${location}|${token}`, u);
          }
        }
        H.set(k, vb);
      }
      t = ta;
    }
  }
  const boundaries = [...input.boundaries].sort((a, b) => b - a).filter(b => b < input.anchorTime);
  const oldest = Math.min(...input.boundaries);
  let tcur = input.anchorTime, bi = 0;
  snap(input.anchorTime);
  const closeTime = new Map<string, number>(), snapped: RebuildResult['snapped'] = [], ledger: LedgerRow[] = [];

  const atBoundary = (b: number) => {
    stepBack(tcur, b); tcur = b;
    const actual = input.nativeAt?.get(b), nk = holdingKey(net, 'wallet', 'native');
    if (actual !== undefined) { const diff = (H.get(nk) ?? 0) - actual, p = price('native', b); if (p !== null) month(b).nativeCheck += diff * p; H.set(nk, actual); }
    // Smart vaults: replace the replayed amounts with the on-chain read. What the replay had above the real position is
    // what the position earned (or lost) in pool trades and fees during the month that starts here.
    for (const [location, real] of input.smartAt?.get(b) ?? []) {
      const keys = [...H.keys()].filter(k => splitKey(k).location === location);
      const tokens = new Set([...keys.map(k => splitKey(k).token), ...real.keys()]);
      let diff = 0, priced = true;
      for (const token of tokens) { const k = holdingKey(net, location, token), p = price(token, b), d = (H.get(k) ?? 0) - (real.get(token) ?? 0); if (p === null) { if (Math.abs(d) > 1e-9) priced = false; } else diff += d * p; }
      if (!priced) continue;
      const closing = snapshots.at(-1)!.holdings;
      const closed = !Object.keys(closing).some(key => splitKey(key).location === location);
      month(b).poolAdjustments.push({ location, change: diff, closed });
      if (location.startsWith('univ')) month(b).swaps += diff; else month(b).smartVault += diff;
      for (const k of keys) H.delete(k);
      for (const [token, amount] of real) H.set(holdingKey(net, location, token), amount);
    }
    snap(b);
  };
  const spread = (amountUsd: number, from: number, to: number, positive: boolean) => {
    for (let t = from; t < to; t += DAY) { const t2 = Math.min(to, t + DAY), part = amountUsd * (t2 - t) / Math.max(to - from, 1); if (positive) month(t).interestEarned += part; else month(t).interestPaid += part; }
  };
  const events = [...input.events].sort((a, b) => b.block - a.block || b.index - a.index);
  for (const e of events) {
    if (e.timestamp > input.anchorTime) continue;
    while (bi < boundaries.length && boundaries[bi]! > e.timestamp) atBoundary(boundaries[bi++]!);
    if (e.timestamp < oldest) break;
    stepBack(tcur, e.timestamp); tcur = e.timestamp;
    let dv = 0, missing = e.notes.includes('Unresolved liquidation reserves') || e.notes.includes('Unmatched V3 liquidity transfer');
    const netMoves = new Map<string, number>();
    const gasPrice = e.gasNative ? price('native', e.timestamp) : 0;
    const gasUsd = (e.gasNative ?? 0) * (gasPrice ?? 0);
    if (gasPrice === null) missing = true;
    for (const [k, v] of e.deltas) {
      const { location, token } = splitKey(k), p = price(token, e.timestamp);
      if (p !== null) dv += v * p;
      else missing = true;
      netMoves.set(token, (netMoves.get(token) ?? 0) + v);
      const before = H.get(k) ?? 0;
      if (Math.abs(before) < 1e-9 && !closeTime.has(k)) closeTime.set(k, e.timestamp);
      const after = before - v; H.set(k, after);
      // A lending position opened here: what is left is interest the rate model missed; spread it over the position's life.
      if (!location.startsWith('univ3:') && !e.notes.includes('Liquidation') && location !== 'wallet' && Math.abs(after) > 1e-12 && Math.abs(after) < 0.03 * Math.abs(v)) {
        const others = [...H].filter(([key]) => splitKey(key).location === location);
        const collateralLeft = others.filter(([key, x]) => x > 0 && rate(key, e.timestamp, x) === 0);
        if (collateralLeft.every(([, x]) => Math.abs(x) < 1e-6) && [...e.deltas].some(([key, x]) => splitKey(key).location === location && x < 0) && p !== null) {
          spread(after * p, e.timestamp, closeTime.get(k) ?? input.anchorTime, after > 0);
          snapped.push({ location, token, amount: after, time: e.timestamp }); H.set(k, 0);
        }
      }
      if (Math.abs(H.get(k) ?? 0) < 1e-9) closeTime.delete(k);
    }
    for (const id of e.opened) {
      const keys = [...H].filter(([key, x]) => splitKey(key).location === id && Math.abs(x) > 1e-12).map(([key]) => key);
      if (!keys.length) continue;
      // Before mint, this NFT held no assets. Its residual is a pool
      // adjustment (inventory changes and fees), never lending interest.
      if (id.startsWith('univ3:')) {
        const amounts = new Map(keys.map(k => [k, H.get(k)!]));
        const { s, miss } = value(amounts, e.timestamp);
        if (miss.length) missing = true;
        else {
          const closed = !Object.keys(snapshots.at(-1)!.holdings).some(k => splitKey(k).location === id);
          month(e.timestamp).poolAdjustments.push({location: id, change: s, closed});
          month(e.timestamp).swaps += s;
        }
        for (const key of keys) H.delete(key);
        continue;
      }
      const val = keys.reduce((s, key) => s + (H.get(key) ?? 0) * (price(splitKey(key).token, e.timestamp) ?? 0), 0), end = Math.max(...keys.map(key => closeTime.get(key) ?? input.anchorTime));
      spread(val, e.timestamp, end, val > 0); snapped.push({ location: id, token: 'usd', amount: val, time: e.timestamp });
      for (const key of keys) H.set(key, 0);
    }
    const m = month(e.timestamp), c = e.category;
    const principalUsd = dv + gasUsd;
    m.gas -= gasUsd;
    // Preserve both legs of real position transfers, but never fabricate an offsetting pending asset.
    const moves = [...netMoves.entries()];
    if (e.gasNative) netMoves.set('native', (netMoves.get('native') ?? 0) + e.gasNative);
    const signs = c === 'Position' ? [...e.deltas].map(([key, value]) =>
      value + (key === holdingKey(net, 'wallet', 'native') ? e.gasNative ?? 0 : 0)) : [...netMoves.values()];
    const liquidation = e.notes.includes('Liquidation');
    const oneSided = (c === 'Swap' || (c === 'Position' && !liquidation)) && !(signs.some(x => x > 1e-12) && signs.some(x => x < -1e-12));
    const incomplete = missing || (oneSided && Math.abs(principalUsd) > 1e-8);
    if (incomplete) {
      m.unresolved++;
      e.notes.push(missing ? 'Incomplete valuation. Excluded from attributed P&L.' : 'One-sided settlement. No verified offsetting leg, excluded from attributed P&L.');
    } else if (liquidation) m.liquidationUsd += principalUsd;
    else if (c === 'Transfer in' || c === 'Transfer out' || c === 'Bridge') m.moneyInOut += principalUsd;
    else if (c === 'Reward') m.rewards += principalUsd;
    else if (c === 'Swap' || c === 'Position') m.swaps += principalUsd;

    const basis = moves.filter(([, delta]) => Math.abs(delta) > 1e-12).map(([token, delta]) => ({
      token, delta, before: 0, marketSinceLastMove: laterMarket.get(token) ?? 0,
    }));
    if (basis.length) for (const [key, amount] of H) {
      const token = splitKey(key).token;
      const move = basis.find(b => b.token === token);
      if (move) move.before += amount;
    }
    m.counts[c] = (m.counts[c] ?? 0) + 1;
    if (e.notes.includes('Liquidation')) m.liquidations++;
    ledger.push({ network: net, hash: e.hash, time: e.timestamp, category: c, basis, incomplete, principalUsd, gasUsd, valueUsd: dv, changes: [...e.deltas].map(([k, amount]) => { const s = splitKey(k); return { location: s.location, token: s.token, amount }; }), notes: e.notes, ...(e.bridgeGuid ? { bridgeGuid: e.bridgeGuid } : {}) });
  }
  while (bi < boundaries.length) atBoundary(boundaries[bi++]!);
  // Convert reverse cumulative marks into forward increments between successive changes of exposure.
  for (const row of ledger.reverse()) for (const b of row.basis ?? []) {
    const later = b.marketSinceLastMove;
    b.marketSinceLastMove = (laterMarket.get(b.token) ?? 0) - later;
    laterMarket.set(b.token, later);
  }
  return { network: net, snapshots: snapshots.sort((a, b) => a.time - b.time), months: M, expected, ledger, usage: [...usage.values()], unmodeledRates: unmodeled, snapped, unpricedTokens: [...unpriced] };
}
