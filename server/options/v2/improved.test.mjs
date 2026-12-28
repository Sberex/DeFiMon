import test from 'node:test';
import assert from 'node:assert/strict';
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
import first from '../../../docs/options/strategy-v1.json' with { type: 'json' };
import { initialHead } from '../../../docs/options/drive-files.mjs';
import { optionsRouter, reader } from '../api.mjs';
import { digest } from '../markets.mjs';
import { openStore } from '../storage.mjs';
import { attempt, balance, confirm, inWindow, publicEvent } from './engine.mjs';
import { chain, discover, middle, parseAbove, snapshot } from './markets.mjs';
import { activeHours, activityIndex, chances, firstMethod, fitExpiries, survival } from './model.mjs';
import { accuracy, advantage, performance } from './results.mjs';
import { improvedRun, improvedView, locate } from './run.mjs';
import { check, recordForecasts, settleDue, slotOf } from './worker.mjs';

const hour = 3600000,
  now = Date.parse('2027-01-13T12:00:00Z'), // a Wednesday
  end = Date.parse('2027-01-14T17:00:00Z');
const cond = (n) => '0x' + String(n).padStart(64, '0');
const rules = { fee: 0.01, tick: 0.01, min: 5, version: 'v2' };
/** A book that sells YES at `ask` and buys it at `bid`, with plenty of shares. */
function book(bid, ask, r = rules) {
  const at = (p) => [[p.toFixed(2), '500']];
  return { rules: r, YES: { asks: at(ask), bids: at(bid) }, NO: { asks: at(1 - bid), bids: at(1 - ask) } };
}
function item(changes = {}) {
  const { kind = 'above', p = [0.6, 0.4], books, ...event } = changes;
  const bins = p.map((_, i) => ({
    id: cond((event.n ?? 0) * 10 + i),
    label: 'Above ' + (100 + i),
    low: 100 + i,
    high: null,
    tokens: ['1' + i, '2' + i],
    labels: ['YES', 'NO'],
    active: true,
  }));
  return {
    event: {
      asset: 'BTC',
      slug: 'event-' + (event.n ?? 0),
      kind,
      end,
      cutoff: event.end ?? end,
      hash: 'h',
      bins,
      rules: Object.fromEntries(bins.map((b) => [b.id, rules])),
      ...event,
    },
    at: now,
    spot: 100,
    prices: p.map((v) => ({ p: v, sensitivity: 2 })),
    first: p,
    books: books ?? Object.fromEntries(bins.map((b, i) => [b.id, book(p[i] - 0.01, p[i] + 0.01)])),
  };
}
const empty = () => ({ journal: [], pendingScores: [], scores: [], marks: {}, values: {}, firstDay: '2027-01-01' });

test('the first method and its settings stay as they were', () => {
  // This digest is part of the first run's saved head. Changing the file would break that run.
  assert.equal(digest(first), 'b5b5afa266668c87bf655ad900c12b4b28d1ad0d3cca1730fb19b2da43ba2bc1');
  assert.notEqual(improvedRun.run, 'range-v1');
  assert.notEqual(cfg.storage.folder, first.storage.folder);
});

test('hours are weighted by New York time and an average week counts 168 hours', () => {
  assert.equal(activityIndex(Date.parse('2027-01-13T14:30:00Z')), 9);
  assert.equal(activityIndex(Date.parse('2027-01-16T05:00:00Z')), 24);
  assert.equal(activityIndex(Date.parse('2027-01-18T04:59:00Z')), 71);
  // Summer time: noon in New York is 16:00 UTC.
  assert.equal(activityIndex(Date.parse('2027-07-14T16:00:00Z')), 12);
  for (const asset of ['BTC', 'ETH']) {
    assert.equal(cfg.model.activity[asset].length, 72);
    assert.ok(Math.abs(activeHours(asset, now, now + 168 * hour) - 168) < 0.2);
  }
  const halves = activeHours('BTC', now, now + 1.5 * hour) + activeHours('BTC', now + 1.5 * hour, now + 5 * hour);
  assert.ok(Math.abs(halves - activeHours('BTC', now, now + 5 * hour)) < 1e-12);
  // US trading hours count more than Saturday night.
  assert.ok(
    activeHours('BTC', now + 2 * hour, now + 3 * hour) > 3 * activeHours('BTC', now + 65 * hour, now + 66 * hour),
  );
});

const fit = (expiry, level, curve = [0, 0, 0]) => ({
  expiry,
  T: (expiry - now) / (365 * 24 * hour),
  level,
  curve,
  basis: 0,
});
test('chances follow the option volatility around the settlement', () => {
  const near = Date.parse('2027-01-14T08:00:00Z'),
    far = Date.parse('2027-01-15T08:00:00Z');
  const context = { asset: 'BTC', spot: 100, now, end };
  const flat = survival([fit(near, 0.5), fit(far, 0.5)], context);
  assert.equal(flat(0), 1);
  assert.equal(flat(null), 0);
  // Without a smile the chance at the present price is just below one half.
  assert.ok(flat(100) < 0.5 && flat(100) > 0.49);
  const steps = [90, 95, 98, 100, 102, 105, 110].map((k) => flat(k));
  assert.ok(steps.every((v, i) => !i || v < steps[i - 1]));
  // Higher volatility makes far prices likelier. The later expiry alone still gives a value.
  assert.ok(survival([fit(near, 1), fit(far, 1)], context)(105) > flat(105));
  assert.ok(survival([fit(far, 0.5)], context)(105) > 0);
  assert.throws(() => survival([fit(near, 0.5)], context), /coverage/);
  // Reference values of the study's own program for the same fit (docs/options/improved-method.md).
  const curved = survival([fit(near, 0.5, [0.02, -0.1, 0.05]), fit(far, 0.55, [0.01, -0.08, 0.04])], context);
  for (const [k, p] of [
    [92.0, 0.97624424],
    [97.0, 0.8421102],
    [100.0, 0.52972545],
    [103.0, 0.1674818],
    [108.0, 0.0068171],
  ])
    assert.ok(Math.abs(curved(k) - p) < 1e-6, k + ' ' + curved(k));
  const bins = [
    { low: 0, high: 98 },
    { low: 98, high: 102 },
    { low: 102, high: null },
  ];
  const all = chances([fit(near, 0.5), fit(far, 0.5)], context, bins);
  assert.ok(Math.abs(all.reduce((s, b) => s + b.p, 0) - 1) < 1e-9);
  assert.ok(all[0].sensitivity < 0 && all[2].sensitivity > 0);
});

const description =
  'This market will resolve to "Yes" if the Binance 1 minute candle for BTC/USDT closing at 12:00 in the ET timezone (noon) on the date specified in the title has a final "Close" price higher than the price specified in the title.';
function aboveEvent(strikes = ['98,000', '100,000', '102,000']) {
  const endDate = '2027-01-14T17:00:00Z';
  return {
    id: '1',
    slug: 'bitcoin-above-on-january-14-2027',
    series: [{ id: '45' }],
    description,
    endDate,
    markets: strikes.map((s, i) => ({
      description,
      endDate,
      groupItemTitle: s,
      question: `Will the price of Bitcoin be above $${s} on January 14?`,
      conditionId: cond(i + 1),
      clobTokenIds: JSON.stringify([String(2 * i + 1), String(2 * i + 2)]),
      outcomes: '["Yes","No"]',
      acceptingOrders: true,
      active: true,
      feesEnabled: true,
      feeSchedule: { exponent: 1, rate: 0.01, takerOnly: true },
      orderPriceMinTickSize: 0.01,
      orderMinSize: 5,
    })),
  };
}
test('"above" events are read strictly', async () => {
  const e = parseAbove(aboveEvent(), 'BTC');
  assert.equal(e.end, end);
  assert.deepEqual(
    e.bins.map((b) => b.low),
    [98000, 100000, 102000],
  );
  assert.throws(() => parseAbove(aboveEvent(), 'ETH'));
  assert.throws(() => parseAbove(aboveEvent(['98,000', '98,000', '99,000']), 'BTC'));
  const other = aboveEvent();
  other.markets[1].question = 'Will the price of Bitcoin be above $101,000 on January 14?';
  assert.throws(() => parseAbove(other, 'BTC'));
  const changed = aboveEvent();
  changed.description = changed.description.replace('higher than', 'equal to or lower than');
  assert.throws(() => parseAbove(changed, 'BTC'));
  // A contract whose fee can't be read is shown but never bought.
  const noFee = aboveEvent();
  delete noFee.markets[0].feeSchedule;
  const list = await discover('BTC', now, async (url) => ({
    events: url.includes('series_id=45') ? [noFee] : [{ slug: 'x' }],
  }));
  assert.equal(list.excluded, 1);
  assert.equal(list.events[0].rules[cond(1)], null);
  assert.deepEqual(list.events[0].rules[cond(2)], rules);
});

/** Deribit's list for one coin, priced with the same volatility everywhere. */
function summary(spot, volatility = 50) {
  const expiries = [
    ['14JAN27', '2027-01-14T08:00:00Z'],
    ['15JAN27', '2027-01-15T08:00:00Z'],
  ];
  return expiries.flatMap(([name, utc]) => {
    const T = (Date.parse(utc) - now) / (365 * 24 * hour),
      s = (volatility / 100) * Math.sqrt(T);
    return Array.from({ length: 13 }, (_, i) => 0.94 + i * 0.01).flatMap((k) =>
      ['C', 'P'].map((side) => {
        const price = Math.max(0, side === 'C' ? 1 - k : k - 1) + 0.4 * s * Math.exp(-(((k - 1) / s) ** 2) * 0.5);
        return {
          instrument_name: `BTC-${name}-${Math.round(spot * k)}-${side}`,
          quote_currency: 'BTC',
          mark_iv: volatility,
          creation_timestamp: now,
          underlying_price: spot,
          estimated_delivery_price: spot,
          bid_price: Math.max(0.00001, price - 0.02),
          ask_price: price + 0.02,
        };
      }),
    );
  });
}
test('the Deribit list gives the volatility and the first method for comparison', async () => {
  const rows = await chain('BTC', 1, async () => ({
    result: [...summary(100000), { instrument_name: 'BTC-PERPETUAL' }],
  }));
  assert.equal(rows[0].expiry, Date.parse('2027-01-14T08:00:00Z'));
  assert.equal(rows[0].strike, 94000);
  const fits = fitExpiries(rows, 100000, now);
  assert.equal(fits.length, 2);
  assert.ok(fits.every((f) => Math.abs(f.level - 0.5) < 1e-9));
  const bins = parseAbove(aboveEvent(), 'BTC').bins,
    context = { asset: 'BTC', spot: 100000, now, end };
  const own = chances(fits, context, bins),
    before = firstMethod(rows, context, 0.25, bins);
  own.forEach((v, i) => assert.ok(Math.abs(v.p - before[i]) < 0.03));
  assert.deepEqual(firstMethod([], context, 0.25, bins), [null, null, null]);
});

test('bets need 2¢, the right time and a free place, and are never repeated in a day', () => {
  assert.ok(inWindow({ kind: 'above', end, cutoff: end }, now));
  assert.ok(!inWindow({ kind: 'range', end, cutoff: end }, now), 'ranges only from 48 hours');
  assert.ok(inWindow({ kind: 'range', end: now + 60 * hour, cutoff: end }, now));
  assert.ok(!inWindow({ kind: 'above', end: now + 7 * hour, cutoff: end }, now));
  const cheap = (n) =>
    item({ n, p: [0.6, 0.4], books: { [cond(n * 10)]: book(0.54, 0.55), [cond(n * 10 + 1)]: book(0.38, 0.39) } });
  const state = empty();
  const rows = attempt(state, [cheap(1)], now);
  // 60¢ of chance for 55¢ + 1¢ + fee pays. 40¢ for 39¢ doesn't.
  assert.deepEqual(
    rows.map((r) => [r.side, r.bin.label, r.state]),
    [['YES', 'Above 100', 'reserved']],
  );
  assert.ok(Math.abs(rows[0].first.edge - (0.6 - 0.55 - 0.01 - 0.01 * 0.55 * 0.45)) < 1e-6);
  assert.equal(attempt(state, [cheap(1)], now + hour / 4).length, 0);
  // A failed attempt can be repeated later the same day and leaves one row.
  Object.assign(state.journal[0], { state: 'skipped', reason: 'EDGE_GONE' });
  assert.equal(attempt(state, [cheap(1)], now + hour / 4).length, 1);
  assert.equal(state.journal.length, 1);
  // Five places for each coin and date, shared by both kinds of contracts.
  assert.equal(attempt(state, [2, 3, 4, 5, 6, 7].map(cheap), now + hour / 4).length, 4);
  assert.equal(balance(state, now).reserved, '50.00000');
  // After the loss limit nothing is bought.
  const lost = empty();
  lost.journal.push({
    id: 'x',
    accountId: cfg.account.accountId,
    state: 'settled',
    profit: '-250.00000',
    cost: '5',
    time: now - 48 * hour,
  });
  assert.equal(attempt(lost, [cheap(1)], now).length, 0);
  assert.ok(balance(lost, now).paused);
});

test('the second reading decides the price of a bet', () => {
  const good = item({ p: [0.6], books: { [cond(0)]: book(0.54, 0.55) } });
  const reserve = () => attempt(empty(), [good], now)[0];
  const at = now + 11000;
  const bought = reserve();
  confirm(bought, { ...good, books: { [cond(0)]: book(0.55, 0.56) } }, at);
  assert.equal(bought.state, 'open');
  assert.equal(bought.second.worst, 0.56);
  const cases = {
    PRICE_LIMIT: { ...good, books: { [cond(0)]: book(0.56, 0.57) } },
    EDGE_GONE: { ...good, prices: [{ p: 0.57 }] },
    RULES_CHANGED: { ...good, books: { [cond(0)]: book(0.54, 0.55, { ...rules, fee: 0.02 }) } },
    CONFIRM_TIMEOUT: null,
  };
  for (const [reason, second] of Object.entries(cases)) {
    const row = reserve();
    confirm(row, second, at);
    assert.deepEqual([row.state, row.reason, row.cost], ['skipped', reason, undefined]);
  }
  for (const wrong of [now + 5000, now + 61000]) {
    const row = reserve();
    confirm(row, good, wrong);
    assert.equal(row.reason, 'CONFIRM_TIMEOUT');
  }
});

test('forecasts are saved once at each fixed time and scored on official results', async () => {
  const state = empty(),
    before = item({ p: [0.6, 0.4] });
  before.at = end - 24 * hour + 60000;
  recordForecasts(state, [before]);
  recordForecasts(state, [
    {
      ...before,
      prices: [
        { p: 0.9, sensitivity: 0 },
        { p: 0.9, sensitivity: 0 },
      ],
    },
  ]);
  recordForecasts(state, [{ ...before, at: end - 20 * hour }]);
  assert.deepEqual(Object.keys(state.pendingScores[0].leads), ['24']);
  assert.deepEqual(state.pendingScores[0].leads[24].p, [0.6, 0.4]);
  assert.doesNotMatch(JSON.stringify(state.pendingScores), /tokens/);
  state.journal.push({
    ...attempt(empty(), [item({ p: [0.6], books: { [cond(0)]: book(0.5, 0.51) } })], now)[0],
    state: 'open',
    cost: '5.20000',
  });
  const markets = before.event.bins.map((b) => ({
    conditionId: b.id,
    clobTokenIds: '["1","2"]',
    outcomes: '["Yes","No"]',
  }));
  const sources = (pay) => ({
    load: async () => ({ markets }),
    resolve: async (bins) => new Map(bins.filter((b) => pay[b.id]).map((b) => [b.id, { pay: pay[b.id] }])),
    closing: async (asset, ends) => new Map(ends.map((t) => [t, 101])),
  });
  assert.deepEqual(await settleDue(state, end - 1), {});
  // One result is still missing: the bet is paid, the forecast waits.
  await settleDue(state, end + hour, sources({ [cond(0)]: [1000000, 0] }));
  assert.equal(state.journal[0].profit, '4.80000');
  assert.equal(state.scores.length, 0);
  await settleDue(state, end + 2 * hour, sources({ [cond(0)]: [1000000, 0], [cond(1)]: [0, 1000000] }));
  assert.equal(state.pendingScores.length, 0);
  // chance, first method, market, result, part explained by the coin, spread
  assert.deepEqual(state.scores[0].rows, [
    [0.6, 0.6, 0.6, 1, 0.02, 0.02],
    [0.4, 0.4, 0.4, 0, 0.02, 0.02],
  ]);
});

test('results tell a real advantage from an imagined one', () => {
  let n = 0;
  const random = () => parseInt(digest(n++).slice(0, 8), 16) / 2 ** 32;
  const sample = (truth) =>
    Array.from({ length: 400 }, (_, i) => {
      const settled = now - (i % 200) * 24 * hour;
      const rows = Array.from({ length: 24 }, () => {
        const mid = 0.2 + 0.6 * random(),
          p = mid + 0.2 * (random() - 0.5);
        return [p, mid, mid, random() < truth(p, mid) ? 1 : 0, 0, 0.02];
      });
      return { kind: 'above', end: settled, time: settled - 24 * hour, rows };
    });
  const real = advantage(sample((p) => p)),
    imagined = advantage(sample((p, mid) => mid));
  assert.ok(real.range[0] > 0.5 && real.range[0] < 1 && real.range[1] > 1, JSON.stringify(real));
  assert.ok(imagined.range[0] < 0 && imagined.range[1] > 0 && imagined.range[1] < 0.5, JSON.stringify(imagined));
  assert.equal(advantage(sample((p) => p).slice(0, 30)).share, null);
  const good = accuracy(sample((p) => p));
  assert.ok(good.loss.options < good.loss.average && good.loss.average < good.loss.market);
  assert.ok(good.better.options[0] > 0);
  assert.deepEqual(accuracy([]), { events: 0, loss: {}, better: {} });
});

test('money results count idle days and leave unknown values unknown', () => {
  const row = (id, filled, settled, cost, profit) => ({
    id,
    asset: 'BTC',
    kind: 'above',
    end: settled ? Date.parse(settled) : end,
    fillUtc: filled,
    settledUtc: settled,
    cost,
    profit,
  });
  const state = {
    firstDay: '2027-01-04',
    marks: { '2027-01-05': '5.50000' },
    journal: [
      row('a', '2027-01-04T10:00:00Z', '2027-01-04T18:00:00Z', '4.00000', '6.00000'),
      row('b', '2027-01-05T10:00:00Z', '2027-01-07T18:00:00Z', '5.00000', '-5.00000'),
      row('c', '2027-01-13T10:00:00Z', undefined, '5.00000'),
    ],
  };
  const r = performance(state, now);
  assert.deepEqual([r.days, r.settled, r.settledProfit, r.settledCost], [9, 2, 1, 9]);
  assert.equal(r.portfolioApr, 365 / 9000);
  assert.equal(r.apr95, null);
  assert.equal(r.curve[1].equity, '1006.50');
  assert.equal(r.curve[2].equity, null);
  assert.equal(r.curve[3].equity, '1001.00');
  assert.equal(r.missingMarks, 1);
  assert.equal(r.groups.above.bets, 2);
  assert.equal(performance({ ...state, firstDay: '2027-01-14' }, now), null);
});

function memoryDrive(files = new Map()) {
  const text = (id) => files.get(id).text;
  return {
    files,
    client: {
      listContaining: async (t) =>
        [...files].filter(([, f]) => f.name.includes(t)).map(([id, f]) => ({ id, name: f.name })),
      peek: async (name) => [...files].map(([id, f]) => ({ id, ...f })).find((f) => f.name === name) ?? null,
      download: async (id) => text(id),
      update: async (id, body) => {
        files.get(id).text = body;
      },
      upload: async (name, body) => {
        const id = 'file' + files.size;
        files.set(id, { name, text: body });
        return { id };
      },
    },
  };
}
test('one check saves the decision first, buys at the second reading and publishes no private data', async (t) => {
  const log = console.log;
  t.after(() => Object.assign(console, { log }));
  Object.assign(console, { log() {} });
  t.mock.timers.enable({ apis: ['Date'], now });
  const { files, client } = memoryDrive();
  assert.equal(await locate(client), null);
  assert.equal(await improvedView.files(client), null);
  await client.upload('head-improved-v2.json', JSON.stringify(initialHead('improved-v2')));
  await assert.rejects(locate(client), /Incomplete/);
  await client.upload('status-improved-v2.json', JSON.stringify({ runId: 'improved-v2', at: null }));
  const ids = await locate(client);
  assert.deepEqual(ids, { head: 'file0', status: 'file1' });
  const store = await openStore(client, ids.head, ids.status, improvedRun);
  assert.equal(store.state.firstDay, '2027-01-14', 'bets start on the next UTC day');
  const cheap = item({ p: [0.6], books: { [cond(0)]: book(0.54, 0.55) } });
  let rereads = 0;
  const read = async (asset, only) => {
    if (asset === 'ETH') throw Error('no answer');
    if (only) rereads++;
    return {
      asset,
      at: Date.now(),
      spot: 100,
      rate: 1,
      excluded: 0,
      fits: [fit(end + 15 * hour, 0.5)],
      listing: {},
      items: [cheap],
    };
  };
  const run = (slot) => check(store, slot, { read, pause: async (ms) => t.mock.timers.tick(ms) });
  assert.deepEqual(await run(slotOf(now)), { reserved: 0, bought: 0 });
  store.state.firstDay = '2027-01-13';
  t.mock.timers.tick(3 * 900000);
  const saved = store.head.revision;
  assert.deepEqual(await run(slotOf(Date.now())), { reserved: 1, bought: 1 });
  assert.equal(store.head.revision, saved + 2);
  assert.equal(rereads, 1);
  assert.equal(store.state.missed, 2);
  assert.deepEqual(
    store.state.health.map((h) => h.error),
    [null, 'Market inputs unavailable'],
  );
  assert.equal(store.state.values[store.state.journal[0].id] !== undefined, true);
  await store.heartbeat();
  const restored = await openStore(client, ids.head, ids.status, improvedRun);
  assert.equal(restored.state.journal[0].state, 'open');
  // The first run's reader must refuse this run's files.
  await assert.rejects(openStore(client, ids.head, ids.status), /integrity/);

  const count = files.size,
    app = (await import('express')).default();
  app.use(
    '/v2',
    optionsRouter(undefined, improvedView, () => client),
  );
  app.use(
    '/empty',
    optionsRouter(undefined, improvedView, () => memoryDrive().client),
  );
  process.env.OPTIONS_PUBLISH_ENABLED = 'true';
  const listener = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => listener.once('listening', resolve));
  t.after(() => {
    listener.close();
    delete process.env.OPTIONS_PUBLISH_ENABLED;
  });
  const url = 'http://127.0.0.1:' + listener.address().port;
  const get = async (path) => (await fetch(url + path)).json();
  const overview = await get('/v2/overview');
  assert.equal(overview.runId, 'improved-v2');
  assert.equal(overview.stale, false);
  assert.equal(overview.data.counts.open, 1);
  const pages = await Promise.all(['events', 'journal', 'performance'].map((p) => get('/v2/' + p)));
  assert.equal(pages[0].data[0].bins[0].average, (0.6 + 0.545) / 2);
  assert.equal(pages[1].data.rows[0].label, 'Above 100');
  assert.doesNotMatch(JSON.stringify([overview, pages]), /tokens|rules|"hash"|file\d/);
  assert.equal((await fetch(url + '/v2/overview?version=range-v1')).status, 400);
  assert.equal((await fetch(url + '/empty/overview')).status, 404);
  assert.equal(files.size, count, 'a visitor never writes');
  // Two files with one name are two ledgers: stop.
  await client.upload('head-improved-v2.json', '{}');
  await assert.rejects(locate(client), /More than one/);
});

test('a reading joins contracts, books, options and the coin price', async () => {
  const real = Date.now;
  Date.now = () => now;
  try {
    const load = async (url, body) => {
      if (url.includes('deribit')) return { result: summary(100000) };
      if (url.includes('gamma')) return { events: url.includes('series_id=45') ? [aboveEvent()] : [] };
      return body.map(({ token_id }) => ({
        asset_id: token_id,
        market: cond(Math.ceil(token_id / 2)),
        tick_size: '0.01',
        min_order_size: '5',
        asks: [{ price: '0.52', size: '100' }],
        bids: [{ price: ['5', '6'].includes(token_id) ? '0.53' : '0.50', size: '100' }],
      }));
    };
    const spotOf = async () => ({ spot: 100000, rate: 1, history: { rv: 0.25 } });
    const s = await snapshot('BTC', null, { load, spotOf });
    const [only] = s.items;
    assert.equal(s.items.length, 1);
    assert.ok(only.prices[0].p > only.prices[1].p && only.first.every(Number.isFinite));
    assert.equal(middle(only.books[cond(1)]).mid, 0.51);
    assert.equal(middle(only.books[cond(3)]), null, 'crossed prices are no price');
    const view = publicEvent(only, now);
    assert.equal(view.bins[2].mid, null);
    assert.equal(view.bins[2].average, null);
    assert.equal(view.candidates[0].side, 'YES');
  } finally {
    Date.now = real;
  }
});
