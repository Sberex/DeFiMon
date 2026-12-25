import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { exchangeOf, namedPayments, PUSD, type WithExchange } from '../server/exchanges/payments.js';
import { followReadings, pruned, usableReadings, type Payment } from '../server/exchanges/readings.js';
import { matchBridges } from '../server/tx-history/bridges.js';
import { closeAtOverview } from '../server/tx-history/closing.js';
import { rebuildWalletHistory } from '../server/tx-history/engine.js';
import { followOwnReadings, markPayment, type OwnReadingsRequest, type SeenPayment } from '../server/tx-history/own-readings.js';
import type { LedgerRow } from '../server/tx-history/rebuild.js';
import { buildReport } from '../server/tx-history/report.js';
import { withoutShares } from '../server/tx-history/trading.js';
import { exchangeAccount, holdingKey, type ChainTx, type InterpretedTx, type RawLog } from '../server/tx-history/types.js';
import type { ExchangeResult, ExchangeShare } from '../src/exchanges.js';
import { closingOnlyPlaces, periodStatement, roughAt } from '../src/history-period.js';
import { reportProblems } from '../src/manifest-checks.js';
import { networkNames } from '../src/networks.js';
import type { NetworkId, Portfolio } from '../src/types.js';
import type { ExchangeReading, SavedExchange, WalletMonthsReport } from '../src/wallet-months.js';
import { MonthsReport } from '../src/WalletMonths.js';
import { answer, DAY, DEC, deposits, FEB, HASH, iso, JAN, JAN10, networks, rebuild, request, sec, USDC, WALLET } from './fixtures/own-readings-report.js';
// Aster, GMX, Boros, Veranta and Polymarket Perps keep no usable record: month starts come from what DeFiMon saw there itself.
const FRIEND = `0x${'b'.repeat(40)}`;
const at = (t: number, usd: number, more: Partial<ExchangeReading> = {}): ExchangeReading => ({ time: iso(t), usd, sharesUsd: 0, unseenUsd: 0, ...more });
const paid = (time: number, usd: number | null): Payment => ({ time, usd, hash: `0x${time}`, network: 'arbitrum' });
const follow = (now: ExchangeResult | null, had: ExchangeReading[], payments: Payment[] = [], end = FEB, more = {}) => followReadings({ place: 'gmx', now, had, payments, end, ...more })!;

describe('month starts from DeFiMon’s own readings', () => {
  it('spreads the result between two readings and puts a payment on its own day', () => {
    // $10,000 five days before the month, $1,000 won by five days after it, and $2,000 paid in on the third day before.
    const f = follow(answer(13_000), [at(JAN - 5 * DAY, 10_000)], [paid(JAN - 3 * DAY, 2_000)], JAN + 5 * DAY), past = f.past([JAN]);
    expect(past.values).toEqual([{ time: JAN, usdc: 12_500, low: 12_000, high: 13_000 }]); expect(past.moves).toMatchObject([{ usdc: 2_000, bridge: true, network: 'arbitrum', hash: `0x${JAN - 3 * DAY}` }]);
  });
  it('takes a reading within minutes of the month start as it is', () => { expect(follow(answer(9_000), [at(JAN + 300, 8_000)], [paid(JAN + 100, 50)], FEB).past([JAN]).values).toEqual([{ time: JAN, usdc: 8_000, low: 8_000, high: 8_000 }]); });
  it('does not call a large gain profit unless prices explain it', () => {
    const had = [at(JAN + DAY, 1_000)], big = follow(answer(3_500), had); expect(big.readings.at(-1)!.unseenUsd).toBe(2_500); expect(big.past([]).moves).toMatchObject([{ usdc: 2_500, unexplained: true, within: FEB - JAN - DAY }]);
    expect(follow(answer(3_500), had, [], FEB, { explained: () => 2_000 }).readings.at(-1)!.unseenUsd).toBe(0); expect(follow(answer(1_900), had).readings.at(-1)!.unseenUsd).toBe(0);
    // Two and a half thousand were paid in, so there is nothing to explain. A loss of everything is a loss.
    expect(follow(answer(3_500), had, [paid(JAN + 2 * DAY, 2_500)]).readings.at(-1)!.unseenUsd).toBe(0); expect(follow(null, had).readings.at(-1)).toMatchObject({ usd: 0, unseenUsd: 0 });
  });
  it('says not known when a payment has no price, when an answer has a gap, and when an Aster account may have gone private', () => {
    const had = [at(JAN + DAY, 1_000)]; expect(follow(answer(900), had, [paid(JAN + 2 * DAY, null)]).readings.at(-1)!.unseenUsd).toBe(-100);
    expect(followReadings({ place: 'aster', now: null, had, payments: [], end: FEB })!.readings.at(-1)).toMatchObject({ usd: 0, unseenUsd: -1_000 });
    const gap = follow(answer(400, { status: 'partial' }), had); expect(gap.readings).toEqual(had); expect(gap.surely).toBe(JAN + DAY); expect(gap.past([]).moves).toMatchObject([{ usdc: -600, unexplained: true }]);
    expect(followReadings({ place: 'gmx', now: answer(400, { status: 'partial' }), had: [], payments: [], end: FEB })).toBeNull();
    // The whole change may have come before or after the month start.
    expect(follow(answer(5_000), [at(DEC + 20 * DAY, 1_000)], [], JAN + DAY).past([JAN]).values).toEqual([{ time: JAN, usdc: 1_000, low: 1_000, high: 5_000 }]);
  });
  it('lets an empty account win nothing before its first payment and after its last', () => {
    const f = follow(answer(2_100), [at(JAN - 10 * DAY, 0)], [paid(JAN + 4 * DAY, 2_000)], JAN + 8 * DAY); expect(f.past([JAN, JAN + 6 * DAY]).values).toEqual([{ time: JAN, usdc: 0, low: 0, high: 0 }, { time: JAN + 6 * DAY, usdc: 2_050, low: 2_000, high: 2_100 }]);
    expect(follow(null, [at(JAN - 10 * DAY, 500)], [paid(JAN - 5 * DAY, -450)], JAN + 8 * DAY).past([JAN]).values).toEqual([{ time: JAN, usdc: 0, low: 0, high: 0 }]);
  });
  it('keeps the readings next to a month start, and what nobody could explain in between', () => {
    const all = [at(JAN + DAY, 1), at(JAN + 2 * DAY, 2, { unseenUsd: 40 }), at(JAN + 3 * DAY, 3, { unseenUsd: 2 }), at(JAN + 30 * DAY, 4), at(FEB + DAY, 5), at(FEB + 2 * DAY, 6)];
    expect(pruned(all)).toEqual([all[0], { ...all[3], unseenUsd: 42 }, all[4], all[5]]);
    // Readings of the first version count the wallet's own shares as well, and after a pause of months nobody read the payments.
    expect(usableReadings({ place: 'gmx', accounts: [], values: [], readings: [{ time: iso(JAN), usd: 5 }, at(JAN + DAY, 6)] }, JAN, FEB)).toEqual([at(JAN + DAY, 6)]); expect(usableReadings({ place: 'gmx', accounts: [], values: [], readings: [at(DEC, 6)] }, JAN, FEB)).toEqual([]);
  });
});

const word = (x: bigint | string) => (typeof x === 'bigint' ? x.toString(16) : x.slice(2)).padStart(64, '0'), topic = (a: string) => `0x${word(a)}`, TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
const log = (address: string, topics: string[], data: (bigint | string)[] = []): RawLog => ({ address, topics, data: `0x${data.map(word).join('')}`, logIndex: '0x0', transactionHash: '0xABC', blockNumber: '0x10' });
const tx = (network: NetworkId, to: string, logs: RawLog[], from = WALLET): ChainTx => ({ network, hash: '0xabc', block: 16, index: 0, timestamp: JAN, tx: { from, to, value: '0x0' }, receipt: { logs } }) as unknown as ChainTx;
const VAULT = '0x31ef83a530fde1b38ee9a18093a333d8bbbc40d5', EVENTS = '0xc8ee91a54287db53897056e12d9819156d3822fb', TRADES = '0x8a311d7048c35985aa31c131b9a13e03a5f7422d', ASTER = '0x9e36cb86a159d479ced94fa05036f235ac40e1d5', PERPS = '0xdca4af75705dbb50f62437045aff9921947917d2';
const ASTER_IN = '0x18081cde2fa64894914e1080b98cca17bb6d1acf633e57f6e26ebdb945ad830b', ASTER_OUT = '0xfe7813e2866053d5c3938554e517b554fce6666a6561bed9eaa7419b29fa9b68', PERPS_IN = '0x364bb76a44233df8584c690de6da7810626a5e77192f3ebc942c35bcb1add24f', PERPS_OUT = '0x86cbc22dc45124900f1adaeb2ff63af34d5b7f68c47c586397323098aa42cbf8';
describe('payments to and from an exchange', () => {
  it('knows a transaction with an exchange by its contracts', () => {
    // GMX pays out through a keeper: only its own events say so. Veranta takes the coins itself.
    expect(exchangeOf(tx('arbitrum', FRIEND, [log(USDC, [TRANSFER, topic(FRIEND), topic(WALLET)], [5n]), log(EVENTS, ['0x137a'])], FRIEND), WALLET)).toEqual({ place: 'gmx', mirrored: true });
    expect(exchangeOf(tx('base', FRIEND, [log(USDC, [TRANSFER, topic(WALLET), topic(TRADES)], [5n])]), WALLET)).toEqual({ place: 'veranta', mirrored: true });
    expect(exchangeOf(tx('arbitrum', ASTER, []), WALLET)).toEqual({ place: 'aster', mirrored: false });
    // Somebody else's payment in the same transaction, and the same address on another network, are none.
    expect(exchangeOf(tx('base', FRIEND, [log(USDC, [TRANSFER, topic(FRIEND), topic(TRADES)], [5n])], FRIEND), WALLET)).toBeNull(); expect(exchangeOf(tx('polygon', FRIEND, [log(EVENTS, ['0x137a'])]), WALLET)).toBeNull();
  });
  it('reads whose account a payment is for, and leaves Aster its fee', () => {
    const units = (network: NetworkId, l: RawLog) => namedPayments(network, [l], WALLET).map(p => [p.place, p.token, p.units]);
    expect(units('arbitrum', log(ASTER, [ASTER_IN, topic(WALLET), topic(USDC)], [0n, 700n, 1n]))).toEqual([['aster', USDC, 700n]]); expect(units('arbitrum', log(ASTER, [ASTER_IN, topic(FRIEND), topic(USDC)], [0n, 700n, 1n]))).toEqual([]);
    expect(units('bsc', log('0x128463a60784c4d3f46c23af3f65ed859ba87974', [ASTER_IN, topic(WALLET), topic('0xfdae1ba7c826abdc4c99903c8056f82a1a04a615')], [1n, 5n, 1n]))).toEqual([['aster', 'native', 5n]]);
    expect(units('arbitrum', log(ASTER, [ASTER_OUT, topic('0x07'), topic(WALLET), topic(USDC)], [700n, 11n]))).toEqual([['aster', USDC, -689n]]);
    expect(units('polygon', log(PERPS, [PERPS_IN, topic(WALLET), topic(PUSD)], [900n, FRIEND]))).toEqual([['polymarket', PUSD, 900n]]);
    // The money goes to another wallet of the same person, and the account stands where nobody can search by it.
    expect(units('polygon', log(PERPS, [PERPS_OUT, topic(FRIEND), topic(PUSD)], [900n, 0n, WALLET, 9n]))).toEqual([['polymarket', PUSD, -900n]]); expect(units('polygon', log(PERPS, [PERPS_OUT, topic(WALLET), topic(PUSD)], [900n, 0n, FRIEND, 9n]))).toEqual([]);
  });
  const event = (category: InterpretedTx['category'], moves: [string, number][], location = 'wallet', gasNative = 0): InterpretedTx => ({ category, gasNative, deltas: new Map(moves.map(([t, v]) => [holdingKey('arbitrum', location, t), v])) }) as unknown as InterpretedTx;
  const mark = (e: InterpretedTx) => { const x: WithExchange = { place: 'gmx', mirrored: true }; markPayment(e, x, t => t === USDC ? 1 : t === 'native' ? 1_600 : t === 'gm' ? 1.5 : null); return [e.category, e.otherNetwork ?? null, !!x.unsure]; };
  it('calls it money that moved to the exchange, not a swap that cost everything', () => {
    expect(mark(event('Swap', [[USDC, -5_000], ['native', -0.0003]]))).toEqual(['Bridge', 'gmx', false]); expect(mark(event('Transfer in', [[USDC, 39_320]]))).toEqual(['Bridge', 'gmx', false]);
    expect(mark(event('Gas only', [['native', -0.0001]], 'wallet', 0.0001))).toEqual(['Gas only', null, false]); expect(mark(event('Swap', [[USDC, -150], ['gm', 99]]))).toEqual(['Swap', null, false]); expect(mark(event('Position', [[USDC, 5]], 'aave3:0x1'))).toEqual(['Position', null, true]);
  });
  it('pairs what the wallet sent with what the exchange got, never with another exchange', () => {
    const row = (network: LedgerRow['network'], usd: number, otherNetwork?: string, hash = '0x1') => ({ network, hash, time: JAN, category: 'Bridge', valueUsd: usd, principalUsd: usd, changes: [{ location: network === 'arbitrum' ? 'wallet' : exchangeAccount(network as 'gmx').id, token: 'usd', amount: usd }], notes: [], ...(otherNetwork ? { otherNetwork } : {}) }) as unknown as LedgerRow;
    expect(matchBridges([row('arbitrum', -500, 'gmx'), row('gmx', 500, 'arbitrum')], () => 'USD').pairs).toHaveLength(1); expect(matchBridges([row('arbitrum', -500, 'gmx'), row('lighter', 500, undefined, '0x2')], () => 'USD').pairs).toEqual([]);
    // A trade opened with $500 and closed at $495 an hour later lost $5: that is no cost of moving money. An order filled on another network is.
    const back = (place: string) => matchBridges([row('arbitrum', -500, place), { ...row('arbitrum', 495, place, '0x3'), time: JAN + 3_600 }], () => 'USD').pairs.map(p => p.how); expect(back('gmx')).toEqual([]); expect(back('base')).toEqual(['order']);
  });
});

describe('an exchange without records in the report', () => {
  const share = (more: Partial<ExchangeShare> = {}): ExchangeShare => ({ id: '0x70d9', name: 'GM', kind: 'pool', url: null, amount: 100, symbol: 'GM', valueUsd: 150, paidUsd: null, resultUsd: null, wayOut: '', freeOn: null, notes: [], coin: 'USDC', token: { chain: 'Arbitrum', address: '0x70D9' }, ...more });
  it('begins with the first value and never calls it profit, or what was there before zero', async () => {
    const r = await rebuild(DEC + 24 * DAY, answer(10_000), undefined, deposits), december = r.statement!.at(-1)!; expect(reportProblems(r)).toEqual([]);
    expect(r.exchanges!.find(x => x.place === 'gmx')).toEqual({ place: 'gmx', accounts: ['arbitrum'], values: [], readings: [{ time: iso(DEC + 24 * DAY), usd: 10_000, sharesUsd: 0 }] });
    expect(december).toMatchObject({ opening: 11_000, closing: 21_000, closingOnlyUsd: 10_000, valuationAdjustment: 10_000 }); expect(december.totals.totalPnl).toBe(0); expect(r.closing!.closingOnly).toEqual([]); expect(closingOnlyPlaces(r)).toEqual(['GMX']);
    // The $9,000 of November went where nobody looked at the time.
    expect(r.statement![0]!.lines.unseen).toBe(-9_000); const html = renderToStaticMarkup(createElement(MonthsReport, { report: r })); for (const text of ['Counted for the first time, without a history', 'Not known', 'GMX keeps no record of past days', 'GMX on 25 Dec 2026']) expect(html).toContain(text);
  });
  it('gives the next month its result: $10,000 at the start, $2,000 paid in and $13,000 now are $1,000 made', async () => {
    const first = await rebuild(DEC + 24 * DAY, answer(10_000), undefined, deposits), second = await rebuild(JAN + DAY, answer(10_000), first.exchanges, deposits); expect(second.exchanges!.find(x => x.place === 'gmx')!.values).toEqual([{ time: iso(JAN), usd: 10_000, lowUsd: 10_000, highUsd: 10_000 }]);
    const r = await rebuild(JAN10, answer(13_000), second.exchanges, deposits), [, december, january] = r.statement!; expect(reportProblems(r)).toEqual([]);
    expect(january).toMatchObject({ opening: 21_000, closing: 22_000 }); expect(january!.lines).toEqual({ 'exchange-result': 1_000 }); expect(january!.closingOnlyUsd).toBeUndefined(); expect(december).toMatchObject({ closing: 21_000, closingOnlyUsd: 10_000 }); expect(december!.totals.totalPnl).toBe(0);
    expect(r.positionStatements!.find(p => p.network === 'gmx' && p.month === '2027-01')).toMatchObject({ opening: 10_000, closing: 13_000, paidIn: 2_000, difference: 0 }); expect(r.positionStatements!.find(p => p.network === 'gmx' && p.month === '2026-12')).toMatchObject({ difference: 0 });
    expect(r.netValueByChain.find(c => c.network === 'gmx')!.values).toEqual([0, 0, 10_000, 13_000]); expect(r.holdings.find(h => h.network === 'gmx')!.usd).toEqual([null, null, 10_000, 13_000]);
    // Money counted for the first time works from that day on: 7 of 31 days in December.
    const p = periodStatement(r.statement!.slice(1, 2), r.columns.slice(1, 3)); expect(p.ownMoney).toBeCloseTo(11_000 + 10_000 * 7 / 31, 0); expect(p).toMatchObject({ closingOnly: 10_000, adjustment: 0, rounding: 0 }); expect(roughAt(r, iso(JAN), 'gmx')).toBeNull();
    const whole = periodStatement(r.statement!, r.columns); expect(whole.ownMoney).toBeCloseTo(20_000 - 9_000 * (JAN10 - DEC + 5 * DAY) / (JAN10 - sec(2026, 11)) + 10_000 * (JAN10 - DEC - 24 * DAY) / (JAN10 - sec(2026, 11)), 0);
  });
  it('marks a month start between two readings that lie far apart as an estimate', async () => {
    const first = await rebuild(DEC + 24 * DAY, answer(10_000), undefined, []), r = await rebuild(JAN10, answer(14_000), first.exchanges, []); expect(roughAt(r, iso(JAN), 'gmx')).toMatchObject({ lowUsd: 10_000, highUsd: 14_000 }); expect(r.statement!.at(-1)!.evidence['exchange-result']).toBe('estimated');
  });
  it('saves an empty answer, so that a later deposit is followed from its first day', async () => {
    const first = await rebuild(DEC + 24 * DAY, null, undefined, []), gmx = first.exchanges!.find(x => x.place === 'gmx')!; expect(gmx).toEqual({ place: 'gmx', accounts: [], values: [], readings: [{ time: iso(DEC + 24 * DAY), usd: 0, sharesUsd: 0 }] }); expect(first.networks).toEqual(['arbitrum']); expect(renderToStaticMarkup(createElement(MonthsReport, { report: first }))).not.toContain('GMX');
    const r = await rebuild(JAN10, answer(2_100), first.exchanges, deposits), january = r.statement!.at(-1)!; expect(january.lines).toEqual({ 'exchange-result': 100 }); expect(january.closingOnlyUsd).toBeUndefined(); expect(reportProblems(r)).toEqual([]);
  });
  it('leaves shares that are coins of the wallet to the network, and stops rather than lose a saved month', async () => {
    const [aster, gmx] = await followOwnReadings(request({ exchanges: [answer(500, { shares: [share(), share({ id: 'arbitrum:staked', valueUsd: 70, token: undefined })] })], boundaries: [JAN] })); expect(aster!.saved.readings![0]!.usd).toBe(0); expect(gmx!.saved.readings).toEqual([{ time: iso(FEB), usd: 570, sharesUsd: 150 }]);
    const saved: SavedExchange[] = [{ place: 'gmx', accounts: ['arbitrum'], values: [{ time: iso(JAN), usd: 5, lowUsd: 5, highUsd: 5 }], readings: [at(JAN, 5)] }], none = new Set<NetworkId>(['base']);
    await expect(followOwnReadings(request({ exchanges: [answer(5)], saved, replayed: none }))).rejects.toThrow('Previous report retained'); await expect(followOwnReadings(request({ exchanges: [answer(0, { status: 'error' })], saved }))).rejects.toThrow('GMX could not be read in full');
    // Without a saved month there is nothing to lose: the value is kept for later.
    expect((await followOwnReadings(request({ exchanges: [answer(5)], replayed: none }))).find(o => o.saved.place === 'gmx')).toEqual({ saved: { place: 'gmx', accounts: ['arbitrum'], values: [], readings: [{ time: iso(FEB), usd: 5, sharesUsd: 0 }] }, followed: null });
    expect(withoutShares({ time: '', usd: 650, trades: [], coins: [{ key: '0x70d9', amount: 100, price: 1.5 }, { key: 'x', amount: 1, price: 500 }] }, new Set(['0x70d9']))).toMatchObject({ usd: 500, coins: [{ key: 'x' }] });
  });
  it('counts payments that only the exchange names, and keeps those of Polymarket Perps for the next rebuild', async () => {
    const payment: SeenPayment = { place: 'polymarket', network: 'polygon', hash: '0x9', block: 7, token: PUSD, units: 250_000_000n, time: JAN + 3 * DAY }, saved: SavedExchange[] = [{ place: 'polymarket', accounts: ['main'], values: [], readings: [at(JAN + DAY, 100)] }], exchanges = [answer(400, { exchange: 'polymarket' })];
    const [x] = (await followOwnReadings(request({ exchanges, saved, boundaries: [JAN], named: [payment], listed: { block: 99, payments: [payment] } }))).filter(o => o.saved.place === 'polymarket'); expect(x!.saved.listed).toEqual({ block: 99, payments: [{ time: JAN + 3 * DAY, hash: '0x9', amount: 250 }] }); expect(x!.followed!.result.lines).toMatchObject([{ line: 'unseen', usd: 250 }, { line: 'exchange-result', usd: 50 }]);
    // Its payments could not be searched: the value of today is kept and nothing is worked out from it.
    const [blind] = (await followOwnReadings(request({ exchanges, saved }))).filter(o => o.saved.place === 'polymarket'); expect(blind!.followed).toBeNull(); expect(blind!.saved.readings).toHaveLength(2); expect(blind!.saved.readings![1]!.unseenUsd).toBeUndefined();
  });
  it('is part of a whole rebuild', async () => {
    const updatedAt = '2026-12-16T21:34:35.000Z', nets: NetworkId[] = ['arbitrum'], held = '0x70d95587d40a2caf56bd97485ab3eec10bee6336';
    const portfolio = { address: WALLET, chain: 'Arbitrum', updatedAt, protocols: [], networks: nets.map(n => ({ chain: networkNames[n], status: 'ok' })), wallets: nets.map(n => ({ chain: networkNames[n], status: 'ok', tokens: [], pricedValueUsd: 0, unpricedCount: 0 })), exchanges: [answer(321, { shares: [share({ id: held, token: { chain: 'Arbitrum', address: held } })] })] } as unknown as Portfolio;
    const fetcher: typeof fetch = async (_, init) => { const { method } = JSON.parse(String(init?.body ?? '{}')) as { method?: string }; return Response.json({ result: method === 'eth_blockNumber' ? '0x10' : method === 'eth_getBlockByNumber' ? { timestamp: '0x1' } : method === 'alchemy_getAssetTransfers' ? { transfers: [] } : [] }); };
    const { report } = await rebuildWalletHistory({ address: WALLET, portfolio, networks: nets, anchorTime: Date.parse(updatedAt) / 1000, from: DEC, fetcher });
    expect(report.networks).toEqual(['arbitrum', 'gmx']); expect(report.exchanges!.find(x => x.place === 'gmx')!.readings).toEqual([{ time: updatedAt, usd: 321, sharesUsd: 150 }]); expect(report.months.at(-1)!.netValueEnd).toBe(471); expect(report.statement!.at(-1)).toMatchObject({ closingOnlyUsd: 471, valuationAdjustment: 471 }); expect(report.statement!.at(-1)!.totals.totalPnl).toBe(0); expect(reportProblems(report)).toEqual([]);
  });
});
