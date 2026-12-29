import { expect, it } from 'vitest';
import { check, missingLoan } from '../server/market-archive/checks.js';
import type { Loan, Row } from '../server/market-archive/types.js';
it('enforces 90 percent inclusive and flags both counter anomalies without dropping the row', () => {
  const plain: Row = { t: 'index', id: 'ETH_USD', bid: null, ask: null, mark: 1, time: 0, open: null, funding: null };
  expect(() => check(Array(89).fill(plain), [], 100)).toThrow();
  expect(check(Array(90).fill(plain), [], 100)).toBe(0);
  const r = { t: 'loan', id: 'x', debt: [1, 100], deposit: [2, 100], flags: [] } as unknown as Loan;
  check([r], [{ ...r, debt: [2, 1], deposit: [1, 1] }], 1);
  expect(r.flags).toEqual(['counterFell', 'highRate']);
  expect(missingLoan(r)).toMatchObject({ debt: null, deposit: null, price: null, flags: ['unlisted'] });
});
