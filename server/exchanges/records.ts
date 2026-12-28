import type { ExchangeId, ExchangeResult } from '../../src/exchanges.js';
import type { NetworkId } from '../../src/types.js';
import type { ExchangePast, PastMove, PastValue } from '../hyperliquid/past.js';
import { amount, differs, EXCHANGES, need, num, type Ask } from './client.js';
/**
 * What an exchange's own records say about the past of a wallet's accounts, for History (docs/derivatives/trading-exchanges.md, "In History").
 * These exchanges keep the value and the profit of every day. Between two days the value changes by profit and by money that moved,
 * so each gives the other. Funding, closed trades and fees come from their own lists, as far as these reach.
 */
/** One moment of the record, in seconds and in the coin the exchange counts in. `profit` runs since the first day; `trading` is the part of the open and closed trades. */
export interface Point { time: number; value: number; profit: number; trading: number }
export interface Move { time: number; /** It happened within this many seconds before `time`. */ within: number; usdc: number; hash: string }
/** Money that trades brought (+) or cost (−). A part that the exchange does not say is left out, never zero. */
export interface Parts { received?: number; paid?: number; closed?: number; fees?: number }
export interface AccountRecord { /** Money put in less taken out so far, where the exchange lists no payments. */ put?: number; points: Point[]; /** Payments with their exact time. */ moves: Move[]; /** Fails when the exchange does not answer, so that it is asked again next time. */ parts: (from: number, to: number) => Promise<Parts> }
/** The accounts with a record, or null when the record leaves out something that Wallet overview counts. */
export interface RecordReader { coin: string; /** Where the price of that coin is taken from. */ priced: [NetworkId, string]; read: (address: string, now: ExchangeResult | null, accounts: string[], from: number, end: number) => Promise<AccountRecord[] | null> }
const USDC: RecordReader['priced'] = ['arbitrum', '0xaf88d065e77c8cc2239327c5edb3a432268e5831'], USDG: RecordReader['priced'] = ['robinhood', '0x5fc5360d0400a0fd4f2af552add042d716f1d168'];
const DAY = 86_400, RECORDS = EXCHANGES.records, sum = (all: number[]) => all.reduce((s, x) => s + x, 0);

/** Adds two parts of one month. What is not known in one of them is not known in the sum. */
export const addParts = (a: Parts, b: Parts): Parts => Object.fromEntries((['received', 'paid', 'closed', 'fees'] as const).flatMap(k => a[k] === undefined || b[k] === undefined ? [] : [[k, a[k] + b[k]]]));
/** What an account was worth at a moment, and its trading profit so far. Between two points the profit is spread evenly, and the two ends are the range. */
export function pointAt({ points, moves }: Pick<AccountRecord, 'points' | 'moves'>, time: number): { value: number; low: number; high: number; trading: number } {
  const exact = points.find(p => Math.abs(p.time - time) <= RECORDS.sameMinutes * 60); if (exact) return { value: exact.value, low: exact.value, high: exact.value, trading: exact.trading };
  const next = points.findIndex(p => p.time > time), hi = points[next], lo = points[next - 1], last = points.at(-1);
  // The last point is a few hours old at most: since then only payments are known.
  if (next < 0 && last) { if (time - last.time > DAY) throw new Error('The record ends before the moment asked for'); const value = last.value + sum(moves.filter(m => m.time > last.time && m.time <= time).map(m => m.usdc)); return { value, low: value, high: value, trading: last.trading }; }
  // Before its first point the account was not used.
  if (!lo || !hi) return { value: 0, low: 0, high: 0, trading: points[0]?.trading ?? 0 };
  const start = lo.value + sum(moves.filter(m => m.time > lo.time && m.time <= time).map(m => m.usdc)), gain = hi.profit - lo.profit, part = (time - lo.time) / (hi.time - lo.time);
  return { value: start + gain * part, low: start + Math.min(0, gain), high: start + Math.max(0, gain), trading: lo.trading + (hi.trading - lo.trading) * part };
}
/**
 * Money that the record shows but no list of payments names: what the value changed by without profit. It moved before the
 * value at the end of the day was taken, so it stands a second earlier: at midnight it would count in the next month.
 */
export function hiddenMoves({ points, moves }: Pick<AccountRecord, 'points' | 'moves'>, from: number): Move[] {
  return points.slice(1).flatMap((hi, i): Move[] => {
    const lo = points[i]!; if (hi.time <= from) return [];
    const usdc = hi.value - lo.value - (hi.profit - lo.profit) - sum(moves.filter(m => m.time > lo.time && m.time <= hi.time).map(m => m.usdc));
    return Math.abs(usdc) >= EXCHANGES.differenceUsd ? [{ time: hi.time - 1, within: hi.time - lo.time, usdc, hash: `day:${new Date(hi.time * 1000).toISOString().slice(0, 10)}` }] : [];
  });
}
/** What an exchange says about its trades. The open ones follow from what they had won at a moment, or from the whole profit of a span of time less its parts. */
export interface TradeRecords { /** Money put in less taken out so far by the record, where payments are not listed one by one. */ put?: number; parts: (from: number, to: number) => Promise<Parts>; /** Null when it cannot be worked out. */ openAt?: (time: number) => Promise<number | null>; openFrom?: (from: number, to: number, parts: Parts) => number | undefined }
/** All accounts of the wallet on one exchange together, in the form of Hyperliquid's past. Money that only changed the account is left out. `closing`: what they hold at `end`. */
export function placePast(coin: string, accounts: AccountRecord[], times: number[], from: number, end: number, closing: number): ExchangePast & TradeRecords {
  const values = times.map((time): PastValue => { const all = accounts.map(a => pointAt(a, time)); return { time, usdc: sum(all.map(v => v.value)), low: sum(all.map(v => v.low)), high: sum(all.map(v => v.high)) }; });
  const together = new Map<string, Move>();
  for (const a of accounts) for (const m of [...a.moves, ...hiddenMoves(a, from)]) { if (m.time <= from || m.time > end) continue; const key = `${m.time}|${m.within}|${m.within ? '' : m.hash}`, seen = together.get(key); if (seen) seen.usdc += m.usdc; else together.set(key, { ...m }); }
  const moves = [...together.values()].filter(m => Math.abs(m.usdc) >= 0.01).sort((a, b) => a.time - b.time).map((m): PastMove => ({ time: m.time, within: m.within, usdc: m.usdc, coin, amount: m.usdc, hash: m.hash, other: null, bridge: true, network: null, count: 1 }));
  // What changed since the last point of the record is the work of the trades, unless a payment explains it.
  const trading = (time: number) => { const all = accounts.map(a => pointAt(a, time)), made = sum(all.map(a => a.trading)); return time < end ? made : made + closing - sum(all.map(a => a.value)); };
  return { values, moves, leaders: new Map(), accounts, ...(accounts.some(a => a.put !== undefined) ? { put: sum(accounts.map(a => a.put ?? 0)) } : {}), parts: async (a, b) => { let all: Parts = { received: 0, paid: 0, closed: 0, fees: 0 }; for (const x of accounts) all = addParts(all, await x.parts(a, b)); return all; },
    openFrom: (a, b, { received, paid, closed, fees }) => received === undefined || paid === undefined || closed === undefined || fees === undefined ? undefined : trading(b) - trading(a) - received - paid - closed - fees };
}

/**
 * Reads page after page until `more` finds no next one. Too many pages give null: a part of a list is no answer. `covers`: the part of the
 * whole time that a page holds. When the first one shows that the list is far too long, the others are not asked for.
 */
async function pages<T>(read: (page: number, last: T[] | null) => Promise<{ rows: T[]; more: boolean }>, pause: () => Promise<void>, covers?: (rows: T[]) => number): Promise<T[] | null> {
  const all: T[] = [];
  for (let page = 0, last: T[] | null = null; page < RECORDS.mostPages; page++) { if (page) await pause(); const { rows, more } = await read(page, last); all.push(...rows); if (!more || !rows.length) return all; if (!page && covers && covers(rows) * RECORDS.mostPages * 1.5 < 1) return null; last = rows; }
  return null;
}
const split = (payments: number[] | null): Parts => payments ? { received: sum(payments.filter(x => x > 0)), paid: sum(payments.filter(x => x < 0)) } : {};
const once = <T>(rows: T[], id: (row: T) => string) => [...new Map(rows.map(r => [id(r), r])).values()];

/** Money that waits on the way out has left the account as well. */
const LEFT = new Set(['completed', 'claimable', 'pending']);
interface LighterDay { timestamp: number; trade_pnl: number; trade_spot_pnl: number; inflow: number; outflow: number; spot_inflow: number; spot_outflow: number; pool_pnl: number; pool_inflow: number; pool_outflow: number; staking_pnl: number; staking_inflow: number; staking_outflow: number }
interface LighterTrade { trade_id: number; market_kind?: string; size: string; price: string; usd_amount: string; ask_account_id: number; bid_account_id: number; is_maker_ask: boolean; timestamp: number; taker_fee?: number; maker_fee?: number; taker_position_size_before?: string; taker_entry_quote_before?: string; maker_position_size_before?: string; maker_entry_quote_before?: string }
/** Lighter writes every day at midnight (UTC) what trades, coins, pools and stakes made and what moved. */
export function lighterRecords(api: string, coin: string, priced: RecordReader['priced'], ask: Ask, wait = RECORDS.pauseMs): RecordReader {
  const pause = () => new Promise<void>(done => setTimeout(done, wait)), get = <T,>(path: string) => ask<T>(api + path);
  return { coin, priced, read: async (address, _, accounts, from, end) => Promise.all(accounts.map(async (index): Promise<AccountRecord> => {
    const since = Math.floor(from / DAY) * DAY - DAY, { pnl } = await get<{ pnl: LighterDay[] }>(`pnl?by=index&value=${index}&resolution=1d&start_timestamp=${since}&end_timestamp=${end}&count_back=${Math.ceil((end - since) / DAY) + 2}&ignore_transfers=false`);
    const points = pnl.sort((a, b) => a.timestamp - b.timestamp).map((d): Point => {
      const of = (k: keyof LighterDay) => need(d[k], 'a past day'), profit = of('trade_pnl') + of('trade_spot_pnl') + of('pool_pnl') + of('staking_pnl');
      // A coin bought or sold there is booked against the trades on the same day, so only the two together are right.
      return { time: d.timestamp, profit, trading: of('trade_pnl') + of('trade_spot_pnl'), value: profit + of('inflow') - of('outflow') + of('spot_inflow') - of('spot_outflow') + of('pool_inflow') - of('pool_outflow') + of('staking_inflow') - of('staking_outflow') };
    });
    // A record that starts later is a younger account: it began with nothing.
    if (points[0] && points[0].time > since + DAY) points.unshift({ time: points[0].time - DAY, value: 0, profit: 0, trading: 0 });
    const list = async (kind: 'deposit' | 'withdraw') => {
      let cursor = ''; const rows = await pages<{ timestamp: number; amount: string; asset_id: number; status: string; l1_tx_hash?: string; id: string }>(async () => {
        const x = await get<{ deposits?: never[]; withdraws?: never[]; cursor?: string }>(`${kind}/history?account_index=${index}&l1_address=${address}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`), rows = (x.deposits ?? x.withdraws ?? []) as { timestamp: number; amount: string; asset_id: number; status: string; l1_tx_hash?: string; id: string }[];
        cursor = x.cursor ?? ''; return { rows, more: !!cursor && rows.length > 0 && rows.at(-1)!.timestamp / 1000 > since };
      }, pause) ?? [];
      return rows.filter(r => r.asset_id === 3 && LEFT.has(r.status) && r.timestamp / 1000 > since).map((r): Move => ({ time: Math.floor(r.timestamp / 1000), within: 0, usdc: (kind === 'deposit' ? 1 : -1) * need(r.amount, 'a payment'), hash: /^0x[\da-f]{64}$/i.test(r.l1_tx_hash ?? '') ? r.l1_tx_hash!.toLowerCase() : r.id }));
    };
    const moves = (await Promise.all([list('deposit'), list('withdraw')]).catch(() => [])).flat();
    // The list of trades begins with the latest, so the pages read for one month serve the others.
    const trades: LighterTrade[] = []; let older: string | null = '', read = 0;
    const tradesOf = async (a: number, b: number) => {
      while (older !== null && read < RECORDS.mostPages && !(trades.length && trades.at(-1)!.timestamp / 1000 <= a)) {
        if (read++) await pause(); const x: { trades: LighterTrade[]; next_cursor?: string } = await get(`trades?account_index=${index}&sort_by=timestamp&limit=100${older ? `&cursor=${encodeURIComponent(older)}` : ''}`);
        trades.push(...x.trades); older = x.trades.length === 100 && x.next_cursor || null;
      }
      // A list that ends at Lighter's limit is cut there, and says nothing about the time before its last trade.
      return older === null && trades.length < RECORDS.lighterTrades - 100 || trades.length && trades.at(-1)!.timestamp / 1000 <= a ? once(trades, t => `${t.trade_id}|${t.timestamp}`).filter(t => t.timestamp / 1000 > a && t.timestamp / 1000 <= b && t.market_kind !== 'spot') : null;
    };
    return { points, moves, parts: async (a, b) => {
      let next = ''; const funding = await pages<{ timestamp: number; change: string }>(async () => {
        const x = await get<{ position_fundings: { timestamp: number; change: string }[]; next_cursor?: string }>(`positionFunding?account_index=${index}&limit=100&start_timestamp=${a * 1000}&end_timestamp=${b * 1000}${next ? `&cursor=${encodeURIComponent(next)}` : ''}`); next = x.next_cursor ?? '';
        return { rows: x.position_fundings.filter(f => f.timestamp > a && f.timestamp <= b), more: !!next && x.position_fundings.length === 100 };
      }, pause, rows => (rows[0]!.timestamp - rows.at(-1)!.timestamp) / (b - a)), closed = await tradesOf(a, b);
      return { ...split(funding?.map(f => need(f.change, 'funding')) ?? null), ...(closed ? closedOnLighter(closed, Number(index)) : {}) };
    } };
  })) };
}
/** Lighter names no result of a trade, but the position before it and what that had cost. A fee is a part of a million of the amount. */
export function closedOnLighter(trades: LighterTrade[], index: number): Parts {
  let closed = 0, fees = 0;
  for (const t of trades) for (const seller of [true, false]) if ((seller ? t.ask_account_id : t.bid_account_id) === index) {
    const maker = t.is_maker_ask === seller, before = amount(maker ? t.maker_position_size_before : t.taker_position_size_before), cost = amount(maker ? t.maker_entry_quote_before : t.taker_entry_quote_before), size = need(t.size, 'a trade'), price = need(t.price, 'a trade');
    fees += need(t.usd_amount, 'a trade') * amount(maker ? t.maker_fee : t.taker_fee) / 1e6;
    if (before && before > 0 === seller) closed += Math.min(size, Math.abs(before)) * (price - Math.abs(cost / before)) * Math.sign(before);
  }
  return { closed, fees: -fees || 0 };
}

type ArcusRecord = { data: [string, { accountEquityHistory: [number, string][]; pnlHistory: [number, string][] }][] };
/** A point of Arcus stands at the beginning of its hour or day and holds the value at the end. */
export function arcusRecords(ask: Ask, wait = RECORDS.pauseMs): RecordReader {
  const API = 'https://api.arcus.xyz/v1/', pause = () => new Promise<void>(done => setTimeout(done, wait));
  // The value of a pToken lies in another account and has no record here.
  return { coin: 'USDG', priced: USDG, read: async (address, now, accounts, from, end) => now?.shares.length ? null : Promise.all(accounts.map(async (index): Promise<AccountRecord> => {
    const at = `address=${address}&accountIndex=${index}`, all = new Map((await ask<ArcusRecord>(`${API}portfolio?${at}`)).data), perp = new Map(all.get('perpAll')?.pnlHistory);
    const daily = all.get('totalAll'), made = new Map(daily?.pnlHistory), points = (daily?.accountEquityHistory ?? []).map(([t, v]): Point => ({ time: Math.min(end, t / 1e6 + DAY), value: need(v, 'a past day'), profit: need(made.get(t), 'a past day'), trading: need(perp.get(t) ?? made.get(t), 'a past day') }));
    if (points[0]) points.unshift({ ...points[0], time: points[0].time - DAY, value: 0 });
    const list = async <T extends { [k: string]: unknown }>(what: 'funding' | 'fills', field: string, time: (r: T) => number, id: (r: T) => string, a: number, b: number) => {
      const rows = await pages<T>(async (_, last) => { const rows = (await ask<Record<string, T[]>>(`${API}${what}?${at}&limit=1000&from=${a * 1e6}&to=${last ? time(last.at(-1)!) : b * 1e6}`))[field] ?? []; return { rows, more: rows.length === 1000 && !(last && time(last.at(-1)!) === time(rows.at(-1)!)) }; }, pause, rows => (time(rows[0]!) - time(rows.at(-1)!)) / ((b - a) * 1e6));
      return rows && once(rows, id).filter(r => time(r) > a * 1e6 && time(r) <= b * 1e6);
    };
    return { points, moves: [], put: (points.at(-1)?.value ?? 0) - (points.at(-1)?.profit ?? 0), parts: async (a, b) => {
      const funding = await list<{ marketId: number; payment: string; time: number }>('funding', 'fundingPayments', r => r.time, r => `${r.time}|${r.marketId}`, a, b), fills = await list<{ tradeId: string; orderId: string; closedPnl: string; fee: string; createdAt: number }>('fills', 'fills', r => r.createdAt, r => `${r.tradeId}|${r.orderId}`, a, b);
      return { ...split(funding?.map(f => need(f.payment, 'funding')) ?? null), ...(fills ? { closed: sum(fills.map(f => need(f.closedPnl, 'a closed trade'))), fees: -sum(fills.map(f => need(f.fee, 'a fee'))) } : {}) };
    } };
  })) };
}

interface NadoEvent { product_id: number; event_type: string; submission_idx: string; isolated: boolean; pre_balance: { spot?: { balance: { amount: string } } }; post_balance: { spot?: { balance: { amount: string } } }; product: { spot?: { oracle_price_x18: string } }; net_entry_unrealized: string; net_entry_cumulative: string; net_funding_cumulative: string }
/** Nado names the trading fee nowhere: it is inside the price of a trade, so closed trades are after fees. */
export function nadoRecords(ask: Ask): RecordReader {
  const API = 'https://archive.prod.nado.xyz/v1', whole = (x: unknown) => need(x, 'a past balance') / 1e18;
  return { coin: 'USDT0', priced: ['arbitrum', '0xfd086bc7cd5c481dcc9c85ebe478a1c0b69fcbb9'], read: async (address, _, accounts, from, end) => Promise.all(accounts.map(async (id): Promise<AccountRecord> => {
    const subaccount = address.toLowerCase() + id, all = new Map(await ask<[string, { accountValueHistory: [string, string][]; pnlHistory: [string, string][] }][]>(API, { portfolio: { subaccount } })), seen = new Map<number, Point>();
    // Each record counts its profit from its own first point, so the finer ones are set onto the long one. All of them end now.
    for (const [name, trades] of [['allTime', 'perpAllTime'], ['month', 'perpMonth'], ['week', 'perpWeek'], ['day', 'perpDay']] as const) {
      const value = all.get(name)?.accountValueHistory ?? [], profit = new Map(all.get(name)?.pnlHistory.map(([t, v]) => [Number(t), num(v)])), trading = new Map(all.get(trades)?.pnlHistory.map(([t, v]) => [Number(t), num(v)])), last = Number(value.at(-1)?.[0]), base = [...seen.values()].at(-1); if (!value.length) continue;
      const lift = base ? base.profit - need(profit.get(last), 'a past day') : 0, liftTrading = base ? base.trading - need(trading.get(last) ?? profit.get(last), 'a past day') : 0;
      for (const [t, v] of value) { const time = Number(t); seen.set(time, { time, value: need(v, 'a past day'), profit: need(profit.get(time), 'a past day') + lift, trading: need(trading.get(time) ?? profit.get(time), 'a past day') + liftTrading }); }
      if (base) { const kept = [...seen].sort((a, b) => a[0] - b[0]); seen.clear(); for (const [t, p] of kept) seen.set(t, p); }
    }
    const points = [...seen.values()]; if (points[0]) points.unshift({ ...points[0], time: points[0].time - 7 * DAY, value: 0 });
    const { events, txs } = await ask<{ events: NadoEvent[]; txs: { submission_idx: string; timestamp: string }[] }>(API, { events: { subaccounts: [subaccount], event_types: ['deposit_collateral', 'withdraw_collateral', 'withdraw_collateral_v2', 'transfer_quote'], limit: { raw: 500 } } }), when = new Map(txs.map(t => [t.submission_idx, Number(t.timestamp)]));
    const moves = events.flatMap((e): Move[] => { const units = e.post_balance.spot && e.pre_balance.spot ? whole(e.post_balance.spot.balance.amount) - whole(e.pre_balance.spot.balance.amount) : 0, time = when.get(e.submission_idx) ?? 0; return units && time > from - 40 * DAY ? [{ time, within: 0, usdc: units * (e.product_id === 0 ? 1 : whole(e.product.spot?.oracle_price_x18)), hash: `nado:${e.submission_idx}` }] : []; });
    const state = async (times: number[]) => (await ask<{ snapshots: Record<string, Record<string, NadoEvent[]>> }>(API, { account_snapshots: { subaccounts: [subaccount], timestamps: times } })).snapshots[subaccount] ?? {};
    return { points, moves, parts: async (a, b) => {
      const found = await state([a, Math.min(b, Math.floor(Date.now() / 1000))]), times = Object.keys(found).map(Number).sort((x, y) => x - y), at = (t: number | undefined) => new Map((found[String(t)] ?? []).filter(e => !e.product.spot).map(e => [`${e.product_id}|${e.isolated}`, e]));
      const old = times.length > 1 ? at(times[0]) : new Map<string, NadoEvent>(), late = at(times.at(-1)), change = (k: string, e: NadoEvent, f: (e: NadoEvent) => number) => f(e) - (old.has(k) ? f(old.get(k)!) : 0);
      const funding = [...late].map(([k, e]) => change(k, e, x => whole(x.net_funding_cumulative))), closed = [...late].map(([k, e]) => change(k, e, x => whole(x.net_entry_unrealized) - whole(x.net_entry_cumulative)));
      return { ...split(funding), closed: sum(closed), fees: 0 };
    } };
  })) };
}

/** RISEx keeps the profit of each day, and every payment. The two together are the value of a day. */
export function risexRecords(ask: Ask, wait = RECORDS.pauseMs): RecordReader {
  const pause = () => new Promise<void>(done => setTimeout(done, wait)), get = async <T,>(path: string) => { const { data } = await ask<{ data?: T }>(`https://api.rise.trade/v1/${path}`); if (!data) throw new Error('RISEx gave no data'); return data; };
  const NANO = 1e9, list = <T,>(path: string, field: string, covers?: (rows: T[]) => number) => pages<T>(async page => { const x = await get<Record<string, unknown>>(`${path}&page=${page + 1}`); return { rows: (x[field] ?? []) as T[], more: x.has_next_page === true }; }, pause, covers);
  return { coin: 'USDC', priced: USDC, read: async (address, now, _, from, end) => {
    const chart = async (period: string, product: string) => (await get<{ data: { timestamp: string; value: string }[] }>(`portfolio/chart?account=${address}&period=${period}&product=${product}`)).data.map(p => ({ time: Math.min(end, Math.floor(num(p.timestamp) / NANO)), value: need(p.value, 'a past day') }));
    const [long, days, trading] = [await chart('ALL', 'all'), await chart('3M', 'all'), await chart('3M', 'perps')], payments = await list<{ type: string; amount: string; transaction_hash: string; block_time: string }>(`account/transfer-history?account=${address}&limit=100`, 'items'); if (!payments || !long.length || !days.length) throw new Error('RISEx gave no record');
    const moves = payments.map((p): Move => ({ time: Math.floor(num(p.block_time) / NANO), within: 0, usdc: (/WITHDRAW/i.test(p.type) ? -1 : 1) * need(p.amount, 'a payment'), hash: p.transaction_hash.toLowerCase() }));
    // Each record counts from its own first day. A day that both have says by how much they differ.
    const both = days.find(p => long.some(q => q.time === p.time)) ?? days.at(-1)!, lift = (long.find(q => q.time === both.time) ?? long.at(-1)!).value - both.value, all = [...long.filter(p => p.time < days[0]!.time), ...days.map(p => ({ time: p.time, value: p.value + lift }))], paidIn = (time: number) => sum(moves.filter(m => m.time <= time).map(m => m.usdc)), account = now?.accounts[0], worth = account?.ownTotalUsd == null ? 0 : account.ownTotalUsd / (account.coins.find(c => c.symbol === 'USDC')?.priceUsd ?? 1), today = paidIn(Infinity) + all.at(-1)!.value, missing = differs(today, worth) ? worth - today : 0, ofTrades = new Map(trading.map(p => [p.time, p.value + lift]));
    const points = all.map((p): Point => ({ time: p.time, profit: p.value, trading: ofTrades.get(p.time) ?? p.value, // Money that no list names was there from the start.
      value: paidIn(p.time) + p.value + missing }));
    return [{ points, moves: moves.filter(m => m.time > from - 40 * DAY), parts: async (a, b) => {
      const span = `account=${address}&limit=1000&start_time=${a}000000000&end_time=${b}000000000`, young = end - a < RECORDS.risexFundingDays * DAY;
      const funding = young ? await list<{ funding_payment: string }>(`account/funding-payments?${span}`, 'records') : null, trades = await list<{ realized_pnl: string; fee: string; time?: string }>(`trade-history?${span}`, 'trades', rows => rows[0]!.time && rows.at(-1)!.time ? (num(rows[0]!.time) - num(rows.at(-1)!.time)) / NANO / (b - a) : 1), fees = trades ? sum(trades.map(t => need(t.fee, 'a fee'))) : 0;
      // Their result of a trade is after its fee.
      return { ...split(funding?.map(f => need(f.funding_payment, 'funding')) ?? null), ...(trades ? { closed: sum(trades.map(t => need(t.realized_pnl, 'a closed trade'))) + fees, fees: -fees } : {}) };
    } }];
  } };
}

export type RecordReaders = Partial<Record<ExchangeId, RecordReader>>;
/** Those whose switch is on. One that is off is not asked for the past either. */
export const recordReaders = (ask: Ask, on = EXCHANGES.ask): RecordReaders => ({
  ...(on.lighter ? { lighter: lighterRecords('https://mainnet.zklighter.elliot.ai/api/v1/', 'USDC', USDC, ask) } : {}), ...(on.lighterRobinhood ? { 'lighter-robinhood': lighterRecords('https://api.rh.lighter.xyz/api/v1/', 'USDG', USDG, ask) } : {}),
  ...(on.arcus ? { arcus: arcusRecords(ask) } : {}), ...(on.nado ? { nado: nadoRecords(ask) } : {}), ...(on.risex ? { risex: risexRecords(ask) } : {}),
});
