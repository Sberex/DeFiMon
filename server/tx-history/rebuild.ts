import type { HistoryPlace } from '../../src/networks.js';
import type { NetworkId } from '../../src/types.js';
import type { StatementLine } from '../../src/manifest.js';
import type { AnchorRate } from './anchor.js';
import { MAX_INTEREST_APR } from './limits.js';
import type { MeasuredAmount } from './onchain.js';
import type { PriceBook } from './prices.js';
import { isYieldbasis, type Growth, type PoolResets } from './yieldbasis.js';
import { MERKL_LOCATION as MERKL, holdingKey, splitKey, type InterpretedTx, type Location, type Party } from './types.js';
import { moneyLine } from './unseen.js';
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
  /** Fixed yield of PTs earned day by day, and the cost of YTs used up (negative). Older views count both in `market`. */
  fixed: number;
  counts: Record<string, number>; liquidations: number;
}
export const emptyMonth = (): MonthBuckets => ({ interestEarned: 0, interestPaid: 0, savingsYield: 0, market: 0, moneyInOut: 0, rewards: 0, swaps: 0, gas: 0, liquidationUsd: 0, unresolved: 0, poolAdjustments: [], nativeCheck: 0, smartVault: 0, fixed: 0, counts: {}, liquidations: 0 });
/**
 * A balance the replay could not explain at a month start: the chain says `amount` less (or more, when negative) was
 * held than the transactions add up to. The replay continues from the chain's figure, so the difference is left in
 * Not classified for the month that starts at `time`.
 */
export interface BalanceGap { time: number; network: NetworkId; location: string; token: string; amount: number; usd: number | null }
export interface HoldingsSnapshot { time: number; holdings: Record<string, number>; valueUsd: number; unpriced: string[] }
/** Net exposure immediately before the trade, and price P&L since the last movement. */
export interface BasisChange { token: string; before: number; delta: number; marketSinceLastMove: number }
export interface LedgerRow { /** An exchange names only that it happened within this many seconds before `time`. */ within?: number; basis?: BasisChange[]; gasUsd?: number; principalUsd?: number; incomplete?: boolean; network: HistoryPlace; hash: string; time: number; category: string; valueUsd: number; changes: { location: string; token: string; amount: number; /** Which side of the position moved: owned (+) or owed (−). */ side?: number; /** At the day's price. */ usd?: number }[]; notes: string[]; bridgeGuid?: string; otherNetwork?: string; party?: Party; /** The statement line this row's amount was booked on (its gas has its own line). */ line?: StatementLine; attack?: { bot: string; before: string; after: string; usd: number }; looked?: boolean; allowed?: number }
/** One statement line of one position or wallet coin in one month (DeFiMon Manifest). `inside`: it changed the value of what is held there. */
export interface BookedLine { month: string; network: HistoryPlace; location: string; token: string; line: StatementLine; usd: number; inside: boolean }
/** Per month, position and token: USD-seconds held (signed: debt negative) and USD earned (+) or paid (−). */
export interface PositionUsage { month: string; network: HistoryPlace; location: string; token: string; usdSeconds: number; earnedUsd: number; yieldUsd: number }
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
  /** Loans, deposits and wallet tokens read on chain at month starts: time → location → token → amount (debt negative). */
  measuredAt?: Map<number, Map<string, Map<string, MeasuredAmount>>>;
  /** Pendle tokens: USD one token earns (PT) or uses up (YT) between two times, at the rate locked in when it was bought. */
  fixedYields?: Map<string, { line: 'fixed-yield' | 'bought-yield'; usd(from: number, to: number): number }>;
  /** Merkl campaign APR (percent) on each position's supplied side at the anchor: `${network}|${location}` → APR. */
  rewardsApr?: Map<string, number>;
  /** Pool positions whose result is booked where a period ends (`t:<time>` or a transaction): what the period began with plus what was moved in it. */
  resets?: PoolResets;
  /** Rewards that wait at a protocol: how fast they grew between two readings. */
  growth?: Map<string, Growth[]>;
}
export interface RebuildResult {
  network: HistoryPlace; snapshots: HoldingsSnapshot[]; months: Record<string, MonthBuckets>; ledger: LedgerRow[]; usage: PositionUsage[];
  /** Forecast at each month start, as yearly USD: balances × rates that day; yield-bearing tokens at their last-30-day growth. */
  expected: Record<string, { supply: number; borrow: number; yield: number }>;
  /** Balances the transactions do not explain, and how many balances were read on chain at month starts. */
  gaps: BalanceGap[]; measured: { read: number; failed: number };
  /** The statement's lines by month, position and token, and the positions whose month-start balance was read on chain. */
  lines: BookedLine[]; counted: Set<string>;
  /** Money put into a position minus money taken out, at the day's prices: `<month>|<location>` → USD. */
  paid: Map<string, number>;
  /** By month: what an exchange held when DeFiMon first saw it. */ joined?: Record<string, number>;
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
  const booked = new Map<string, BookedLine>(), counted = new Set<string>();
  /** Adds an amount to a line of the statement, at the position or coin it belongs to. */
  const book = (t: number, location: string, token: string, line: StatementLine, usd: number, inside = true) => {
    if (!usd) return;
    // What stays unexplained keeps its ins and outs apart, so that two gaps can never cancel out of sight.
    const k = `${monthOf(t)}|${location}|${token}|${line}|${inside}|${line === 'not-classified' ? Math.sign(usd) : ''}`, b = booked.get(k);
    if (b) b.usd += usd; else booked.set(k, { month: monthOf(t), network: net, location, token, line, usd, inside });
  };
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
    if (/^univ[34]:/.test(location) || location.startsWith('held:') || location.startsWith('rysk:') || location === 'wallet' || location === 'pending' || location === MERKL || location.startsWith('redeem:') || isYieldbasis(location)) return 0;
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
  // Interest booked per holding since the last month start, and the USD-seconds it was earned (or owed) on.
  const accrued = new Map<string, { interest: number; usdSeconds: number }>();
  const gaps: BalanceGap[] = [], measured = { read: 0, failed: 0 };
  const earn = (mo: string, location: string, token: string, part: { usdSeconds?: number; interest?: number; yield?: number }) => {
    const k = `${mo}|${location}|${token}`, u = usage.get(k) ?? { month: mo, network: net, location, token, usdSeconds: 0, earnedUsd: 0, yieldUsd: 0 };
    u.usdSeconds += part.usdSeconds ?? 0; u.earnedUsd += (part.interest ?? 0) + (part.yield ?? 0); u.yieldUsd += part.yield ?? 0; usage.set(k, u);
  };
  function stepBack(t1: number, t0: number) {
    let t = t1;
    while (t > t0) {
      const ta = Math.max(t0, t - DAY), dt = t - ta, m = month(t - 1), mo = monthOf(t - 1);
      const unclaimed = H.get(merklKey) ?? 0;
      if (unclaimed > 1e-9) { const earned = Math.min(unclaimed, rewardRate(t) * dt); H.set(merklKey, unclaimed - earned); m.rewards += earned; book(t - 1, MERKL, 'usd', 'rewards', earned); }
      for (const [k, list] of input.growth ?? []) {
        let grown = 0; for (const g of list) grown += Math.max(0, Math.min(g.to, t) - Math.max(g.from, ta)) * g.perSecond;
        const { location, token } = splitKey(k), p = grown ? price(token, t) : null; if (!grown) continue;
        H.set(k, (H.get(k) ?? 0) - grown);
        if (p !== null) { m.rewards += grown * p; book(t - 1, location, token, 'rewards', grown * p); }
      }
      for (const [k, v] of H) {
        if (Math.abs(v) < 1e-12) continue;
        const { location, token } = splitKey(k);
        if (token === 'usd') continue;
        const r = rate(k, ta, v), vb = v / (1 + r * dt / YEAR), p1 = price(token, t), p0 = price(token, ta);
        if (p1 !== null) {
          const interest = (v - vb) * p1;
          if (v > 0) m.interestEarned += interest; else m.interestPaid += interest;
          book(t - 1, location, token, v > 0 ? 'deposit-interest' : 'loan-interest', interest);
          let yieldPart = 0;
          if (p0 !== null) {
            const k1 = prices.rate(net, token, t), k0 = prices.rate(net, token, ta);
            if (k1 && k0) yieldPart = vb * p1 * (1 - k0 / k1);
            const term = v > 0 ? input.fixedYields?.get(token) : undefined, fixedPart = term ? vb * term.usd(ta, t) : 0;
            const change = vb * (p1 - p0) - yieldPart - fixedPart;
            m.savingsYield += yieldPart; m.fixed += fixedPart; m.market += change;
            book(t - 1, location, token, 'savings-yield', yieldPart); if (term) book(t - 1, location, token, term.line, fixedPart); book(t - 1, location, token, 'price', change);
            laterMarket.set(token, (laterMarket.get(token) ?? 0) + change);
          }
          if (location !== 'wallet' && location !== 'pending' && !input.growth?.has(k)) {
            earn(mo, location, token, { usdSeconds: v * p1 * dt, interest, yield: yieldPart });
            const run = accrued.get(k) ?? { interest: 0, usdSeconds: 0 };
            run.interest += interest; run.usdSeconds += v * p1 * dt; accrued.set(k, run);
          }
        }
        H.set(k, vb);
      }
      t = ta;
    }
  }
  const boundaries = [...input.boundaries].sort((a, b) => b - a).filter(b => b < input.anchorTime);
  const oldest = Math.min(...input.boundaries);
  /** Books what a pool made in the period that ends here, at this moment's price, and goes on with what the period had without it. */
  const endPeriods = (point: string, t: number, bookedAt: number) => {
    for (const [location, target] of input.resets?.get(point) ?? []) {
      const amounts = new Map([...H].filter(([k]) => splitKey(k).location === location)); for (const token of target.keys()) { const k = holdingKey(net, location, token); if (!amounts.has(k)) amounts.set(k, 0); }
      const parts = [...amounts].map(([k, v]) => { const { token } = splitKey(k), diff = v - (target.get(token) ?? 0); return { k, token, diff, usd: Math.abs(diff) < 1e-12 ? 0 : (p => p === null ? null : diff * p)(price(token, t)) }; });
      if (parts.some(p => p.usd === null)) continue;
      const change = parts.reduce((s, p) => s + p.usd!, 0), m = month(bookedAt);
      m.smartVault += change; m.poolAdjustments.push({ location, change, closed: !point.startsWith('t:') });
      counted.add(`${monthOf(bookedAt)}|${location}`); book(bookedAt, location, '', 'pool-result', change);
      for (const p of parts) { const v = target.get(p.token) ?? 0; if (Math.abs(v) > 1e-12) H.set(p.k, v); else H.delete(p.k); }
    }
  };
  let tcur = input.anchorTime, bi = 0;
  snap(input.anchorTime); endPeriods(`t:${input.anchorTime}`, input.anchorTime, input.anchorTime);
  const closeTime = new Map<string, number>(), snapped: RebuildResult['snapped'] = [], ledger: LedgerRow[] = [];

  const atBoundary = (b: number) => {
    stepBack(tcur, b); tcur = b;
    const actual = input.nativeAt?.get(b), nk = holdingKey(net, 'wallet', 'native');
    if (actual !== undefined) { const diff = (H.get(nk) ?? 0) - actual, p = price('native', b); if (p !== null) { month(b).nativeCheck += diff * p; book(b, 'wallet', 'native', 'not-classified', diff * p); } H.set(nk, actual); }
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
      counted.add(`${monthOf(b)}|${location}`); book(b, location, '', 'pool-result', diff);
      for (const k of keys) H.delete(k);
      for (const [token, amount] of real) H.set(holdingKey(net, location, token), amount);
    }
    // Loans, deposits and wallet tokens: the chain's balance replaces the replayed one. On a loan or a deposit the
    // difference is interest the posted rates missed (interest = closing − opening − what was moved). A coin that can
    // only move in a transaction, or an amount no interest rate can explain, is left as Not classified.
    for (const [location, real] of input.measuredAt?.get(b) ?? []) if (!tradedInBands(location, real, b)) for (const [token, { amount, accrues }] of real) {
      const key = holdingKey(net, location, token), replayed = H.get(key) ?? 0;
      if (amount === null) { if (Math.abs(replayed) > 1e-9) measured.failed++; continue; }
      if (Math.abs(replayed) > 1e-9 || Math.abs(amount) > 1e-9) measured.read++;
      counted.add(`${monthOf(b)}|${location}`);
      const diff = replayed - amount;
      if (Math.abs(amount) > 1e-12) H.set(key, amount); else H.delete(key);
      if (Math.abs(diff) <= 1e-9 * Math.max(1, Math.abs(replayed), Math.abs(amount))) continue;
      const p = price(token, b), run = accrued.get(key) ?? { interest: 0, usdSeconds: 0 };
      if (p !== null && accrues && isInterest(diff * p, run)) {
        const m = month(b), debt = run.usdSeconds < 0 || (!run.usdSeconds && replayed + amount < 0); if (debt) m.interestPaid += diff * p; else m.interestEarned += diff * p;
        book(b, location, token, debt ? 'loan-interest' : 'deposit-interest', diff * p);
        earn(monthOf(b), location, token, { interest: diff * p });
      } else { gaps.push({ time: b, network: net, location, token, amount: diff, usd: p === null ? null : diff * p }); if (p !== null) book(b, location, token, 'not-classified', diff * p); }
    }
    accrued.clear();
    snap(b); endPeriods(`t:${b}`, b, b - 1);
  };
  /**
   * A Curve loan's collateral is traded in price bands while it is pledged, without a transaction of the wallet. When the
   * chain shows less or more of it than the replay, the whole difference on that loan is a pool result, not interest.
   */
  function tradedInBands(location: string, real: Map<string, MeasuredAmount>, b: number) {
    if (!location.startsWith('curve-loan:')) return false;
    const parts = [...real].map(([token, m]) => ({ key: holdingKey(net, location, token), amount: m.amount, accrues: m.accrues, price: price(token, b) })).map(p => ({ ...p, replayed: H.get(p.key) ?? 0 }));
    if (parts.some(p => p.amount === null || p.price === null) || !parts.some(p => !p.accrues && p.amount! > 0 && Math.abs(p.replayed - p.amount!) > 1e-6 * p.amount!)) return false;
    const change = parts.reduce((s, p) => s + (p.replayed - p.amount!) * p.price!, 0), closed = !Object.keys(snapshots.at(-1)!.holdings).some(k => splitKey(k).location === location);
    for (const p of parts) { if (p.amount) H.set(p.key, p.amount); else H.delete(p.key); measured.read++; }
    month(b).smartVault += change; month(b).poolAdjustments.push({ location, change, closed });
    counted.add(`${monthOf(b)}|${location}`); book(b, location, '', 'pool-result', change);
    return true;
  }
  /** Whether a balance difference can be interest: right direction (or a rounding-sized amount) and a believable rate. */
  function isInterest(usd: number, run: { interest: number; usdSeconds: number }) {
    const total = run.interest + usd, size = Math.abs(run.usdSeconds), small = Math.max(1, 0.0005 * size / (30 * DAY));
    if (Math.abs(usd) <= small && Math.abs(total) <= small) return true;
    if (Math.abs(total) > small && Math.sign(total) !== Math.sign(run.usdSeconds)) return false;
    return Math.abs(total) <= MAX_INTEREST_APR * size / YEAR + small;
  }
  /**
   * Interest the rates missed on a position that was opened here, booked on the side it belongs to (a loan costs less or
   * more, a deposit earns more or less). It covers the time up to the next balance counted on chain, else the whole life.
   */
  const spread = (key: string, amountUsd: number, from: number, debt: boolean) => {
    const { location, token } = splitKey(key), counted = boundaries[bi - 1], closed = closeTime.get(key) ?? input.anchorTime;
    const isCounted = counted !== undefined && typeof input.measuredAt?.get(counted)?.get(location)?.get(token)?.amount === 'number', to = isCounted ? Math.min(counted, closed) : closed;
    for (let t = from; t < Math.max(to, from + 1); t += DAY) {
      const t2 = Math.min(to, t + DAY), part = to > from ? amountUsd * (t2 - t) / (to - from) : amountUsd;
      if (debt) month(t).interestPaid += part; else month(t).interestEarned += part;
      book(t, location, token, debt ? 'loan-interest' : 'deposit-interest', part);
      earn(monthOf(t), location, token, { interest: part });
    }
  };
  const paid = new Map<string, number>();
  /** Where most of a transaction's money moved, apart from the wallet itself. */
  const placeOf = (e: InterpretedTx) => {
    const moved = new Map<string, number>();
    for (const [k, v] of e.deltas) { const { location, token } = splitKey(k); if (location !== 'wallet' && location !== 'pending') moved.set(location, (moved.get(location) ?? 0) + Math.abs(v * (price(token, e.timestamp) ?? 0))); }
    return [...moved].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 'wallet';
  };
  const events = [...input.events].sort((a, b) => b.block - a.block || b.index - a.index);
  const firstUse = new Map<string, InterpretedTx>(); for (const e of events) for (const k of e.deltas.keys()) firstUse.set(splitKey(k).location, e);
  for (const e of events) {
    if (e.timestamp > input.anchorTime) continue;
    while (bi < boundaries.length && boundaries[bi]! > e.timestamp) atBoundary(boundaries[bi++]!);
    if (e.timestamp < oldest) break;
    stepBack(tcur, e.timestamp); tcur = e.timestamp;
    const sides = new Map<string, number>(); let dv = 0, missing = e.notes.includes('Unresolved liquidation reserves') || e.notes.includes('Unmatched V3 liquidity transfer');
    const netMoves = new Map<string, number>();
    const gasPrice = e.gasNative ? price('native', e.timestamp) : 0;
    const gasUsd = (e.gasNative ?? 0) * (gasPrice ?? 0);
    if (gasPrice === null) missing = true;
    for (const [k, v] of e.deltas) {
      const { location, token } = splitKey(k), p = price(token, e.timestamp);
      if (p !== null) dv += v * p;
      else missing = true;
      netMoves.set(token, (netMoves.get(token) ?? 0) + v);
      const before = H.get(k) ?? 0; sides.set(k, Math.abs(before) > 1e-9 ? before : before - v);
      if (Math.abs(before) < 1e-9 && !closeTime.has(k)) closeTime.set(k, e.timestamp);
      const after = before - v; H.set(k, after);
      // A lending position opened here (no earlier transaction touched it): what is left is interest the rate model missed; spread it over the position's life.
      if (firstUse.get(location) === e && !/^(univ[34]|yieldbasis(-waiting)?):/.test(location) && input.locations.get(location)?.kind !== 'smart-vault' && !e.notes.includes('Liquidation') && location !== 'wallet' && Math.abs(after) > 1e-12 && Math.abs(after) < 0.03 * Math.abs(v)) {
        const others = [...H].filter(([key]) => key !== k && splitKey(key).location === location);
        const collateralLeft = others.filter(([key, x]) => x > 0 && rate(key, e.timestamp, x) === 0);
        if (collateralLeft.every(([, x]) => Math.abs(x) < 1e-6) && [...e.deltas].some(([key, x]) => splitKey(key).location === location && x < 0) && p !== null) {
          spread(k, after * p, e.timestamp, (accrued.get(k)?.usdSeconds ?? v) < 0);
          snapped.push({ location, token, amount: after, time: e.timestamp }); H.set(k, 0);
        }
      }
      if (Math.abs(H.get(k) ?? 0) < 1e-9) closeTime.delete(k);
    }
    endPeriods(e.hash, e.timestamp, e.timestamp);
    for (const id of e.opened) {
      const keys = [...H].filter(([key, x]) => splitKey(key).location === id && Math.abs(x) > 1e-12).map(([key]) => key);
      if (!keys.length) continue;
      // Before mint, this NFT held no assets. Its residual is a pool
      // adjustment (inventory changes and fees), never lending interest.
      if (/^univ[34]:/.test(id) || input.locations.get(id)?.kind === 'smart-vault') {
        const amounts = new Map(keys.map(k => [k, H.get(k)!]));
        const { s, miss } = value(amounts, e.timestamp);
        if (miss.length) missing = true;
        else {
          const closed = !Object.keys(snapshots.at(-1)!.holdings).some(k => splitKey(k).location === id);
          month(e.timestamp).poolAdjustments.push({location: id, change: s, closed});
          if (id.startsWith('univ')) month(e.timestamp).swaps += s; else month(e.timestamp).smartVault += s;
          book(e.timestamp, id, '', 'pool-result', s);
        }
        for (const key of keys) H.delete(key);
        continue;
      }
      for (const key of keys) {
        const val = (H.get(key) ?? 0) * (price(splitKey(key).token, e.timestamp) ?? 0);
        spread(key, val, e.timestamp, (accrued.get(key)?.usdSeconds ?? e.deltas.get(key) ?? val) < 0);
        snapped.push({ location: id, token: 'usd', amount: val, time: e.timestamp }); H.set(key, 0);
      }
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
    // Every coin of a reward stands on its own: one without a price does not hide the others (it is listed as unpriced).
    const incomplete = (missing && !(c === 'Reward' && gasPrice !== null && moves.some(([token, v]) => v > 0 && price(token, e.timestamp) !== null))) || (oneSided && Math.abs(principalUsd) > 1e-8);
    // The position this transaction was for: its gas and swap cost belong there, not to the wallet's coins (rule 25).
    const place = placeOf(e), here = (line: StatementLine, usd: number) => book(e.timestamp, place, '', line, usd, false);
    here('gas', -gasUsd);
    const line: StatementLine = incomplete ? !missing && c === 'Swap' && e.party?.contract ? 'unseen' : 'not-classified' : liquidation ? 'liquidation' : c === 'Transfer in' || c === 'Transfer out' || c === 'Bridge' ? moneyLine(e, principalUsd) : c === 'Reward' ? 'rewards' : e.option === 'sold' ? 'option-premium' : e.option === 'ended' ? 'option-settlement' : 'swap-cost';
    // Money a bot took by trading around the swap has its own line; the rest of the difference is swap cost (rule 26).
    const attackedUsd = line === 'swap-cost' && e.attack ? e.attack.lost.reduce((s, x) => s + x.amount * (price(x.token, e.timestamp) ?? 0), 0) : 0;
    if (attackedUsd) here('mev', -attackedUsd);
    here(line, principalUsd + attackedUsd);
    for (const [k, v] of e.deltas) { const { location, token } = splitKey(k), p = price(token, e.timestamp); if (p !== null) paid.set(`${monthOf(e.timestamp)}|${location}`, (paid.get(`${monthOf(e.timestamp)}|${location}`) ?? 0) + v * p); }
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
    ledger.push({ network: net, hash: e.hash, time: e.timestamp, category: c, basis, incomplete, principalUsd, gasUsd, valueUsd: dv, changes: [...e.deltas].map(([k, amount]) => { const s = splitKey(k); const p = price(s.token, e.timestamp); return { location: s.location, token: s.token, amount, side: sides.get(k) ?? amount, ...(p === null ? {} : { usd: amount * p }) }; }), notes: e.notes, line, ...(e.bridgeGuid ? { bridgeGuid: e.bridgeGuid } : {}), ...(e.otherNetwork ? { otherNetwork: e.otherNetwork } : {}), ...(e.party ? { party: e.party } : {}), ...(attackedUsd ? { attack: { bot: e.attack!.bot, before: e.attack!.before, after: e.attack!.after, usd: attackedUsd } } : {}), ...(e.looked !== undefined ? { looked: e.looked } : {}), ...(e.allowed !== undefined ? { allowed: e.allowed } : {}) });
  }
  while (bi < boundaries.length) atBoundary(boundaries[bi++]!);
  // Convert reverse cumulative marks into forward increments between successive changes of exposure.
  for (const row of ledger.reverse()) for (const b of row.basis ?? []) {
    const later = b.marketSinceLastMove;
    b.marketSinceLastMove = (laterMarket.get(b.token) ?? 0) - later;
    laterMarket.set(b.token, later);
  }
  return { network: net, snapshots: snapshots.sort((a, b) => a.time - b.time), months: M, expected, ledger, lines: [...booked.values()], paid, counted, gaps, measured, usage: [...usage.values()], unmodeledRates: unmodeled, snapped, unpricedTokens: [...unpriced] };
}
