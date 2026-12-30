import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { Ask } from '../server/exchanges/client.js';
import { addParts, arcusRecords, closedOnLighter, hiddenMoves, lighterRecords, nadoRecords, placePast, pointAt, recordReaders, risexRecords, type AccountRecord, type RecordReader } from '../server/exchanges/records.js';
import type { Info } from '../server/hyperliquid/client.js';
import { heldAt, readTrades } from '../server/hyperliquid/parts.js';
import { describeHolding } from '../server/protocol-descriptions.js';
import { matchBridges } from '../server/tx-history/bridges.js';
import { keepReadings, monthsToSplit, readPlaces, rebuildExchange, splitMonths } from '../server/tx-history/exchange.js';
import type { LedgerRow } from '../server/tx-history/rebuild.js';
import { buildReport } from '../server/tx-history/report.js';
import { exchangeAccount } from '../server/tx-history/types.js';
import type { ExchangeResult } from '../src/exchanges.js';
import { periodStatement, roughAt, roughText } from '../src/history-period.js';
import { reportProblems } from '../src/manifest-checks.js';
import { past, yearText } from '../src/simple-view.js';
import { MonthsReport } from '../src/WalletMonths.js';
import { exchangeReport as report } from './fixtures/exchange-report.js';
// The past of trading exchanges in History: month starts and transfers from their own records, and what the trades brought.
const WALLET = `0x${'a'.repeat(40)}`, DAY = 86_400, sec = (m: number, d = 1) => Date.UTC(2026, m - 1, d) / 1000, NOV = sec(11), DEC = sec(12), END = sec(12, 10), USDC: RecordReader['priced'] = ['arbitrum', '0xaf88'];
const point = (time: number, value: number, profit: number, trading = profit) => ({ time, value, profit, trading }), none = async () => ({});
const answers = (all: Record<string, unknown>) => { const asked: string[] = []; const ask = (async (url: string, body?: unknown) => { const q = `${url}${body ? JSON.stringify(body) : ''}`; asked.push(q); const key = Object.keys(all).find(k => q.includes(k)); if (key === undefined) throw new Error(`not expected: ${q}`); const a = all[key]; return typeof a === 'function' ? a(q) : a; }) as Ask; return { ask, asked }; };

describe('the record of an account', () => {
  const record = { points: [point(NOV, 1_000, 0), point(NOV + 10 * DAY, 1_600, 100)], moves: [{ time: NOV + 5 * DAY, within: 0, usdc: 500, hash: '0x1' }] };
  it('takes a saved moment as it is, and spreads the profit between two', () => {
    expect(pointAt(record, NOV + 300)).toMatchObject({ value: 1_000, low: 1_000, high: 1_000 });
    expect(pointAt(record, NOV + 6 * DAY)).toEqual({ value: 1_560, low: 1_500, high: 1_600, trading: 60 });
  });
  it('knows an account of nothing before its first day, and goes on for a day after its last', () => {
    expect(pointAt(record, NOV - DAY)).toMatchObject({ value: 0, trading: 0 });
    expect(pointAt({ ...record, moves: [{ time: NOV + 10 * DAY + 60, within: 0, usdc: -200, hash: '0x2' }] }, NOV + 10 * DAY + 3_600)).toMatchObject({ value: 1_400, trading: 100 });
    expect(() => pointAt(record, NOV + 12 * DAY)).toThrow('ends before');
  });
  it('finds money that moved without a payment in any list, but no small rest', () => {
    expect(hiddenMoves({ ...record, moves: [] }, NOV)).toEqual([{ time: NOV + 10 * DAY - 1, within: 10 * DAY, usdc: 500, hash: 'day:2026-11-11' }]);
    expect(hiddenMoves({ ...record, moves: [{ ...record.moves[0]!, usdc: 480 }] }, NOV)).toEqual([]);
  });
  it('never calls a part known when one half of it is not', () => { expect(addParts({ received: 5, paid: -1, closed: 3, fees: -1 }, { received: 2, paid: 0 })).toEqual({ received: 7, paid: -1 }); });
  it('counts what changed after the last point as the work of the trades', () => {
    const past = placePast('USDC', [{ ...record, parts: none }], [NOV], NOV, NOV + 11 * DAY, 1_650), parts = { received: 10, paid: -5, closed: 40, fees: -2 };
    expect(past.values).toEqual([{ time: NOV, usdc: 1_000, low: 1_000, high: 1_000 }]); expect(past.moves).toMatchObject([{ usdc: 500, bridge: true, other: null }]);
    expect(past.openFrom!(NOV, NOV + 11 * DAY, parts)).toBe(150 - 43); expect(past.openFrom!(NOV, NOV + 11 * DAY, { received: 10, paid: -5 })).toBeUndefined();
  });
});

describe('Lighter', () => {
  const trade = (t: object) => ({ trade_id: 1, size: '2', price: '110', usd_amount: '220', ask_account_id: 7, bid_account_id: 9, is_maker_ask: true, timestamp: (NOV + DAY) * 1000, ...t });
  it('works the profit of a closed trade out from what the position had cost', () => {
    // Long 5 for 500: two sold at 110 bring 20. The fee is 100 parts of a million of 220.
    expect(closedOnLighter([trade({ maker_position_size_before: '5', maker_entry_quote_before: '500', maker_fee: 100 })], 7)).toEqual({ closed: 20, fees: -0.022 });
    // Short 1 at 120, then 2 bought at 110: one closes with 10, the other opens. The other side of the trade is not ours.
    const [turn] = [trade({ ask_account_id: 9, bid_account_id: 7, taker_position_size_before: '-1', taker_entry_quote_before: '-120' })]; expect(closedOnLighter([turn], 7).closed).toBe(10); expect(closedOnLighter([turn], 3)).toEqual({ closed: 0, fees: 0 });
  });
  const day = (t: number, trades: number, spot: number, inflow: number, outflow = 0) => ({ timestamp: t, trade_pnl: trades, trade_spot_pnl: spot, inflow, outflow, spot_inflow: 0, spot_outflow: 0, pool_pnl: 5, pool_inflow: 0, pool_outflow: 0, staking_pnl: 0, staking_inflow: 0, staking_outflow: 0 });
  it('reads value, payments, funding and trades, and asks for a page of trades only once', async () => {
    const { ask, asked } = answers({
      'pnl?': { pnl: [day(DEC, 90, 10, 1_000, 200), day(NOV, 40, 0, 1_000)] }, 'deposit/history': { deposits: [] },
      // Money that waits to be collected has left the account.
      'withdraw/history': { withdraws: [{ id: 'w', asset_id: 3, status: 'claimable', amount: '200', timestamp: (NOV + 2 * DAY) * 1000, l1_tx_hash: '' }, { id: 'x', asset_id: 3, status: 'failed', amount: '999', timestamp: (NOV + 2 * DAY) * 1000 }] },
      positionFunding: { position_fundings: [{ timestamp: NOV + DAY, change: '4' }, { timestamp: NOV + DAY + 3_600, change: '-1' }] }, 'trades?': { trades: [trade({ maker_position_size_before: '5', maker_entry_quote_before: '500' })] },
    });
    const [account] = (await lighterRecords('https://lighter/', 'USDC', USDC, ask, 0).read(WALLET, null, ['7'], NOV, DEC))!;
    expect(account!.points.map(p => [p.time, p.value, p.trading])).toEqual([[NOV, 1_045, 40], [DEC, 905, 100]]); expect(account!.moves).toEqual([{ time: NOV + 2 * DAY, within: 0, usdc: -200, hash: 'w' }]); expect(hiddenMoves(account!, NOV)).toEqual([]);
    expect(await account!.parts(NOV, DEC)).toEqual({ received: 4, paid: -1, closed: 20, fees: 0 }); expect(await account!.parts(DEC, END)).toMatchObject({ received: 0, closed: 0 });
    expect(asked.filter(q => q.includes('trades?'))).toHaveLength(1);
  });
  it('Lighter: a list that ends at the latest 3,000 trades says nothing about the time before', async () => {
    // Two trades an hour, all in December: the list is cut there, and November had trades as well.
    const cut = Array.from({ length: 3_000 }, (_, i) => trade({ trade_id: i, timestamp: (DEC + DAY - i * 20) * 1000 })), day = (t: number) => ({ timestamp: t, trade_pnl: 0, trade_spot_pnl: 0, inflow: 0, outflow: 0, spot_inflow: 0, spot_outflow: 0, pool_pnl: 0, pool_inflow: 0, pool_outflow: 0, staking_pnl: 0, staking_inflow: 0, staking_outflow: 0 });
    const ask = (async (url: string) => { if (!url.includes('trades?')) return url.includes('pnl?') ? { pnl: [day(NOV), day(DEC)] } : url.includes('positionFunding') ? { position_fundings: [] } : { deposits: [], withdraws: [] }; const from = Number(/cursor=(\d+)/.exec(url)?.[1] ?? 0); return { trades: cut.slice(from, from + 100), next_cursor: from < 3_000 ? String(from + 100) : '' }; }) as never;
    const [account] = (await lighterRecords('https://lighter/', 'USDC', USDC, ask, 0).read(WALLET, null, ['7'], NOV, END))!;
    expect(await account!.parts(NOV, DEC)).toEqual({ received: 0, paid: 0 }); expect(await account!.parts(DEC + DAY - 3_600, DEC + DAY)).toHaveProperty('closed');
  });
});

describe('a payment that only the values of two days show', () => {
  /** Arcus had $1,000, $500 came in from Arbitrum at `sent`, and the trades made nothing. The day it shows in ends at `shown`. */
  const built = (sent: number, shown: number, end: number) => {
    const points = [point(NOV, 1_000, 0), point(shown - DAY, 1_000, 0), point(shown, 1_500, 0)], boundaries = [NOV, DEC].filter(b => b < end), account = exchangeAccount('arcus'), key = 'arbitrum|wallet|0xusdc';
    const past = placePast('USDG', [{ points, moves: [], parts: none }], boundaries, NOV, end, 1_500), { result } = rebuildExchange(past, { place: 'arcus', boundaries, anchorTime: end, closingUsd: 1_500, usdc: () => 1 }), month = new Date(sent * 1000).toISOString().slice(0, 7);
    const out = { network: 'arbitrum', hash: '0x1', time: sent, category: 'Transfer out', valueUsd: -500, principalUsd: -500, line: 'money-out', notes: [], changes: [{ location: 'wallet', token: '0xusdc', amount: -500, usd: -500 }] } as unknown as LedgerRow, has = (t: number) => t > sent ? 0 : 500;
    const arbitrum = { ...result, network: 'arbitrum' as const, ledger: [out], months: {}, paid: new Map([[`${month}|wallet`, -500]]), lines: [{ month, network: 'arbitrum' as const, location: 'wallet', token: '', line: 'money-out' as const, usd: -500, inside: false }], snapshots: [...boundaries, end].map(t => ({ time: t, holdings: { [key]: has(t) }, valueUsd: has(t), unpriced: [] })) };
    const results = [arbitrum, result], { pairs, unmatched } = matchBridges(results.flatMap(r => r.ledger), () => 'USD'); expect(pairs.map(p => p.how)).toEqual(['exchange']);
    return buildReport({ address: WALLET, from: NOV, anchorTime: end, anchorFile: null, boundaries, results, pairs, unmatched, prices: { gaps: [], rateSources: {}, price: () => 1, rate: () => null }, locations: new Map([[account.id, account]]), symbol: () => 'USD', notRebuilt: [], recovered: 0, unidentified: [], rewardsApr: new Map(), spamRemoved: 0, details: new Map(), spamRows: [], notes: [] } as unknown as Parameters<typeof buildReport>[0]).report;
  };
  it('belongs to the month in which it moved, also on the last day', () => {
    const r = built(DEC - 5 * 3_600, DEC, END); expect(reportProblems(r)).toEqual([]);
    expect(r.positionStatements!.filter(p => p.network === 'arcus').map(p => [p.month, p.opening, p.closing, p.paidIn, p.result])).toEqual([['2026-11', 1_000, 1_500, 500, 0], ['2026-12', 1_500, 1_500, 0, 0]]);
    expect(r.statement!.map(s => [s.opening, s.closing, s.totals.totalPnl])).toEqual([[1_500, 1_500, 0], [1_500, 1_500, 0]]);
  });
  it('is not on its way any more when it arrived at the moment of the check', () => {
    const r = built(END - 600, END, END); expect(reportProblems(r)).toEqual([]); expect(r.netValueByChain.map(c => c.values.at(-1))).toEqual([0, 1_500]);
    expect(r.statement!.at(-1)).toMatchObject({ opening: 1_500, closing: 1_500 }); expect(r.statement!.at(-1)!.lines['not-classified'] ?? 0).toBe(0);
  });
});
describe('Arcus, RISEx and Nado', () => {
  it('Arcus: a day stands at its beginning, and a pToken has no record', async () => {
    const at = (t: number) => t * 1e6, series = (v: number, p: number) => ({ accountEquityHistory: [[at(DEC - DAY), String(v)]], pnlHistory: [[at(DEC - DAY), String(p)]] });
    const { ask } = answers({ 'portfolio?': { data: [['totalAll', series(700, 30)], ['perpAll', series(0, 25)]] }, 'funding?': { fundingPayments: [{ marketId: 1, payment: '-3', time: at(NOV + DAY) }] }, 'fills?': { fills: [{ tradeId: 't', orderId: 'o', closedPnl: '12', fee: '2', createdAt: at(NOV + DAY) }] } });
    const reader = arcusRecords(ask, 0), [account] = (await reader.read(WALLET, null, ['0'], NOV, END))!;
    expect(account!.points.at(-1)).toEqual(point(DEC, 700, 30, 25)); expect(await account!.parts(NOV, DEC)).toEqual({ received: 0, paid: -3, closed: 12, fees: -2 });
    expect(await reader.read(WALLET, { shares: [{}] } as unknown as ExchangeResult, ['0'], NOV, END)).toBeNull();
  });
  it('RISEx: payments and profit together are the value, and old funding is not known instead of zero', async () => {
    const nano = (t: number) => `${t}000000000`, chart = { data: [{ timestamp: nano(NOV), value: '0' }, { timestamp: nano(DEC), value: '50' }] };
    const { ask, asked } = answers({ 'portfolio/chart': { data: chart }, 'transfer-history': { data: { items: [{ type: 'DEPOSIT', amount: '1000', transaction_hash: '0xAB', block_time: nano(NOV + DAY) }, { type: 'WITHDRAW', amount: '300', transaction_hash: '0xCD', block_time: nano(NOV + 2 * DAY) }] } },
      'trade-history': { data: { trades: [{ realized_pnl: '48', fee: '2' }] } }, 'funding-payments': { data: { records: [{ funding_payment: '1.5' }, { funding_payment: '-4' }] } } });
    const [account] = (await risexRecords(ask, 0).read(WALLET, { accounts: [{ ownTotalUsd: 750, coins: [] }] } as unknown as ExchangeResult, ['main'], NOV, DEC))!;
    expect(account!.points.map(p => p.value)).toEqual([0, 750]); expect(account!.moves.map(m => [m.usdc, m.hash])).toEqual([[1_000, '0xab'], [-300, '0xcd']]);
    expect(await account!.parts(NOV, DEC)).toEqual({ closed: 50, fees: -2 }); expect(asked.some(q => q.includes('funding-payments'))).toBe(false);
    expect(await account!.parts(DEC - DAY, DEC)).toMatchObject({ received: 1.5, paid: -4 });
  });
  it('Nado: a finer record is set onto the long one, and a withdrawal of the new kind counts', async () => {
    const line = (...points: [number, number, number][]) => ({ accountValueHistory: points.map(([t, v]) => [String(t), String(v)]), pnlHistory: points.map(([t, , p]) => [String(t), String(p)]) }), x18 = (n: number) => String(n * 1e18), sub = `${WALLET}00`;
    const perp = (funding: number, unrealized: number, cumulative: number) => ({ product_id: 2, isolated: false, product: {}, net_funding_cumulative: x18(funding), net_entry_unrealized: x18(unrealized), net_entry_cumulative: x18(cumulative) });
    const { ask, asked } = answers({ '"portfolio"': [['allTime', line([NOV, 1_000, 100], [DEC, 900, 250])], ['month', line([NOV + 14 * DAY, 1_100, 0], [DEC, 900, 50])]],
      '"events"': { txs: [{ submission_idx: '5', timestamp: String(NOV + 20 * DAY) }], events: [{ product_id: 0, submission_idx: '5', pre_balance: { spot: { balance: { amount: x18(900) } } }, post_balance: { spot: { balance: { amount: x18(650) } } }, product: { spot: { oracle_price_x18: x18(1) } } }] },
      '"account_snapshots"': { snapshots: { [sub]: { [NOV]: [perp(1, -500, -500)], [DEC]: [perp(-6, -200, -260)] } } } });
    const [account] = (await nadoRecords(ask).read(WALLET, null, ['00'], NOV, DEC))!;
    expect(account!.points.slice(1).map(p => [p.time, p.profit])).toEqual([[NOV, 100], [NOV + 14 * DAY, 200], [DEC, 250]]); expect(account!.moves).toEqual([{ time: NOV + 20 * DAY, within: 0, usdc: -250, hash: 'nado:5' }]); expect(asked.join()).toContain('withdraw_collateral_v2');
    expect(await account!.parts(NOV, DEC)).toEqual({ received: 0, paid: -7, closed: 60, fees: 0 });
  });
  it('asks nobody whose switch is off', () => { expect(Object.keys(recordReaders(vi.fn() as unknown as Ask, { lighter: true, nado: true } as never))).toEqual(['lighter', 'nado']); });
});

describe('Hyperliquid’s trades, worked out backwards', () => {
  let tid = 0; const fill = (time: number, side: 'A' | 'B', sz: string, startPosition: string, px: string, closedPnl = '0', coin = 'BTC') => ({ time: time * 1000, tid: tid++, coin, px, sz, side, startPosition, closedPnl, fee: '1' });
  it('finds size and opening price again, also when fills of one instant come in no order', () => {
    const t = NOV + DAY, all = [fill(t, 'B', '0.0006', '1.001', '120'), fill(t, 'B', '1', '0', '100'), fill(t, 'B', '0.001', '1', '110')];
    expect(heldAt({ size: 1.0016, entry: 100.02 }, all, (t + 1) * 1000)).toEqual({ size: 1.0016, entry: 100.02 }); expect(heldAt({ size: 1.0016, entry: 100.02 }, all, t * 1000 - 1)).toEqual({ size: 0, entry: 0 });
    expect(heldAt({ size: 1.0016, entry: 100.02 }, [all[0]!, all[1]!], t * 1000 - 1)).toBeNull();
  });
  it('takes the opening price from a part that was closed, whatever is held now', () => {
    // 4 short from 200; two were bought back at 150, which brought 100. Another trade came after the account was read.
    expect(heldAt({ size: -1, entry: 200 }, [fill(DEC, 'B', '2', '-4', '150', '100'), fill(DEC + 9, 'B', '0.5', '-2', '150', '25')], NOV * 1000)).toEqual({ size: -4, entry: 200 });
  });
  const world = (fills: object[]) => { const asked: string[] = []; return { asked, info: (async (r: { type: string; startTime?: number; endTime?: number }) => { asked.push(r.type); const since = <T extends object>(rows: T[]) => rows.filter(x => (x as { time: number }).time >= r.startTime! && (x as { time: number }).time <= r.endTime!);
    return r.type === 'userFillsByTime' ? since(fills).slice(0, 2_000) : r.type === 'userFunding' ? since([{ time: (NOV + DAY) * 1000, hash: '0x', delta: { coin: 'BTC', usdc: '3' } }, { time: (DEC + DAY) * 1000, hash: '0x', delta: { coin: 'BTC', usdc: '-8' } }]) : [{ t: DEC * 1000, o: '180', c: '185' }]; }) as unknown as Info }; };
  const account = [{ address: WALLET, perps: [{ dex: null, coin: 'BTC', side: 'short', size: 2, entryPrice: 200, unrealizedPnlUsdc: 90 }] }] as never;
  it('splits a month into funding, closed trades, fees and open trades', async () => {
    const trades = readTrades(world([fill(NOV + DAY, 'A', '4', '0', '200'), fill(DEC + DAY, 'B', '2', '-4', '150', '100'), fill(DEC + DAY, 'B', '5', '1', '9', '7', '@107')]).info, account, NOV, END);
    expect(await trades.parts(NOV, DEC)).toEqual({ received: 3, paid: 0, closed: 0, fees: -1 }); expect(await trades.openAt!(NOV)).toBe(0); expect(await trades.openAt!(DEC)).toBe(80);
    // A coin bought on the exchange is no trade with margin.
    const [nov, dec] = await splitMonths(trades, monthsToSplit([NOV, DEC], END)); expect(nov).toMatchObject({ month: '2026-11', open: 80, openAtStart: 0 }); expect(dec).toMatchObject({ received: 0, paid: -8, closed: 100, fees: -1, open: 10, openAtStart: 80 });
  });
  it('says nothing about days before the list of trades begins', async () => {
    const many = Array.from({ length: 9_950 }, (_, i) => fill(DEC + i, 'B', '1', String(i), '100')), trades = readTrades(world(many).info, account, NOV, END);
    expect(await trades.parts(NOV, DEC)).toEqual({ received: 3, paid: 0 }); expect(await trades.openAt!(NOV)).toBeNull(); expect(await trades.parts(DEC + 5, END)).toMatchObject({ fees: -9_944 });
  });
});

describe('the months of an exchange', () => {
  const parts = { received: 30, paid: -10, closed: 200, fees: -20 }, trades = { parts: vi.fn(async () => parts), openFrom: () => 50 };
  it('reads on where the last rebuild stopped, and keeps finished months', async () => {
    const saved = [{ month: '2026-11', until: new Date(DEC * 1000).toISOString(), ...parts, open: 1 }, { month: '2026-12', until: new Date((DEC + DAY) * 1000).toISOString(), ...parts, open: 2 }], months = monthsToSplit([NOV, DEC], END, saved);
    expect(months.map(m => m.month)).toEqual(['2026-12']); const out = await splitMonths(trades, months, saved); expect(trades.parts).toHaveBeenLastCalledWith(DEC + DAY, END);
    expect(out).toEqual([saved[0], { month: '2026-12', until: new Date(END * 1000).toISOString(), received: 60, paid: -20, closed: 400, fees: -40, open: 50 }]);
  });
  it('keeps what is saved when the exchange does not answer, and never fills a hole later', async () => {
    const saved = [{ month: '2026-12', until: new Date((DEC + DAY) * 1000).toISOString(), ...parts, open: 2 }], log = vi.fn();
    expect(await splitMonths({ parts: async () => { throw new Error('busy'); } }, monthsToSplit([DEC], END, saved), saved, log)).toEqual(saved); expect(log).toHaveBeenCalledWith('2026-12: trades not read (busy)');
    trades.parts.mockClear(); const hole = [{ month: '2026-12', until: new Date((DEC + DAY) * 1000).toISOString() }]; expect(await splitMonths(trades, monthsToSplit([DEC], END, hole), hole)).toEqual([{ month: '2026-12', until: new Date(END * 1000).toISOString() }]); expect(trades.parts).not.toHaveBeenCalled();
  });
  it('splits only the latest months when an exchange joins an old history', () => { expect(monthsToSplit([1, 2, 3, 4, 5, 6].map(m => sec(m)), sec(6, 9)).map(m => m.month)).toEqual(['2026-03', '2026-04', '2026-05', '2026-06']); });
  it('saves one figure a rebuild where an exchange has no records, and of past months only those next to a month start', () => {
    const now = (usd: number, status = 'ok') => [{ exchange: 'aster', status, accounts: [{ id: '1', equityUsd: usd }], shares: [] }] as unknown as ExchangeResult[], at = (t: number, usd: number) => ({ time: new Date(t * 1000).toISOString(), usd });
    let saved = keepReadings(now(100), [], new Set(), NOV + DAY); for (const [t, usd] of [[NOV + 2 * DAY, 110], [DEC - DAY, 120], [DEC + DAY, 130], [DEC + 2 * DAY, 140], [DEC + 3 * DAY, 150]] as const) saved = keepReadings(now(usd), saved, new Set(), t);
    expect(saved).toEqual([{ place: 'aster', accounts: ['1'], values: [], readings: [at(NOV + DAY, 100), at(DEC - DAY, 120), at(DEC + DAY, 130), at(DEC + 3 * DAY, 150)] }]);
    expect(keepReadings(now(0, 'error'), saved, new Set(), END)[0]!.readings).toEqual(saved[0]!.readings); expect(keepReadings(now(9), [], new Set(['aster']), END)).toEqual([]);
  });
  const reader = (read: RecordReader['read']): RecordReader => ({ coin: 'USDC', priced: USDC, read }), record: AccountRecord = { points: [point(DEC, 5, 0)], moves: [], parts: none };
  const request = { wallet: WALLET, from: NOV, end: END }, today = (status = 'ok') => [{ exchange: 'nado', status, accounts: status === 'ok' ? [{ id: 'b', equityUsd: 5 }] : [], shares: [] }] as unknown as ExchangeResult[], saved = [{ place: 'nado' as const, accounts: ['a'], values: [{ time: '', usd: 1, lowUsd: 1, highUsd: 1 }] }];
  it('reads accounts that are empty by now, and stops rather than lose months that were saved', async () => {
    const read = vi.fn(async () => [record]); expect((await readPlaces({ ...request, now: today(), saved, readers: { nado: reader(read) } })).places).toMatchObject([{ place: 'nado', accounts: ['a', 'b'], closingUsd: 5 }]);
    expect((await readPlaces({ ...request, now: [], saved, readers: { nado: reader(read) } })).places).toMatchObject([{ accounts: ['a'], closingUsd: 0 }]); expect((await readPlaces({ ...request, now: [], readers: { nado: reader(read) } })).places).toEqual([]);
    const fails = { nado: reader(async () => { throw new Error('busy'); }) }; await expect(readPlaces({ ...request, now: today(), saved, readers: fails })).rejects.toThrow('Nado did not answer. Previous report retained.'); await expect(readPlaces({ ...request, now: today('error'), saved, readers: { nado: reader(read) } })).rejects.toThrow('retained');
    expect(await readPlaces({ ...request, now: today(), readers: fails })).toEqual({ places: [], failures: ['Nado did not give its earlier records, so only its closing balance is included.'] });
  });
});

describe('a payment between a network and an exchange', () => {
  const symbol = (_: string, t: string) => t, row = (network: LedgerRow['network'], hash: string, time: number, usd: number, extra: Partial<LedgerRow> = {}): LedgerRow => ({ network, hash, time, category: network === 'lighter' ? 'Bridge' : usd > 0 ? 'Transfer in' : 'Transfer out', valueUsd: usd, principalUsd: usd, changes: [{ location: network === 'lighter' ? 'exchange:lighter' : 'wallet', token: network === 'lighter' ? 'usdc' : 'USD₮0', amount: usd }], notes: [], line: 'unseen', ...extra });
  const pairs = (...rows: LedgerRow[]) => matchBridges(rows, symbol).pairs.map(p => [p.out.hash, p.in.hash, p.how]);
  it('counts once by the same transaction, however late', () => { expect(pairs(row('ethereum', '0xAA', NOV + 9 * DAY, 500), row('lighter', '0xaa', NOV, -500))).toEqual([['0xaa', '0xAA', 'exchange']]); });
  it('counts once by amount within a day, also when the exchange names only the day', () => {
    expect(pairs(row('arbitrum', '0x1', NOV + 3_600, -1_000), row('lighter', 'day', NOV + DAY, 999.5, { within: DAY }))).toEqual([['0x1', 'day', 'exchange']]);
    expect(pairs(row('arbitrum', '0x1', NOV - 2 * DAY, -1_000), row('lighter', 'day', NOV + DAY, 999.5, { within: DAY }))).toEqual([]); expect(pairs(row('arbitrum', '0x1', NOV, -900), row('lighter', 'day', NOV + 60, 1_000))).toEqual([]);
    // Another coin, and a payment smaller than the tolerance for large ones.
    expect(pairs(row('arbitrum', '0x1', NOV, -1_000, { changes: [{ location: 'wallet', token: 'WETH', amount: -0.5 }] }), row('lighter', 'd', NOV + 60, 1_000))).toEqual([]); expect(pairs(row('arbitrum', '0x1', NOV, -7), row('lighter', 'd', NOV + 60, 4))).toEqual([]);
  });
});

describe('an exchange in the report', () => {
  it('puts funding, closed trades, fees and open trades on lines of their own, and the rest on one', () => {
    const r = report(), [nov, dec] = r.statement!;
    // 500 were made in November, 499.60 of it is named: the rest is rounding.
    expect(nov!.lines).toEqual({ 'funding-received': 90, 'funding-paid': -15, 'closed-trades': 400, 'trading-fees': -25, 'open-trades': 50, unseen: -1_000 }); expect(nov!.totals).toMatchObject({ netOperating: 75, realized: 375, unrealized: 50, exchange: 0, totalPnl: 500 });
    expect(dec!.lines).toEqual({ 'funding-received': 10, 'funding-paid': -30, 'exchange-result': 120 }); expect(dec!.evidence).toMatchObject({ 'funding-paid': 'calculated', 'exchange-result': 'calculated' });
    expect(reportProblems(r)).toEqual([]); expect(r.closing).toMatchObject({ closingOnly: [], differenceUsd: 0 }); expect(r.positionStatements![0]).toMatchObject({ network: 'nado', protocol: 'Nado', label: 'Exchange account', difference: 0 }); expect(r.holdings).toMatchObject([{ network: 'nado', usd: [10_000, 9_500, 9_600] }]);
  });
  it('leaves funding out of every yearly rate and says so', () => {
    const r = report(), p = periodStatement(r.statement!, r.columns); expect(p.totals.netOperating).toBe(55); expect(p.averageApr).toBe(0);
    const simple = past(r)!; expect(simple).toMatchObject({ funding: 55, aYear: 0, exchanges: ['Nado'] }); expect(yearText(simple, null)).toBe('The $55 of funding you received is not in it, because it can turn around at any time.');
    const html = renderToStaticMarkup(createElement(MonthsReport, { report: r })); for (const text of ['Funding received', 'Closed trades', 'Trading fees', 'Open trades', 'Other result on trading exchanges', 'Not counting +$55.00 of funding', 'GMX keeps no record of past days']) expect(html).toContain(text);
  });
  it('marks an estimate with its exchange', () => {
    const r = report(600), rough = roughAt(r, r.columns[0])!; expect(rough.places).toEqual(['nado']); expect(roughText(rough)).toBe('What was on Nado is an estimate, between $9,400.00 and $10,600.00'); expect(roughAt(r, r.columns[0], 'arbitrum')).toBeNull(); expect(r.statement![0]!.evidence['open-trades']).toBe('estimated');
  });
  it('finds the description of the right exchange', () => { expect(describeHolding({ network: 'nado', location: 'exchange:nado', token: 'usd', amount: 1 })?.name).toBe('Nado'); expect(describeHolding({ network: 'lighter-robinhood', location: 'exchange:lighter-robinhood', token: 'usd', amount: 1 })?.name).toBe('Lighter'); });
});
