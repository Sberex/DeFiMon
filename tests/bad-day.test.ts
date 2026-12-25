import { describe, expect, it, vi } from 'vitest';
import saved from './fixtures/bad-day.json' with { type: 'json' };
import { badDay, createBadDays, movesOn, type DayBet } from '../server/bad-day.js';
import { closeOn, createPriceDays, movesKnown, type Closes } from '../server/price-days.js';
import { MARKETS, farApart, largePart, outsideClosed, ownPriceOnly } from '../src/bad-day.js';
import { equityOf, type ExchangeAccount, type ExchangeResult, type ExchangeTrade } from '../src/exchanges.js';
import { crossings } from '../src/limits.js';
import { dayEvents, pieces, tradingAccounts } from '../src/losses.js';
import type { Portfolio } from '../src/types.js';
// A bad day from the trades of now (Manifest rule 84), the size of the market (86) and the price outside (83).
const DAY = 86_400_000, today = Date.parse('2026-12-25T00:00:00Z') / DAY, days = saved.days as unknown as Record<string, [number, number, number, number][]>;
const closes = (coin: string): Closes => { const rows = days[coin]!, first = rows[0]![0]; const prices: (number | null)[] = []; for (const [day, close] of rows) prices[day - first] = close; return { first, prices: Array.from(prices, p => p ?? null) }; };
const flat = (n: number, last = today): Closes => ({ first: last - n, prices: Array(n + 1).fill(100) });

describe('a bad day', () => {
  it('is the average of the nine worst days of the last year for test wallet 6', () => {
    const d = badDay(saved.trades.map(t => ({ ...t, closes: closes(t.coin) })), today)!;
    expect(d.known).toBe(1); expect(d.days).toBe(365); expect(d.worst!.on).toBe('2026-02-13');
    // The specification has $160,768 and $326,829, worked out by a script of its own.
    expect(Math.round(d.usd!)).toBe(160_768); expect(Math.abs(d.worst!.usd - 326_829)).toBeLessThan(5);
  });
  it('gives no figure when too little of the trades is known', () => {
    const bets: DayBet[] = [{ coin: 'A', usd: 89, closes: flat(400) }, { coin: 'NEW', usd: 11, closes: flat(30) }];
    expect(badDay(bets, today)).toEqual({ known: 0.89, days: 365, usd: null, worst: null }); expect(badDay([], today)).toBeNull();
    expect(badDay([{ coin: 'A', usd: 99, closes: flat(400) }, bets[1]!], today)!.usd).toBe(0);
    expect(badDay([{ coin: 'A', usd: 1, closes: flat(95) }], today)!.days).toBe(94);
  });
  it('sets a long off against a short of the same coin, and counts coins behind the trades', () => {
    const fall = flat(400); fall.prices[fall.prices.length - 2] = 50; // 24 December: 100 to 50.
    expect(badDay([{ coin: 'A', usd: 1000, closes: fall }, { coin: 'A', usd: -1000, closes: fall }], today)!.usd).toBe(0);
    expect(badDay([{ coin: 'A', usd: 1000, closes: fall }, { coin: 'A', usd: 200, closes: fall }], today)!.worst).toEqual({ usd: 600, on: '2026-12-24' });
  });
  it('takes the lowest price on the crash day, and names coins without one', () => {
    const day = Date.parse('2025-10-10') / DAY, a = { ...flat(500), crashLow: 60 };
    expect(movesOn([{ coin: 'A', usd: 1, closes: a }, { coin: 'B', usd: 1, closes: flat(100) }], day, true)).toEqual({ on: '2025-10-10', moves: { A: -0.4 }, missing: ['B'] });
  });
});

const trade = (coin: string, sizeUsd: number, more: Partial<ExchangeTrade> = {}): ExchangeTrade => ({ id: '7', market: coin, coin, kind: 'crypto', side: 'short', size: 1, sizeUsd, entryPrice: 1, markPrice: 2, valueUsd: 0, isolatedUsd: null, maintenanceUsd: sizeUsd / 50, closePrice: null, leverage: null, priceUsd: null, fundingUsd: null, fundingApr: null, ...more });
const account = (cash: number, trades: ExchangeTrade[]): ExchangeAccount => { const a = { id: '1', name: null, coins: [{ symbol: 'USDC', address: null, amount: cash, priceUsd: 1, valueUsd: cash, backs: 1, stable: true }], trades, waitingUsd: 0, equityUsd: 0, ownTotalUsd: null, month: null }; return { ...a, equityUsd: equityOf(a) }; };
const lighter = (a: ExchangeAccount): ExchangeResult => ({ exchange: 'lighter', url: '', status: 'ok', updatedAt: '2026-12-25T10:00:00.000Z', warnings: [], accounts: [a], shares: [] });
const now = () => Date.parse('2026-12-25T10:00:00Z');

describe('prices of past days', () => {
  const candles = (n: number) => ({ c: Array.from({ length: n }, (_, i) => ({ t: (today - n + 1 + i) * DAY, c: 100, l: 90, v: 5 })) });
  it('asks the exchange of the trade, then Hyperliquid when its record is short, and never names a wallet', async () => {
    const asked: string[] = [], ask = vi.fn(async (url: string, body?: unknown) => { asked.push(`${url} ${JSON.stringify(body ?? '')}`); return url.includes('hyperliquid') ? candles(420).c.map(x => ({ ...x, c: '100', l: '90', v: '1000' })) : candles(120); });
    const p = createPriceDays(ask as never, now), c = (await p.of('lighter', trade('1000PEPE', 1)))!;
    expect(movesKnown(c)).toBe(419); expect(closeOn(c, today)).toBe(100); expect(c.units).toBe(5); // The size of the market is that of the exchange where the trade is.
    expect(asked).toHaveLength(2); expect(asked[0]).toContain('market_id=7&'); expect(asked[1]).toContain('"coin":"kPEPE"'); expect(asked.join()).not.toMatch(/0x[\da-f]{40}/i);
    await p.of('lighter', trade('1000PEPE', 1)); expect(asked).toHaveLength(2);
    await p.of('veranta', trade('XAU', 1, { kind: 'other' })); expect(asked[2]).toContain('"coin":"xyz:GOLD"');
  });
  it('leaves room for the balances of wallets on Hyperliquid, and asks again after a fault', async () => {
    const ask = vi.fn(async () => candles(400).c.map(x => ({ ...x, c: '1', l: '1', v: '1' }))), p = createPriceDays(ask as never, now);
    const all = await Promise.allSettled(Array.from({ length: MARKETS.badDay.hyperliquidAMinute + 5 }, (_, i) => p.hyperliquid(`C${i}`)));
    expect(ask).toHaveBeenCalledTimes(MARKETS.badDay.hyperliquidAMinute); expect(all.filter(r => r.status === 'rejected')).toHaveLength(5);
  });
});

describe('what a wallet check adds', () => {
  const prices = { hyperliquid: async () => flat(500), of: async () => ({ ...closes('VVV'), units: 1_000 }) };
  it('puts a bad day and an average day of the market to each account', async () => {
    const r = lighter(account(1_000, [trade('VVV', 5_000, { facts: { day: 10, apart: 0 } })])), added = await createBadDays(prices as never, now)(null, [r]);
    expect(r.accounts[0]!.badDay!.usd).toBeGreaterThan(1_000); expect(r.accounts[0]!.trades[0]!.facts!.day).toBe(2_000); expect(added!.worst!.moves.VVV).toBeGreaterThan(0.3); expect(added!.worst!.moves.BTC).toBe(0);
    const p = { address: '0x' + '1'.repeat(40), chain: 'Ethereum', updatedAt: '', blockNumber: '1', protocols: [], wallets: [], exchanges: [r], tradingDays: added } as unknown as Portfolio, all = pieces(p);
    expect(tradingAccounts(p)[0]!.badDay).toBe(r.accounts[0]!.badDay); const [worst] = dayEvents(all, added!); expect(worst).toMatchObject({ name: '13 February 2026 again', loss: 1_000, forcedSales: 1 }); expect(worst!.detail).toMatch(/^The worst day of the last year for your trades: VVV \+\d+%$/);
    expect(crossings(p, 1_000, null).find(c => c.id === 'bad-day:Lighter:1')!.text).toMatch(/one bad day would be enough for a forced close/);
  });
  it('says nothing when the prices are late, and never fails', async () => {
    const never = { hyperliquid: () => new Promise(() => {}), of: () => new Promise(() => {}) }, r = lighter(account(1_000, [trade('VVV', 5_000)]));
    expect(await createBadDays(never as never, now, 5)(null, [r])).toBeNull(); expect(r.accounts[0]!.badDay).toBeUndefined();
    const broken = { hyperliquid: async () => { throw new Error('x'); }, of: async () => { throw new Error('x'); } }; await createBadDays(broken as never, now)(null, [r]); expect(r.accounts[0]!.badDay).toEqual({ known: 0, days: 0, usd: null, worst: null });
  });
});

it('marks a trade that is large for its market, a price away from outside, and closed markets', () => {
  expect(largePart(1_000, { day: 5_000, apart: 0 })).toBe(0.2); expect(largePart(400, { day: 5_000, apart: 0 })).toBeNull(); expect(largePart(1_000, { day: null, apart: 0 })).toBeNull(); expect(largePart(1_000)).toBeNull();
  expect(farApart({ day: 1, apart: -0.082 })).toBe(-0.082); expect(farApart({ day: 1, apart: 0.009 })).toBeNull(); expect(farApart({ day: 1, apart: null })).toBeNull();
  expect([outsideClosed(Date.parse('2026-12-26T12:00:00Z')), outsideClosed(Date.parse('2026-12-25T20:59:00Z')), outsideClosed(Date.parse('2026-12-27T22:00:00Z'))]).toEqual([true, false, false]);
  expect(ownPriceOnly({ kind: 'crypto', facts: { day: 1, apart: null } }, now())).toBe(true); expect(ownPriceOnly({ kind: 'crypto' }, now())).toBe(false);
});
