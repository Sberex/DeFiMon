import { scores } from './scoring.mjs';
import cfg from '../../docs/options/strategy-v1.json' with { type: 'json' };
import { report, capacity } from '../../docs/options/performance.mjs';
import { digest } from './markets.mjs';
export const profiles = [{ ...cfg.account, shares: cfg.order.shares }, ...cfg.comparisonAccounts];
const U = 1000000n;
const N = (x) => Number(x) / 1e6;
export const iso = (t) => new Date(t).toISOString();
export const day = (t) => iso(t).slice(0, 10);
export const money = (x) => x.toFixed(5);
function fixed(x) {
  const s = String(x);
  if (!/^[0-9]+(?:\.\d{1,6})?$/.test(s)) throw Error('BOOK');
  const [a, b = ''] = s.split('.');
  return BigInt(a) * U + BigInt(b.padEnd(6, '0'));
}
const order = cfg.order;
function levels(rows, ascending, tick) {
  const sizes = new Map();
  for (const [price, size] of rows) {
    const p = fixed(price),
      q = fixed(size);
    if (p <= 0 || p >= U || q <= 0 || p % tick) throw Error('BOOK');
    sizes.set(p, (sizes.get(p) ?? 0n) + q);
  }
  return [...sizes].sort((a, b) => Number(a[0] - b[0]) * (ascending ? 1 : -1));
}
export function quote(book, side, p, account, limit = 1, exit = false, order = cfg.order) {
  try {
    const { rules } = book,
      qty = BigInt(account.shares),
      tick = fixed(rules.tick);
    const bids = levels(book[side].bids, false, tick),
      asks = levels(book[side].asks, true, tick);
    if (
      !bids.length ||
      !asks.length ||
      asks[0][0] <= bids[0][0] ||
      (!exit && asks[0][0] - bids[0][0] > fixed(order.maxSpread))
    )
      return 'BOOK';
    let remaining = qty,
      gross = 0n,
      fee = 0n,
      worst = 0n;
    for (const [price, size] of exit ? bids : asks) {
      let q = (size * fixed(order.depthFraction)) / (U * U);
      if (!q) continue;
      if (!exit && (price < fixed(order.minPrice) || price > fixed(order.maxPrice) || N(price) > limit + 1e-12))
        return 'PRICE_LIMIT';
      if (q > remaining) q = remaining;
      gross += q * price;
      const numerator = q * fixed(rules.fee) * price * (U - price);
      fee += 10n * ((numerator + 5n * U * U) / (10n * U * U));
      worst = price;
      remaining -= q;
      if (!remaining) break;
    }
    if (remaining) return 'THIN_BOOK';
    if (!exit && (gross < fixed(order.minNotional) || account.shares < rules.min)) return 'MINIMUM';
    const charges = fee + qty * fixed(order.extraCostPerShare);
    if (exit) return Math.max(0, N(gross - charges));
    const cost = N(gross + charges),
      edge = p - cost / account.shares;
    if (cost > +account.reservePerAttempt) return 'BUDGET';
    if (!Number.isFinite(edge) || edge < +order.minEdge) return 'EDGE_GONE';
    return { cost: money(cost), fee: money(N(fee)), gross: money(N(gross)), edge, worst: N(worst), p };
  } catch {
    return 'BOOK';
  }
}
export function choose(s) {
  const candidates = [];
  for (const [i, b] of s.event.bins.entries()) {
    if (!s.prices?.[i]?.covered) continue;
    for (const side of ['YES', 'NO']) {
      const p = side === 'YES' ? s.prices[i].p : 1 - s.prices[i].p;
      const first = quote(s.books[b.id], side, p, profiles[0]);
      if (typeof first !== 'string') candidates.push({ bin: b, side, p, i, first });
    }
  }
  return candidates.sort(
    (a, b) =>
      b.first.edge - a.first.edge ||
      a.first.cost - b.first.cost ||
      a.bin.id.localeCompare(b.bin.id) ||
      b.side.localeCompare(a.side),
  )[0];
}
const total = (rows, get) => Number(rows.reduce((sum, r) => sum + get(r), 0).toFixed(5));
export function balance(a, journal, now) {
  const rows = journal.filter((r) => r.accountId === a.accountId);
  const open = rows.filter((r) => r.state === 'open'),
    pending = rows.filter((r) => r.state === 'reserved');
  const profit = total(rows, (r) => Number(r.profit ?? 0)),
    risk = total(open, (r) => +r.cost),
    reserved = pending.length * Number(a.reservePerAttempt);
  const spent = total(
    rows.filter((r) => day(r.time) === day(now)),
    (r) => (r.cost ? +r.cost : r.state === 'reserved' ? +a.reservePerAttempt : 0),
  );
  const cash = +a.initialCash + profit - risk,
    available = cash - reserved;
  const equity = open.some((r) => r.mark == null || now - r.markTime > 960000)
    ? null
    : money(cash + total(open, (r) => +r.mark));
  const paused = profit <= -Number(a.pauseAtCumulativeLoss) || rows.some((r) => r.lossPause);
  const blocked =
    paused ||
    available < +a.reservePerAttempt ||
    risk + reserved + Number(a.reservePerAttempt) > +a.maxOpenCost ||
    spent + Number(a.reservePerAttempt) > +a.maxCostPerUtcDay;
  return {
    accountId: a.accountId,
    initial: a.initialCash,
    cash: money(cash),
    available: money(available),
    reserved: money(reserved),
    risk: money(risk),
    profit: money(profit),
    equity,
    blocked,
    paused,
  };
}
export function attempt(journal, s, now) {
  const e = s.event,
    key = e.asset + '-' + e.end;
  if (journal.some((r) => r.key === key) || now >= e.cutoff) return [];
  const c = choose(s);
  if (!c) return [];
  const { bin, side, p, i } = c;
  const book = s.books[bin.id];
  return profiles.map((a) => {
    const first = quote(book, side, p, a);
    const reason = balance(a, journal, now).blocked ? 'RISK_LIMIT' : typeof first === 'string' ? first : null;
    return {
      key,
      id: key + '-' + a.accountId,
      accountId: a.accountId,
      shares: a.shares,
      time: now,
      asset: e.asset,
      end: e.end,
      slug: e.slug,
      hash: e.hash,
      bin,
      i,
      side,
      rules: book.rules,
      first,
      state: reason ? 'skipped' : 'reserved',
      reason,
    };
  });
}
export function confirm(row, s, now) {
  if (row.state !== 'reserved') return;
  const cancel = (reason) => Object.assign(row, { state: 'skipped', reason });
  if (now - row.time < 10000 || now - row.time > 12000 || !s || s.started < row.time + 10000)
    return cancel('CONFIRM_TIMEOUT');
  const book = s.books[row.bin.id],
    price = s.prices?.[row.i];
  if (
    !price?.covered ||
    s.event.hash !== row.hash ||
    now >= s.event.cutoff ||
    !book ||
    digest(book.rules) !== digest(row.rules)
  )
    return cancel('RULES_CHANGED');
  const p = Math.min(row.first.p, row.side === 'YES' ? price.p : 1 - price.p);
  const second = quote(
    book,
    row.side,
    p,
    profiles.find((a) => a.accountId === row.accountId),
    row.first.worst + Number(order.maxWorsening),
  );
  if (typeof second === 'string') return cancel(second);
  Object.assign(row, { state: 'open', second, cost: second.cost, fillUtc: iso(now) });
}
export function settle(row, resolution, now) {
  if (row.state !== 'open' || !resolution || now < row.end) return;
  const payout = (resolution.pay[row.bin.labels.indexOf(row.side)] * row.shares) / 1e6;
  Object.assign(row, {
    state: 'settled',
    settledUtc: iso(now),
    payout: money(payout),
    profit: money(payout - Number(row.cost)),
  });
}
export function publicEvent(s) {
  const { event: e } = s;
  const c = choose(s);
  const candidates = profiles.map((a) => {
    if (!c) return null;
    const book = s.books[c.bin.id];
    const fill = quote(book, c.side, c.p, a);
    if (typeof fill === 'string') return { reason: fill };
    const tick = +book.rules.tick;
    let limit = 0;
    for (let i = Math.floor((c.p - Number(order.minEdge)) / tick); i > 0; i--) {
      const price = Number((i * tick).toFixed(6));
      if (price < +order.minPrice) break;
      const gross = price * a.shares,
        fee = Math.round(gross * book.rules.fee * (1 - price) * 1e5) / 1e5;
      if (
        gross >= +order.minNotional &&
        c.p - price - fee / a.shares - Number(order.extraCostPerShare) >= Number(order.minEdge)
      ) {
        limit = price;
        break;
      }
    }
    return {
      side: c.side,
      label: c.bin.label,
      price: +fill.cost,
      p: c.p,
      shares: a.shares,
      expected: fill.edge * a.shares,
      limit,
    };
  });
  return {
    candidates,
    asset: e.asset,
    slug: e.slug,
    end: e.end,
    spot: s.reference?.spot,
    asOf: s.at,
    error: s.error,
    bins: e.bins.map((b, i) => {
      const book = s.books[b.id],
        prediction = s.prices?.[i];
      const ask = Math.min(...(book?.YES?.asks ?? []).map((r) => +r[0])),
        bid = Math.max(...(book?.YES?.bids ?? []).map((r) => +r[0]));
      return {
        label: b.label,
        p: prediction?.p ?? null,
        covered: prediction?.covered ?? false,
        mid: bid > 0 && ask < 1 && bid < ask ? (ask + bid) / 2 : null,
      };
    }),
  };
}
export function projection(state, now) {
  const { journal, events, firstDay } = state;
  const accounts = profiles.map((a) => balance(a, journal, now));
  const lastDay = day(now - 86400000);
  const forecast = scores(state.scores, Date.parse(firstDay), Date.parse(day(now)));
  const results = profiles.map((a) => {
    const rows = journal.filter((r) => r.accountId === a.accountId && r.fillUtc && day(r.fillUtc) <= lastDay);
    const fills = rows.map((r) =>
      r.settledUtc && day(r.settledUtc) > lastDay ? { ...r, payout: null, settledUtc: null } : r,
    );
    return firstDay <= lastDay
      ? report({
          accountId: a.accountId,
          firstDay,
          lastDay,
          fills,
          exitValues: state.marks[a.accountId] ?? {},
          coverageVerified:
            process.env.OPTIONS_COVERAGE_VERIFIED === 'true' &&
            !state.pendingScores.some((v) => v.end < Date.parse(day(now))),
          brierImprovementLower: forecast.improvement95?.[0],
        })
      : null;
  });
  return {
    accounts,
    missed: state.missed ?? 0,
    events,
    results,
    forecast,
    capacity: results.every(Boolean) ? capacity(results) : null,
    firstDay,
    health: state.health,
    phase: journal.some((r) => r.state === 'reserved') ? 'confirming' : state.phase,
    journal: journal
      .map(
        ({
          accountId,
          id,
          asset,
          slug,
          bin,
          side,
          shares,
          time,
          end,
          state,
          reason,
          first,
          second,
          cost,
          fillUtc,
          settledUtc,
          profit,
          payout,
        }) => ({
          accountId,
          id,
          asset,
          slug,
          label: bin.label,
          side,
          shares,
          time,
          end,
          state,
          reason,
          first,
          second,
          cost,
          fillUtc,
          settledUtc,
          profit,
          payout,
        }),
      )
      .reverse(),
  };
}
