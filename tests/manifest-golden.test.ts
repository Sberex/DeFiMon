import { describe, expect, it } from 'vitest';
import type { NetworkId } from '../src/types.js';
import { compareFinishedMonths, reportProblems } from '../src/manifest-checks.js';
import type { StatementLine } from '../src/manifest.js';
import type { BridgePair } from '../server/tx-history/bridges.js';
import { fixedYield, type PendleTerm } from '../server/tx-history/fixed-yield.js';
import type { PriceBook } from '../server/tx-history/prices.js';
import { rebuildNetwork } from '../server/tx-history/rebuild.js';
import { buildReport } from '../server/tx-history/report.js';
import { holdingKey, splitKey, type InterpretedTx, type Location } from '../server/tx-history/types.js';
/**
 * A made-up wallet, from its transactions to the statement (docs/accounting/defimon-manifest.md, "How the figures stay right"). It is
 * played forward here with figures anyone can work out on paper; the rebuild must find the same ones going backward.
 */
const DAY = 86_400, YEAR = 365 * DAY, at = (month: number, day = 1, hour = 0) => Date.UTC(2026, month - 1, day, hour) / 1000;
const SEP = at(9), OCT = at(10), NOV = at(11), END = at(11, 11);
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', SAVINGS = '0x9d39a5de30e57443bff2a8307a4256c8797a3497', PT = '0x2757eea99c54dcb9e319ae00f08fe841e4574450';
const LOAN = 'morpho:0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb:0x1', AAVE = 'aave3:0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2', PERSON = '0x1000000000000000000000000000000000000001', CONTRACT = '0x2000000000000000000000000000000000000002';
/** ETH costs $3,000 in September, climbs to $3,310 through October and stays there. */
const eth = (t: number) => t <= OCT ? 3_000 : t >= NOV ? 3_310 : 3_000 + 10 * (t - OCT) / DAY;
/** The savings coin is worth 1.20 dollars on 1 September and grows by 0.0002 a day. */
const savings = (t: number) => 1.2 + 0.0002 * (t - SEP) / DAY;
/** The PT is bought at 0.97 on 1 October, 100 days before it pays 1. Its market price falls to 0.95 instead of climbing. */
const term: PendleTerm = { kind: 'PT', expiry: OCT + 100 * DAY, unit: { network: 'ethereum', token: USDC }, pair: 'made-up' }, pt = (t: number) => t <= OCT ? 0.97 : Math.max(0.95, 0.97 - 0.02 * (t - OCT) / (31 * DAY));
const price: PriceBook['price'] = (_n, token, t) => token === USDC ? 1 : token === SAVINGS ? savings(t) : token === PT ? pt(t) : eth(t);
const prices: PriceBook = { gaps: [], rateSources: {}, price, rate: (_n, token, t) => token === SAVINGS ? savings(t) : null };
const APR = { supply: 0.05, borrow: 0.073 };

const locations = new Map<string, Location>([[LOAN, { id: LOAN, label: 'Morpho WETH/USDC', protocol: 'Morpho', kind: 'lending' }], [AAVE, { id: AAVE, label: 'Aave v3 Core', protocol: 'Aave v3', kind: 'lending' }]]);
let n = 0;
const event = (t: number, category: InterpretedTx['category'], deltas: [string, string, number][], extra: Partial<InterpretedTx> = {}): InterpretedTx => {
  const network = extra.network ?? 'ethereum'; n++;
  return { network, hash: `0x${n}`, block: n, index: 0, timestamp: t, category, gasNative: 0, deltas: new Map(deltas.map(([l, c, v]) => [holdingKey(network, l, c), v])), rates: [], opened: [], notes: [], ...extra };
};
const person = { address: PERSON, contract: false }, solana = { otherNetwork: 'Solana' };
const events = [
  event(at(9, 2), 'Transfer in', [['wallet', USDC, 2_000]], { party: person }),
  // 4 ETH pledged and 6,000 borrowed; the transaction cost 0.001 ETH.
  event(at(9, 3), 'Position', [['wallet', WETH, -4], [LOAN, WETH, 4], [LOAN, USDC, -6_000], ['wallet', USDC, 6_000], ['wallet', 'native', -0.001]], { gasNative: 0.001 }),
  event(at(9, 11), 'Position', [['wallet', USDC, -10_000], [AAVE, USDC, 10_000]]),
  event(at(9, 11, 12), 'Bridge', [['wallet', USDC, -2_000]], { otherNetwork: 'base' }),
  event(at(9, 11, 13), 'Bridge', [['wallet', USDC, 1_999]], { network: 'base', otherNetwork: 'ethereum' }),
  event(at(9, 16), 'Reward', [['wallet', USDC, 50]]),
  event(at(9, 21), 'Transfer out', [['wallet', USDC, -500]], { party: person }),
  event(OCT, 'Swap', [['wallet', USDC, -970], ['wallet', PT, 1_000]]),
  // One ETH bought at 3,000 is sold when the market says 3,050, for 3 dollars less.
  event(at(10, 6), 'Swap', [['wallet', WETH, -1], ['wallet', USDC, 3_047]]),
  event(at(10, 11), 'Bridge', [['wallet', USDC, -300]], solana),
  event(at(10, 12), 'Transfer out', [['wallet', USDC, -200]], { party: { address: CONTRACT, contract: true } }),
  // Seven dollars appear from nowhere, and four leave the same way.
  event(at(10, 20), 'Swap', [['wallet', USDC, 7]]), event(at(10, 21), 'Swap', [['wallet', USDC, -4]]),
];
const START: [NetworkId, string, string, number][] = [['ethereum', 'wallet', USDC, 10_000], ['ethereum', 'wallet', WETH, 6], ['ethereum', 'wallet', 'native', 0.1], ['ethereum', 'wallet', SAVINGS, 5_000]];
/** The wallet played forward: what it holds at the end. */
function play(list: InterpretedTx[], network: NetworkId) {
  const held = new Map(START.filter(([w]) => w === network).map(([w, l, c, v]) => [holdingKey(w, l, c), v])); let now = SEP;
  const grow = (to: number) => { for (const [k, v] of held) if (!k.includes('|wallet|') && k.endsWith(USDC)) held.set(k, v * Math.exp((v > 0 ? APR.supply : APR.borrow) * (to - now) / YEAR)); now = to; };
  for (const e of list) { grow(e.timestamp); for (const [k, v] of e.deltas) held.set(k, (held.get(k) ?? 0) + v); }
  grow(END); return held;
}
function rebuilt(list = events) {
  const fixed = fixedYield({ term, opening: 0, from: SEP, moves: [{ t: OCT, amount: 1_000 }], price: pt, unitPrice: () => 1 });
  const results = (['ethereum', 'base'] as const).map(network => {
    const own = list.filter(e => e.network === network), holdings = play(own, network);
    return rebuildNetwork({ network, events: own, holdings, anchorTime: END, boundaries: [SEP, OCT, NOV], prices, rateLinks: new Map(), locations, fixedYields: new Map([[PT, { line: 'fixed-yield' as const, usd: fixed }]]),
      anchorRates: new Map([...holdings.keys()].filter(k => splitKey(k).location !== 'wallet' && k.endsWith(USDC)).map(k => [k, splitKey(k).location === LOAN ? { supply: null, borrow: APR.borrow } : { supply: APR.supply, borrow: null }])) });
  });
  const sent = (network: NetworkId, other: NetworkId) => results.find(r => r.network === network)!.ledger.find(r => r.category === 'Bridge' && r.otherNetwork === other)!;
  const pairs: BridgePair[] = [{ out: sent('ethereum', 'base'), in: sent('base', 'ethereum'), how: 'guid' }];
  return buildReport({ address: '0x5ca1ab1e0000000000000000000000000000beef', anchorFile: 'fresh wallet check', from: SEP, anchorTime: END, boundaries: [SEP, OCT, NOV], results, prices, pairs, unmatched: [], locations, notRebuilt: [], spamRemoved: 0, notes: [],
    symbol: (_n, t) => ({ [USDC]: 'USDC', [WETH]: 'WETH', [SAVINGS]: 'sUSDe', [PT]: 'PT' })[t] ?? 'ETH' }).report;
}

describe('a made-up wallet, worked out on paper', () => {
  const report = rebuilt(), [september, october, november] = report.statement!;
  const lines = (m: typeof september, expected: Partial<Record<StatementLine, number>>) => {
    expect((Object.keys(m!.lines) as StatementLine[]).filter(l => Math.abs(m!.lines[l]!) > 0.05).sort()).toEqual(Object.keys(expected).sort());
    for (const [l, usd] of Object.entries(expected)) expect(Math.abs(m!.lines[l as StatementLine]! - usd), `${m!.month} ${l}: ${m!.lines[l as StatementLine]} instead of ${usd}`).toBeLessThan(0.15);
  };
  it('opens with what it held on the first day', () => { expect(september!.opening).toBeCloseTo(10_000 + 6.1 * 3_000 + 5_000 * 1.2, 1); });
  it('September: salary, a loan, a deposit, a bridge, a reward and a payment', () => {
    lines(september, { 'savings-yield': 5_000 * 0.0002 * 30, 'deposit-interest': 10_000 * (Math.exp(0.05 * 20 / 365) - 1), 'loan-interest': -6_000 * (Math.exp(0.073 * 28 / 365) - 1), rewards: 50, gas: -3, 'bridge-cost': -1, 'money-in': 2_000, 'money-out': -500 });
    expect(september!.totals.netIncome).toBeCloseTo(30 + 27.43 - 33.70 + 50 - 3 - 1, 0);
  });
  it('October: fixed yield, a sale, and money that went where DeFiMon can’t look', () => {
    const loan = 6_000 * Math.exp(0.073 * 28 / 365), deposit = 10_000 * Math.exp(0.05 * 20 / 365);
    lines(october, { 'savings-yield': 31, 'deposit-interest': deposit * (Math.exp(0.05 * 31 / 365) - 1), 'loan-interest': -loan * (Math.exp(0.073 * 31 / 365) - 1), 'fixed-yield': 1_000 * 0.03 * 31 / 100, sold: 50, 'swap-cost': -3,
      // 5 ETH kept and the gas coins gained 310 each; the PT lost 20 of market price and earned 9.30 of its fixed yield.
      price: 5.099 * 310 - 20 - 9.3, unseen: -500, 'not-classified': 3 });
    expect(october!.unclassifiedIn).toBeCloseTo(7, 1); expect(october!.unclassifiedOut).toBeCloseTo(-4, 1); expect(report.unseen!.map(p => [p.kind, p.sentUsd])).toEqual([['network', 300], ['contract', 200]]);
  });
  it('November, still running: only interest and yield', () => { expect(Object.keys(november!.lines).sort()).toEqual(['deposit-interest', 'fixed-yield', 'loan-interest', 'price', 'savings-yield']); });
  it('the loss log holds every cost of a transaction, largest first', () => {
    expect(report.losses!.kinds.map(k => [k.month, k.line, k.losses, Math.round(k.lost), Math.round(k.gained)])).toEqual([['2026-09', 'gas', 1, -3, 0], ['2026-09', 'bridge-cost', 1, -1, 0], ['2026-10', 'swap-cost', 1, -3, 0]]);
    expect(report.losses!.events.map(e => [e.line, Math.round(e.usd)])).toEqual([['gas', -3], ['swap-cost', -3], ['bridge-cost', -1]]);
    expect(report.losses!.bridges.map(b => [b.month, b.usd, Math.round(b.percentOfNetValue!)])).toEqual([['2026-09', 2_000, 6]]);
  });
  it('passes every check: lines, months, positions and what stays unexplained', () => { expect(reportProblems(report)).toEqual([]); });
  it('finds the same finished months again, and says which figures changed when a transaction goes missing', () => {
    const first = compareFinishedMonths(report); expect(first.changedMonths).toEqual([]); expect(first.finishedMonths.map(m => m.month)).toEqual(['2026-09', '2026-10']);
    expect(compareFinishedMonths(rebuilt(), { ...report, ...first }).changedMonths).toEqual([]);
    const missing = rebuilt(events.filter(e => e.timestamp !== at(9, 21))), changed = compareFinishedMonths(missing, { ...report, ...first }).changedMonths;
    expect(changed).toContainEqual({ month: '2026-09', firstSaved: report.generatedAt, figure: 'external', before: 1_500, after: 2_000 });
  });
});
