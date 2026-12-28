import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyProtocolUsdPrices } from '../server/usd-valuation.js';
import { LENDER_FAMILIES, descriptionProblems, protocolDescriptions, readLenders, type ProtocolDescription } from '../server/protocol-descriptions.js';
import { forcedSaleAt, pieces } from '../src/losses.js';
import { positionMonthApr } from '../src/month-figure.js';
import { positionApr, positionMonthlyInterest } from '../src/monthly-interest.js';
import { portfolioTotals } from '../src/portfolio-totals.js';
import { overviewProtocols } from '../src/risk-assessment.js';
import type { Asset, Portfolio, Position, ProtocolResult } from '../src/types.js';
// The same tests for every lender that a wallet check reads (docs/lending/lending-specification.md, "Acceptance tests"). All results are worked
// out on paper. A new lender is tested here as soon as its description is written.
const tokens = JSON.parse(readFileSync(new URL('../config/token-matches.json', import.meta.url), 'utf8')), rate = (apr: number) => ({ apr, note: 'Test' });
const coin = (symbol: string, a: Partial<Asset>): Asset => ({ symbol, address: tokens[symbol].ethereum, supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ...(a.supplied ? { supplyRate: rate(0.06), supplyRate30d: 0.05 } : {}), ...(a.borrowed ? { borrowRate: rate(0.04), borrowRate30d: 0.05 } : {}), ...a });
const sum = (assets: Asset[], side: 'supplied' | 'borrowed') => assets.some(a => a[side] > 0 && a.priceUsd === null) ? null : assets.reduce((s, a) => s + a[side] * (a.priceUsd ?? 0), 0);
const account = (assets: Asset[], more: Partial<Position> = {}): Position => ({ id: 'account', label: 'account', suppliedUsd: sum(assets, 'supplied'), debtUsd: sum(assets, 'borrowed'), healthFactor: null, risk: 'lower', notes: [], assets, ...more });
const lenders = readLenders().filter(l => l.protocol !== 'hyperliquid'), ids = lenders.flatMap(l => l.ids.map(id => [id, l] as const));
const wallet = (protocols: ProtocolResult[]) => ({ address: `0x${'5'.repeat(40)}`, chain: 'Ethereum', blockNumber: '1', updatedAt: '', protocols: overviewProtocols(protocols) }) as Portfolio;
const at = (id: string, positions: Position[]): ProtocolResult => ({ id, name: id, chain: 'Ethereum', status: 'ok', coverage: '', positions });

describe.each(ids)('%s', (id, lender) => {
  const net = (positions: Position[]) => portfolioTotals(wallet([at(id, positions)]), null);
  it('bad debt takes the loan and its collateral out, and nothing else (test 9)', () => {
    const lost = account([coin('WETH', { supplied: 80, collateral: true, collateralSupplied: 80, liquidationThreshold: 0.9 }), coin('USDC', { borrowed: 100 }), coin('USDT', { supplied: 50 })], { healthFactor: 0.72 });
    expect(net([lost]).netPortfolioValue).toBeCloseTo(50, 9);
  });
  it('a deposit counts with the part that can be paid back, and brings no interest on paper (test 8)', () => {
    const failed = (part: number | null) => account([coin('USDC', { supplied: part === null ? 1_000 : 1_000 * part, uncovered: part === null ? 0 : 1_000 * (1 - part), supplyRate: rate(0) })], { depositOnly: true, covered: { part, claim: 1_000, symbol: 'USDC', paperApr: 8 }, ...(part === null ? { suppliedUsd: null } : {}) });
    const twenty = net([failed(0.02)]); expect(twenty.netPortfolioValue).toBeCloseTo(20, 9); expect(twenty.totalInterest?.nplUsd).toBeCloseTo(0, 12);
    const unknown = net([failed(null), { ...account([coin('USDT', { supplied: 5 })]), id: 'sound' }]); expect(unknown.netPortfolioValue).toBeCloseTo(5, 9);
  });
  it('what can’t be valued is unknown and the total says so, never zero (test 17)', () => {
    const found = net([account([coin('WETH', { supplied: 10, priceUsd: null })]), { ...account([coin('USDC', { supplied: 7 })]), id: 'known' }]);
    expect(found.netPortfolioValue).toBeCloseTo(7, 9); expect(found.missingValuations).toBe(1); expect(found.partialCoverage).toBe(true);
  });
  it('monthly result and yearly rate follow one formula, for today and for the last 30 days (rules 95 and 96)', () => {
    // $1,000 at 6% against $500 at 4% is $40 a year on $500. The last 30 days paid 5% on both sides: $25 a year.
    const p = account([coin('USDC', { supplied: 1_000, collateral: true, liquidationThreshold: 0.8 }), coin('USDT', { borrowed: 500 })], { healthFactor: 1.6 }), month = positionMonthlyInterest(p).nplUsd;
    expect(month).toBeCloseTo(40 / 12, 9); expect(positionApr(p, month)).toBeCloseTo(0.08, 9); expect(positionMonthApr(p)).toBeCloseTo(0.05, 9);
  });
  it('shows no yearly rate on almost no own money (test 15)', () => {
    const thin = (owed: number) => account([coin('USDC', { supplied: 1_000, collateral: true, liquidationThreshold: 0.999 }), coin('USDT', { borrowed: owed })], { healthFactor: 1.004 });
    for (const owed of [995, 1_010]) { expect(positionMonthlyInterest(thin(owed)).nplUsd).not.toBeNull(); expect(positionApr(thin(owed), 1)).toBeNull(); expect(positionMonthApr(thin(owed))).toBeNull(); }
    expect(positionApr(thin(985), 1)).toBeCloseTo(0.8, 9);
  });
  it('has one price for a coin, also beside another lender (test 16)', async () => {
    const other = id === 'morpho' ? 'fluid' : 'morpho', loan = (price: number, supplied: number) => account([coin('sUSDai', { address: `0x${'7'.repeat(40)}`, supplied, priceUsd: price })]);
    const [mine, theirs] = await applyProtocolUsdPrices([at(id, [loan(1.08, 100)]), at(other, [loan(1.076, 900)])], 'ethereum', undefined, async () => new Map());
    expect(mine!.positions[0]!.assets[0]!.priceUsd).toBe(theirs!.positions[0]!.assets[0]!.priceUsd); expect(mine!.positions[0]!.assets[0]!.priceUsd).toBe(1.076);
  });
  it.runIf(lender.lending.forcedSale.by.includes('price') && lender.lending.family !== 'sale-in-steps')('closes when the collateral falls to the limit, and when the borrowed coin rises to it (test 7)', () => {
    // $1,000 with a limit of 80% carries $800. The loan is $500 of ETH: ETH can rise by 60%, or the collateral fall by 37.5%.
    const p = account([coin('USDC', { supplied: 1_000, collateral: true, liquidationThreshold: 0.8 }), coin('WETH', { borrowed: 0.25, priceUsd: 2_000 })], { healthFactor: 1.6 }), all = pieces(wallet([at(id, [p])]));
    expect(forcedSaleAt(all, c => c.moves === 'ETH', true)!.fall).toBeCloseTo(0.6, 6); expect(forcedSaleAt(all, c => c.moves === 'stable')!.fall).toBeCloseTo(0.375, 6);
  });
});

describe('the description of a lender', () => {
  const morpho = protocolDescriptions.find(d => d.protocol === 'morpho')!, fraxlend = protocolDescriptions.find(d => d.protocol === 'fraxlend')!, { lending } = morpho;
  const problems = (change: unknown, of: ProtocolDescription = morpho) => descriptionProblems({ ...of, lending: change }).join('; ');
  it('no lender with loans is added without it', () => {
    expect(problems(lending)).toBe(''); expect(problems(undefined)).toMatch(/must say how they are counted/); expect(descriptionProblems({ ...protocolDescriptions.find(d => d.protocol === 'sky')!, lending })).toEqual(['lending is for protocols with loans']);
  });
  it('null says that something was checked, a missing answer is refused', () => {
    expect(problems({ ...lending, ownRewards: null })).toBe(''); const { ownRewards: _, ...silent } = lending as unknown as Record<string, unknown>; expect(problems(silent)).toMatch(/ownRewards is missing/);
    expect(problems({ ...lending, family: 'bank' })).toMatch(/unknown family bank/); expect(problems({ ...lending, account: 'All' })).toMatch(/what is closed as one/); expect(problems({ ...lending, forcedSale: { by: ['mood'], closes: 'Half of it.', penalty: 'Five percent.' } })).toMatch(/what starts it/);
    expect(problems({ ...lending, health: { own: 'health factor', how: 'It is used.' } })).toMatch(/own answer/); expect(problems({ ...lending, rate: { given: 'per second, simple', yearDays: 30, counter: null } })).toMatch(/days of its year/);
    expect(problems({ ...lending, recourse: null })).toMatch(/true or false/); expect(problems({ ...lending, evidence: [] })).toMatch(/links/); expect(problems({ ...lending, guess: 1 })).toMatch(/unknown field guess/);
  });
  it('a lender that only History reads says why, and shows no risk', () => {
    expect(problems(fraxlend.lending, fraxlend)).toBe(''); expect(problems(fraxlend.lending)).toMatch(/not for a lender that a wallet check reads/); expect(problems({ ...fraxlend.lending, account: 'One loan.' }, fraxlend)).toMatch(/does not go with onlyHistory/);
  });
  it('every lender of a wallet check has one, and its family is known', () => {
    expect(ids.map(([id]) => id)).toEqual(expect.arrayContaining(['aave-v3', 'aave-v4', 'spark', 'compound', 'fluid', 'euler', 'morpho', 'lista', 'lido-lend', 'curve-llamalend']));
    for (const { lending } of lenders) expect(LENDER_FAMILIES).toContain(lending.family);
  });
});
