import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { type AddressInfo } from 'node:net';
import { day, iso } from '../src/prediction-markets/shared';
import config from '../config/config.json';
import { goodSigns, isSigns, judge, limits, place, stopSigns, type Averages, type Facts } from '../src/prediction-markets/signs';
import { bets, createSignsService, fundFlows, readBetWeek, trendOf, yearlySwing } from '../server/prediction-markets/signs';
import { averagesOf } from '../server/prediction-markets/averages';
import { predictionRouter } from '../server/prediction-markets/api';

const now = Date.parse('2026-12-29T13:00:00Z');
const signal = new AbortController().signal;
// The owner edits the limits, so every value here is built from them.
const calm: Facts = {
  broken: { btc: limits.happenedPercent - 1, eth: 1 },
  brokenBet: { now: limits.brokenBetPercent, low: limits.brokenBetPercent, high: 99, wholeWeek: true },
  sales: {
    strategy: { date: '2026-12-21', change: 1500, sold: false },
    bitmine: { date: '2026-12-28', change: 1100, sold: false },
    recent: [],
  },
  funds: {
    recent: -limits.outflowUsd,
    months: Array.from({ length: limits.inflowMonths }, (_, i) => ({ month: `2026-0${i + 1}`, usd: i ? 5 : 0 })),
    through: '2026-12-28',
  },
  ethInBtc: limits.ethInBtc,
  trend: { price: 48000, average: 68000, days: limits.trendDays - 1 },
  swing: limits.swingPercent,
  upgrade: { btc: 1, eth: limits.happenedPercent - 1 },
};
const all = [...stopSigns, ...goodSigns];

const today = Math.floor(now / day) * day;
/** The same coins into the funds every day. */
const steady = (coins: number, days = 200) =>
  Array.from({ length: days }, (_, i) => ({ d: iso(today - (days - i) * day).slice(0, 10), etfFlow: String(coins) }));
/** Closed days and the running one. `close` gets the number of days ago. */
const candles = (close: (ago: number) => number, days = limits.trendAverageDays + 60) =>
  Array.from({ length: days }, (_, i) => {
    const ago = days - 1 - i,
      open = today - ago * day;
    return [open, '1', '1', '1', String(close(ago)), '1', open + day - 1];
  });
/** Weeks from Monday to Sunday, the running one last. */
const weekly = (close: (ago: number) => number, weeks: number) =>
  Array.from({ length: weeks }, (_, i) => {
    const ago = weeks - 1 - i;
    return [Date.parse('2026-12-28') - ago * 7 * day, '1', '1', '1', String(close(ago))];
  });
const option = (end: string, strike: number, mark_iv: number, kind = 'C') => ({
  instrument_name: `BTC-${end}-${strike}-${kind}`,
  mark_iv,
  underlying_price: 50000,
});
/** All sources, with one that can be switched off by a part of its address. */
function sources() {
  const state = { down: '', calls: [] as string[] };
  const read = async (url: string) => {
    state.calls.push(url);
    if (state.down && url.includes(state.down)) throw Error('offline');
    if (url.includes('/markets/slug/')) {
      const slug = url.split('/').at(-1);
      return { slug, outcomes: '["No","Yes"]', outcomePrices: '["0.86","0.14"]', clobTokenIds: '["1","2"]' };
    }
    if (url.includes('prices-history')) return { data: [{ timestamp: (now - 9 * day) / 1000, price: 0.13 }] };
    if (url.includes('etf-flow')) return steady(20);
    if (url.includes('treasury-companies'))
      return [
        { d: '2026-12-08', strategy: 5000 },
        { d: '2026-12-09', strategy: 4300 },
        { d: '2026-12-10', strategy: null },
        { d: '2026-12-24', strategy: 5800 },
        { d: '2026-12-25', strategy: 5799 },
      ];
    if (url.includes('public_treasury'))
      return {
        transactions: [
          { date: now - 9 * day, coin_id: 'ethereum', holding_net_change: 900 },
          { date: now - 2 * day, coin_id: 'ethereum', holding_net_change: 1100 },
          { date: now - 1 * day, coin_id: 'other', holding_net_change: -50 },
        ],
      };
    if (url.includes('ticker')) return { price: '0.03205' };
    if (url.includes('interval=1w')) return weekly(() => 40000, Number(url.split('limit=')[1]));
    if (url.includes('startTime=')) {
      const from = Number(url.match(/startTime=(\d+)/)![1]);
      return candles(() => 50000, (today - from) / day + 1).slice(0, 1000);
    }
    if (url.includes('klines')) return candles(() => 50000);
    return { result: [option('31DEC27', 40000, 60), option('31DEC27', 60000, 50)] };
  };
  return { state, read };
}

describe('signs for the months ahead', () => {
  it('turns every sign on only beyond its limit, and never calls an unknown sign off', () => {
    expect(all.map((id) => judge(calm)[id])).toEqual(all.map(() => false));
    const beyond: Facts = {
      broken: { btc: 1, eth: limits.happenedPercent },
      brokenBet: { ...calm.brokenBet!, low: limits.brokenBetPercent + 0.1 },
      sales: { ...calm.sales!, recent: ['bitmine'] },
      funds: {
        ...calm.funds!,
        recent: -limits.outflowUsd - 1,
        months: calm.funds!.months.map((m) => ({ ...m, usd: 1 })),
      },
      ethInBtc: limits.ethInBtc - 0.0001,
      trend: { ...calm.trend!, days: limits.trendDays },
      swing: limits.swingPercent - 0.1,
      upgrade: { btc: limits.happenedPercent, eth: 1 },
    };
    expect(all.map((id) => judge(beyond)[id])).toEqual(all.map(() => true));
    const none = Object.fromEntries(Object.keys(calm).map((k) => [k, null])) as unknown as Facts;
    expect(all.map((id) => judge(none)[id])).toEqual(all.map(() => null));
    // One company did not sell, the other one is not known.
    expect(judge({ ...calm, sales: { ...calm.sales!, bitmine: null } }).sales).toBeNull();
    expect(judge({ ...beyond, sales: { ...beyond.sales!, strategy: null } }).sales).toBe(true);
    // High since the first known price, but the start of the week is missing.
    expect(judge({ ...beyond, brokenBet: { ...beyond.brokenBet!, wholeWeek: false } }).brokenBet).toBeNull();
    const answer = { schemaVersion: '1', asOfUtc: iso(now), facts: none } as const;
    expect(isSigns(answer) && isSigns({ ...answer, facts: calm })).toBe(true);
    expect(isSigns({ ...answer, facts: { ...calm, swing: 'high' as unknown as number } })).toBe(false);
    const weeks = { through: '2026-12-27', price: [1, 2], day: [1, 2], week: [1, 2] };
    const btcAverages: Averages = { price: 1, day: 1, week: 1, weeks };
    expect(isSigns({ ...answer, facts: { ...calm, btcAverages, ethAverages: null } })).toBe(true);
    const uneven = { ...btcAverages, weeks: { ...weeks, day: [1] } };
    expect(isSigns({ ...answer, facts: { ...calm, btcAverages: uneven } })).toBe(false);
  });
  it('fills quiet days of the bet with the last price before them', async () => {
    const week = limits.brokenBetDays * day;
    const run = (points: [number, number][]) =>
      readBetWeek(
        { percent: 31, token: '2' },
        now,
        async () => ({ data: points.map(([ago, price]) => ({ timestamp: (now - ago) / 1000, price })) }),
        signal,
      );
    // The older low price ended before the week, the one that was valid at its start counts.
    expect(await run([[week + 2 * day, 0.1], [week + day, 0.27], [day, 0.3]])).toEqual({
      now: 31,
      low: 27,
      high: 31,
      wholeWeek: true,
    });
    expect((await run([[week + day, 0.27], [day, 0.2]])).low).toBe(20);
    expect((await run([[day, 0.3]])).wholeWeek).toBe(false);
    expect((await run([])).wholeWeek).toBe(false);
  });
  it('sums the fund flows of the last days and of finished months only', () => {
    const prices = candles(() => 50000);
    const f = fundFlows(steady(20), prices, now);
    expect(f.recent).toBe(limits.outflowDays * 1e6);
    expect(f.months).toHaveLength(limits.inflowMonths);
    expect(f.months.at(-1)).toEqual({ month: '2026-11', usd: 30e6 });
    expect(f.through).toBe('2026-12-28');
    // Each day counts at its own price.
    const doubled = candles((ago) => (ago <= 10 ? 100000 : 50000));
    expect(fundFlows(steady(20), doubled, now).recent).toBe((limits.outflowDays + 10) * 1e6);
    const later = now + (limits.fundsOldestDays + 2) * day;
    expect(() => fundFlows(steady(20), prices, later)).toThrow('Old');
    expect(() => fundFlows(steady(20, 10), prices, now)).toThrow('Month');
    expect(() => fundFlows([{ d: '2026-12-28', etfFlow: 'x' }], prices, now)).toThrow('Unexpected');
    expect(() => fundFlows([], prices, now)).toThrow('Unexpected');
  });
  it('counts closed days in a row above the average of their own day', () => {
    const trend = (close: (ago: number) => number) => trendOf(candles(close), now);
    // The running day is not closed yet and does not count.
    expect(trend((ago) => (ago === 0 ? 90 : 100))).toMatchObject({ price: 90, average: 100, days: 0 });
    expect(trend((ago) => (ago <= 4 ? 120 : 100)).days).toBe(4);
    expect(trend((ago) => (ago === 1 ? 50 : ago <= 9 ? 120 : 100)).days).toBe(0);
    const gap = candles(() => 100).filter((_, i) => i !== 100);
    expect(() => trendOf(gap, now)).toThrow('Incomplete');
  });
  it('averages finished days and weeks, for now and for every past week that has both averages', () => {
    const span = config.longAverages.weeks,
      days = limits.trendAverageDays;
    // Four finished weeks more than the longer average needs. The running day and week do not count.
    const list = weekly((ago) => (ago === 0 ? 9 : ago === 1 ? 300 : 100), span + 5);
    const daily = candles((ago) => (ago === 0 ? 80 : 100), days + 30);
    const a = averagesOf(daily, list, now);
    expect(a).toMatchObject({ price: 80, day: 100, week: Math.round(100 + 200 / span) });
    expect(a.weeks.through).toBe('2026-12-27');
    expect(a.weeks.price).toEqual([100, 100, 100, 100, 300]);
    expect(a.weeks.week).toEqual([100, 100, 100, 100, a.week]);
    expect(a.weeks.day).toEqual([100, 100, 100, 100, 100]);
    // Each past week gets the average of its own last days.
    const jump = averagesOf(candles((ago) => (ago <= 9 ? 100 + days : 100), days + 30), list, now);
    expect(jump.day).toBe(109);
    // Its newest week ended two days ago, when eight days had the higher price.
    expect(jump.weeks.day.slice(-2)).toEqual([101, 108]);
    // Fewer days than weeks: the chart starts later. Gaps and too few prices give no average.
    expect(averagesOf(daily.slice(20), list, now).weeks.price).toHaveLength(2);
    expect(() => averagesOf(daily, list.filter((_, i) => i !== 50), now)).toThrow('Incomplete');
    expect(() => averagesOf(daily, list.slice(10), now)).toThrow('Incomplete');
    expect(() => averagesOf(daily, list, now + 7 * day)).toThrow('Incomplete');
  });
  it('counts how often a price was on the same side of its average, and further away', () => {
    const averages = Array(10).fill(100);
    const prices = [60, 70, 80, 90, 95, 100, 110, 120, 130, 150];
    expect(place(75, 100, prices, averages)).toEqual({ gap: -0.25, share: 50, further: 20 });
    expect(place(140, 100, prices, averages)).toMatchObject({ share: 40, further: 10 });
  });
  it('reads the expected yearly swing at the current price, 12 months ahead', () => {
    const at = Date.parse('2026-12-31T08:00:00Z');
    expect(yearlySwing([option('31DEC27', 40000, 60), option('31DEC27', 60000, 50)], at)).toBe(55);
    // Variance grows evenly between the dates: the result lies between the two swings.
    const two = [option('25JUN27', 40000, 40), option('25JUN27', 60000, 40)];
    const later = [option('30JUN28', 40000, 60), option('30JUN28', 60000, 60), option('30JUN28', 50000, 5, 'P')];
    const mixed = yearlySwing([...later, ...two], at);
    const [a, b] = [Date.parse('2027-06-25T08:00:00Z'), Date.parse('2028-06-30T08:00:00Z')].map((x) => (x - at) / (365 * day));
    expect(mixed).toBeCloseTo(Math.sqrt(1600 * a + ((3600 * b - 1600 * a) * (1 - a)) / (b - a)), 1);
    expect(() => yearlySwing([option('29JAN27', 40000, 40), option('29JAN27', 60000, 40)], at)).toThrow('12 months');
  });
  it('keeps the other signs during an outage and asks again only for the missing sources', async () => {
    let time = now;
    const { state, read } = sources();
    const waits: { run: () => void; ms: number }[] = [];
    const load = createSignsService(read, () => time, (run, ms) => void waits.push({ run, ms }));
    state.down = 'coingecko';
    const [first, same] = await Promise.all([load(), load()]);
    expect(same).toBe(first);
    expect(first.facts).toMatchObject({
      broken: { btc: 14, eth: 14 },
      brokenBet: { now: 14, low: 13, high: 14, wholeWeek: true },
      // The sale counts more than the newer purchase, and a change of one coin is a correction.
      sales: { strategy: { date: '2026-12-09', change: -700, sold: true }, bitmine: null, recent: ['strategy'] },
      funds: { recent: limits.outflowDays * 1e6 },
      ethInBtc: 0.03205,
      swing: 55,
    });
    expect(state.calls.filter((u) => u.endsWith(bets.btcUpgrade))).toHaveLength(1);
    // One request for the signs, and for each coin the weeks and the days of the chart.
    const prices = state.calls.filter((u) => u.includes('klines'));
    expect(prices.filter((u) => !/startTime|interval=1w/.test(u))).toHaveLength(1);
    expect(new Set(prices).size).toBe(prices.length);
    const { btcAverages, ethAverages } = first.facts;
    expect(btcAverages).toMatchObject({ price: 50000, day: 50000, week: 40000 });
    expect(ethAverages!.weeks.price).toHaveLength(Math.round((config.longAverages.chartYears * 365.25) / 7));
    state.calls = [];
    await load();
    expect(state.calls).toEqual([]);
    // It asks again by itself, and less often after every miss.
    time += waits[0].ms;
    waits[0].run();
    await vi.waitFor(() => expect(waits).toHaveLength(2));
    expect(waits.map((w) => w.ms / 60000)).toEqual([limits.retryMinutes, limits.retryMinutes * 2]);
    expect(state.calls).toHaveLength(1);
    state.down = '';
    time += waits[1].ms;
    const second = await load();
    expect(second.facts.sales).toMatchObject({ bitmine: { change: 1100, sold: false } });
    expect(waits).toHaveLength(2);
    // The time belongs to the oldest value on the page.
    expect(second.asOfUtc).toBe(iso(now));
    state.down = '//';
    time = now + (limits.keepHours - 1) * 3600000;
    expect((await load()).facts.ethInBtc).toBe(0.03205);
    time += 2 * 3600000;
    const late = (await load()).facts;
    expect([late.ethInBtc, late.swing, late.broken]).toEqual([null, null, null]);
    // Reports and fund flows carry their own dates and stay longer.
    expect(late.funds?.through).toBe('2026-12-28');
    time = now + (limits.slowKeepHours + 2) * 3600000;
    expect(Object.values((await load()).facts)).toEqual(Array(10).fill(null));
  });
  it('answers without settings and reports a failure as retriable', async () => {
    const load = vi.fn(createSignsService(sources().read, () => now));
    const app = express()
      .use('/ok', predictionRouter(vi.fn(), null, load))
      .use('/down', predictionRouter(vi.fn(), null, vi.fn().mockRejectedValue(Error('offline'))))
      .listen(0, '127.0.0.1');
    try {
      await new Promise<void>((done) => app.once('listening', done));
      const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port;
      expect((await fetch(base + '/ok/signs?asset=BTC')).status).toBe(400);
      expect(load).not.toHaveBeenCalled();
      const ok = await fetch(base + '/ok/signs');
      expect(ok.headers.get('Cache-Control')).toMatch(/^public, max-age=\d+$/);
      expect(isSigns(await ok.json())).toBe(true);
      const down = await fetch(base + '/down/signs');
      expect([down.status, down.headers.get('Retry-After'), down.headers.get('Cache-Control')]).toEqual([503, '60', 'no-store']);
    } finally {
      app.close();
    }
  });
});
