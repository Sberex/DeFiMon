import { setTimeout as wait } from 'node:timers/promises';
import cfg from '../../docs/options/strategy-v1.json' with { type: 'json' };
import { day, iso, profiles, money, attempt, confirm, settle, quote, balance, publicEvent } from './engine.mjs';
import { reference, books, discover, predict, resolutions } from './markets.mjs';
import { deribit, deriveQuotes, okxQuotes } from './venues.mjs';
import { fast, session, openStore, drive, bootstrap } from './storage.mjs';
const schedule = cfg.schedule;
const issues = {
  curve: 'Insufficient verified curve coverage',
  books: 'Order book unavailable',
  feed: 'Market inputs unavailable',
};
const optional = async (promise) => promise.catch(() => null);
export async function snapshot(asset, slot, mode, only) {
  const started = Date.now();
  const [list, ref] = await Promise.all([discover(asset), reference(asset)]);
  const events = list.events.filter((e) => mode === 'preview' || day(e.end) === day(slot));
  const ends = events.map((e) => e.end);
  if (!ends.length) return { items: [], excluded: list.excluded };
  const options = deribit(asset, ends, ref);
  const shadows = mode === 'preview' || (mode === 'entry' && iso(slot).slice(11, 16) === '04:00');
  const compare = shadows
    ? Promise.all([optional(deriveQuotes(asset, ends, ref)), optional(okxQuotes(asset, ends, ref))])
    : Promise.resolve([]);
  const depth = Promise.all(events.map((e) => optional(books(e, only, mode === 'preview'))));
  const [rows, orderbooks] = await Promise.all([options, depth]);
  // Comparisons have a separate budget and may never delay a primary decision.
  const other = await Promise.race([
    compare,
    wait(mode === 'preview' ? Math.max(0, 2250 - (Date.now() - started)) : 1, []),
  ]);
  const fresh = Date.now() - ref.at > 1200 ? await reference(asset) : ref;
  const at = Date.now();
  const items = events.map((event, i) => {
    const raw = orderbooks[i] ?? {};
    const s = {
      event,
      started,
      at,
      books: Object.fromEntries(Object.entries(raw).filter(([, b]) => at - b.at <= 3000)),
      reference: fresh,
    };
    try {
      if (at - started > 10000 || rows.some((q) => q.time > at + 500)) throw Error();
      s.prices = predict(event, fresh, rows, at);
      if (!Object.keys(s.books).length) s.error = issues.books;
    } catch {
      s.error = issues.curve;
    }
    for (const [i, name] of ['derive', 'okx'].entries()) {
      if (!other[i] || !s.prices) continue;
      try {
        predict(event, fresh, other[i], at).forEach((p, j) => (s.prices[j].models[name] = p.p));
      } catch {
        /* independent comparison */
      }
    }
    return s;
  });
  return { items, rows, other, excluded: list.excluded };
}
async function scan(slot, mode, reserved = []) {
  const assets = cfg.assets
    .map((a) => a.symbol)
    .filter((a) => !reserved.length || reserved.some((r) => r.asset === a));
  return Object.fromEntries(
    await Promise.all(
      assets.map(async (a) => [
        a,
        await optional(snapshot(a, slot, mode, reserved.find((r) => r.asset === a)?.bin.id)),
      ]),
    ),
  );
}
async function cycle(store, slot, mode, paused) {
  const { state } = store;
  const batch = await scan(slot, mode);
  const now = Date.now(),
    accepted = [],
    key = mode + '-' + slot;
  const items = Object.values(batch).flatMap((b) => b?.items ?? []);
  const views = items.map(publicEvent);
  if (mode === 'preview') state.events = views;
  else
    state.events = state.events
      .filter((e) => day(e.end) !== day(slot))
      .concat(views)
      .sort((a, b) => a.end - b.end);
  state.health = Object.entries(batch).map(([asset, b]) => ({
    asset,
    events: b?.items.length ?? 0,
    excluded: b?.excluded ?? 0,
    verified: b?.items.filter((s) => !s.error).length ?? 0,
    error: !b ? issues.feed : null,
  }));
  // Counts only: the logs of GitHub Actions are public.
  for (const h of state.health)
    console.log(`${h.asset}: ${h.verified} of ${h.events} dates with a full reading${h.error ? '. ' + h.error : ''}`);
  const onTime = now - slot <= schedule.decisionDeadlineMs;
  for (const s of items) {
    if (mode === 'entry' && onTime && iso(slot).slice(11, 16) === '04:00' && s.prices) {
      const v = publicEvent(s);
      state.pendingScores.push({
        end: s.event.end,
        slug: s.event.slug,
        bins: s.event.bins.map((b, i) => ({
          id: b.id,
          labels: b.labels,
          tokens: b.tokens,
          mid: v.bins[i].mid,
          models: s.prices[i].models,
        })),
      });
    }
    if (
      mode === 'entry' &&
      onTime &&
      !paused &&
      day(slot) >= state.firstDay &&
      s.prices &&
      now - s.reference.at <= 3000 &&
      Object.values(s.books).every((b) => now - b.at <= 3000)
    )
      accepted.push(...attempt([...state.journal, ...accepted], s, now));
  }
  state.journal.push(...accepted);
  state.phase =
    paused || day(slot) < state.firstDay ? 'paused' : mode === 'entry' && !onTime ? 'missed' : 'observing';
  if (state.lastSlot) {
    for (let t = state.lastSlot + 60000; t < slot; t += 60000) {
      if (schedule.entrySlots.includes(iso(t).slice(11, 16))) state.missed = (state.missed ?? 0) + 1;
    }
  }
  if (mode === 'entry' && !onTime) state.missed = (state.missed ?? 0) + 1;
  state.lastSlot = slot;
  await store.commit(key, { batch, onTime, enabled: !paused && day(slot) >= state.firstDay }, now);
  // Entries must be saved before the ten-second recheck. Log both times to see how close they come.
  if (mode === 'entry')
    console.log(`Entry ${iso(slot)}: prices after ${now - slot} ms, saved in ${Date.now() - now} ms`);
  const reserved = accepted.filter((r) => r.state === 'reserved');
  if (!reserved.length) return;
  let confirmation = {};
  if (Date.now() < now + 10000) {
    await wait(Math.max(0, now + 10000 - Date.now()));
    confirmation = await scan(slot, 'confirmation', reserved);
  }
  const receipt = Date.now();
  for (const r of reserved)
    confirm(
      r,
      confirmation[r.asset]?.items.find((s) => s.event.end === r.end),
      receipt,
    );
  await store.commit('confirmation-' + slot, confirmation, receipt);
}
async function settleAndMark(store, mark) {
  const { state } = store,
    now = Date.now();
  const open = state.journal.filter((r) => r.state === 'open');
  const due = state.pendingScores.filter((v) => v.end <= now);
  const resolved = await resolutions([
    ...open.filter((r) => r.end <= now).map((r) => r.bin),
    ...due.flatMap((s) => s.bins),
  ]);
  const evidence = {};
  let dirty = false;
  for (const id of new Set(open.map((r) => r.bin.id))) {
    const rows = open.filter((r) => r.bin.id === id),
      row = rows[0];
    if (now >= row.end) {
      const result = resolved.get(id);
      if (result) {
        evidence[id] = result;
        for (const r of rows) {
          settle(r, result, now);
          if (
            balance(
              profiles.find((a) => a.accountId === r.accountId),
              state.journal,
              now,
            ).paused
          )
            r.lossPause = true;
        }
        dirty = true;
        continue;
      }
    }
    if (mark) {
      const book = (await optional(books({ bins: [row.bin] }, id)))?.[id];
      evidence[id] = book ?? null;
      for (const r of rows) {
        const value = quote(
          book,
          r.side,
          0,
          profiles.find((a) => a.accountId === r.accountId),
          1,
          true,
        );
        r.mark = typeof value === 'number' ? money(value) : null;
        r.markTime = now;
        dirty = true;
      }
    }
  }
  for (const score of due) {
    const values = score.bins.map((b) => resolved.get(b.id));
    if (values.some((v) => !v)) continue;
    const outcomes = values.map((v, i) => v.pay[score.bins[i].labels.indexOf('YES')] / 1e6);
    if (outcomes.filter((x) => x === 1).length !== 1 || outcomes.some((x) => x !== 1 && x !== 0)) continue;
    const pairs = score.bins.flatMap((b, i) =>
      b.mid === null || b.models.blend == null ? [] : [{ ...b.models, market: b.mid, outcome: outcomes[i] }],
    );
    state.scores.push({ slug: score.slug, end: score.end, full: pairs.length === score.bins.length, pairs });
    evidence[score.slug] = values;
    state.pendingScores = state.pendingScores.filter((s) => s !== score);
    dirty = true;
  }
  // The first mark after midnight closes the previous UTC day. A scheduled run can start minutes late.
  if (mark && now % 86400000 < schedule.closingMarkMaxDelaySeconds * 1000) {
    for (const a of profiles) {
      if (state.marks[a.accountId]?.[day(now - 86400000)] !== undefined) continue;
      const rows = open.filter((r) => r.accountId === a.accountId);
      if (rows.length && rows.every((r) => r.mark != null && r.state === 'open')) {
        state.marks[a.accountId] ??= {};
        state.marks[a.accountId][day(now - 86400000)] = money(rows.reduce((sum, r) => sum + Number(r.mark), 0));
        dirty = true;
      }
    }
  }
  if (dirty) await store.commit('settlement-' + now, evidence);
}
async function start() {
  if (process.env.OPTIONS_WORKER_ENABLED !== 'true') throw Error('Worker disabled');
  const store = await openStore(drive(), process.env.OPTIONS_DRIVE_HEAD_ID, process.env.OPTIONS_DRIVE_STATUS_ID);
  const lost = store.state.journal.filter((r) => r.state === 'reserved');
  if (lost.length) {
    lost.forEach((r) => Object.assign(r, { state: 'skipped', reason: 'INTERRUPTED' }));
    await store.commit('restart-' + Date.now(), {});
  }
  return store;
}
const isPaused = () => process.env.OPTIONS_ENTRY_PAUSED !== 'false';
async function serve(store, paused, running = () => true) {
  let lastMinute = -1,
    lastBeat = -Infinity,
    active = false;
  while (running(Date.now())) {
    const now = Date.now(),
      busy = fast(now);
    if (
      busy !== active ||
      now - lastBeat >= (busy ? schedule.publishHeartbeatSeconds : schedule.idleHeartbeatSeconds) * 1000
    ) {
      await store.heartbeat();
      lastBeat = now;
      active = busy;
    }
    const slot = Math.floor(Date.now() / 60000) * 60000;
    if (slot !== lastMinute) {
      lastMinute = slot;
      const entry = schedule.entrySlots.includes(iso(slot).slice(11, 16));
      if (entry && slot > (store.state.lastSlot ?? 0)) await cycle(store, slot, 'entry', paused);
      const preview = slot % (schedule.previewEverySeconds * 1000) === 0;
      await settleAndMark(store, preview);
      if (preview && !entry && slot > (store.state.lastSlot ?? 0)) await cycle(store, slot, 'preview', paused);
    }
    await wait(250);
  }
}
/** What a scheduled run has to do now. `beat` is the time of the last completed run. */
export function plan(now, beat) {
  const slot = now - (now % (schedule.previewEverySeconds * 1000));
  const stay = session(now);
  // Inside the fast window a late preview could delay the next entry slot.
  const preview = !fast(now) && !(beat >= slot);
  return { slot, stay, preview };
}
/** One scheduled run: the due preview and settlements, then the whole trading window if it is near. */
export async function tick() {
  if (process.env.OPTIONS_WORKER_ENABLED !== 'true') throw Error('Worker disabled');
  const status = JSON.parse(await drive().download(process.env.OPTIONS_DRIVE_STATUS_ID));
  const { slot, stay, preview } = plan(Date.now(), status.at);
  if (!stay && !preview) return console.log('Nothing due.');
  const store = await start(),
    paused = isPaused();
  if (preview) {
    await settleAndMark(store, true);
    if (slot > (store.state.lastSlot ?? 0)) await cycle(store, slot, 'preview', paused);
  }
  if (stay) await serve(store, paused, session);
  // Written last: an unfinished run leaves its work due for the next one.
  await store.heartbeat();
  console.log(`Saved revision ${store.head.revision}. Missed slots so far: ${store.state.missed ?? 0}`);
}
export async function main(init = false) {
  if (init) return bootstrap(drive());
  const store = await start();
  await settleAndMark(store, true);
  await serve(store, isPaused());
}
