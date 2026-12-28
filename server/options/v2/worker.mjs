// One scheduled check of the improved method: settle, value, look for bets, recheck them after ten seconds.
import { setTimeout as wait } from 'node:timers/promises';
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
import { day, money, settle } from '../engine.mjs';
import { json, resolutions } from '../markets.mjs';
import { openStore } from '../storage.mjs';
import { attempt, balance, confirm, publicEvent, value } from './engine.mjs';
import { assets, closes, middle, snapshot } from './markets.mjs';
import { create, improvedDrive, improvedRun, locate } from './run.mjs';
const hour = 3600000,
  dayMs = 24 * hour;
const { schedule, evaluation, evidence: kept } = cfg;
const round = (x, digits = 4) => (x === null || x === undefined ? null : Number(x.toFixed(digits)));
const optional = (promise) => promise.catch(() => null);
/** The start of the quarter hour a check belongs to. */
export const slotOf = (now) => now - (now % (schedule.checkEverySeconds * 1000));
/** Saves the forecasts at fixed times before each settlement. Results come later, so nothing can be chosen afterwards. */
export function recordForecasts(state, items) {
  for (const { event, at, spot, prices, first, books } of items) {
    if (!prices) continue;
    const left = (event.end - at) / hour,
      lead = evaluation.scoreHoursAhead.find((h) => left <= h && left > h - 1);
    if (!lead) continue;
    let row = state.pendingScores.find((s) => s.slug === event.slug);
    if (!row) {
      row = {
        slug: event.slug,
        asset: event.asset,
        kind: event.kind,
        end: event.end,
        ids: event.bins.map((b) => b.id),
        leads: {},
      };
      state.pendingScores.push(row);
    }
    if (row.leads[lead] || row.ids.join() !== event.bins.map((b) => b.id).join()) continue;
    const market = event.bins.map((b) => middle(books[b.id]));
    row.leads[lead] = {
      at,
      spot,
      p: prices.map((v) => round(v.p)),
      move: prices.map((v) => round(v.sensitivity)),
      first: event.bins.map((_, i) => round(first?.[i])),
      mid: market.map((m) => round(m?.mid)),
      spread: market.map((m) => round(m?.spread)),
    };
  }
}
/** Pays out finished bets and scores finished forecasts, only on Polymarket's official results. */
export async function settleDue(state, now, sources = {}) {
  const { load = json, resolve = resolutions, closing = closes } = sources;
  const bets = state.journal.filter((r) => r.state === 'open' && r.end <= now),
    forecasts = state.pendingScores.filter((s) => s.end <= now);
  if (!bets.length && !forecasts.length) return {};
  // Contract details of finished events come from the event page: they are too long to keep in every saved file.
  const lists = await Promise.all(
    forecasts.map(async (s) => {
      const raw = await optional(load('https://gamma-api.polymarket.com/events/slug/' + s.slug));
      const found = s.ids.map((id) => raw?.markets?.find((m) => m.conditionId === id));
      if (found.some((m) => !m)) return null;
      return found.map((m) => ({
        id: m.conditionId,
        tokens: JSON.parse(m.clobTokenIds),
        labels: JSON.parse(m.outcomes).map((x) => x.toUpperCase()),
      }));
    }),
  );
  const paid = await resolve([...bets.map((r) => r.bin), ...lists.flatMap((l) => l ?? [])]);
  const prices = Object.fromEntries(
    await Promise.all(
      assets.map(async (a) => [
        a,
        await closing(
          a,
          forecasts.filter((s) => s.asset === a).map((s) => s.end),
        ),
      ]),
    ),
  );
  const evidence = {};
  for (const r of bets) {
    const result = paid.get(r.bin.id);
    if (!result) continue;
    evidence[r.bin.id] = result;
    settle(r, result, now);
    if (balance(state, now).paused) r.lossPause = true;
  }
  for (const [n, s] of forecasts.entries()) {
    const close = prices[s.asset].get(s.end),
      results = lists[n]?.map((b) => paid.get(b.id)?.pay[b.labels.indexOf('YES')] / 1e6);
    if (!close || !results?.every((x) => x === 0 || x === 1)) continue;
    if (s.kind === 'range' && results.filter((x) => x === 1).length !== 1) continue;
    for (const [lead, f] of Object.entries(s.leads))
      state.scores.push({
        slug: s.slug,
        asset: s.asset,
        kind: s.kind,
        end: s.end,
        lead: Number(lead),
        time: f.at,
        rows: f.p.map((p, i) => [
          p,
          f.first[i],
          f.mid[i],
          results[i],
          round(f.move[i] * (close / f.spot - 1)),
          f.spread[i],
        ]),
      });
    evidence[s.slug] = { close, results };
    state.pendingScores = state.pendingScores.filter((x) => x !== s);
  }
  return evidence;
}
/** What is kept of a reading for later checks: the fitted volatilities, the chances and the best order book levels. */
export function savedReading(reading) {
  if (!reading) return null;
  const best = (rows, falling) =>
    [...rows]
      .sort((a, b) => (falling ? b[0] - a[0] : a[0] - b[0]))
      .slice(0, kept.bookLevels)
      .map(([p, q]) => [Number(p), Number(q)]);
  return {
    at: reading.at,
    spot: reading.spot,
    rate: reading.rate,
    excluded: reading.excluded,
    expiries: reading.fits.map((f) => [
      f.expiry,
      round(f.level, 5),
      ...f.curve.map((v) => round(v, 5)),
      round(f.basis, 6),
    ]),
    events: reading.items.map(({ event, prices, first, books }) => ({
      slug: event.slug,
      contracts: event.bins.flatMap((b, i) => {
        const mid = middle(books[b.id])?.mid;
        if (!(mid >= kept.minPrice && mid <= kept.maxPrice)) return [];
        // The NO book is the mirror of the YES book, so one side is enough.
        const { bids, asks } = books[b.id].YES;
        return [[b.label, round(prices?.[i].p), round(first?.[i]), best(bids, true), best(asks, false)]];
      }),
    })),
  };
}
/** The first check after midnight closes the previous UTC day with the value of the open bets. */
function closeDay(state, now) {
  const yesterday = day(now - dayMs);
  if (now % dayMs >= schedule.closingMarkMaxDelaySeconds * 1000 || state.marks[yesterday] !== undefined) return;
  const open = state.journal.filter((r) => r.state === 'open');
  if (open.length && open.every((r) => state.values[r.id] !== undefined))
    state.marks[yesterday] = money(open.reduce((sum, r) => sum + Number(state.values[r.id]), 0));
}
export async function check(store, slot, { paused = false, sources = {}, read = snapshot, pause = wait } = {}) {
  const { state } = store;
  const settled = await settleDue(state, Date.now(), sources);
  const readings = Object.fromEntries(await Promise.all(assets.map(async (a) => [a, await optional(read(a))])));
  const now = Date.now(),
    items = Object.values(readings).flatMap((r) => r?.items ?? []);
  value(state, items, now);
  closeDay(state, now);
  recordForecasts(state, items);
  state.events = items.map((s) => publicEvent(s, now)).sort((a, b) => a.end - b.end);
  state.health = assets.map((asset) => {
    const found = readings[asset]?.items ?? [];
    return {
      asset,
      events: found.length,
      excluded: readings[asset]?.excluded ?? 0,
      verified: found.filter((s) => s.prices && Object.keys(s.books).length).length,
      error: readings[asset] ? null : 'Market inputs unavailable',
    };
  });
  // Counts only: the logs of GitHub Actions are public.
  for (const h of state.health) console.log(`${h.asset}: ${h.verified} of ${h.events} events with a full reading`);
  const every = schedule.checkEverySeconds * 1000;
  if (state.lastSlot) state.missed = (state.missed ?? 0) + Math.max(0, Math.round((slot - state.lastSlot) / every) - 1);
  state.lastSlot = slot;
  const waiting = paused || day(now) < state.firstDay;
  state.phase = waiting ? 'paused' : 'observing';
  const reserved = waiting ? [] : attempt(state, items, now);
  const saved = Object.fromEntries(assets.map((a) => [a, savedReading(readings[a])]));
  // The decision is saved before the second reading, so it can't be changed by what comes next.
  await store.commit('check-' + now, { slot, readings: saved, settled }, now);
  if (!reserved.length) return { reserved: 0, bought: 0 };
  await pause(Math.max(0, now + schedule.confirmationDelayMs + 100 - Date.now()));
  const second = Object.fromEntries(
    await Promise.all(
      assets.map(async (a) => {
        const rows = reserved.filter((r) => r.asset === a);
        return [a, rows.length ? await optional(read(a, rows, { listing: readings[a].listing })) : null];
      }),
    ),
  );
  const receipt = Date.now();
  for (const row of reserved)
    confirm(
      row,
      second[row.asset]?.items.find((s) => s.event.slug === row.slug),
      receipt,
    );
  value(state, [...items, ...Object.values(second).flatMap((r) => r?.items ?? [])], receipt);
  await store.commit(
    'recheck-' + receipt,
    Object.fromEntries(assets.map((a) => [a, savedReading(second[a])])),
    receipt,
  );
  return { reserved: reserved.length, bought: reserved.filter((r) => r.state === 'open').length };
}
/** One scheduled run. The first run of a quarter hour does the check, the others find nothing to do. */
export async function tick() {
  const client = improvedDrive();
  const files = await locate(client);
  if (!files) {
    await create(client);
    return console.log('Created the files of this run. The next run starts the checks.');
  }
  const status = JSON.parse(await client.download(files.status)),
    slot = slotOf(Date.now());
  if (status.at >= slot) return console.log('Nothing due.');
  const store = await openStore(client, files.head, files.status, improvedRun);
  // A run that broke off between its two readings bought nothing.
  for (const r of store.state.journal)
    if (r.state === 'reserved') Object.assign(r, { state: 'skipped', reason: 'INTERRUPTED' });
  const { reserved, bought } = await check(store, slot, {
    paused: process.env.OPTIONS_IMPROVED_ENTRY_PAUSED === 'true',
  });
  // Written last: an unfinished run leaves its work due for the next one.
  await store.heartbeat();
  console.log(
    `Saved revision ${store.head.revision}. Bets tried ${reserved}, bought ${bought}. Missed checks so far: ${store.state.missed ?? 0}`,
  );
}
