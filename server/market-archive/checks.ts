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
export function check(rows: Row[], previous: Row[], baseline: number) {
  const old = new Map(previous.filter((r): r is Loan => r.t === 'loan').map((r) => [r.id, r]));
  let gaps = 0;
  if (!rows.length || rows.length < baseline * settings.leastRowsShare) throw Error('Short response');
  for (const r of rows) {
    if (r.t === 'option') {
      const b = r.bids[0]?.[0],
        a = r.asks[0]?.[0];
      if ((b !== undefined && a !== undefined && b >= a) || [...r.bids, ...r.asks].some(([p, s]) => s <= 0 || p < 0))
        r.flags.push('crossed');
      if (r.mark !== null && ((a !== undefined && a < r.mark) || (b !== undefined && b > r.mark))) gaps++;
    }
    if (r.t !== 'loan') continue;
    for (const side of ['debt', 'deposit'] as const) {
      const before = old.get(r.id)?.[side],
        after = r[side];
      if (!before || !after) continue;
      if (after[0] < before[0] && !(side === 'deposit' && r.flags.includes('loss'))) r.flags.push('counterFell');
      if (after[1] > before[1] && (Math.log(after[0] / before[0]) * 31536000) / (after[1] - before[1]) >= 10)
        r.flags.push('highRate');
    }
    r.flags = [...new Set(r.flags)];
  }
  return gaps;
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
