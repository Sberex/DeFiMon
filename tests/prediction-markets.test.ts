import { describe, expect, it, vi } from 'vitest';
import express from 'express';
import { type AddressInfo } from 'node:net';
import { readFileSync } from 'node:fs';
import {
  bestMethod,
  nearestTouches,
  day,
  emptyPrices,
  hour,
  iso,
  method,
  newYorkTime,
  nextSettlements,
  ordered,
  type Quote,
  type Touch,
} from '../src/prediction-markets/shared';
import { readWalletRoute, walletRouteSearch } from '../src/wallet-route';
import { checkBins, crossing, fitSurvival, screenBook, type RawBook } from '../server/prediction-markets/curves';
import { estimateBlend, z } from '../server/prediction-markets/model';
import { parseListing, type Listing } from '../server/prediction-markets/catalog';
import { createCollector, volOf, type Capture } from '../server/prediction-markets/sources';
import { assembleSnapshot, createSnapshotService } from '../server/prediction-markets/snapshot';
import { predictionRouter } from '../server/prediction-markets/api';
import { evidence, recordForecast, score } from '../server/prediction-markets/scoring';
import { historyReader, runCutoff } from '../server/prediction-markets/archive';
import { buildHistory } from '../server/prediction-markets/history';
import { tooEarly, waitForDecision } from '../server/prediction-markets/schedule';
import { isHistory } from '../src/prediction-markets/History';

const t = Date.parse('2026-12-28T03:00:00Z');
const url = 'https://polymarket.com/event/bitcoin-above-on-december-28-2026';
const id = '0x' + '1'.repeat(64);
const book = (bid: number, ask: number, token = '1', now = t): RawBook => ({
  market: id,
  timestamp: String(now),
  asset_id: token,
  bids: [
    { price: String(bid - 0.005), size: '60' },
    { price: String(bid), size: '40' },
  ],
  asks: [
    { price: String(ask + 0.01), size: '300' },
    { price: String(ask), size: '50' },
  ],
});
function quote(strike: number, p: number, width = 0.01): Quote {
  return screenBook(
    { conditionId: id, yesTokenId: '1', url, strike },
    book(p - width / 2, p + width / 2),
    10000,
    t,
  );
}
const prices = [0.99, 0.95, 0.8, 0.4, 0.05, 0.01];
function capture(at = t): Capture {
  const end = Date.parse(nextSettlements(at)[0].settleUtc);
  const books = new Map<string, RawBook>();
  const contracts = prices.map((p, i) => {
    const token = String(i + 1),
      conditionId = id.slice(0, -1) + i;
    books.set(token, { ...book(p - 0.005, p + 0.005, token, at), market: conditionId });
    return { yesTokenId: token, conditionId, strike: 44000 + i * 2000, url };
  });
  const listing: Listing = {
    family: 'above',
    contracts,
    end,
    start: 0,
    source: 'Binance',
    rule: 'Noon',
    url,
    volume: 1200,
    liquidity: 15000,
  };
  return {
    asset: 'BTC',
    at,
    books,
    listings: [listing],
    spot: 49000,
    spotTime: at,
    closes: Array.from({ length: 43 }, (_, i) => 48000 + i * 40),
    path: null,
    warnings: [],
  };
}

function memoryStore() {
  const files = new Map<string, string>();
  const store = {
    find: async (id: string) => (files.has(id) ? { id, version: '1' } : null),
    download: async (id: string) => files.get(id)!,
    update: vi.fn(async (id: string, text: string) => {
      files.set(id, text);
    }),
    upload: async (id: string, text: string) => {
      expect(files.has(id)).toBe(false);
      files.set(id, text);
      return { id };
    },
  };
  return { files, store };
}

describe('public noon research', () => {
  it('strips private parameters and respects the NY cutoff and both DST changes', () => {
    const route = readWalletRoute('?section=prediction-markets&wallet=alice.eth');
    expect(route.wallet).toBeNull();
    expect(walletRouteSearch('?asset=ETH&wallet=alice.eth', { ...route, wallet: 'alice.eth' })).toBe(
      '?asset=ETH&section=prediction-markets',
    );
    expect(nextSettlements(t + 14 * hour - 1)[0].date).toBe('2026-12-28');
    expect(nextSettlements(t + 14 * hour)[6].date).toBe('2027-01-04');
    expect(newYorkTime('2027-03-14') - newYorkTime('2027-03-13')).toBe(23 * hour);
    expect(newYorkTime('2027-11-07') - newYorkTime('2027-11-06')).toBe(25 * hour);
  });
  it('uses outcome labels for tokens, rejects conflicting rules, and preserves a missing YES strike', () => {
    const leg = {
      description:
        'Binance 1 minute candle for BTC/USDT closing at 12:00 ET (noon) final Close higher than the price',
      endDate: iso(t + 14 * hour),
      outcomes: '["No","Yes"]',
      clobTokenIds: ['3', '4'],
      conditionId: id,
      groupItemTitle: '48,000',
      active: true,
      closed: false,
      enableOrderBook: true,
      acceptingOrders: true,
      question: 'Bitcoin above $48,000 on December 28?',
    };
    const e = {
      title: 'Bitcoin above ___ on December 28?',
      slug: url.split('/').at(-1),
      series: [{ id: '45' }],
      active: true,
      closed: false,
      endDate: leg.endDate,
      markets: [leg],
    };
    expect(parseListing(e, 'BTC', 'above', t)?.contracts[0].yesTokenId).toBe('4');
    leg.outcomes = '["Other","No"]';
    expect(parseListing(e, 'BTC', 'above', t)?.contracts[0].reason).toBe('INVALID_OUTCOME');
    leg.description = leg.description.replace('closing', 'starting');
    expect(parseListing(e, 'BTC', 'above', t)).toBeNull();
    expect(parseListing(e, 'ETH', 'above', t)).toBeNull();
  });
  it('inverts eligible inclusive Below contracts and rejects an ambiguous direction', () => {
    const leg = {
      description:
        'Binance 1 minute candle for BTC/USDT closing at 12:00 ET (noon) final Close at or below the price',
      endDate: iso(t + 14 * hour),
      outcomes: ['Yes', 'No'],
      clobTokenIds: ['1', '2'],
      conditionId: id,
      groupItemTitle: '≤48,000',
      active: true,
      closed: false,
      enableOrderBook: true,
      acceptingOrders: true,
      question: 'Bitcoin at or below $48,000 on December 28?',
    };
    const e = {
      title: 'Bitcoin below ___ on December 28?',
      slug: url.split('/').at(-1),
      series: [{ id: '45' }],
      active: true,
      closed: false,
      endDate: leg.endDate,
      markets: [leg],
    };
    const c = parseListing(e, 'BTC', 'above', t)!.contracts[0];
    const q = screenBook(c, book(0.3, 0.31), 10000, t);
    expect(q).toMatchObject({ depthBid: 350, depthAsk: 100, reasons: [] });
    expect(q.bid).toBeCloseTo(0.69);
    expect(q.ask).toBeCloseTo(0.7);
    leg.description += ' or strictly above';
    expect(parseListing(e, 'BTC', 'above', t)).toBeNull();
  });
  it('screens unsorted, stale, future, missing, thin, wide and crossed books before fitting', () => {
    const leg = { conditionId: id, yesTokenId: '1', strike: 49000, url };
    const screen = (b: RawBook) => screenBook(leg, b, 10000, t);
    expect(screen(book(0.5, 0.51))).toMatchObject({
      depthAsk: 350,
      depthBid: 100,
      bid: 0.5,
      ask: 0.51,
      reasons: [],
    });
    expect(screen({ ...book(0.5, 0.51), asks: [] }).reasons).toContain('INVALID_BOOK');
    expect(screen(book(0.5, 0.5)).reasons).toContain('INVALID_BOOK');
    expect(screen(book(0.5, 0.55)).reasons).toContain('WIDE_SPREAD');
    for (const when of [t - 300001, t + 1])
      expect(screen(book(0.5, 0.51, '1', when)).reasons).toContain('STALE_BOOK');
    expect(screen(book(0.5, 0.51, '2')).reasons).toContain('WRONG_MARKET');
    expect(screen({ ...book(0.5, 0.51), bids: [{ price: '.5', size: '99' }] }).reasons).toContain('THIN_BOOK');
  });
  it('respects bounded monotonicity, no interpolation through gaps, partial pairs and exact ties', () => {
    const fit = fitSurvival([quote(5, 0.1), quote(1, 0.8), quote(3, 0.51, 0.04), quote(2, 0.49, 0.04)]);
    expect(fit.points.map((v) => v.p)).toEqual([0.8, 0.5, 0.5, 0.1]);
    expect(fit.prices.median).toBeNull();
    expect(fit.reasons).toContain('median.PLATEAU');
    expect(fitSurvival([quote(1, 0.7), quote(2, 0.8), quote(3, 0.3)]).reasons).toContain('INFEASIBLE_BOOK');
    expect(
      crossing(
        [
          { k: 1, p: 0.8 },
          { k: 2, p: null },
          { k: 3, p: 0.2 },
        ],
        0.5,
      ).price,
    ).toBeNull();
    const q = prices.map((p, i) => quote(i + 1, p));
    q[1].reasons.push('THIN_BOOK');
    const a = fitSurvival(q);
    expect(a.prices.median).toBeCloseTo(3.75);
    expect(a.prices.range90).toBeNull();
    expect(a.prices.range95).toBeNull();
    expect(ordered({ median: 3, range90: null, range95: [2, 4] })).toBe(true);
    expect(ordered({ median: 3, range90: [2, 4], range95: [2, 3] })).toBe(false);
    expect(quote(100, 0.5).rawProbability).toBe(0.5);
  });
  it('gates bins on a complete partition and never uses an invalid bin as zero', () => {
    const bins = [0.1, 0.6, 0.3].map((p, i) => ({ ...quote(i, p), high: i === 2 ? null : i + 1 }));
    expect(checkBins(bins, [1, 2]).check.status).toBe('confirmed');
    bins[0].reasons.push('THIN_BOOK');
    expect(checkBins(bins).prices.median).toBeNull();
    expect(checkBins(bins).check.cuts).toHaveLength(2);
  });
  it('removes a stale model independently, keeps seven slots and rejects crossed barriers', () => {
    const c = capture(),
      before = assembleSnapshot(c);
    expect(before.dates).toHaveLength(7);
    expect(before.dates[0].forecast.status).toBe('estimated');
    expect(before.dates[1].forecast.status).toBe('unavailable');
    const future = capture();
    future.books.get('3')!.timestamp = String(t + 500);
    expect(assembleSnapshot(future, t + 1000).dates[0].quotes[2].reasons).toContain('STALE_BOOK');
    const stale = assembleSnapshot({ ...c, spotTime: t - 300001 });
    expect(stale.dates[0].median).toBe(before.dates[0].median);
    expect(stale.dates[0].forecast.median).toBeNull();
    const hit = {
      ...c.listings[0],
      family: 'weekly' as const,
      start: t - hour,
      contracts: [{ ...c.listings[0].contracts[3], direction: 'up' as const }],
    };
    const after = assembleSnapshot({
      ...c,
      listings: [hit],
      path: { start: t - hour, through: t, high: 52000, low: 47000 },
    });
    expect(after.touches[0].status).toBe('crossed');
    expect(after.dates[0].forecast.status).toBe('unavailable');
    expect(assembleSnapshot(c, t + 300001).status).toBe('unavailable');
  });

  it('reproduces both seven-day blends using the published component volatilities', () => {
    expect(z(0.975)).toBeCloseTo(1.959963985, 7);
    const fixture = JSON.parse(
      readFileSync(new URL('../docs/prediction-markets/seven-day.json', import.meta.url), 'utf8'),
    );
    for (const asset of ['BTC', 'ETH']) {
      const s = fixture.captures[0][asset],
        now = Date.parse(s.asOfUtc);
      const up = { quote: quote(s.upStart, s.upProbability), source: 'Chainlink', end: now + s.upDays * day };
      // A one-day touch with p=.5 and two representative Above strikes recover these scales.
      const touches = [-1, 1].map((sign, i) => {
        const level = s.spot * Math.exp(sign * s.hitVolatility[i] * z(0.75));
        return {
          level,
          weekly: true,
          quote: quote(level, 0.5),
          direction: sign < 0 ? ('down' as const) : ('up' as const),
          status: 'eligible' as const,
          rule: '1m',
          url,
          startUtc: iso(now),
          endUtc: iso(now + day),
        };
      });
      expect(s.dates).toHaveLength(7);
      for (const r of s.dates) {
        const points = [-1, 1].flatMap((sign, i) => {
          const scale = r.forecast.aboveVolatility[i];
          return scale && r.median
            ? [
                {
                  k: r.median * Math.exp(sign * scale * z(0.85) * Math.sqrt(r.forecast.leadHours / 24)),
                  p: sign < 0 ? 0.85 : 0.15,
                },
              ]
            : [];
        });
        const actual = estimateBlend(
          { now, up, touches, spot: s.spot, spotStatus: 'ok', vol: s.dailyVolatility },
          Date.parse(r.settleUtc),
          { points, prices: r },
          { points: [], prices: emptyPrices() },
          [],
        );
        for (const k of ['median', 'range90', 'range95'] as const) {
          const values = [actual[k]].flat(),
            expected = [r.forecast[k]].flat();
          expect(values).toHaveLength(expected.length);
          values.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 3));
        }
        expect(actual.fallbackFields).toEqual(r.forecast.fallbackFields);
      }
    }
  });
  it('shares work by asset, expires failed refreshes, and replaces an incomplete batch atomically', async () => {
    let now = t;
    const collect = vi.fn(async () => capture(now));
    const load = createSnapshotService(collect, () => now);
    const [first, second] = await Promise.all([load('BTC'), load('BTC')]);
    expect(collect).toHaveBeenCalledTimes(1);
    expect(first.snapshotId).toBe(second.snapshotId);
    now += 61000;
    const partial = capture(now);
    partial.books.delete('4');
    collect.mockResolvedValueOnce(partial);
    expect((await load('BTC')).dates[0].median).toBeNull();
    now += 121000;
    collect.mockRejectedValueOnce(Error('offline'));
    expect(await load('BTC')).toMatchObject({ status: 'delayed', warnings: ['REFRESH_FAILED'] });
    now += 181000;
    collect.mockRejectedValueOnce(Error('offline'));
    expect((await load('BTC')).status).toBe('unavailable');
    now += 61000;
    expect((await load('BTC')).dates[0].median).toBeGreaterThan(0);
  });
  it('retains independent spot data on a catalog outage and flags incomplete candle history', async () => {
    const collect = createCollector(
      async (url) => {
        if (url.includes('/ticker/')) return { symbol: 'BTCUSDT', lastPrice: '48000', closeTime: t };
        if (url.includes('/klines')) return [];
        throw Error('offline');
      },
      () => t,
    );
    const c = await collect('BTC');
    expect(c.warnings).toContain('above.SOURCE_DOWN');
    expect(c.spot).toBe(48000);
    expect(volOf(c.closes)).toBeNull();
    expect(assembleSnapshot(c).status).toBe('unavailable');
  });
  it('only accepts a single public asset and marks service failure as retriable', async () => {
    const load = vi.fn(async (asset: string) => {
      if (asset === 'ETH') throw Error('offline');
      return assembleSnapshot(capture());
    });
    const app = express().use('/api/prediction-markets', predictionRouter(load)).listen(0, '127.0.0.1');
    try {
      await new Promise<void>((done) => app.once('listening', done));
      const prefix = 'http://127.0.0.1:' + (app.address() as AddressInfo).port + '/api/prediction-markets?';
      for (const q of ['', 'asset=SOL', 'asset=BTC&wallet=example', 'asset=ETH&asset=ETH'])
        expect((await fetch(prefix + q)).status).toBe(400);
      expect(load).not.toHaveBeenCalled();
      const ok = await fetch(prefix + 'asset=BTC');
      expect(ok.status).toBe(200);
      expect((await ok.json()).dates).toHaveLength(7);
      const down = await fetch(prefix + 'asset=ETH');
      expect(down.status).toBe(503);
      expect(down.headers.get('Retry-After')).toBe('60');
    } finally {
      app.close();
    }
  });
  it('scores only outcomes known at decision time for a matching asset, weekday and horizon', () => {
    const s = assembleSnapshot(capture()),
      r = recordForecast(s, s.dates[0], []);
    expect(score({ median: 100, range90: [90, 110], range95: null }, 'range90', 100, 112)).toBe(60);
    const sample = [{ ...r, close: 48800, known: t + 7 * day }];
    expect(evidence(sample, 'BTC', r.end + 7 * day, t + 7 * day).calibration.errors).toHaveLength(0);
    expect(evidence(sample, 'BTC', r.end + 8 * day, t + 8 * day).reliability).toEqual([]);
    expect(evidence(sample, 'ETH', r.end + 14 * day, t + 14 * day).reliability).toEqual([]);
    const result = evidence(sample, 'BTC', r.end + 14 * day, t + 14 * day);
    expect(result.calibration.errors).toHaveLength(1);
    expect(result.reliability.find((x) => x.methodVersion === method && x.metric === 'median')).toMatchObject({
      settled: 1,
      matched: 1,
      deltaCI95: null,
    });
  });
  it('freezes decisions, records missing days, and settles each asset once without editing forecasts', async () => {
    const { files, store } = memoryStore();
    let now = t;
    const collect = vi.fn(async (asset: Capture['asset']) => ({ ...capture(now), asset }));
    const close = vi.fn(async () => 48000);
    const run = () => runCutoff(store, () => now, collect, close);
    await run();
    const original = [...files].find(([name]) => name.endsWith('-forecast.json'))!;
    expect(JSON.parse(original[1]).rows).toHaveLength(14);
    now += 15 * hour;
    await run();
    await run();
    expect(collect).toHaveBeenCalledTimes(2);
    expect(close).toHaveBeenCalledTimes(2);
    expect(files.get(original[0])).toBe(original[1]);
    const written = store.update.mock.calls.length;
    await run();
    expect(store.update.mock.calls.length).toBe(written);
    now = t + 2 * day;
    await run();
    const missed = [...files].find(([name]) => name.endsWith('2026-12-29-forecast.json'))!;
    expect(JSON.parse(missed[1]).rows.every((r: { missing: boolean }) => r.missing)).toBe(true);
    expect(collect).toHaveBeenCalledTimes(4);
  });
  it('publishes saved forecasts with the real price, and accuracy of every method by days ahead', async () => {
    const { files, store } = memoryStore();
    let now = t;
    const collect = async (asset: Capture['asset']) => ({ ...capture(now), asset });
    const run = () =>
      runCutoff(
        store,
        () => now,
        collect,
        async () => 48000,
      );
    await run();
    const reader = historyReader({ peek: store.find, download: store.download }, () => now)!;
    const before = await reader('BTC');
    expect(before).toMatchObject({ status: 'ok', firstDay: '2026-12-28', accuracy: [] });
    expect(before.rows.map((r) => r.days)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(before.rows.every((r) => r.close === null)).toBe(true);
    now += 15 * hour;
    await run();
    const after = await reader('BTC');
    expect(isHistory(after, 'BTC')).toBe(true);
    expect(isHistory(after, 'ETH')).toBe(false);
    expect(after.rows[0]).toMatchObject({ date: '2026-12-28', close: 48000, spot: 49000, missed: false });
    expect(after.rows[1].close).toBeNull();
    const saved = JSON.parse([...files].find(([name]) => name.endsWith('-forecast.json'))![1]).rows[0];
    expect(after.rows[0].prices.model!.median).toBeCloseTo(saved.estimates[method].median, 0);
    const model = after.accuracy.find((a) => a.method === 'model')!;
    const [low, high] = saved.estimates[method].range90;
    expect(model).toMatchObject({
      days: 0,
      settled: 1,
      spotMiss: 100 / 48,
      in90: Number(48000 >= low && 48000 <= high),
      of90: 1,
      of95: 1,
    });
    expect(model.miss).toBeCloseTo((100 * Math.abs(saved.estimates[method].median - 48000)) / 48000, 4);
    expect(after.accuracy.map((a) => a.method)).toContain('market');
    expect(JSON.stringify(after)).not.toMatch(/tokenId|books|conditionId/i);
  });
  it('counts misses outside the ranges and keeps unknown prices out of the accuracy', () => {
    const row = (at: number, close: number | undefined, spot: number | null = 100) => ({
      asset: 'BTC' as const,
      at,
      end: at + 38 * hour,
      spot,
      close,
      known: close ? at + 39 * hour : undefined,
      sigma: 0.02,
      vol: null,
      estimates: { [method]: { median: 100, range90: [90, 110] as [number, number], range95: null } },
      fallback: [],
    });
    const rows = [row(t, 105), row(t + day, 125), row(t + 2 * day, undefined), row(t + 3 * day, 100, null)];
    const { BTC, ETH } = buildHistory(rows, t + 4 * day);
    expect(ETH).toMatchObject({ status: 'empty', rows: [] });
    expect(BTC.accuracy).toEqual([
      expect.objectContaining({ settled: 3, days: 1, in90: 2, of90: 3, of95: 0, spotMiss: null, width90: 20 }),
    ]);
    expect(BTC.accuracy[0].miss).toBeCloseTo((100 * (5 / 105 + 25 / 125)) / 3, 8);
    expect(buildHistory(rows, t + 4 * day, 1).BTC.rows).toHaveLength(2);
  });
  it('starts with the next forecast, waits only shortly before it and tries a failed source again', async () => {
    const { files, store } = memoryStore();
    let now = t + 5 * hour;
    const collect = vi.fn(async (asset: Capture['asset']) => ({ ...capture(now), asset }));
    const run = () =>
      runCutoff(
        store,
        () => now,
        collect,
        async () => 48000,
      );
    expect(await run()).toBeNull();
    expect(files.size).toBe(0);
    now = t + day;
    collect.mockRejectedValueOnce(Error('offline'));
    await run();
    expect(collect).toHaveBeenCalledTimes(3);
    const rows = JSON.parse([...files].find(([name]) => name.endsWith('-forecast.json'))![1]).rows;
    expect(rows.every((r: { missing: boolean }) => !r.missing)).toBe(true);
    expect(waitForDecision(t - 10 * 60000)).toBe(600000);
    expect(waitForDecision(t)).toBe(0);
    expect(tooEarly(t - hour)).toBe(true);
    expect(tooEarly(t - 45 * 60000)).toBe(false);
    expect(tooEarly(t + 14 * hour)).toBe(false);
  });
  it('serves the last good history during a Drive outage and says when nothing is saved', async () => {
    let now = t;
    const download = vi.fn(async () => '{}');
    const peek = vi.fn(async (): Promise<{ id: string; version: string } | null> => null);
    const reader = historyReader({ peek, download }, () => now)!;
    expect(await reader('BTC')).toMatchObject({ status: 'empty', rows: [] });
    await reader('ETH');
    expect(peek).toHaveBeenCalledTimes(1);
    now += day;
    peek.mockRejectedValueOnce(Error('offline'));
    expect((await reader('BTC')).status).toBe('empty');
    const broken = historyReader({ peek: vi.fn().mockRejectedValue(Error('offline')), download }, () => now)!;
    await expect(broken('BTC')).rejects.toThrow('offline');
    const app = express()
      .use('/api/prediction-markets', predictionRouter(vi.fn(), broken))
      .use('/off', predictionRouter(vi.fn(), null))
      .use('/ok', predictionRouter(vi.fn(), reader))
      .listen(0, '127.0.0.1');
    try {
      await new Promise<void>((done) => app.once('listening', done));
      const base = 'http://127.0.0.1:' + (app.address() as AddressInfo).port;
      expect((await fetch(base + '/api/prediction-markets/history?asset=BTC')).status).toBe(503);
      expect((await fetch(base + '/off/history?asset=BTC')).status).toBe(503);
      expect((await fetch(base + '/ok/history?asset=BTC&wallet=x')).status).toBe(400);
      expect((await (await fetch(base + '/ok/history?asset=ETH')).json()).asset).toBe('ETH');
    } finally {
      app.close();
    }
  });
  it('prefers the method that misses least against no change, only with enough results everywhere', () => {
    const a = (method: 'model' | 'market', miss: number, spotMiss: number | null, settled = 30) =>
      ({ method, days: 1, settled, miss, spotMiss, in90: 0, of90: 0, in95: 0, of95: 0, width90: null }) as const;
    const both = ['model', 'market'] as const;
    // The market has a smaller miss, but on calmer days: against no change the model is better.
    expect(bestMethod([[a('model', 1.8, 2), a('market', 1, 1)]], both, 30)).toEqual({
      method: 'model',
      beatsNoChange: true,
    });
    expect(bestMethod([[a('model', 2.1, 2), a('market', 1.02, 1)]], both, 30)).toEqual({
      method: 'market',
      beatsNoChange: false,
    });
    expect(bestMethod([[a('model', 1, 2)], [a('model', 1, 2, 29)]], both, 30)).toBeNull();
    expect(bestMethod([[a('model', 1, null)]], both, 30)).toBeNull();
    expect(bestMethod([[], []], both, 30)).toBeNull();
  });
  it('lists the nearest untouched levels once, with the soonest date, around the current price', () => {
    const touch = (direction: 'up' | 'down', level: number, p: number | null, end = 4, status = 'eligible') =>
      ({
        direction,
        level,
        status,
        endUtc: iso(t + end * day),
        quote: { rawProbability: p, conditionId: direction + level + end },
      }) as unknown as Touch;
    const near = nearestTouches(
      [
        touch('up', 50000, 0.4, 8),
        touch('up', 50000, 0.3, 4),
        touch('up', 52000, 0.2),
        touch('up', 54000, 0.1),
        touch('up', 47000, 0.99),
        touch('up', 49000, 0.98),
        touch('up', 48500, 0.5, 4, 'crossed'),
        touch('down', 47000, 0.6),
        touch('down', 46000, null),
      ],
      48000,
      2,
    );
    expect(near.map((x) => [x.level, x.quote.rawProbability])).toEqual([
      [52000, 0.2],
      [50000, 0.3],
      [47000, 0.6],
    ]);
    expect(nearestTouches(near, null, 2)).toEqual([]);
  });
});
