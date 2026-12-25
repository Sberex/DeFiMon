import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { Info } from '../server/hyperliquid/client.js';
import { readExchangePast } from '../server/hyperliquid/past.js';
import { matchBridges } from '../server/tx-history/bridges.js';
import { arcusFixture, lighterFixture, unreadFixture } from '../e2e/fixtures/exchanges.js';
import type { ExchangeResult } from '../src/exchanges.js';
import { closeAtOverview } from '../server/tx-history/closing.js';
import { rebuildExchange, unsavedTimes } from '../server/tx-history/exchange.js';
import type { PriceBook } from '../server/tx-history/prices.js';
import type { LedgerRow, RebuildResult } from '../server/tx-history/rebuild.js';
import { buildReport } from '../server/tx-history/report.js';
import { EXCHANGE, EXCHANGE_ACCOUNT } from '../server/tx-history/types.js';
import type { HyperliquidResult } from '../src/hyperliquid.js';
import { compareFinishedMonths, reportProblems, roughValue } from '../src/manifest-checks.js';
import { change, past, roughStart } from '../src/simple-view.js';
import type { Portfolio } from '../src/types.js';
import type { SavedExchangeValue } from '../src/wallet-months.js';
import { MonthsReport } from '../src/WalletMonths.js';
// Hyperliquid's own exchange as one more place in History: values at month starts, transfers, and one figure for the result.
const WALLET = `0x${'a'.repeat(40)}`, SUB = `0x${'b'.repeat(40)}`, FRIEND = `0x${'c'.repeat(40)}`, CIRCLE_IN = '0x6b9e773128f453f5c2c60935ee2de2cbc5390a24', USDC_OUT = '0x2000000000000000000000000000000000000000';
const DAY = 86_400_000, NOV = Date.UTC(2026, 10, 1), DEC = Date.UTC(2026, 11, 1), END = Date.UTC(2026, 11, 10), sec = (ms: number) => ms / 1000;
type Points = [number, number, number][];
const series = (points: Points) => ({ accountValueHistory: points.map(([t, v]) => [t, String(v)]), pnlHistory: points.map(([t, , p]) => [t, String(p)]) });
const send = (time: number, user: string, destination: string, usdc: number, extra: object = {}) => ({ time, hash: `0x${time.toString(16)}`, delta: { type: 'send', user, destination, token: 'USDC', amount: String(usdc), usdcValue: String(usdc), fee: '0.0', feeToken: '', ...extra } });
interface World { portfolio: Record<string, { month?: Points; allTime: Points }>; ledger?: Record<string, object[]>; subs?: string[]; role?: string; funding?: object[]; fills?: object[]; candles?: object[] }
/** Answers like Hyperliquid's public service, and keeps what it was asked. */
function hyperliquid(world: World) {
  const asked: string[] = [];
  const info = (async (r: { type: string; user?: string; startTime?: number; endTime?: number; req?: { startTime: number } }) => {
    asked.push(r.type);
    const empty: Points = [[END, 0, 0]], own = world.portfolio[r.user ?? ''], since = <T extends object>(rows: T[] = []) => rows.filter(x => (x as { time: number }).time >= r.startTime!);
    switch (r.type) {
      case 'portfolio': return [['month', series(own?.month ?? empty)], ['allTime', series(own?.allTime ?? empty)]];
      case 'subAccounts': return (world.subs ?? []).map(subAccountUser => ({ subAccountUser }));
      case 'userRole': return { role: world.role ?? 'user' };
      case 'userNonFundingLedgerUpdates': return since(world.ledger?.[r.user!]);
      case 'userFunding': return since(world.funding); case 'userFillsByTime': return since(world.fills); case 'candleSnapshot': return world.candles ?? [];
      default: throw new Error(`not expected: ${r.type}`);
    }
  }) as unknown as Info;
  return { info, asked };
}
const request = { wallet: WALLET, accounts: [WALLET, SUB], times: [sec(NOV), sec(DEC)], from: sec(NOV), end: sec(END) };

describe('what a wallet had on Hyperliquid', () => {
  it('adds the transfers since the saved point and spreads the profit, for all accounts together', async () => {
    const { info } = hyperliquid({
      subs: [SUB],
      // The wallet gains 100 between two points four days apart; 500 goes to its sub-account and 1,000 leaves it on the way.
      portfolio: { [WALLET]: { allTime: [[NOV - DAY, 10_000, 0], [NOV + 3 * DAY, 8_600, 100], [END, 8_600, 100]], month: [[DEC - DAY / 2, 8_600, 100], [DEC + DAY / 2, 8_600, 100], [END, 8_600, 100]] }, [SUB]: { allTime: [[NOV - DAY, 0, 0], [END, 500, 0]] } },
      ledger: { [WALLET]: [send(NOV - DAY / 2, WALLET, SUB, 500), send(NOV, WALLET, FRIEND, 1_000), { time: NOV + DAY, hash: '0x9', delta: { type: 'accountClassTransfer', usdc: '700', toPerp: true } }], [SUB]: [send(NOV - DAY / 2, WALLET, SUB, 500)] },
    });
    const got = (await readExchangePast(info, request))!;
    // 10,000 − 500, plus a quarter of the profit; the sub-account's 500; the payment of that very second belongs to November.
    expect(got.values[0]).toEqual({ time: sec(NOV), usdc: 9_500 + 25 + 500, low: 10_000, high: 10_100 });
    expect(got.values[1]).toMatchObject({ usdc: 9_100, low: 9_100, high: 9_100 });
    expect(got.moves).toEqual([{ time: sec(NOV), usdc: -1_000, coin: 'USDC', amount: -1_000, hash: expect.any(String), other: FRIEND, bridge: false, network: null, count: 1 }]);
  });
  it('uses open positions, their funding and hourly prices when the profit was large', async () => {
    // Long 1 BTC: +4,000 on the first day, nothing on the other three.
    const lo = NOV - DAY, hi = NOV + 3 * DAY, hour = 3_600_000;
    const { info } = hyperliquid({ portfolio: { [WALLET]: { allTime: [[lo, 50_000, 0], [hi, 54_010, 4_010], [END, 54_010, 4_010]] } },
      funding: [0, 1, 2, 3].map(d => ({ time: lo + d * DAY, delta: { coin: 'BTC', szi: '1', usdc: '0', nSamples: 24 } })), candles: Array.from({ length: 97 }, (_, i) => { const p = (h: number) => String(100_000 + Math.min(24, h) / 24 * 4_000); return { t: lo + i * hour, o: p(i), c: p(i + 1) }; }) });
    const [v] = (await readExchangePast(info, { ...request, accounts: [WALLET], times: [sec(NOV)] }))!.values;
    // Forward 54,000, backward 54,010: evenly spread it would have been 51,002.50.
    expect(v).toEqual({ time: sec(NOV), usdc: 54_002.5, low: 54_000, high: 54_010 });
  });
  it('adds small payments up by month, and tells Hyperliquid’s own routes from people', async () => {
    const { info } = hyperliquid({ portfolio: { [WALLET]: { allTime: [[NOV - DAY, 5_000, 0], [END, 5_000, 0]] } }, ledger: { [WALLET]: [
      send(NOV + 1_000, FRIEND, WALLET, 2), send(NOV + 2_000, FRIEND, WALLET, 3), send(NOV + DAY, WALLET, USDC_OUT, 40), send(NOV + 2 * DAY, CIRCLE_IN, WALLET, 9_000), send(NOV + 3 * DAY, WALLET, '0x2222222222222222222222222222222222222222', 80, { token: 'HYPE', amount: '2' }),
      { time: NOV + 4 * DAY, hash: '0x7', delta: { type: 'withdraw', usdc: '699', fee: '1', nonce: 1 } }] } });
    const { moves } = (await readExchangePast(info, { ...request, accounts: [WALLET] }))!;
    expect(moves.map(m => [m.usdc, m.coin, m.amount, m.bridge, m.network, m.count])).toEqual([[5, 'USDC', 5, false, null, 2], [-40, 'USDC', -40, true, null, 1], [9_000, 'USDC', 9_000, true, null, 1], [-80, 'HYPE', -2, true, 'hyperevm', 1], [-700, 'USDC', -700, true, 'arbitrum', 1]]);
  });
  it('finds a sub-account that is empty by now, and stops when one with money was not read', async () => {
    const world: World = { subs: [SUB], portfolio: { [WALLET]: { allTime: [[NOV - DAY, 100, 0], [END, 100, 0]] }, [SUB]: { allTime: [[NOV - DAY, 900, 0], [NOV + DAY, 0, 0], [END, 0, 0]] } }, ledger: { [SUB]: [send(NOV + DAY / 2, SUB, FRIEND, 900)] } };
    expect((await readExchangePast(hyperliquid(world).info, { ...request, accounts: [WALLET] }))!.values.map(v => Math.round(v.usdc))).toEqual([1_000, 100]);
    world.portfolio[SUB]!.allTime = [[NOV - DAY, 900, 0], [END, 900, 0]];
    await expect(readExchangePast(hyperliquid(world).info, { ...request, accounts: [WALLET] })).rejects.toThrow('was not read at the closing check');
  });
  it('leaves out vaults, unknown addresses and wallets that never had money there', async () => {
    for (const role of ['vault', 'missing']) { const h = hyperliquid({ portfolio: { [WALLET]: { allTime: [[NOV, 5e6, 0], [END, 5e6, 0]] } }, role }); expect(await readExchangePast(h.info, { ...request, accounts: [] })).toBeNull(); expect(h.asked).toEqual(['userRole']); }
    expect(await readExchangePast(hyperliquid({ portfolio: {} }).info, { ...request, accounts: [] })).toBeNull();
  });
});

const prices: PriceBook = { gaps: [], rateSources: {}, price: () => 1, rate: () => null };
const account = (usdc: number): HyperliquidResult => ({ status: 'ok', updatedAt: new Date(END).toISOString(), warnings: [], usdcUsd: 1, accounts: [{ address: WALLET, name: null, mode: 'unified', pools: [], perpUsdc: 0, perps: [], balances: [{ symbol: 'USDC', evmAddress: null, amount: usdc, valueUsdc: usdc }], loans: [], loanHealthFactor: null, vaults: [], staked: null, margin: null, netUsdc: usdc, unpriced: 0, officialUsdc: usdc }] });
/** Arbitrum with one arrival from the exchange; Circle's message names HyperEVM as its origin. */
const arbitrum = (): RebuildResult => { const row: LedgerRow = { network: 'arbitrum', hash: '0xarb', time: sec(NOV + DAY) + 60, category: 'Bridge', valueUsd: 4_000, principalUsd: 4_000, changes: [{ location: 'wallet', token: '0xaf88', amount: 4_000 }], notes: [], otherNetwork: 'hyperevm', line: 'money-in' }, value = (time: number, usd: number) => ({ time, holdings: { 'arbitrum|wallet|0xaf88': usd }, valueUsd: usd, unpriced: [] });
  const buckets = { interestEarned: 0, interestPaid: 0, savingsYield: 0, market: 0, moneyInOut: 4_000, rewards: 0, swaps: 0, gas: 0, nativeCheck: 0, liquidationUsd: 0, unresolved: 0, poolAdjustments: [], smartVault: 0, fixed: 0, counts: {}, liquidations: 0 };
  return { network: 'arbitrum', snapshots: [value(sec(NOV), 1_000), value(sec(DEC), 5_000), value(sec(END), 5_000)], months: { '2026-11': buckets }, ledger: [row], usage: [], expected: {}, gaps: [], measured: { read: 0, failed: 0 }, lines: [{ month: '2026-11', network: 'arbitrum', location: 'wallet', token: '0xaf88', line: 'money-in', usd: 4_000, inside: false }], counted: new Set(), paid: new Map([['2026-11|wallet', 4_000]]), unmodeledRates: {}, snapped: [], unpricedTokens: [] }; };
/** November: 20,000 to start with (known within 2,000), 4,000 to Arbitrum, 500 to a friend, 1,500 made. December: 300 lost. */
const world = (): World => ({ portfolio: { [WALLET]: { allTime: [[NOV - DAY, 19_000, 0], [NOV + DAY / 2, 21_000, 2_000], [END, 16_700, 2_200]], month: [[DEC - DAY, 17_000, 2_500], [DEC + DAY, 17_000, 2_500], [END, 16_700, 2_200]] } }, ledger: { [WALLET]: [send(NOV + DAY, WALLET, USDC_OUT, 4_000), send(NOV + 2 * DAY, WALLET, FRIEND, 500)] } });
async function report(info = hyperliquid(world()).info, saved?: SavedExchangeValue[], exchanges: ExchangeResult[] = []) {
  const boundaries = [sec(NOV), sec(DEC)], found = (await readExchangePast(info, { wallet: WALLET, accounts: [WALLET], times: unsavedTimes(boundaries, saved), from: sec(NOV), end: sec(END) }))!;
  const exchange = rebuildExchange(found, { boundaries, anchorTime: sec(END), closingUsd: 16_700, saved, usdc: () => 1 }), results = [arbitrum(), exchange.result], symbol = (n: string, t: string) => n === 'hyperliquid' ? t.toUpperCase() : 'USDC';
  const { pairs, unmatched } = matchBridges(results.flatMap(r => r.ledger), symbol);
  const built = buildReport({ address: WALLET, from: sec(NOV), anchorTime: sec(END), anchorFile: 'fresh wallet check', boundaries: [sec(NOV), sec(DEC)], results, pairs, unmatched, prices, locations: new Map([[EXCHANGE, EXCHANGE_ACCOUNT]]), symbol, notRebuilt: [], spamRemoved: 0, notes: [], exchange: exchange.values });
  const portfolio = { address: WALLET, chain: 'Arbitrum', updatedAt: new Date(END).toISOString(), protocols: [], wallets: [{ chain: 'Arbitrum', status: 'ok', pricedValueUsd: 5_000, unpricedCount: 0, tokens: [{ address: '0xaf88', symbol: 'USDC', balance: 5_000, valueUsd: 5_000 }] }], hyperliquid: account(16_700), exchanges } as unknown as Portfolio;
  closeAtOverview(built.report, portfolio, null);
  return { ...built, pairs };
}

describe('Hyperliquid in the rebuild', () => {
  it('counts exchanges without a history at the end only, and names one that did not answer', async () => {
    const { report: r } = await report(undefined, undefined, [lighterFixture, arcusFixture, unreadFixture]), last = r.statement!.at(-1)!;
    expect(r.closing).toMatchObject({ closingOnly: ['lighter', 'arcus'], unavailable: ['lighter-robinhood'], differenceUsd: 0 }); expect(last.closingOnlyUsd).toBeCloseTo(60_900, 2); expect(last.closing).toBeCloseTo(5_000 + 16_700 + 60_900, 2);
    expect(r.netValueByChain.find(c => c.network === 'lighter')!.values).toEqual([0, 0, 54_900]); expect(r.holdings.filter(h => h.network === 'lighter' || h.network === 'arcus').map(h => [h.label, h.usd.at(-1)])).toEqual([['Lighter · Trading account', 42_000], ['Lighter · Lighter’s own pool (LLP)', 10_400], ['Lighter · Staked LIT', 2_500], ['Arcus · pBTC3x', 6_000]]);
  });
  it('counts a transfer to a network once, a payment as money out, and the rest as one result', async () => {
    const { report: r, ledger, pairs } = await report(), [nov, dec] = r.statement!;
    expect(r.networks).toEqual(['arbitrum', 'hyperliquid']); expect(pairs.map(p => [p.out.network, p.in.network])).toEqual([['hyperliquid', 'arbitrum']]);
    expect(r.netValueByChain.find(c => c.network === 'hyperliquid')!.values).toEqual([20_333.33, 17_000, 16_700]);
    expect(nov!.lines).toEqual({ 'exchange-result': 1_166.67, 'money-out': -500 }); expect(dec!.lines).toEqual({ 'exchange-result': -300 });
    expect(nov!.totals).toMatchObject({ netIncome: 0, exchange: 1_166.67, unrealized: 0, totalPnl: 1_166.67, notClassified: 0 });
    // Only November starts with an estimate.
    expect([nov!.evidence['exchange-result'], dec!.evidence['exchange-result']]).toEqual(['estimated', 'calculated']);
    expect(reportProblems(r)).toEqual([]); expect(r.closing).toMatchObject({ closingOnly: [], unavailable: [], differenceUsd: 0 });
    expect(r.positionStatements!.filter(p => p.network === 'hyperliquid').map(p => [p.month, p.protocol, p.paidIn, p.result, p.difference])).toEqual([['2026-11', 'Hyperliquid', -4_500, 1_166.67, 0], ['2026-12', 'Hyperliquid', 0, -300, 0]]);
    expect(r.holdings.filter(h => h.network === 'hyperliquid')).toEqual([expect.objectContaining({ label: 'Exchange account', usd: [20_333.33, 17_000, 16_700] })]);
    expect(ledger.filter(x => x.network === 'hyperliquid').map(x => [x.category, x.line, x.valueUsd])).toEqual([['Transfer out', 'money-out', -500], ['Internal move (bridge out)', 'bridge-cost', -4_000]]);
    expect(ledger.find(x => x.category === 'Transfer out')!.description).toContain(`To ${FRIEND} on Hyperliquid.`);
  });
  it('keeps a month start once it is saved, and asks only for the new ones', async () => {
    const first = (await report()).report.exchange!, later = hyperliquid({ ...world(), portfolio: { [WALLET]: { allTime: [[NOV - 5 * DAY, 1, 0], [END, 16_700, 2_200]] } } });
    expect(first.map(roughValue)).toEqual([true, false]);
    const { report: r } = await report(later.info, first); expect(r.exchange).toEqual(first); expect(later.asked).not.toContain('userFunding');
  });
  it('counts in dollars at each day’s USDC price, and keeps saved dollars as they are', async () => {
    const boundaries = [sec(NOV), sec(DEC)], saved = [{ time: new Date(NOV).toISOString(), usd: 20_000, lowUsd: 19_000, highUsd: 21_000 }], found = (await readExchangePast(hyperliquid(world()).info, { wallet: WALLET, accounts: [WALLET], times: unsavedTimes(boundaries, saved), from: sec(NOV), end: sec(END) }))!;
    const { result, values } = rebuildExchange(found, { boundaries, anchorTime: sec(END), closingUsd: 16_700, saved, usdc: t => t === sec(DEC) ? 0.99 : t === sec(NOV + 2 * DAY) ? 1.01 : 1 });
    expect(values.map(v => v.usd)).toEqual([20_000, 16_830]); expect(result.ledger.map(r => r.valueUsd)).toEqual([-4_000, -505]); expect(result.snapshots.map(s => s.valueUsd)).toEqual([20_000, 16_830, 16_700]);
  });
  it('marks the estimate and its range on History and Simple view', async () => {
    const { report: r } = await report(), html = renderToStaticMarkup(createElement(MonthsReport, { report: r }));
    expect(html).toContain('Other result on trading exchanges'); expect(html).toContain('≈ $20,333.33<small class="months-sub">$19,000.00 to $21,000.00</small>');
    expect(html).toContain('What was on Hyperliquid is an estimate, between $19,000.00 and $21,000.00'); expect(html).toContain('What Hyperliquid held on 1 Nov is an estimate'); expect(html).not.toContain('Counted now, without a history');
    const p = past(r)!; expect(change(p)).toBe('Up about $367 from 1 Nov 2026 to 10 Dec'); expect(roughStart(p)).toBe('What you had on Hyperliquid on 1 Nov is an estimate, between $19,000 and $21,000.');
    expect(p.why.map(l => [l.name, l.usd])).toEqual([['Earned, after costs', 0], ['Prices and sales', 0], ['Made on Hyperliquid', 866.67], ['You moved out', -500]]); expect(p.exchanges).toEqual(['Hyperliquid']);
  });
  it('starts the finished months afresh when a place joins the history', async () => {
    const { report: r } = await report(), before = { ...r, networks: ['arbitrum' as const], statement: r.statement!.map(m => ({ ...m, opening: 1 })) };
    expect(compareFinishedMonths(r, before).changedMonths).toEqual([]);
    expect(compareFinishedMonths(r, { ...before, networks: r.networks }).changedMonths.map(c => c.figure)).toEqual(['opening']);
  });
});
