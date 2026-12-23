import { describe, expect, it } from 'vitest';
import { RULES_VERSION, STATEMENT_LINES, statementTotals, type Lines } from '../src/manifest.js';
import type { BridgePair } from '../server/tx-history/bridges.js';
import { fixedYield, pendleTerm, type PendleTerm } from '../server/tx-history/fixed-yield.js';
import { attributeTrades, sameKind } from '../server/tx-history/pnl.js';
import type { PriceBook } from '../server/tx-history/prices.js';
import { rebuildNetwork, type LedgerRow } from '../server/tx-history/rebuild.js';
import { buildReport } from '../server/tx-history/report.js';
import { buildStatement } from '../server/tx-history/statement.js';
import { holdingKey, type InterpretedTx, type Location } from '../server/tx-history/types.js';
// Manifest step 3: every amount on one line of the statement, positions that add up to it, fixed yield and bought yield.
const DAY = 86_400, SEP = Date.UTC(2026, 8, 1) / 1000, OCT = Date.UTC(2026, 9, 1) / 1000, USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', WBTC = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', CBBTC = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf';
const PT = '0x2757eea99c54dcb9e319ae00f08fe841e4574450', YT = '0x0f0815baeaa76a147b957fe061d76b49e93c065c', LOAN = 'morpho:0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb:0x1';
const key = (l: string, t: string) => holdingKey('ethereum', l, t);
const event = (day: number, category: InterpretedTx['category'], deltas: [string, string, number][], extra: Partial<InterpretedTx> = {}): InterpretedTx => ({ network: 'ethereum', hash: `0x${day}`, block: day, index: 0, timestamp: SEP + day * DAY, category, gasNative: 0, deltas: new Map(deltas.map(([l, t, v]) => [key(l, t), v])), rates: [], opened: [], notes: [], ...extra });
const locations = new Map<string, Location>([[LOAN, { id: LOAN, label: 'Morpho WBTC/USDC', protocol: 'Morpho', kind: 'lending' }]]);
const build = (events: InterpretedTx[], holdings: [string, string, number][], price: PriceBook['price'], extra: Partial<Parameters<typeof rebuildNetwork>[0]> = {}, pairs: BridgePair[] = []) => {
  const prices: PriceBook = { gaps: [], rateSources: {}, price, rate: () => null }, r = rebuildNetwork({ network: 'ethereum', events, holdings: new Map(holdings.map(([l, t, v]) => [key(l, t), v])), anchorTime: OCT, boundaries: [SEP], prices, anchorRates: new Map(), rateLinks: new Map(), locations, ...extra });
  const s = buildStatement({ months: [{ month: '2026-09', opening: r.snapshots[0]!.valueUsd, closing: r.snapshots.at(-1)!.valueUsd, end: OCT }], results: [r], pairs, prices, locations, symbol: (_n, t) => t === USDC ? 'USDC' : 'BTC' });
  return { r, month: s.months[0]!, positions: s.positions };
};
/** Every line of the statement must equal the same line summed over positions, apart from what is only known for the whole wallet. */
const sumOf = (rows: { lines: Lines }[], line: keyof typeof STATEMENT_LINES) => rows.reduce((s, p) => s + (p.lines[line] ?? 0), 0);

describe('the statement', () => {
  it('puts a borrowed loop on its lines, and the positions add up to it', () => {
    // 1 BTC pledged and 40,000 borrowed on day 2, sent to a person on day 4; BTC goes from 100,000 to 110,000 over the month; the loan costs 12% a year.
    const btc = (t: number) => 100_000 + 10_000 * (t - SEP) / (30 * DAY), { month, positions } = build([
      event(2, 'Position', [['wallet', WBTC, -1], [LOAN, WBTC, 1], [LOAN, USDC, -40_000], ['wallet', USDC, 40_000], ['wallet', 'native', -0.001]], { gasNative: 0.001 }), event(4, 'Transfer out', [['wallet', USDC, -1_000]]),
    ], [[LOAN, WBTC, 1], [LOAN, USDC, -40_000 * (1 + 0.12 * 28 / 365)], ['wallet', USDC, 39_000]], (_n, a, t) => a === WBTC ? btc(t) : a === 'native' ? 3_000 : 1, { anchorRates: new Map([[key(LOAN, USDC), { supply: null, borrow: 0.12 }]]) });
    expect(month.lines['loan-interest']).toBeCloseTo(-40_000 * 0.12 * 28 / 365, 0); expect(month.lines.gas).toBeCloseTo(-3, 2); expect(month.lines['money-out']).toBeCloseTo(-1_000, 2); expect(month.lines.price).toBeCloseTo(10_000, 0);
    expect(month.totals.netIncome).toBeCloseTo(month.totals.netOperating + month.totals.realized, 2); expect(month.totals.totalPnl).toBeCloseTo(month.totals.netIncome + month.totals.unrealized, 2);
    expect(month.opening + month.totals.external + month.totals.totalPnl + month.totals.notClassified).toBeCloseTo(month.closing, 1);
    for (const line of ['loan-interest', 'gas', 'price', 'money-out'] as const) expect(sumOf(positions, line)).toBeCloseTo(month.lines[line]!, 1);
    const loan = positions.find(p => p.location === LOAN)!;
    // The gas of opening the loan belongs to the loan. What went in, what it did, and what it is worth agree.
    expect(loan).toMatchObject({ protocol: 'Morpho', blocks: ['debt', 'deposit'], coins: { owned: ['BTC'], owed: ['USDC'] } }); expect(positions.find(p => p.location === 'wallet')!.coins).toBeUndefined();
    // $1,000 left on day 4 and was gone for the other 26 days.
    expect(month.flowDays).toBeCloseTo(-26_000, 0); expect(loan.lines.gas).toBeCloseTo(-3, 2); expect(loan.difference).toBeCloseTo(0, 1);
  });
  it('keeps what it cannot explain apart, in and out, even when the two cancel', () => {
    const { month } = build([event(5, 'Swap', [['wallet', USDC, 700]]), event(9, 'Swap', [['wallet', USDC, -700]])], [['wallet', USDC, 1_000]], () => 1);
    expect(month.totals.notClassified).toBeCloseTo(0, 6); expect(month.unclassifiedIn).toBeCloseTo(700, 6); expect(month.unclassifiedOut).toBeCloseTo(-700, 6); expect(month.evidence['not-classified']).toBeUndefined();
  });
  it('counts a sold coin’s gain as realized, and one form of BTC for another as no sale', () => {
    const btc = (_n: unknown, a: string, t: number) => a === USDC ? 1 : t >= SEP + 10 * DAY ? 110_000 : 100_000;
    const sold = build([event(12, 'Swap', [['wallet', WBTC, -1], ['wallet', USDC, 110_000]])], [['wallet', USDC, 110_000]], btc).month;
    expect(sold.lines.sold).toBeCloseTo(10_000, 0); expect(sold.lines.price ?? 0).toBeCloseTo(0, 0); expect(sold.totals.netIncome).toBeCloseTo(10_000, 0);
    const wrapped = build([event(12, 'Swap', [['wallet', WBTC, -1], ['wallet', CBBTC, 1]])], [['wallet', CBBTC, 1]], btc).month;
    expect(wrapped.lines.sold ?? 0).toBeCloseTo(0, 0); expect(wrapped.lines.price).toBeCloseTo(10_000, 0); expect(wrapped.totals.netIncome).toBeCloseTo(0, 0);
    // Later sale of the second form realizes the gain made on the first.
    const later = build([event(12, 'Swap', [['wallet', WBTC, -1], ['wallet', CBBTC, 1]]), event(20, 'Swap', [['wallet', CBBTC, -1], ['wallet', USDC, 110_000]])], [['wallet', USDC, 110_000]], btc).month;
    expect(later.lines.sold).toBeCloseTo(10_000, 0);
  });
  it('shows a swap inside a loan move as a swap: its cost and the gain on what was sold', () => {
    const { month } = build([event(12, 'Position', [[LOAN, WBTC, -1], [LOAN, USDC, 109_890]])], [[LOAN, USDC, 109_890]], (_n, a, t) => a === USDC ? 1 : t >= SEP + 10 * DAY ? 110_000 : 100_000);
    expect(month.lines['swap-cost']).toBeCloseTo(-110, 0); expect(month.lines.sold).toBeCloseTo(10_000, 0);
  });
  it('a bridge transfer is not money in or out, only its cost is', () => {
    const { r, month } = build([event(5, 'Bridge', [['wallet', USDC, -80_000]]), event(6, 'Bridge', [['wallet', USDC, 79_998]])], [['wallet', USDC, 79_998]], () => 1);
    expect(month.lines.unseen).toBeCloseTo(-2, 2);
    const [out, back] = [r.ledger.find(x => x.valueUsd < 0)!, r.ledger.find(x => x.valueUsd > 0)!] as [LedgerRow, LedgerRow], paired = buildStatement({ months: [{ month: '2026-09', opening: 80_000, closing: 79_998, end: OCT }], results: [r], pairs: [{ out, in: back, how: 'guid' } as unknown as BridgePair], prices: { gaps: [], rateSources: {}, price: () => 1, rate: () => null }, locations, symbol: () => 'USDC' }).months[0]!;
    expect(paired.lines).toEqual({ 'bridge-cost': -2 }); expect(paired.evidence['bridge-cost']).toBe('measured');
  });
  it('knows the group of every line', () => { expect(statementTotals({ rewards: 10, 'loan-interest': -4, sold: 3, 'exchange-result': 7, price: -20, 'money-in': 100, 'not-classified': 1 })).toEqual({ operatingIncome: 10, operatingExpenses: -4, netOperating: 6, realized: 3, netIncome: 9, exchange: 7, unrealized: -20, totalPnl: -4, external: 100, unseen: 0, notClassified: 1 }); });
});

describe('Pendle tokens', () => {
  const pt: PendleTerm = { kind: 'PT', expiry: SEP + 100 * DAY, unit: { network: 'ethereum', token: USDC }, pair: 'x' }, yt: PendleTerm = { ...pt, kind: 'YT' };
  it('are known by contract, with the date they end', () => {
    expect(pendleTerm('ethereum', PT)).toMatchObject({ kind: 'PT', expiry: Date.UTC(2027, 4, 31) / 1000 }); expect(pendleTerm('ethereum', YT)).toMatchObject({ kind: 'YT', pair: pendleTerm('ethereum', PT)!.pair }); expect(pendleTerm('ethereum', USDC)).toBeNull();
  });
  it('a PT earns the yield locked in when it was bought, whatever its price does', () => {
    const f = fixedYield({ term: pt, opening: 0, from: SEP, moves: [{ t: SEP, amount: 1_000 }], price: t => t === SEP ? 0.97 : 0.90, unitPrice: () => 1 });
    expect(1_000 * f(SEP, SEP + 10 * DAY)).toBeCloseTo(3, 6); expect(1_000 * f(SEP + 90 * DAY, SEP + 200 * DAY)).toBeCloseTo(3, 6); expect(f(SEP + 100 * DAY, SEP + 101 * DAY)).toBe(0);
  });
  it('a YT uses up what it cost, evenly to its end', () => {
    const f = fixedYield({ term: yt, opening: 0, from: SEP, moves: [{ t: SEP, amount: 10_000 }], price: () => 0.1, unitPrice: () => 1 });
    expect(10_000 * f(SEP, SEP + DAY)).toBeCloseTo(-10, 6); expect(10_000 * f(SEP, SEP + 100 * DAY)).toBeCloseTo(-1_000, 6);
  });
  it('two purchases keep their own rates, and selling gives up the same part of each', () => {
    const f = fixedYield({ term: pt, opening: 0, from: SEP, moves: [{ t: SEP, amount: 100 }, { t: SEP + 50 * DAY, amount: 100 }, { t: SEP + 60 * DAY, amount: -100 }], price: t => t === SEP ? 0.9 : 0.98, unitPrice: () => 1 });
    expect(200 * f(SEP + 50 * DAY, SEP + 51 * DAY)).toBeCloseTo(0.1 + 0.04, 6); expect(100 * f(SEP + 60 * DAY, SEP + 61 * DAY)).toBeCloseTo(0.07, 6);
  });
  it('without a price, or at a rate no fixed yield can have, nothing is booked', () => {
    expect(fixedYield({ term: pt, opening: 100, from: SEP, moves: [], price: () => null, unitPrice: () => 1 })(SEP, SEP + DAY)).toBe(0);
    expect(fixedYield({ term: pt, opening: 100, from: SEP, moves: [], price: () => 0.3, unitPrice: () => 1 })(SEP, SEP + DAY)).toBe(0);
  });
  it('move from the price line to fixed yield and cost of bought yield, and the total stays the same', () => {
    const price: PriceBook['price'] = (_n, a, t) => a === PT ? 0.97 + 0.012 * (t - SEP) / (30 * DAY) : a === YT ? 0.03 - 0.02 * (t - SEP) / (30 * DAY) : 1;
    const { month, positions } = build([], [['wallet', PT, 10_000], ['wallet', YT, 10_000]], price, { fixedYields: new Map([[PT, { line: 'fixed-yield' as const, usd: (a: number, b: number) => 0.0003 * (b - a) / DAY }], [YT, { line: 'bought-yield' as const, usd: (a: number, b: number) => -0.0003 * (b - a) / DAY }]]) });
    expect(month.lines['fixed-yield']).toBeCloseTo(90, 2); expect(month.lines['bought-yield']).toBeCloseTo(-90, 2); expect(month.lines.price).toBeCloseTo(120 - 90 - 200 + 90, 1); expect(month.totals.notClassified).toBeCloseTo(0, 1); expect(positions[0]!.difference).toBeCloseTo(0, 1);
  });
  it('splitting into PT and YT, or joining them, is not a sale', () => {
    expect(sameKind('ethereum', [{ token: USDC, delta: -100 }, { token: PT, delta: 100 }, { token: YT, delta: 100 }])).toBe(PT);
    expect(sameKind('ethereum', [{ token: USDC, delta: 100 }, { token: PT, delta: -100 }, { token: YT, delta: -100 }])).toBe(USDC);
    expect(sameKind('ethereum', [{ token: USDC, delta: -100 }, { token: PT, delta: 103 }])).toBeNull();
    expect(attributeTrades([], []).byMonth.size).toBe(0);
  });
});

describe('the report', () => {
  it('carries the rules version, the statement, and the line and block of every transaction', () => {
    const prices: PriceBook = { gaps: [], rateSources: {}, price: () => 1, rate: () => null }, events = [
      event(2, 'Position', [['wallet', USDC, -5_000], [LOAN, USDC, 5_000], ['wallet', 'native', -2]], { gasNative: 2 }), event(3, 'Reward', [['wallet', USDC, 40]]), event(4, 'Swap', [['wallet', USDC, -100], ['wallet', WBTC, 99]]), event(5, 'Transfer out', [['wallet', USDC, -300]]), event(6, 'Swap', [['wallet', USDC, 7]])];
    const symbol = (_n: unknown, t: string) => t === USDC ? 'USDC' : 'BTC', results = [rebuildNetwork({ network: 'ethereum', events, holdings: new Map([[key('wallet', USDC), 1_000], [key('wallet', WBTC), 99], [key(LOAN, USDC), 5_000]]), anchorTime: OCT, boundaries: [SEP], prices, anchorRates: new Map(), rateLinks: new Map(), locations })];
    const { report, ledger } = buildReport({ address: '0x1', anchorFile: null, from: SEP, anchorTime: OCT, boundaries: [SEP], results, prices, pairs: [], internal: new Set(), unmatched: [], symbol, locations, notRebuilt: [], spamRemoved: 0, notes: [] } as unknown as Parameters<typeof buildReport>[0]);
    expect(report.rules).toBe(RULES_VERSION); expect(report.statement).toHaveLength(1); expect(report.statement![0]!.lines).toMatchObject({ gas: -2, rewards: 40, 'swap-cost': -1, 'money-out': -300, 'not-classified': 7 });
    expect(ledger.map(r => [r.category, r.line]).sort()).toEqual([['Position', 'moved'], ['Reward', 'rewards'], ['Swap', 'not-classified'], ['Swap', 'swap-cost'], ['Transfer out', 'money-out']]);
    expect(ledger.find(r => r.category === 'Position')!.tokens!.map(t => t.block)).toEqual(['cash', 'deposit', 'cash']);
    // The gas of the deposit belongs to the loan market, not to the wallet's coins.
    expect(report.positionStatements!.find(p => p.location === LOAN)).toMatchObject({ protocol: 'Morpho', paidIn: 5_000, lines: { gas: -2 }, difference: 0 });
  });
});
