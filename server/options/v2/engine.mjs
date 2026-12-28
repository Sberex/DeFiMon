// Paper bets of the improved method. Order books, fees and settlement follow the first method's engine.
import cfg from '../../../docs/options/strategy-v2.json' with { type: 'json' };
import { balance as accountBalance, day, iso, money, quote } from '../engine.mjs';
import { digest } from '../markets.mjs';
import { middle } from './markets.mjs';
const hour = 3600000;
const { order, schedule } = cfg;
export const account = { ...cfg.account, shares: order.shares };
const taken = (r) => ['reserved', 'open', 'settled'].includes(r.state);
/** Whether bets are allowed this long before the settlement. */
export function inWindow(event, now) {
  const [from, to] = order.hoursAhead[event.kind],
    left = (event.end - now) / hour;
  return left > from && left <= to && now < event.cutoff;
}
/** Every bet that pays enough at the prices on offer, best first. */
export function candidates(items, now) {
  const found = [];
  for (const { event, prices, books } of items) {
    if (!prices || !inWindow(event, now)) continue;
    for (const [i, bin] of event.bins.entries())
      for (const side of ['YES', 'NO']) {
        const p = side === 'YES' ? prices[i].p : 1 - prices[i].p;
        const first = quote(books[bin.id], side, p, account, 1, false, order);
        if (typeof first !== 'string') found.push({ event, bin, side, i, first });
      }
  }
  return found.sort((a, b) => b.first.edge - a.first.edge || a.bin.id.localeCompare(b.bin.id));
}
/** The journal with today's exit values, as the account rules expect it. */
const valued = (state) =>
  state.journal.map((r) => (r.state === 'open' ? { ...r, mark: state.values?.[r.id], markTime: state.valuedAt } : r));
export const balance = (state, now) => accountBalance(account, valued(state), now);
/** Reserves money for new bets: one per contract, side and UTC day, and a few per coin and settlement date. */
export function attempt(state, items, now) {
  const added = [];
  for (const { event, bin, side, i, first } of candidates(items, now)) {
    const id = [event.asset, event.end, bin.id, side, day(now)].join('-');
    const before = state.journal.find((r) => r.id === id);
    if (before && before.state !== 'skipped') continue;
    const sameDate = state.journal.filter((r) => taken(r) && r.asset === event.asset && r.end === event.end);
    if (sameDate.length >= order.maxBetsPerCoinAndDate) continue;
    if (balance(state, now).blocked) break;
    // A failed attempt may be repeated at a later check. Only the last one stays in the journal.
    if (before) state.journal = state.journal.filter((r) => r !== before);
    const row = {
      id,
      accountId: account.accountId,
      shares: account.shares,
      time: now,
      asset: event.asset,
      kind: event.kind,
      end: event.end,
      slug: event.slug,
      hash: event.hash,
      bin: { id: bin.id, label: bin.label, tokens: bin.tokens, labels: bin.labels },
      i,
      side,
      rules: event.rules[bin.id],
      first,
      state: 'reserved',
      reason: null,
    };
    state.journal.push(row);
    added.push(row);
  }
  return added;
}
/** Buys at the second reading, or gives the money back with a reason. */
export function confirm(row, item, now) {
  if (row.state !== 'reserved') return;
  const cancel = (reason) => Object.assign(row, { state: 'skipped', reason });
  const waited = now - row.time;
  if (waited < schedule.confirmationDelayMs || waited > schedule.confirmationDeadlineMs || !item?.prices)
    return cancel('CONFIRM_TIMEOUT');
  const book = item.books[row.bin.id];
  if (item.event.hash !== row.hash || now >= item.event.cutoff || !book || digest(book.rules) !== digest(row.rules))
    return cancel('RULES_CHANGED');
  const fresh = item.prices[row.i].p,
    p = Math.min(row.first.p, row.side === 'YES' ? fresh : 1 - fresh);
  const second = quote(book, row.side, p, account, row.first.worst + Number(order.maxWorsening), false, order);
  if (typeof second === 'string') return cancel(second);
  Object.assign(row, { state: 'open', second, cost: second.cost, fillUtc: iso(now) });
}
/** What the open bets would bring now if sold at the prices on offer. Unknown without enough buyers. */
export function value(state, items, now) {
  const books = Object.assign({}, ...items.map((s) => s.books));
  state.values = {};
  state.valuedAt = now;
  for (const r of state.journal.filter((r) => r.state === 'open' && r.end > now)) {
    const exit = quote(books[r.bin.id], r.side, 0, account, 1, true, order);
    if (typeof exit === 'number') state.values[r.id] = money(exit);
  }
}
/** One settlement date for the page: chance from options, market price and their average for each contract. */
export function publicEvent(item, now) {
  const { event, prices, books, spot, at } = item;
  const [best] = candidates([item], now);
  return {
    asset: event.asset,
    kind: event.kind,
    slug: event.slug,
    end: event.end,
    spot,
    asOf: at,
    error: prices ? undefined : 'Option prices around this date could not be verified',
    bins: event.bins.map((b, i) => {
      const p = prices?.[i].p ?? null,
        mid = middle(books[b.id])?.mid ?? null;
      return { label: b.label, p, mid, average: p === null || mid === null ? null : (p + mid) / 2, covered: true };
    }),
    candidates: [
      best
        ? {
            side: best.side,
            label: best.bin.label,
            price: Number(best.first.cost),
            p: best.first.p,
            shares: account.shares,
            expected: best.first.edge * account.shares,
          }
        : null,
    ],
  };
}
