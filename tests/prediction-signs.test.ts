import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { type AddressInfo } from 'node:net';
import { day, iso } from '../src/prediction-markets/shared';
import { goodSigns, isSigns, judge, limits, stopSigns, type Facts } from '../src/prediction-markets/signs';
import { bets, createSignsService, parseFunds, readBetWeek, readTrend, yearlySwing } from '../server/prediction-markets/signs';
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

const page = (days: [number, number | null][]) =>
  `<p></p><script id="__NEXT_DATA__" type="application/json" crossorigin="anonymous">${JSON.stringify({
    props: {
      pageProps: {
        flows: {
          data: { flows: Object.fromEntries(days.map(([at, Bitcoin]) => [at / 1000, { date: at / 1000, Bitcoin }])) },
        },
      },
    },
  })}</script><p></p>`;
const today = Math.floor(now / day) * day;
const steady = (usd: number) => page(Array.from({ length: 200 }, (_, i) => [today - (i + 1) * day, usd]));
/** Closed days and the running one. `close` gets the number of days ago. */
const candles = (close: (ago: number) => number, days = limits.trendAverageDays + 60) =>
  Array.from({ length: days }, (_, i) => {
    const ago = days - 1 - i,
      open = today - ago * day;
    return [open, '1', '1', '1', String(close(ago)), '1', open + day - 1];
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
    if (url.includes('public_treasury'))
      return {
        transactions: [
          { date: now - 20 * day, coin_id: 'bitcoin', type: 'sell', holding_net_change: -700 },
          { date: now - 5 * day, coin_id: 'bitcoin', type: 'buy', holding_net_change: 1500 },
          { date: now - 2 * day, coin_id: 'ethereum', type: 'buy', holding_net_change: 1100 },
          { date: now - 1 * day, coin_id: 'other', type: 'sell', holding_net_change: -1 },
        ],
      };
    if (url.includes('ticker')) return { price: '0.03205' };
    if (url.includes('klines')) return candles(() => 50000);
    return { result: [option('31DEC27', 40000, 60), option('31DEC27', 60000, 50)] };
  };
  const text = async (url: string) => {
    state.calls.push(url);
    if (state.down && url.includes(state.down)) throw Error('offline');
    return steady(1e6);
  };
  return { state, read, text };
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
    // High since the first known price, but the start of the week is missing.
    expect(judge({ ...beyond, brokenBet: { ...beyond.brokenBet!, wholeWeek: false } }).brokenBet).toBeNull();
    const answer = { schemaVersion: '1', asOfUtc: iso(now), facts: none } as const;
    expect(isSigns(answer) && isSigns({ ...answer, facts: calm })).toBe(true);
    expect(isSigns({ ...answer, facts: { ...calm, swing: 'high' as unknown as number } })).toBe(false);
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
    const f = parseFunds(steady(1e6), now);
    expect(f.recent).toBe(limits.outflowDays * 1e6);
    expect(f.months).toHaveLength(limits.inflowMonths);
    expect(f.months.at(-1)).toEqual({ month: '2026-11', usd: 30e6 });
    expect(f.through).toBe('2026-12-28');
    expect(() => parseFunds(steady(1), now + (limits.fundsOldestDays + 2) * day)).toThrow('Old');
    expect(() => parseFunds(page([[today - day, 5]]), now)).toThrow('Month');
    expect(() => parseFunds('<html></html>', now)).toThrow('Unexpected');
  });
  it('counts closed days in a row above the average of their own day', async () => {
    const trend = (close: (ago: number) => number) => readTrend(now, async () => candles(close), signal);
    // The running day is not closed yet and does not count.
    expect(await trend((ago) => (ago === 0 ? 90 : 100))).toMatchObject({ price: 90, average: 100, days: 0 });
    expect((await trend((ago) => (ago <= 4 ? 120 : 100))).days).toBe(4);
    expect((await trend((ago) => (ago === 1 ? 50 : ago <= 9 ? 120 : 100))).days).toBe(0);
    const gap = candles(() => 100).filter((_, i) => i !== 100);
    await expect(readTrend(now, async () => gap, signal)).rejects.toThrow('Incomplete');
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
  it('keeps the other signs during an outage and asks again only for the missing source', async () => {
    let time = now;
    const { state, read, text } = sources();
    const load = createSignsService(read, text, () => time);
    state.down = 'defillama';
    const [first, same] = await Promise.all([load(), load()]);
    expect(same).toBe(first);
    expect(first.facts).toMatchObject({
      broken: { btc: 14, eth: 14 },
      brokenBet: { now: 14, low: 13, high: 14, wholeWeek: true },
      sales: { strategy: { change: -700, sold: true }, bitmine: { change: 1100, sold: false }, recent: ['strategy'] },
      funds: null,
      ethInBtc: 0.03205,
      swing: 55,
    });
    expect(state.calls.filter((u) => u.endsWith(bets.btcUpgrade))).toHaveLength(1);
    state.calls = [];
    await load();
    expect(state.calls).toEqual([]);
    state.down = '';
    time += limits.retryMinutes * 60000;
    const second = await load();
    expect(state.calls).toEqual(['https://defillama.com/etfs']);
    expect(second.facts.funds).not.toBeNull();
    // The time belongs to the oldest value on the page.
    expect(second.asOfUtc).toBe(iso(now));
    state.down = '//';
    time += (limits.keepHours - 1) * 3600000;
    expect((await load()).facts.ethInBtc).toBe(0.03205);
    time += 2 * 3600000;
    expect(Object.values((await load()).facts)).toEqual(Array(8).fill(null));
  });
  it('answers without settings and reports a failure as retriable', async () => {
    const load = vi.fn(createSignsService(sources().read, sources().text, () => now));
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
