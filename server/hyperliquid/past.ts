import parameters from '../../config/config.json' with { type: 'json' };
import type { NetworkId } from '../../src/types.js';
import type { Info } from './client.js';
import { LIMITS, type VaultDetails } from './reader.js';
import { leaderPartAt, type VaultMove } from './vaults.js';
/**
 * What a wallet held on Hyperliquid's own exchange at past moments. The exchange answers for the present only, and old
 * HyperEVM blocks do not know it either, so this comes from Hyperliquid's record of each account (`portfolio`): its value
 * and its profit so far, about twice a day for the last 30 days and about once a week before. Between two saved points the
 * value changes by the money that moved, which is known to the second, and by profit, of which only the total is known.
 * Where that total is large, the open positions and their hourly prices say how it was spread.
 */
/** Seconds and USDC. The value lies between `low` and `high` as far as the records tell. */
export interface PastValue { time: number; usdc: number; low: number; high: number }
/** Money into (+) or out of (−) the wallet's accounts together. */
export interface PastMove {
  time: number; usdc: number; coin: string; amount: number; hash: string; /** The account at the other end. Null for Hyperliquid's old bridge to Arbitrum. */ other: string | null;
  /** Over Hyperliquid's own route from or to a network. */ bridge: boolean; /** That network, when the record says which. */ network: NetworkId | null; /** The record only says that it happened within this many seconds before `time`. */ within?: number; /** Payments added up in this one. */ count: number; /** No payment that DeFiMon can see, but a change of the value that nothing else explains. */ unexplained?: true;
}
export interface ExchangePast {
  values: PastValue[]; moves: PastMove[]; /** The record of each account: its values, its profit so far and every payment. */ accounts?: { points: { time: number; value: number; profit: number; trading: number }[]; moves: { time: number; within: number; usdc: number; hash: string }[] }[];
  /** The vault leaders' unpaid part of the profit at each moment asked for, in USDC. Hyperliquid's records hold it; the wallet would not get it. Without an entry it is not known. */ leaders: Map<number, number>;
}
/** A vault share of the closing check: Hyperliquid's own figure and what was paid for it. */
export interface PastVault { account: string; address: string; fee: number; equity: number; paid: number }
export interface PastRequest {
  wallet: string; /** Its accounts counted at the closing check. Those that are empty by now are found here. */ accounts: string[];
  /** Moments to value, in seconds. */ times: number[]; /** Vault shares with a leader who takes a part, and the moments to work that part out for. */ vaults?: PastVault[]; leaderTimes?: number[]; /** First and last second of the report. */ from: number; end: number;
  /** Waits between requests, given their weight. Hyperliquid allows 1,200 a minute from one address. */ pause?: (weight: number) => Promise<void>;
}
type Series = [string, { accountValueHistory: [number, string][]; pnlHistory: [number, string][] }][];
interface Delta { type: string; vault?: string; requestedUsd?: string; basis?: string; usdc?: string; usdcValue?: string; amount?: string; fee?: string; user?: string; destination?: string; token?: string; feeToken?: string }
interface LedgerItem { time: number; hash: string; delta: Delta }
interface Fill { time: number; tid: number; coin: string; px: string; sz: string; side: 'A' | 'B'; startPosition: string; fee: string }
interface Funding { time: number; delta: { coin: string; szi: string; usdc: string; nSamples?: number | null } }
interface Point { time: number; usdc: number; profit: number }

const HOUR = 3_600_000, DAY = 24 * HOUR;
const num = (v: unknown) => { const n = Number(v); if (v === null || v === undefined || !Number.isFinite(n)) throw new Error('Hyperliquid gave a number that cannot be read'); return n; };
/** Hyperliquid's own ends of its routes: one system address per coin, HYPE's, and Circle's contract for USDC. */
const ROUTES = /^0x(?:20{31}[0-9a-f]{8}|2{40}|6b9e773128f453f5c2c60935ee2de2cbc5390a24)$/;
/** USDC goes on from there to any network of Circle's; every other coin arrives on HyperEVM. */
const routeOf = (other: string | null, coin: string): NetworkId | null => other === null ? 'arbitrum' : coin === 'USDC' ? null : 'hyperevm';
/** Single small payments from others (one test wallet got 1,099 in a month) become one move a month. */
const SMALL_USDC = parameters.hyperliquid.smallPaymentUsdc;
/** Profit that is worth spreading by positions and prices instead of evenly. */
const worthLooking = (profit: number, value: number) => Math.abs(profit) > Math.max(parameters.hyperliquid.spreadProfitUsdc, Math.abs(value) * parameters.hyperliquid.spreadProfitPercent / 100);
const MOST = { fundingPages: 40, fillPages: 10, coins: 100 };

/** USDC into (+) or out of (−) one account. Lending, staking and vault deposits stay inside its value. */
function moved(d: Delta, account: string): { usdc: number; coin: string; amount: number; other: string | null } {
  const user = d.user?.toLowerCase() ?? null, to = d.destination?.toLowerCase() ?? null;
  const inUsdc = (usdc: number, other: string | null) => ({ usdc, coin: 'USDC', amount: usdc, other });
  if (d.type === 'deposit') return inUsdc(num(d.usdc), null);
  if (d.type === 'withdraw') return inUsdc(-num(d.usdc) - num(d.fee ?? 0), null);
  if (!['send', 'spotTransfer', 'internalTransfer', 'subAccountTransfer'].includes(d.type) || user === to) return inUsdc(0, null);
  const usdc = num(d.usdcValue ?? d.usdc), fee = !d.feeToken || d.feeToken === 'USDC' ? num(d.fee ?? 0) : 0, coin = d.token?.split(':')[0] ?? 'USDC', amount = num(d.amount ?? d.usdc);
  return to === account ? { usdc, coin, amount, other: user } : user === account ? { usdc: -usdc - fee, coin, amount: -amount - (coin === 'USDC' ? fee : 0), other: to } : inUsdc(0, null);
}
/** The two saved points around a moment, from the closest-spaced record that has both. */
function around(series: Point[][], at: number): [Point, Point] | null {
  let best: [Point, Point] | null = null;
  for (const points of series) {
    const next = points.findIndex(p => p.time > at); if (next < 0) continue;
    // Before its first point the account was not used: only transfers can have changed it.
    const hi = points[next]!, lo = points[next - 1] ?? { time: at, usdc: NaN, profit: hi.profit };
    if (!best || (Number.isNaN(best[0].usdc) && !Number.isNaN(lo.usdc)) || (!Number.isNaN(lo.usdc) && hi.time - lo.time < best[1].time - best[0].time)) best = [lo, hi];
  }
  return best;
}

/** The four records of an account as one. Each counts its profit from its own first point, and all of them end now. */
function joined(series: Point[][]) {
  const all = new Map<number, Point>(), now = series.at(-1)?.at(-1)?.profit ?? 0;
  for (const points of [...series].reverse()) { const lift = now - (points.at(-1)?.profit ?? 0); for (const p of points) all.set(p.time, { ...p, profit: p.profit + lift }); }
  return [...all.values()].sort((a, b) => a.time - b.time).map(p => ({ time: Math.floor(p.time / 1000), value: p.usdc, profit: p.profit, trading: p.profit }));
}
export async function readExchangePast(info: Info, { wallet, accounts, times, vaults = [], leaderTimes = times, from, end, pause = async () => {} }: PastRequest): Promise<ExchangePast | null> {
  const ask = async <T,>(request: Parameters<Info>[0], weight: (answer: T) => number = () => 20) => { const answer = await info<T>(request); await pause(weight(answer)); return answer; };
  const many = <T,>(rows: T[]) => 20 + Math.ceil(rows.length / 20);
  const seriesOf = async (user: string) => {
    const all = new Map(await ask<Series>({ type: 'portfolio', user }));
    return ['day', 'week', 'month', 'allTime'].map(k => { const s = all.get(k), profit = new Map(s?.pnlHistory ?? []); return (s?.accountValueHistory ?? []).map(([time, usdc]): Point => ({ time, usdc: num(usdc), profit: num(profit.get(time)) })); });
  };
  const main = wallet.toLowerCase(), counted = new Set(accounts.map(a => a.toLowerCase()));
  // A vault's money belongs to its depositors, and an address Hyperliquid does not know has no past.
  if (!counted.size && ['vault', 'missing'].includes((await ask<{ role?: string }>({ type: 'userRole', user: main }, () => 60)).role ?? '')) return null;
  const subs = (await ask<{ subAccountUser: string }[] | null>({ type: 'subAccounts', user: main }) ?? []).map(s => s.subAccountUser.toLowerCase()), read = [...counted].filter(a => a !== main).length;
  const records = new Map<string, Point[][]>();
  for (const a of new Set([main, ...subs, ...counted])) {
    const s = await seriesOf(a), all = s.at(-1)!; if (!all.some(p => Math.abs(p.usdc) >= 1)) continue;
    if (!counted.has(a) && Math.abs(all.at(-1)!.usdc) >= 1) {
      // The closing check counts the largest sub-accounts only. The past of the others stays out as well.
      if (a !== main && read >= LIMITS.subAccounts) continue;
      throw new Error('An account on Hyperliquid was not read at the closing check');
    }
    counted.add(a); records.set(a, s);
  }
  if (!records.size) return null;

  const kept: NonNullable<ExchangePast['accounts']> = [], first = from * 1000, last = end * 1000, values = times.map((time): PastValue => ({ time, usdc: 0, low: 0, high: 0 })), moves: PastMove[] = [], small = new Map<string, PastMove>(), leaders = new Map<number, number>(leaderTimes.map(t => [t, 0]));
  for (const [account, series] of records) {
    const brackets = times.map(t => around(series, t * 1000)), own = vaults.filter(v => v.account.toLowerCase() === account), since = Math.min(first, ...brackets.flatMap(b => b ? [b[0].time] : []), ...(own.length ? leaderTimes.map(t => t * 1000) : []));
    const ledger = new Map<string, LedgerItem>();
    for (let next = since; ;) {
      const page = await ask<LedgerItem[]>({ type: 'userNonFundingLedgerUpdates', user: account, startTime: next, endTime: Date.now() }, many), before = ledger.size;
      for (const x of page) ledger.set(`${x.time}:${x.hash}:${JSON.stringify(x.delta)}`, x);
      if (page.length < 500 || ledger.size === before) break;
      next = page.at(-1)!.time;
    }
    for (const v of own) {
      const record = (await ask<VaultDetails>({ type: 'vaultDetails', vaultAddress: v.address, user: account })).portfolio, shares = [...ledger.values()].filter(x => x.delta.vault?.toLowerCase() === v.address.toLowerCase()).flatMap(({ time, delta: d }): VaultMove[] =>
        d.type === 'vaultDeposit' ? [{ time, vault: v.address, usdc: num(d.usdc), paid: num(d.usdc) }] : d.type === 'vaultWithdraw' ? [{ time, vault: v.address, usdc: -num(d.requestedUsd), paid: -num(d.basis) }] : []);
      for (const t of leaderTimes) { const part = leaderPartAt({ ...v, record }, shares, t * 1000); if (part === null) leaders.delete(t); else if (leaders.has(t)) leaders.set(t, leaders.get(t)! + part); }
    }
    const flows = [...ledger.values()].map(x => ({ ...x, ...moved(x.delta, account) })).filter(x => x.usdc).sort((a, b) => a.time - b.time);
    kept.push({ points: joined(series), moves: flows.map(x => ({ time: Math.floor(x.time / 1000), within: 0, usdc: x.usdc, hash: x.hash })) });
    const flow = (from: number, to: number) => flows.reduce((s, x) => s + (x.time > from && x.time <= to ? x.usdc : 0), 0);
    for (const [i, bracket] of brackets.entries()) {
      if (!bracket) continue;
      // A payment in the very second belongs to the month that begins.
      const at = times[i]! * 1000, [lo, hi] = bracket, start = Number.isNaN(lo.usdc) ? hi.usdc - flow(at - 1, hi.time) : lo.usdc + flow(lo.time, at - 1), gain = Number.isNaN(lo.usdc) ? 0 : hi.usdc - lo.usdc - flow(lo.time, hi.time);
      const part = hi.time > lo.time ? (at - lo.time) / (hi.time - lo.time) : 0;
      let low = start, high = start + gain;
      if (worthLooking(gain, start)) {
        const looked = await spread(ask, account, lo.time, at, hi.time).catch(() => null);
        // Counted forward from the point before, and backward from the point after. What the two disagree on stays open.
        if (looked && Math.abs(gain - looked[0] - looked[1]) < Math.abs(gain)) { low = start + looked[0]; high = start + gain - looked[1]; }
      }
      const v = values[i]!; v.usdc += low + (high - low) * part; v.low += Math.min(low, high); v.high += Math.max(low, high);
    }
    for (const x of flows) {
      if (x.time < first || x.time > last || x.other && counted.has(x.other)) continue;
      const move: PastMove = { time: Math.floor(x.time / 1000), usdc: x.usdc, coin: x.coin, amount: x.amount, hash: x.hash, other: x.other, bridge: x.other === null || ROUTES.test(x.other), network: null, count: 1 };
      if (move.bridge) move.network = routeOf(x.other, x.coin);
      if (move.bridge || Math.abs(x.usdc) >= SMALL_USDC) { moves.push(move); continue; }
      const key = `${new Date(x.time).toISOString().slice(0, 7)}|${x.other}|${x.coin}|${Math.sign(x.usdc)}`, sum = small.get(key);
      if (sum) Object.assign(sum, { usdc: sum.usdc + x.usdc, amount: sum.amount + x.amount, count: sum.count + 1, time: move.time, hash: x.hash }); else small.set(key, move);
    }
  }
  return { values, moves: [...moves, ...small.values()].sort((a, b) => a.time - b.time), leaders, accounts: kept };
}

/**
 * Profit of the open trading positions before and after a moment between two points. Trades are used from the first one
 * Hyperliquid still lists (it keeps about the latest 10,000); before it, the position sizes in the funding record, which
 * for older days are the day's average.
 */
async function spread(ask: <T>(request: Parameters<Info>[0], weight?: (answer: T) => number) => Promise<T>, user: string, lo: number, at: number, hi: number): Promise<[number, number] | null> {
  const many = <T,>(rows: T[]) => 20 + Math.ceil(rows.length / 20), sizes = new Map<string, { from: number; to: number; coin: string; size: number; paid: number }>(), fills = new Map<number, Fill>();
  const perp = (coin: string) => !/^[@#+]|\//.test(coin);
  for (let from = lo - DAY, page = 0; ; page++) {
    if (page >= MOST.fundingPages) return null;
    const rows = await ask<Funding[]>({ type: 'userFunding', user, startTime: from, endTime: hi }, many), before = sizes.size;
    for (const { time, delta: d } of rows) sizes.set(`${time}|${d.coin}`, { from: time, to: time + (d.nSamples ? DAY : HOUR), coin: d.coin, size: num(d.szi), paid: num(d.usdc) });
    if (rows.length < 500 || sizes.size === before) break;
    from = rows.at(-1)!.time;
  }
  for (let from = lo, page = 0; page < MOST.fillPages; page++) {
    const rows = await ask<Fill[]>({ type: 'userFillsByTime', user, startTime: from, endTime: hi }, many), before = fills.size;
    for (const f of rows) if (perp(f.coin)) fills.set(f.tid, f);
    if (rows.length < 2_000 || fills.size === before) break;
    from = rows.at(-1)!.time;
  }
  const trades = [...fills.values()].sort((a, b) => a.time - b.time), traded = trades[0]?.time ?? hi, held = [...sizes.values()], coins = new Set([...held.map(r => r.coin), ...trades.map(f => f.coin)]);
  if (!coins.size || coins.size > MOST.coins) return null;
  const prices = new Map<string, Map<number, [number, number]>>();
  for (const coin of coins) prices.set(coin, new Map((await ask<{ t: number; o: string; c: string }[]>({ type: 'candleSnapshot', req: { coin, interval: '1h', startTime: lo - DAY, endTime: hi + HOUR } }, rows => 20 + Math.ceil(rows.length / 60))).map(c => [c.t, [num(c.o), num(c.c)]])));
  const price = (coin: string, t: number) => {
    const list = prices.get(coin)!, hour = Math.floor(t / HOUR) * HOUR, now = list.get(hour); if (now) return now[0] + (now[1] - now[0]) * (t - hour) / HOUR;
    let latest: number | null = null; for (const h of list.keys()) if (h <= t && (latest === null || h > latest)) latest = h;
    return latest === null ? null : list.get(latest)![1];
  };
  const move = (coin: string, from: number, to: number) => { const a = price(coin, from), b = price(coin, to); return a === null || b === null ? 0 : b - a; };
  const byCoin = new Map<string, Fill[]>(); for (const f of trades) byCoin.set(f.coin, [...byCoin.get(f.coin) ?? [], f]);
  const profit = (from: number, to: number) => {
    let sum = 0; const early = Math.min(to, traded), late = Math.max(from, traded);
    for (const r of held) {
      const a = Math.max(from, r.from), b = Math.min(to, r.to); if (b > a) sum += r.paid * (b - a) / (r.to - r.from);
      const until = Math.min(early, r.to); if (until > a) sum += r.size * move(r.coin, a, until);
    }
    if (to > late) for (const coin of coins) {
      const own = byCoin.get(coin); let size = own ? num(own[0]!.startPosition) : held.find(r => r.coin === coin && r.from <= traded && r.to > traded)?.size ?? 0, cash = 0;
      const opening = own?.filter(f => f.time <= late).reduce((s, f) => s + (f.side === 'B' ? 1 : -1) * num(f.sz), size) ?? size; size = opening;
      for (const f of own ?? []) if (f.time > late && f.time <= to) { const q = (f.side === 'B' ? 1 : -1) * num(f.sz); size += q; cash -= q * num(f.px) + num(f.fee); }
      const a = price(coin, late), b = price(coin, to); if (a !== null && b !== null) sum += size * b - opening * a + cash;
    }
    return sum;
  };
  return [profit(lo, at), profit(at, hi)];
}
