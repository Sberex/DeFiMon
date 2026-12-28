import { replay } from './replay.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import { parseEvent, resolutions } from './markets.mjs';
import { variance, distribution } from './model.mjs';
import { attempt, confirm, settle, balance, profiles, publicEvent } from './engine.mjs';
import { openStore, fast, session, stale, run } from './storage.mjs';
import { plan, tick } from './worker.mjs';
import { optionsRouter, reader } from './api.mjs';
import { initialHead } from '../../docs/options/drive-files.mjs';
import ex from '../../docs/options/example.json' with { type: 'json' };
const time = Date.parse(ex.decisionUtc),
  end = Date.parse(ex.settlementCandleCloseUtc);
const bin = {
  id: 'one',
  tokens: ['1', '2'],
  labels: ['YES', 'NO'],
  low: 78000,
  high: 80000,
  label: '78K-80K',
  active: true,
};
const event = {
  bins: [bin],
  end,
  cutoff: end,
  hash: 'rules',
  asset: 'BTC',
  slug: 'bitcoin-price-on-january-11-2027',
};
function snap(confirmed = false) {
  const source = confirmed ? ex.confirmation : ex.initial;
  const at = time + (confirmed ? 11000 : 0);
  const yes = { asks: source.yes.asks, bids: [[source.yes.bid, '50']] };
  return {
    event,
    at,
    started: at - 500,
    prices: [{ p: confirmed ? 0.31 : 0.32, covered: true }],
    books: { one: { rules: { tick: 0.01, min: 5, fee: 0.01 }, YES: yes } },
  };
}
test('all-or-none orders, delay, dedupe, depth and payout finality', () => {
  const orders = attempt([], snap(), time);
  assert.equal(orders.length, 4);
  assert.equal(orders[2].reason, 'THIN_BOOK');
  assert.equal(attempt(orders, snap(), time).length, 0);
  const early = structuredClone(orders[0]);
  confirm(early, snap(true), time + 9000);
  assert.equal(early.reason, 'CONFIRM_TIMEOUT');
  const [r] = orders;
  confirm(r, snap(true), time + 11000);
  assert.equal(r.cost, ex.expected.confirmationCost);
  assert.equal(balance(profiles[0], orders, time + 11000).equity, null);
  settle(r, { pay: [1000000, 0] }, end);
  settle(r, { pay: [0, 1000000] }, end + 1);
  assert.equal(r.profit, ex.expected.profitOnWin);
  assert.equal(balance(profiles[0], orders, end).cash, '1007.54207');
});
test('resolve civil noon, reject overlapping bins and conflicting rules', () => {
  const description = 'Binance 1 minute candle for BTC/USDT closing at 12:00 ET noon higher range bracket close';
  const endDate = '2027-07-02T16:00:00Z';
  const e = {
    slug: 'bitcoin-price-on-july-2-2027',
    title: 'Bitcoin price on July 2?',
    series: [{ id: '10041' }],
    endDate,
    description,
    markets: ['<70K', '70K-80K', '>80K'].map((groupItemTitle, i) => ({
      description,
      endDate,
      groupItemTitle,
      conditionId: '0x' + String(i).repeat(64),
      question: 'Bitcoin on July 2',
      outcomes: '["No","Yes"]',
      clobTokenIds: JSON.stringify([String(i * 2), String(i * 2 + 1)]),
    })),
  };
  assert.equal(parseEvent(e, 'BTC').end, Date.parse(endDate));
  assert.throws(() => parseEvent({ ...e, description: description + ' starting at 12:00' }, 'BTC'));
  e.markets[1].groupItemTitle = '69K-80K';
  assert.throws(() => parseEvent(e, 'BTC'));
});
test('nonnegative probabilities sum to one and no tenor extrapolation', () => {
  const rv = variance(Array.from({ length: 43 }, (_, i) => 100 + Math.sin(i)));
  const rows = Array.from({ length: 9 }, (_, i) => ({
    id: String(i),
    expiry: end,
    put: i < 4,
    strike: 96 + i,
    forward: 100,
    index: 100,
    time,
    ask: 1,
    bid: 0.00001,
    bidSize: 2,
    askSize: 4,
    ai: 0.82,
    bi: 0.8,
    tick: 0.001,
    multiplier: 1,
  }));
  const bins = [
    { low: 0, high: 99 },
    { low: 99, high: 101 },
    { low: 101, high: null },
  ];
  const out = distribution(rows, 100, rv, time, end, bins);
  assert.ok(out.every((b) => b.p >= 0 && b.covered));
  assert.ok(Math.abs(out.reduce((a, b) => a + b.p, 0) - 1) < 1e-8);
  const tails = distribution(rows, 100, rv, time, end, [
    { low: 0, high: 1 },
    { low: 1, high: 99 },
    ...bins.slice(1),
  ]);
  assert.equal(tails[0].p, null);
  assert.equal(tails[1].covered, false);
  assert.equal(tails[2].p, out[1].p);
  assert.throws(() => distribution(rows, 100, rv, time, end + 1, bins));
});
test('idle window cannot authorize stale active data', () => {
  assert.ok(fast(time));
  assert.ok(stale(time - 91000, time));
  assert.ok(!stale(time + 3600000, time + 3900000));
});
test('pinned private Drive revision and read-only public projection survive restart', async (t) => {
  const files = new Map([
    ['head', JSON.stringify(initialHead(run))],
    ['status', JSON.stringify({ runId: run })],
  ]);
  const client = {
    download: async (id) => files.get(id),
    update: async (id, s) => {
      files.set(id, s);
    },
    upload: async (name, s) => {
      const id = String(files.size);
      files.set(id, s);
      return { id };
    },
  };
  const store = await openStore(client, 'head', 'status');
  store.state.events = [publicEvent(snap())];
  store.state.journal = attempt([], snap(), time);
  await store.heartbeat();
  await store.commit('sample', { privateMarker: 'confidential' });
  const restored = await openStore(client, 'head', 'status');
  assert.equal(restored.state.journal.length, 4);
  const count = files.size;
  const app = express();
  app.use('/api/options/v1', optionsRouter(reader({ download: client.download }, 'head', 'status')));
  const listener = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => listener.once('listening', resolve));
  t.after(() => listener.close());
  const url = 'http://127.0.0.1:' + listener.address().port + '/api/options/v1/';
  const r = await fetch(url + 'overview');
  assert.equal(r.status, 200);
  assert.doesNotMatch(await r.text(), /confidential|tokens|ledgerHash/);
  assert.equal((await fetch(url + 'journal?revision=0')).status, 409);
  assert.equal((await fetch(url + 'journal?accountId=unknown')).status, 400);
  assert.equal((await fetch(url + 'overview', { method: 'POST' })).status, 404);
  assert.equal((await (await fetch(url + 'journal')).json()).data.rows.length, 1);
  assert.equal(files.size, count);
  const row = store.state.journal[0];
  store.state.journal = Array.from({ length: 100 }, (_, i) => ({ ...row, id: String(i), state: 'skipped' }));
  await store.commit('long', {});
  const previous = store.head;
  store.state.lastSlot = time;
  await store.commit('preview', {});
  for (const part of ['view', 'ledger']) {
    assert.deepEqual(store.head[part].archive, previous[part].archive);
    assert.notDeepEqual(store.head[part].live, previous[part].live);
  }
  const recovered = await openStore(client, 'head', 'status');
  assert.deepEqual(recovered.state.journal, JSON.parse(JSON.stringify(store.state.journal)));
  const { view } = await reader(client, 'head', 'status')();
  assert.deepEqual(
    view.data.journal.map((r) => r.id),
    store.state.journal.map((r) => r.id).reverse(),
  );
  store.state.journal[0].reason = 'changed';
  await store.commit('correction', {});
  assert.notDeepEqual(store.head.ledger.archive, previous.ledger.archive);
  files.set(store.head.ledger.archive[0].id, 'bad');
  await assert.rejects(openStore(client, 'head', 'status'), /integrity/);
});

test('settlement groups unique conditions, verifies each payout and leaves gaps pending', async () => {
  const bins = Array.from({ length: 22 }, (_, i) => ({ id: String(i) }));
  const sizes = [];
  const results = await resolutions([...bins, ...bins], async (url) => {
    const ids = new URL(url).searchParams.get('condition').split(',');
    sizes.push(ids.length);
    return {
      data: ids
        .reverse()
        .filter((id) => id !== '3')
        .map((condition_id) => ({
          condition_id,
          status: 'resolved',
          extended_review: condition_id === '4',
          payouts: [0, condition_id === '5' ? 1 : 1000000],
        })),
    };
  });
  assert.deepEqual(sizes, [20, 2]);
  assert.equal(results.size, 19);
  assert.equal(results.get('21').evidence.condition_id, '21');
});

test('replay verifies frozen decisions, confirmations and five-decimal cash without writes', async () => {
  const files = new Map([
    ['head', JSON.stringify(initialHead(run))],
    ['status', JSON.stringify({ runId: run })],
  ]);
  const client = {
    download: async (id) => files.get(id),
    update: async (id, s) => files.set(id, s),
    upload: async (name, s) => {
      const id = String(files.size);
      files.set(id, s);
      return { id };
    },
  };
  const store = await openStore(client, 'head', 'status');
  store.state.firstDay = '2027-01-11';
  const first = snap();
  first.reference = { at: time };
  first.books.one.at = time;
  const rows = attempt([], first, time);
  store.state.journal = rows;
  const slot = time - 3000;
  await store.commit('entry-' + slot, { enabled: true, onTime: true, batch: { BTC: { items: [first] } } }, time);
  const second = snap(true);
  rows.forEach((row) => confirm(row, second, time + 11000));
  await store.commit('confirmation-' + slot, { BTC: { items: [second] } }, time + 11000);
  const resolution = { pay: [1000000, 0] };
  rows.forEach((row) => settle(row, resolution, end));
  await store.commit('settlement-' + end, { one: resolution }, end);
  const reader = { download: client.download };
  assert.deepEqual(await replay(reader, 'head'), {
    revision: 3,
    checked: 3,
    entries: 1,
    confirmations: 1,
    settlements: 1,
  });
  rows[0].profit = '0.00000';
  await store.commit('preview-' + (end + 1), {}, end + 1);
  await assert.rejects(replay(reader, 'head'), /mismatch at revision 4/);
});

test('scheduled runs do due work once and stay for the trading window', () => {
  const at = (hhmm, s = 45) => Date.parse('2027-01-11T' + hhmm + ':00Z') + s * 1000;
  const due = (hhmm, beat) => {
    const { stay, preview } = plan(at(hhmm), at(beat));
    return { stay, preview };
  };
  assert.deepEqual(due('12:00', '11:46'), { stay: false, preview: true });
  assert.deepEqual(due('12:05', '12:01'), { stay: false, preview: false });
  // A lost trigger is made up by the next one, five minutes later.
  assert.deepEqual(due('12:05', '11:46'), { stay: false, preview: true });
  assert.equal(plan(at('12:05'), null).preview, true);
  assert.equal(plan(at('12:05'), at('11:46')).slot, at('12:00', 0));
  assert.deepEqual(due('03:30', '03:16'), { stay: true, preview: true });
  // Close to an entry slot nothing else may run first, even after a break.
  assert.deepEqual(due('03:59', '03:16'), { stay: true, preview: false });
  assert.deepEqual(due('04:50', '04:49'), { stay: true, preview: false });
  assert.deepEqual(due('04:55', '04:55'), { stay: false, preview: false });
  assert.ok(!session(at('03:29')) && session(at('03:30')) && !session(at('04:55', 0)));
  // A run every 15 minutes, up to 90 seconds late, is never shown as delayed.
  assert.ok(!stale(at('12:00', 30), at('12:16', 59)));
  assert.ok(stale(at('12:00', 30), at('12:21')));
});

test('a scheduled run ends the window with an idle heartbeat and does nothing when nothing is due', async (t) => {
  const names = ['OPTIONS_WORKER_ENABLED', 'OPTIONS_DRIVE_HEAD_ID', 'OPTIONS_DRIVE_STATUS_ID'].concat(
    ['CLIENT_ID', 'CLIENT_SECRET', 'REFRESH_TOKEN'].map((n) => 'GDRIVE_' + n),
  );
  const [env, realFetch, realNow, log] = [{ ...process.env }, globalThis.fetch, Date.now, console.log];
  t.after(() => {
    names.forEach((n) => (n in env ? (process.env[n] = env[n]) : delete process.env[n]));
    Object.assign(globalThis, { fetch: realFetch });
    Object.assign(console, { log });
    Date.now = realNow;
  });
  Object.assign(console, { log() {} });
  names.forEach((n) => (process.env[n] = n));
  process.env.OPTIONS_WORKER_ENABLED = 'true';
  const files = {
    OPTIONS_DRIVE_HEAD_ID: JSON.stringify(initialHead(run)),
    OPTIONS_DRIVE_STATUS_ID: JSON.stringify({ runId: run, at: Date.parse('2027-01-11T04:54:30Z') }),
  };
  const writes = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === 'oauth2.googleapis.com') return Response.json({ access_token: 'x', expires_in: 3600 });
    assert.equal(u.hostname, 'www.googleapis.com');
    const id = u.pathname.split('/').at(-1);
    if (init.method !== 'PATCH') return new Response(files[id]);
    files[id] = init.body;
    writes.push(id);
    return Response.json({ id });
  };
  const offset = Date.parse('2027-01-11T04:54:59.500Z') - realNow();
  Date.now = () => realNow() + offset;
  await tick();
  assert.ok(writes.length && writes.every((id) => id === 'OPTIONS_DRIVE_STATUS_ID'));
  const { at } = JSON.parse(files.OPTIONS_DRIVE_STATUS_ID);
  assert.ok(!fast(at) && !stale(at, at + 300000));
  const count = writes.length;
  await tick();
  assert.equal(writes.length, count);
});
