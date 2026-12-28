import { expect, it } from 'vitest';
import { vaultCover } from '../server/covered-part.js';
import { besideBadDebt } from '../src/risk-assessment.js';
import { coveredText } from '../src/covered-part.js';
import { morphoApi } from '../server/morpho-api.js';
import type { Position } from '../src/types.js';
// The single market is tested in tests/morpho.test.ts, together with what the page counts.
const fee = { net: (gross: number) => gross * 0.9 };
it('opens a vault: a failed market counts with its covered part, and its interest with nothing (Manifest rules 52, 88 and 89)', () => {
  // 1,000 in all: 100 idle, 600 in a good market at 5%, 300 in a failed one that shows 800% and can pay back a tenth.
  const c = vaultCover({ total: 1000n, idle: 100n, ...fee }, [{ amount: 600, apr: 0.05, part: undefined }, { amount: 300, apr: 8, part: 0.1 }])!;
  expect(c.part).toBeCloseTo(0.73, 9); expect(c.failed).toBeCloseTo(0.3, 9); expect(c.unknown).toBe(0);
  // 30 a year less the fee of 10% is 27, on the 730 that are left.
  expect(c.apr).toBeCloseTo(27 / 730, 9);
  const u = vaultCover({ total: 1000n, idle: 0n, ...fee }, [{ amount: 700, apr: 0.05, part: 1 }, { amount: 300, apr: 8, part: null }])!; expect(u.part).toBeCloseTo(0.7, 9); expect(u.unknown).toBeCloseTo(0.3, 9); expect(u.failed).toBeCloseTo(0, 9);
});
it('sees what a vault has lost already and still names in its total', () => {
  // A quarter of the total is neither lent nor idle.
  const c = vaultCover({ total: 1000n, idle: 0n, ...fee }, [{ amount: 750, apr: 0.04, part: undefined }])!; expect(c).toMatchObject({ part: 0.75, failed: 0.25 }); expect(c.apr).toBeCloseTo(0.036, 9);
  expect(vaultCover({ total: 1000n, idle: 0n, ...fee }, [])).toMatchObject({ part: 0, apr: 0, failed: 1 });
});
it('leaves a sound vault alone, also when its total lags behind its money, and takes the interest of a tiny failed market out', () => {
  expect(vaultCover({ total: 1000n, idle: 0n, ...fee }, [{ amount: 1000, apr: 0.05, part: 1 }])).toBeNull(); expect(vaultCover({ total: 10n, idle: 0n, ...fee }, [{ amount: 1000, apr: 0.05, part: undefined }])).toBeNull();
  // Half a percent in a market at 800% would add 4 points a year that nobody pays.
  const c = vaultCover({ total: 1000n, idle: 0n, ...fee }, [{ amount: 995, apr: 0.05, part: undefined }, { amount: 5, apr: 8, part: 0 }])!; expect(c.part).toBe(1); expect(c.apr).toBeCloseTo(0.995 * 0.05 * 0.9, 9);
});
it('says in plain words what is counted', () => {
  const text = (covered: Position['covered']) => coveredText({ covered }), base = { claim: 9_809_775.6, symbol: 'USDC', paperApr: 8 };
  expect(text({ ...base, part: 1.07e-6 })).toBe('9,809,776 USDC is owed to you on paper. The borrowers can pay back less than 0.01% of it, and only that is counted. Loans that their collateral covers count in full, all others with what a sale of that collateral at once brings today. The 800% a year shown by the lender is not counted as income, because nobody pays it.');
  expect(text({ ...base, part: 0.741, vault: { failed: 0.259, unknown: 0 } })).toBe('9,809,776 USDC is owed to you on paper. About 26% of the vault is lost, or lent in markets whose borrowers can’t pay it back. About 74% of your deposit is counted, without the interest of those markets.');
  expect(text({ ...base, part: 0, vault: { failed: 1, unknown: 0 } })).toBe('9,809,776 USDC is owed to you on paper. All of the vault is lost, or lent in markets whose borrowers can’t pay it back. Nothing of your deposit is counted.'); expect(text({ ...base, part: 1 })).toBe(''); expect(text(undefined)).toBe('');
});
it('reads the loans of a market from Morpho, and refuses an answer about another one', async () => {
  const id = `0x${'a'.repeat(64)}` as const, row = { chain_id: 1, market_id: id, borrow_shares: '500', collateral_assets: '7' }, asked: string[] = [];
  const api = (rows: object[]) => morphoApi((async (url: string) => { asked.push(url); return new Response(JSON.stringify({ data: rows, cursor: null })); }) as unknown as typeof fetch);
  expect(await api([row]).loans(1, id)).toEqual([{ shares: 500n, collateral: 7n }]); expect(asked[0]).toBe(`https://api.morpho.org/v0/blue/markets/1:${id}/borrow-positions?limit=1000`);
  await expect(api([{ ...row, market_id: `0x${'b'.repeat(64)}` }]).loans(1, id)).rejects.toThrow(); await expect(api([{ ...row, collateral_assets: null }]).loans(1, id)).rejects.toThrow();
});
it('Lido Lend: collateral that is still activating belongs to the loan too', () => {
  const p = { id: 'x', label: 'x', suppliedUsd: 100, debtUsd: 200, healthFactor: 0.5, risk: 'liquidatable', notes: [], assets: [{ symbol: 'wstETH', address: '0x1', supplied: 100, collateralSupplied: 60, collateral: true, borrowed: 0, priceUsd: 1, liquidationThreshold: 0.98, liquidationPriceUsd: null }] } as Position;
  expect(besideBadDebt('lido-lend', p)).toBeNull(); expect(besideBadDebt('aave-v4', p)!.suppliedUsd).toBe(40);
});
