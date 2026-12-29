import { settings, type Row, type Loan } from './types.js';
export function partOf(r: Row) {
  switch (r.t) {
    case 'loan':
      return r.net + '/' + r.lender;
    case 'reward':
      return 'merkl';
    case 'yield':
      return r.net;
    case 'pendle':
      return 'pendle';
    default:
      return r.id.slice(0, 3).toUpperCase();
  }
}
/** When an option or a dated future ends: 08:00 UTC on the day in its name. null for one without an end. */
export function expiryOf(id: string) {
  const [, day, month, year] = /^[A-Z]+-(\d{1,2})([A-Z]{3})(\d{2})(?:-|$)/.exec(id) ?? [];
  const time = year ? Date.parse(`${day} ${month} 20${year} 08:00 UTC`) : NaN;
  return Number.isFinite(time) ? time / 1000 : null;
}
/** Is this row of an earlier day still expected at this time? Options, Pendle markets and rewards end by themselves. */
function lasts(r: Row, time: number) {
  const end = r.t === 'option' || r.t === 'future' ? expiryOf(r.id) : r.t === 'pendle' ? r.expiry : r.t === 'reward' ? r.ends : null;
  return end === null || end > time;
}
/** A row that says something: an order book, a counter or a value came. A market that nobody uses has no counter. */
const answered = (r: Row) =>
  r.t === 'option' ? r.bids !== null : r.t === 'loan' ? !!(r.debt || r.deposit) : r.t === 'yield' ? r.value !== null : true;
/**
 * Refuses a part with far fewer answers than the last saved day had, so that it is read again later. The last try takes what
 * there is: an option price that is thrown away never comes back, and a list may really have become shorter.
 */
export function check(rows: Row[], previous: Row[], time = 0, lastTry = false) {
  const old = new Map(previous.filter((r): r is Loan => r.t === 'loan').map((r) => [r.id, r]));
  const got = rows.filter(answered).length,
    expected = Math.max(
      previous.filter((r) => answered(r) && lasts(r, time)).length,
      rows.filter((r) => r.t === 'option').length,
    ),
    short = got < expected * settings.leastRowsShare;
  let gaps = 0;
  if (!got || (short && !lastTry)) throw Error('Short response');
  for (const r of rows) {
    if (r.t === 'option') {
      const b = r.bids?.[0]?.[0],
        a = r.asks?.[0]?.[0];
      if ((b !== undefined && a !== undefined && b >= a) || [...(r.bids ?? []), ...(r.asks ?? [])].some(([p, s]) => s <= 0 || p < 0))
        r.flags.push('crossed');
      if (r.mark !== null && ((a !== undefined && a < r.mark) || (b !== undefined && b > r.mark))) gaps++;
    }
    if (r.t !== 'loan') continue;
    for (const side of ['debt', 'deposit'] as const) {
      const before = old.get(r.id)?.[side],
        after = r[side];
      if (!before || !after) continue;
      // The same margin for rounding as in rateBetween.
      if (after[0] < before[0] * (1 - 1e-9)) r.flags.push('counterFell');
      if (after[1] > before[1] && (Math.log(after[0] / before[0]) * 31536000) / (after[1] - before[1]) >= 10)
        r.flags.push('highRate');
    }
    r.flags = [...new Set(r.flags)];
  }
  return { gaps, short };
}
export function missingLoan(r: Loan): Loan {
  return {
    ...r,
    supplied: null,
    borrowed: null,
    debt: null,
    deposit: null,
    borrowRate: null,
    supplyRate: null,
    limit: null,
    supplyCap: null,
    borrowCap: null,
    price: null,
    priceScale: null,
    flags: ['unlisted'],
  };
}
