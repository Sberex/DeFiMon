import { describe, expect, it } from 'vitest';
import { exitSummary, readExit, type ExitCoin } from '../src/exits.js';
import { periodStatement } from '../src/history-period.js';
import { lossSummary } from '../src/losses.js';
import { statementTotals, type Lines, type StatementMonth } from '../src/manifest.js';
import { change, dangers, largePools, missing, notInRates, past, places, whatIfs, worth } from '../src/simple-view.js';
import type { Portfolio } from '../src/types.js';
import type { WalletMonthsReport } from '../src/wallet-months.js';
// Manifest step 9: four questions in plain words. No figure of its own.
const month = (m: string, opening: number, lines: Lines, extra: Partial<StatementMonth> = {}): StatementMonth => {
  const totals = statementTotals(lines); return { month: m, opening, closing: opening + totals.external + totals.unseen + totals.totalPnl + totals.notClassified + (extra.valuationAdjustment ?? 0), lines, evidence: {}, totals, unclassifiedIn: Math.max(0, totals.notClassified), unclassifiedOut: Math.min(0, totals.notClassified), flowDays: 0, ...extra };
};
const report = (statement: StatementMonth[]) => { const [y, m] = statement[0]!.month.split('-').map(Number); return { statement, columns: Array.from({ length: statement.length + 1 }, (_, i) => new Date(Date.UTC(y!, m! - 1 + i, 1)).toISOString()) } as unknown as WalletMonthsReport; };
const sum = (p: { why: { usd: number }[] }) => p.why.reduce((s, l) => s + l.usd, 0);

describe('what you have and what it earned', () => {
  const first = month('2026-09', 100_000, { 'deposit-interest': 900, rewards: 300, 'loan-interest': -200, price: -5_000, 'money-in': 10_000, 'money-out': -4_000 });
  const second = month('2026-10', first.closing, { 'deposit-interest': 950, 'swap-cost': -50, sold: 400, unseen: -700, 'not-classified': 40 }, { unclassifiedIn: 340, unclassifiedOut: -300, valuationAdjustment: -25 });
  it('explains the whole change, with the figures of the statement', () => {
    const r = report([first, second]), p = past(r)!, exact = periodStatement(r.statement!, r.columns);
    expect(sum(p)).toBeCloseTo(p.closing - p.opening, 2); expect([p.earned, p.costs, p.keep]).toEqual([exact.totals.operatingIncome, -exact.totals.operatingExpenses, exact.totals.netOperating]); expect(p.keep).toBe(1_950);
    expect(p.why.map(l => l.name)).toEqual(['Earned, after costs', 'Prices and sales', 'You moved in', 'Moved where DeFiMon can’t look', 'Not explained yet']);
    expect(p.why[2]).toMatchObject({ usd: 6_000, note: '+$10,000 in, −$4,000 out' }); expect(p.why[4]).toMatchObject({ usd: 15, note: '+$340 and −$325' });
    expect(change(p)).toBe('Up $2,615 from 1 Sept 2026 to 1 Nov'); expect(p.aYear).toBeCloseTo(1_950 * 365 / 61, 6);
  });
  it('gaps that cancel each other stay visible, and a line with nothing in it is left out', () => {
    const p = past(report([month('2026-09', 1_000, { 'deposit-interest': 10 }, { unclassifiedIn: 500, unclassifiedOut: -500 })]))!;
    expect(p.why.map(l => [l.name, l.usd, l.note])).toEqual([['Earned, after costs', 10, undefined], ['Prices and sales', 0, undefined], ['Not explained yet', 0, '+$500 and −$500']]);
  });
  it('looks back a year at most, and says nothing about a year after a few days', () => {
    const months = Array.from({ length: 15 }, (_, i) => month(`${2025 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, '0')}`, 100, {})); expect(past(report(months))!.from).toBe('2025-04-01T00:00:00.000Z');
    const few = { ...report([first]), columns: ['2026-12-01T00:00:00.000Z', '2026-12-10T00:00:00.000Z'] }; expect(past(few)!.aYear).toBeNull(); expect(past({ ...few, statement: undefined })).toBeNull();
  });
  it('says where the result of pools is, once they are worth speaking about', () => {
    const pools = (...values: (number | null)[]) => ({ liquidity: [{ positions: values.map(netValueUsd => ({ netValueUsd })) }] }) as unknown as Pick<Portfolio, 'liquidity'>;
    expect(largePools(pools(600, 500), 50_000)).toBe(true); expect(largePools(pools(600), 50_000)).toBe(false); expect(largePools(pools(1_500), 1_000_000)).toBe(false); expect(largePools(pools(null), 50_000)).toBe(true); expect(largePools({}, 50_000)).toBe(false);
    expect(notInRates([], true)).toBe('What your pools made or lost with fees and prices is not in here. It is on Wallet overview.'); expect(notInRates(['Hyperliquid'], false)).toBe('What Hyperliquid pays or costs is not in here.'); expect(notInRates(['Hyperliquid', 'Lighter'], false)).toBe('What Hyperliquid and Lighter pay or cost is not in here.');
  });
  it('compares the income with what breaks on average', () => {
    expect(worth(-5, 100)).toBe('Right now it costs more than it earns.'); expect(worth(0, 100)).toBe('Right now it earns nothing.'); expect(worth(1_000, 4_000)).toContain('more than you keep'); expect(worth(5_000, 4_000)).toContain('only just pays'); expect(worth(50_000, 4_000)).toBe('Hacks and failing coins would cost about $4,000 a year on average.'); expect(worth(50_000, 0)).toBe('');
  });
});

const USD3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', WBTC = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', USDE = '0x4c9edd5852cd905f086c759e8383e09bff1e68b3';
const asset = (symbol: string, address: string, supplied: number, borrowed: number, limit: number | null = null, apr = 0.05) => ({ symbol, address, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, liquidationThreshold: limit, liquidationPriceUsd: null, ...(borrowed ? { borrowRate: { apr, note: '' } } : { supplyRate: { apr, note: '' } }) });
const loan = (id: string, coin: [string, string], supplied: number, debt: number, healthFactor: number, risk = 'lower') => ({ id, label: `Main · ${id}`, suppliedUsd: supplied, debtUsd: debt, healthFactor, risk, notes: [], assets: [asset(coin[0], coin[1], supplied, 0, 0.9), asset('USDC', USDC, 0, debt)] });
const wallet = (positions: object[], extra: object = {}) => ({ address: '0x5ca1ab1e0000000000000000000000000000beef', chain: 'Ethereum', updatedAt: '2026-12-22T10:00:00.000Z', wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', chain: 'Ethereum', status: 'ok', coverage: '', positions }], ...extra }) as unknown as Portfolio;
const coin: ExitCoin = { network: 'ethereum', token: USD3, symbol: 'USD3', amount: 100_000, inVault: false, usd: 100_000, holders: [] };
const closed = exitSummary([readExit(coin, { network: 'ethereum', token: USD3, checkedAt: '', redemption: { state: 'closed', amount: 0 }, sale: { state: 'quoted', usd: 30_000 } })]);
const mixed = wallet([loan('btc', ['WBTC', WBTC], 100_000, 40_000, 2), loan('usd3', ['USD3', USD3], 100_000, 60_000, 1.5), loan('usde', ['USDe', USDE], 50_000, 44_000, 1.02, 'watch')]);

describe('what could go wrong', () => {
  const s = lossSummary(mixed, 106_000);
  it('names three dangers at most, the largest first, each with a cost and a way to make it smaller', () => {
    const found = dangers(s, closed); expect(found).toHaveLength(3); expect(found.map(d => d.usd)).toEqual([...found.map(d => d.usd)].sort((a, b) => b - a));
    for (const d of found) { expect(d.help.length).toBeGreaterThan(10); expect(d.lead).toMatch(/of what you have\.$/); expect(`${d.title}${d.lead}${d.text}${d.help}`).not.toMatch(/health factor|liquidat|collateral|leverage|depeg/i); }
    expect(found.map(d => d.id)).toEqual(['issuer', 'stuck', 'prices']); expect(found[0]).toMatchObject({ title: 'Too much with one company', usd: 40_000 }); expect(found[0]!.text).toContain('a forced sale starts after a fall of 33%'); expect(found[1]!.usd).toBe(40_000); expect(found[1]!.text).toContain('USD3 can’t all be turned into dollars');
  });
  it('the cost of a bad month is the one on Risk assessment', () => { expect(dangers(s, null).find(d => d.id === 'prices')!.usd).toBe(s.badMonth.loss); });
  it('says nothing about coins that were not tested, and speaks about a loan once', () => {
    expect(dangers(s, null).map(d => d.id)).toEqual(['issuer', 'prices', 'loans']); expect(dangers(s, null)[2]).toMatchObject({ title: 'One loan has little room', usd: 6_000 });
    const one = dangers(lossSummary(wallet([loan('usde', ['USDe', USDE], 50_000, 44_000, 1.02)]), 6_000), null); expect(one.map(d => d.id)).toEqual(['issuer']); expect(one[0]!.text).toContain('after a fall of 2.0%');
  });
  it('small things are not dangers', () => { expect(dangers(lossSummary(wallet([loan('usde', ['USDe', USDE], 50_000, 44_000, 1.02)]), 1_000_000), null)).toEqual([]); });
});
describe('what if, and where the money is', () => {
  it('a wallet with crypto gets price falls, a wallet of dollar coins gets named events', () => {
    const crypto = whatIfs(lossSummary(mixed, 106_000)); expect(crypto.question).toBe('What if crypto falls by…'); expect(crypto.cases.map(c => c.name)).toEqual(['10%', '20%', '30%', '50%']); expect(crypto.cases[0]).toEqual({ name: '10%', loss: 10_000, note: 'No forced sale. It would start after a fall of 50%.' });
    const dollars = whatIfs(lossSummary(wallet([loan('usd3', ['USD3', USD3], 100_000, 60_000, 1.5)]), 40_000)); expect(dollars.question).toBe('What if…'); expect(dollars.cases.at(-1)).toMatchObject({ name: '3Jane breaks', loss: 40_000 });
  });
  it('names a position by its coins; the exact name and the risk label come with the expert words', () => {
    const rows = places(mixed, lossSummary(mixed, 106_000)); expect(rows.map(r => [r.name, r.own, r.room])).toEqual([['WBTC, borrowed against', 60_000, 'Forced sale after a 50% fall'], ['USD3, borrowed against', 40_000, 'Forced sale after a 33% fall'], ['USDe, borrowed against', 6_000, 'Forced sale after a 2.0% fall']]);
    expect(rows[2]!.term).toBe('Watch closely, health factor 1.0200. Main · usde');
  });
  it('small positions share one line', () => { const rows = places(mixed, lossSummary(mixed, 4_100_000)); expect(rows.at(-1)).toMatchObject({ name: '2 smaller ones', own: 46_000, where: 'Under $41,000 each' }); expect(rows.at(-1)!.inside!.reduce((n, g) => n + g.own, 0)).toBe(46_000); });
  it('the line of the small ones opens by protocol and network, pools too', () => {
    const coin = (n: number) => ({ address: `0x${String(n).repeat(40)}`, symbol: `C${n}`, decimals: 18, balance: 1, fees: 0, priceUsd: 1, valueUsd: 1, feesUsd: 0 }), pool = (id: string, netValueUsd: number) => ({ id, pool: `0x${id.repeat(40)}`, tokenId: id, liquidity: '1', tokens: [coin(1), coin(2)], liquidityUsd: netValueUsd, feesUsd: 0, netValueUsd, feeTier: 1, inRange: true, url: '', notes: [] });
    const pools = { ...mixed, liquidity: [{ network: 'base' as const, chain: 'Base' as const, exchange: 'aero', name: 'Aero Slipstream', status: 'ok' as const, blockNumber: '1', coverage: '', receiptTokens: [], positions: [pool('3', 100_000), pool('4', 20_000)] }] };
    const last = places(pools, lossSummary(pools, 40_000_000)).at(-1)!; expect(last.inside![0]).toMatchObject({ name: 'Aero Slipstream', where: 'Base', own: 120_000, count: '2 positions' }); expect(last.inside!.reduce((n, g) => n + g.own, 0)).toBeCloseTo(last.own);
  });
  it('says what could not be read', () => {
    expect(missing(mixed)).toBeNull(); const failed = wallet([{ ...loan('x', ['WBTC', WBTC], 1, 1, 1), debtUsd: null }], {}); failed.protocols.push({ id: 'morpho', name: 'Morpho', chain: 'Avalanche', status: 'error', coverage: '', positions: [] } as never);
    expect(missing(failed)).toBe('This may not be everything: Morpho on Avalanche could not be read, and one position has no known value.');
  });
});
