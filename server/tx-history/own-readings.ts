import { exchangeNames, type ExchangeResult } from '../../src/exchanges.js';
import { explain, readingOf } from '../../src/explained.js';
import type { NetworkId } from '../../src/types.js';
import type { SavedExchange, TradingAccounts } from '../../src/wallet-months.js';
import { EXCHANGES } from '../exchanges/client.js';
import { followedIds, isAsked, paidOn, type FollowedId, type NamedPayment, type WithExchange } from '../exchanges/payments.js';
import { followReadings, knownFrom, ownPart, pruned, readNow, usableReadings, walletShares, type Payment } from '../exchanges/readings.js';
import { rebuildExchange, unsavedTimes } from './exchange.js';
import type { LedgerRow, RebuildResult } from './rebuild.js';
import { withoutShares, type PastPlace } from './trading.js';
import { splitKey, type InterpretedTx } from './types.js';
/** A payment that an exchange's event names, with its time. */
export interface SeenPayment extends NamedPayment { time: number }
/**
 * A transaction with an exchange, in the words of the statement: money that moved to it or came back. One that gave back as much as it took is a swap for the
 * wallet itself, and one that also changed a position elsewhere stays what it was.
 */
export function markPayment(e: InterpretedTx, exchange: WithExchange, price: (token: string) => number | null) {
  if (e.category === 'Failed' || e.category === 'Gas only' && !e.deltas.size) return;
  if (e.category === 'Position' || [...e.deltas.keys()].some(k => splitKey(k).location !== 'wallet')) { exchange.unsure = true; return; }
  let went = 0, came = 0, known = true, any = false;
  for (const [key, amount] of e.deltas) {
    const { token } = splitKey(key), moved = token === 'native' ? amount + (e.gasNative ?? 0) : amount; if (Math.abs(moved) < 1e-12) continue;
    const p = price(token); any = true; if (p === null) known = false; else if (moved > 0) came += moved * p; else went -= moved * p;
  }
  if (!any || known && went && came && Math.abs(came - went) <= Math.max(came, went) * EXCHANGES.records.samePercent / 100) return;
  e.category = 'Bridge'; e.otherNetwork = exchange.place;
}

export interface OwnReadingsRequest {
  /** The closing check's answers. Left out when no exchange was asked. */ exchanges?: ExchangeResult[]; saved?: SavedExchange[]; trading?: TradingAccounts[]; boundaries: number[]; from: number; end: number;
  /** Networks read in full. */ replayed: ReadonlySet<NetworkId>; withExchange: ReadonlyMap<string, WithExchange>; rows: LedgerRow[]; named: SeenPayment[]; /** What was searched for Polymarket Perps, and up to which block. Null when it could not be read. */ listed: { block: number; payments: SeenPayment[] } | null;
  /** Dollars of a payment on its day. Null without a price. */ usdOf: (p: SeenPayment) => Promise<number | null>; log?: (message: string) => void;
}
export interface OwnReadings { saved: SavedExchange; followed: { result: RebuildResult; past: Omit<PastPlace, 'resultUsd'> } | null }
/** The exchanges that keep no usable record, each rebuilt from DeFiMon's own readings and the payments between them. */
export async function followOwnReadings({ exchanges, saved = [], trading = [], boundaries, from, end, replayed, withExchange, rows, named, listed, usdOf, log = () => {} }: OwnReadingsRequest): Promise<OwnReadings[]> {
  const out: OwnReadings[] = [];
  for (const place of followedIds) {
    const before = saved.find(s => s.place === place), now = exchanges?.find(r => r.exchange === place) ?? null, name = exchangeNames[place], keep = (s: SavedExchange | undefined) => { if (s) out.push({ saved: s, followed: null }); };
    if (!exchanges || !isAsked(place)) { keep(before); continue; }
    const had = usableReadings(before, from, end), accounts = [...new Set([...before?.accounts ?? [], ...now?.accounts.map(a => a.id) ?? []])], searched = place !== 'polymarket' || !!listed || !had.some(r => r.usd) && !now?.accounts.length || !had.length, complete = paidOn(place, accounts).every(n => replayed.has(n)) && searched;
    if (now?.status === 'error' || !complete) {
      // Without it, months already saved would lose that money. The saved report is better than one with a hole.
      if (before?.values.length) throw new Error(`${name} could not be read in full. Previous report retained.`);
      const today = now?.status === 'error' || now?.status === 'partial' ? [] : [readNow(now, end)]; log(`${place}: not followed this time`);
      if (had.length || today.length) keep({ place, accounts, values: [], readings: pruned([...had, ...today]), ...(before?.listed ? { listed: before.listed } : {}) }); continue;
    }
    const since = had.length ? Date.parse(had[0]!.time) / 1000 : end, payments: Payment[] = [];
    for (const p of named.filter(p => p.place === place && p.time > since && p.time <= end)) payments.push({ time: p.time, usd: await usdOf(p), hash: p.hash, network: place === 'polymarket' ? null : p.network });
    const byEvent = new Set(named.map(p => `${p.network}:${p.hash}`));
    for (const r of rows) {
      const key = `${r.network}:${r.hash}`, x = withExchange.get(key); if (x?.place !== place || !x.mirrored || byEvent.has(key) || r.category !== 'Bridge' && !x.unsure || r.time <= since || r.time > end) continue;
      payments.push({ time: r.time, usd: r.incomplete || x.unsure ? null : -(r.principalUsd ?? r.valueUsd), hash: r.hash, network: r.network as NetworkId });
    }
    const apart = walletShares(now), last = trading.find(t => t.place === place)?.reading;
    // What the prices of the trades and coins there did since the last reading.
    const explained = (moved: number) => { if (!last || !now || last.time !== had.at(-1)?.time) return 0; const day = explain(withoutShares(last, apart), readingOf(ownPart(now), readNow(now, end).usd, new Date(end * 1000).toISOString()), { moved }); return day.change - day.moved - day.rest; };
    const f = followReadings({ place, now, had, payments, end, explained }); if (!f) { keep(before); continue; }
    const search = listed && place === 'polymarket' ? { listed: { block: listed.block, payments: listed.payments.map(p => ({ time: p.time, hash: p.hash, amount: Number(p.units) / 1e6 })) } } : {};
    if (!f.used) { keep({ place, accounts, values: [], readings: f.readings.length > 2 ? [f.readings[0]!, f.readings.at(-1)!] : f.readings, ...search }); continue; }
    const known = boundaries.filter(t => t >= knownFrom(f.first)), past = f.past(unsavedTimes(known, before?.values)), records = { ...past, moves: past.moves.filter(m => m.time > from) }, { result, values } = rebuildExchange(records, { place, boundaries, anchorTime: end, closingUsd: readNow(now, end).usd, saved: before?.values, usdc: () => 1, first: f.first });
    log(`${place}: ${f.readings.length} readings, ${records.moves.length} payments`);
    out.push({ saved: { place, accounts, values: values.filter(v => Date.parse(v.time) / 1000 <= f.surely || before?.values.some(b => b.time === v.time)), readings: f.readings, ...search }, followed: { result, past: { records: { moves: records.moves.filter(m => !m.unexplained), parts: async () => ({}) }, price: () => 1, apart } } });
  }
  return out;
}
