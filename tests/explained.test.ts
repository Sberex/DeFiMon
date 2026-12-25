import { describe, expect, it } from 'vitest';
import { addDay, explain, partly, readingOf, type TradingReading } from '../src/explained.js';
import type { ExchangeResult, ExchangeTrade } from '../src/exchanges.js';
import type { TradingAccounts } from '../src/wallet-months.js';
import { moneyGrowth, returnsOf } from '../server/exchanges/performance.js';
import { followTrading } from '../server/tx-history/trading.js';
const at = (day: number, hour = 6) => new Date(Date.UTC(2026, 11, day, hour)).toISOString(), sec = (day: number, hour = 0) => Date.UTC(2026, 11, day, hour) / 1000;
const reading = (day: number, usd: number, o: Partial<TradingReading> = {}, hour = 6): TradingReading => ({ time: at(day, hour), usd, trades: [], coins: [], ...o }), trade = (key: string, size: number, mark: number, entry: number, funding = 0) => ({ key, size, mark, entry, funding });

describe('Every day’s profit is explained', () => {
  it('splits a day without trading into prices, funding and coins', () => {
    // Short 10 oil at $80: the price falls by $2, $3 of funding is paid, and half a BTC behind it falls by $100.
    const day = explain(reading(1, 1_000, { trades: [trade('oil', -10, 80, 90, 5)], coins: [{ key: 'btc', amount: 0.5, price: 50_000 }] }), reading(2, 967, { trades: [trade('oil', -10, 78, 90, 2)], coins: [{ key: 'btc', amount: 0.5, price: 49_900 }] }), { moved: 0 });
    expect(day).toEqual({ from: at(1), to: at(2), start: 1_000, change: -33, prices: 20, funding: -3, fees: 0, trades: 0, coins: -50, moved: 0, rest: 0 });
  });
  it('takes new and closed trades from the lists of the exchange', () => {
    // 10 of 20 long at $5 are sold at $7 when the price ends at $6; a new short of 4 opened at $100 stands at $99.
    const a = reading(1, 500, { trades: [trade('x', 20, 5.5, 5)] }), b = reading(2, 500 + 20 + 4 - 2 - 1 + 200, { trades: [trade('x', 10, 6, 5), trade('y', -4, 99, 100)] });
    const day = explain(a, b, { closed: 20, fees: -2, funding: -1, moved: 200 });
    expect(day).toMatchObject({ change: 221, prices: 10, trades: 14, fees: -2, funding: -1, moved: 200, rest: 0 }); expect(day.unlisted).toBeUndefined(); expect(partly(day)).toBe(false);
  });
  it('leaves in the rest what no list names, and marks a large one', () => {
    const a = reading(1, 10_000, { trades: [trade('x', 20, 5.5, 5)] }), day = explain(a, reading(2, 10_200, { trades: [trade('x', 25, 6, 5)] }));
    expect(day).toMatchObject({ prices: 10, trades: 0, rest: 190, unlisted: true }); expect(partly(day)).toBe(true);
    expect(partly({ start: 1_000_000, rest: 900 })).toBe(false); expect(partly({ start: 1_000, rest: -24 })).toBe(false);
  });
  it('makes one row of two readings that end on the same day', () => {
    const one = explain(reading(1, 100), reading(2, 110), { moved: 10 }), two = explain(reading(2, 110), reading(2, 105, {}, 9), { moved: 0 }), three = explain(reading(2, 105, {}, 9), reading(3, 105), { moved: 0 });
    const days = addDay(addDay(addDay([], one), two), three);
    expect(days.map(d => [d.from, d.to, d.change, d.moved, d.rest])).toEqual([[at(1), at(2, 9), 5, 10, -5], [at(2, 9), at(3), 0, 0, 0]]);
  });
  it('reads an exchange’s accounts, and takes a rate swap by its worth', () => {
    const t = (o: Partial<ExchangeTrade>): ExchangeTrade => ({ id: '1', market: 'BTC', coin: 'BTC', kind: 'crypto', side: 'short', size: 2, sizeUsd: 100, entryPrice: 60, markPrice: 50, valueUsd: 20, isolatedUsd: null, maintenanceUsd: 1, closePrice: null, leverage: null, priceUsd: 20, fundingUsd: 3, fundingApr: null, ...o });
    const r: ExchangeResult = { exchange: 'boros', url: '', status: 'ok', updatedAt: at(1), warnings: [], shares: [{ id: 'pool', name: 'Pool', kind: 'pool', url: null, amount: 10, symbol: 'LP', valueUsd: 25, paidUsd: null, resultUsd: null, wayOut: '', freeOn: null, notes: [], coin: 'USDC' }],
      accounts: [{ id: '0', name: null, coins: [{ symbol: 'USDT', address: null, amount: 100, priceUsd: 0.999, valueUsd: 99.9, backs: 1, stable: true }], trades: [t({}), t({ id: '2', size: 1_000, valueUsd: -5, swap: { fixed: 0.05, now: 0.04, floating: null, closes: null, endsAt: 0, sizeCoin: 'USDT' } as never })], waitingUsd: 0, equityUsd: 115, ownTotalUsd: null, month: null }] };
    const read = readingOf(r, 140, at(1));
    expect(read.trades).toEqual([{ key: '0|1|short', size: -2, mark: 50, entry: 60, funding: 3 }]); expect(read.coins.map(c => [c.key, c.amount, c.price])).toEqual([['0|USDT|', 100, 0.999], ['0|2|short', 1_000, -0.005], ['pool', 10, 2.5]]);
  });
});

describe('Two returns and the largest fall', () => {
  const point = (day: number, value: number, profit: number) => ({ time: sec(day), value, profit, trading: profit });
  // $1,000 doubles in 20 days. Then $8,000 comes in, and everything falls by 30%.
  const points = [point(-19, 1_000, 0), point(1, 2_000, 1_000), point(2, 10_000, 1_000), point(12, 7_000, -2_000)], moves = [{ time: sec(1, 1), within: 0, usdc: 8_000, hash: 'in' }];
  it('says that the trading was good and that the money lost', () => {
    const r = returnsOf([{ points, moves }], sec(-19), sec(12))!;
    expect(r).toMatchObject({ days: 31, tradingPct: 40, fall: { percent: 30, from: at(2, 0), to: at(12, 0) } }); expect(r.moneyPct).toBeLessThan(-40); expect(r.moneyPct).toBeGreaterThan(-60);
  });
  it('gives no return under 30 days, and counts from the first money', () => {
    expect(returnsOf([{ points: points.slice(1), moves }], sec(-19), sec(12))).toMatchObject({ from: at(1, 0), days: 11, tradingPct: null, moneyPct: null });
    expect(returnsOf([], sec(1), sec(2))).toBeNull(); expect(returnsOf([{ points: [point(-19, 0, 0), point(12, 0, 0)], moves: [] }], sec(-19), sec(12))).toBeNull();
  });
  it('adds up accounts, so that money moved between them changes nothing', () => {
    const main = [point(-19, 1_000, 0), point(1, 500, 0), point(12, 500, 0)], second = [point(0, 0, 0), point(1, 500, 0), point(12, 600, 100)], out = { time: sec(1), within: 0, usdc: -500, hash: 'a' };
    const r = returnsOf([{ points: main, moves: [out] }, { points: second, moves: [] }], sec(-19), sec(12))!; expect(r).toMatchObject({ tradingPct: 10, fall: null }); expect(r.moneyPct).toBeCloseTo(10, 0);
  });
  it('finds the growth that leads from every payment to the last value', () => {
    expect(moneyGrowth(100, 121, [], 0, 2)).toBeCloseTo(1.21, 6); expect(moneyGrowth(100, 100 * 1.21 + 50 * 1.1, [{ time: 1, usdc: 50 }], 0, 2)).toBeCloseTo(1.21, 6); expect(moneyGrowth(100, 0, [], 0, 2)).toBe(0);
  });
});

describe('Following the accounts from rebuild to rebuild', () => {
  const nado = (usd: number, mark: number): ExchangeResult => ({ exchange: 'nado', url: '', status: 'ok', updatedAt: at(2), warnings: [], shares: [], accounts: [{ id: 'a', name: null, coins: [{ symbol: 'USDT0', address: null, amount: usd, priceUsd: 1, valueUsd: usd, backs: 1, stable: true }], trades: [{ id: '2', market: 'BTC', coin: 'BTC', kind: 'crypto', side: 'long', size: 1, sizeUsd: mark, entryPrice: 100, markPrice: mark, valueUsd: 0, isolatedUsd: null, maintenanceUsd: 1, closePrice: null, leverage: null, priceUsd: null, fundingUsd: null, fundingApr: null }], waitingUsd: 0, equityUsd: usd, ownTotalUsd: null, month: null }] });
  const first = () => followTrading({ exchanges: [nado(1_000, 100)], from: sec(-19), end: sec(1, 6), past: new Map() }), records = (parts: () => Promise<object>) => new Map([['nado', { records: { moves: [{ time: sec(1, 3), usdc: 999 }, { time: sec(1, 9), usdc: 50 }], accounts: [], parts }, price: () => 1, resultUsd: 0 }]]) as never;
  it('starts with a reading and explains the time since at the next rebuild', async () => {
    const saved = await first(); expect(saved).toHaveLength(1); expect(saved[0]!.days).toEqual([]);
    const [next] = await followTrading({ exchanges: [nado(1_057, 110)], saved, from: sec(-19), end: sec(2, 6), past: records(async () => ({ received: 0, paid: -3, closed: 0, fees: 0 })) });
    expect(next!.days).toMatchObject([{ change: 57, prices: 10, funding: -3, moved: 50, rest: 0 }]); expect(next!.reading.usd).toBe(1_057);
  });
  it('waits for the next rebuild when an exchange or its lists do not answer', async () => {
    const saved = await first(), kept: TradingAccounts[] = await followTrading({ exchanges: [{ ...nado(0, 1), status: 'error', accounts: [] }], saved, from: sec(-19), end: sec(2, 6), past: new Map() }); expect(kept).toEqual(saved);
    expect(await followTrading({ exchanges: [nado(1_057, 110)], saved, from: sec(-19), end: sec(2, 6), past: records(async () => { throw new Error('no answer'); }) })).toEqual(saved);
  });
});
