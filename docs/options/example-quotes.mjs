/** Fixed synthetic inputs only. Exact fee and depth example for sections 12 and 17. */
import assert from 'node:assert/strict';
import ex from './example.json' with { type: 'json' };
import settings from './strategy-v1.json' with { type: 'json' };
const { order, account, comparisonAccounts } = settings;
const primary = { ...account, shares: order.shares };
const U = 1000000n;
function units(s) {
  assert.match(s, /^-?\d+(\.\d{1,6})?$/);
  const [whole, fraction = ''] = s.replace('-', '').split('.');
  return (s.startsWith('-') ? -1n : 1n) * (BigInt(whole) * U + BigInt(fraction.padEnd(6, '0')));
}
const quantum = 10n ** BigInt(6 - order.feeDecimals);
const round = (n, d) => (n + d / 2n) / d;
const min = (x, y) => x < y ? x : y;
const inside = (price, lo, hi) => units(lo) <= units(price) && units(price) < units(hi);
const p = ({survival:[lo, hi]}) => units(lo) - units(hi);
function quote(book, prob, cap = units(order.maxPrice), profile = primary) {
  const shares = BigInt(profile.shares);
  const levels = new Map();
  for (const row of book.asks) {
    const [price, size] = row.map(units);
    if (size <= 0n) return 'BOOK';
    levels.set(price, (levels.get(price) ?? 0n) + size);
  }
  const asks = [...levels].sort((a,b) => Number(a[0]-b[0]));
  if (!asks.length || units(book.bid) >= asks[0][0] || asks[0][0] - units(book.bid) > units(order.maxSpread)) return 'BOOK';
  let unfilled = shares, raw = 0n, fees = 0n, worst = 0n;
  for (const [price, size] of asks) {
    if (price < units(order.minPrice) || price > units(order.maxPrice) || price > cap || price % units(ex.bookRules.tick)) return 'LIMIT';
    const q = min(unfilled, (size * units(order.depthFraction)) / (U * U));
    if (!q) continue;
    raw += price * q;
    fees += quantum * round(q * units(ex.fee.rate) * price * (U-price), U*U*quantum);
    unfilled -= q;
    worst = price;
    if (!unfilled) break;
  }
  if (unfilled) return 'DEPTH';
  if (raw < units(order.minNotional) || shares < BigInt(ex.bookRules.minShares)) return 'MINIMUM';
  const cost = raw + fees + shares*units(order.extraCostPerShare);
  if (cost > units(profile.reservePerAttempt)) return 'BUDGET';
  const edgeTotal = shares * prob - cost;
  if (edgeTotal < shares * units(order.minEdge)) return 'EDGE';
  return {cost, edgeTotal, worst};
}

export { units, U, min, inside, p, quote };
export function compareSizes() {
  const profiles = [primary, ...comparisonAccounts].sort((a,b) => Number(a.initialCash) - Number(b.initialCash));
  return profiles.map(profile => {
    const { accountId, shares, initialCash } = profile;
    const first = quote(ex.initial.yes, p(ex.initial), undefined, profile);
    const final = typeof first === 'string' ? first : quote(ex.confirmation.yes,
      min(p(ex.initial), p(ex.confirmation)), first.worst + units(order.maxWorsening), profile);
    const cost = typeof final === 'string' ? null : Number(final.cost)/Number(U);
    return { accountId, shares, initialCash, cost, status: cost === null ? final : 'FILL' };
  });
}
