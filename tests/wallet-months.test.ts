import { closeAtOverview } from '../server/tx-history/closing';
import { dailyDeadline, needsRebuild, publishHistory } from '../scripts/history-publication';
import { freshCheck } from '../scripts/history-check';
import type { Portfolio } from '../src/types';
import { earlierNetIncome, periodPositions, periodStatement, reportChecks, selectPeriod } from '../src/history-period';
import { positionStatements, statement, unseen } from './fixtures/history-report';
import { reportProblems } from '../src/manifest-checks';
import { change, leftOut, past } from '../src/simple-view';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server/app';
import { createWalletMonthsStore } from '../server/wallet-months-store';
import { MonthsReport } from '../src/WalletMonths';
import { WALLET_MONTHS_VERSION, parseWalletMonths, walletMonthsName, type WalletMonthsReport } from '../src/wallet-months';

const address = '0x5ca1ab1e0000000000000000000000000000beef';
const month = (m: string, start: number, end: number, partial = false) => ({ month: m, days: partial ? 16 : 30, partial, netValueStart: start, netValueEnd: end, moneyInOut: -100, market: end - start + 100 - 50, income: { interestEarned: 80, interestPaid: -40, savingsYield: 20, rewards: 0, swapsAndGas: -10, bridgeCosts: 0, total: 50 }, unexplained: 0, aprPct: 6.1, expected: 45, earnedFromRates: 60, counts: { Position: 3 }, liquidations: 0 });
const report = (): WalletMonthsReport => ({
  version: WALLET_MONTHS_VERSION, address, generatedAt: '2026-12-16T22:00:00.000Z', from: '2026-11-01T00:00:00.000Z', to: '2026-12-16T21:34:35.000Z',
  anchor: { savedAt: '2026-12-16T21:34:35.000Z', file: 'google-drive:x.json' }, networks: ['ethereum'],
  columns: ['2026-11-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z', '2026-12-16T21:34:35.000Z'],
  netValueByChain: [{ network: 'ethereum', values: [1000, 1200, 1100], other: [0, 25, 0] }],
  months: [month('2026-11', 1000, 1200), month('2026-12', 1200, 1100, true)],
  holdings: [{ network: 'ethereum', location: 'aave3:0x8787', label: 'Aave v3 Core', token: '0x7f39', symbol: 'wstETH', amounts: [1, 1, 0], usd: [1000, 1175, null] }],
  positionRates: [{ month: '2026-11', network: 'ethereum', location: 'aave3:0x8787', label: 'Aave v3 Core', kind: 'lending', suppliedUsd: 1000, borrowedUsd: 500, supplyApr: 2.5, borrowApr: 4.5, rewardsApr: null, margin: -2, netApr: 0.5, netUsd: 0.4, assets: [{ symbol: 'wstETH', side: 'supply', usd: 1000, apr: 2.5 }, { symbol: 'USDC', side: 'borrow', usd: 500, apr: 4.5 }] }],
  transactions: { total: 3, byCategory: { Position: 3 }, spamRemoved: 2, byNetwork: { ethereum: 3 } },
  bridges: { pairs: 0, byMethod: {}, costUsd: 0, unmatched: [] },
  coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [] },
});

describe('History → Months page', () => {
  const full = (): WalletMonthsReport => ({ ...report(), rules: 'DM-1 0.4', statement: statement(), positionStatements: positionStatements(), unseen: unseen(), coverage: { ...report().coverage, measured: { read: 40, failed: 0 } } });
  const show = (r: WalletMonthsReport) => renderToStaticMarkup(createElement(MonthsReport, { report: r }));
  it('shows every section with the report figures', () => {
    const html = show(full());
    for (const heading of ['What you earned and what it cost', 'What each position earned or lost', 'What moved Net value', 'Months', 'Where DeFiMon can’t look', 'Expected and earned from rates', 'Rates by position, each month', 'Net value by network', 'Wallet rebuilt at each month start', 'Transactions']) expect(html).toContain(heading);
    expect(html).toContain('Nov 2026');
    expect(html).toContain('1–16 Dec 2026');
    expect(html).toContain('$1,100');
    expect(html).toContain('Other');
    // Unpriced is shown as Unavailable, never as $0.
    expect(html).not.toContain('wstETH</small></td><td class="numeric">$0');
    // Every line has its evidence; lines without an amount are left out.
    expect(html).toContain('Estimated from prices'); expect(html).not.toContain('Option premiums');
    expect(html).toContain('Without rewards, which can stop at any time: +$73.00');
  });
  it('says so when a report was made before the statement existed', () => {
    const html = show(report());
    expect(html).toContain('made with the earlier rules'); expect(html).not.toContain('What you earned and what it cost'); expect(html).toContain('Net value by network');
  });
  it('adds the months up, line by line, and keeps cancelling gaps apart', () => {
    const r = full(), p = periodStatement(r.statement!, r.columns);
    expect(p).toMatchObject({ opening: 1000, closing: 1100, rounding: 0, unclassifiedIn: 2, unclassifiedOut: -5, lines: { 'deposit-interest': 120, price: 130 }, evidence: { 'deposit-interest': 'calculated', gas: 'measured' } });
    expect(p.totals).toMatchObject({ operatingIncome: 150, operatingExpenses: -67, netOperating: 83, realized: 10, netIncome: 93, unrealized: 130, totalPnl: 223, external: -80, unseen: -40, notClassified: -3 });
    r.statement![1]!.closing = 1099.97; expect(periodStatement(r.statement!, r.columns).rounding).toBe(-0.03);
  });
  it('weighs money moved in or out by the days it was there', () => {
    const r = full(), nov = selectPeriod(r, '2026-11'), one = periodStatement(nov.statement!, nov.columns);
    // $100 left 15 days before the end of a month of 30 days: 1,000 − 1,500 dollar-days / 30 = $950 at work.
    expect(one.ownMoney).toBeCloseTo(950, 6); expect(one.returnPct).toBeCloseTo(300 / 950 * 100, 6); expect(one.averageApr).toBeCloseTo(65 * 365 / 30 / 950 * 100, 6);
    const all = periodStatement(r.statement!, r.columns), days = (Date.parse(r.columns[2]!) - Date.parse(r.columns[0]!)) / 86_400_000;
    expect(all.ownMoney).toBeCloseTo(1000 + (-1500 - 100 * (days - 30) - 200) / days, 6);
    // The average APR counts the money that was there: December starts again from its own opening value.
    const dec = days - 30, atWork = 950 * 30 + r.statement![1]!.opening * dec + r.statement![1]!.flowDays!; expect(all.averageMoney).toBeCloseTo(atWork / days, 6);
    expect(all.averageApr).toBeCloseTo(all.totals.netOperating * 365 / atWork * 100, 6); expect(all.aprWithoutRewards).toBeCloseTo((all.totals.netOperating - all.lines.rewards!) * 365 / atWork * 100, 6);
    expect(all.totalApr).toBeCloseTo(all.totals.totalPnl * 365 / atWork * 100, 6);
    // Too few days for a yearly rate.
    const december = selectPeriod(r, '2026-12'), short = periodStatement(december.statement!, december.columns); expect(short.days).toBeLessThan(28); expect(short.averageApr).toBeNull(); expect(short.totalApr).toBeNull(); expect(short.returnPct).not.toBeNull();
    // No percentage without own money, or when an older report does not say when the money moved.
    expect(periodStatement([{ ...r.statement![0]!, opening: -50 }], nov.columns).returnPct).toBeNull();
    const { flowDays: _, ...old } = r.statement![0]!; expect(periodStatement([old], nov.columns).returnPct).toBeNull();
  });
  it('lists positions from most earned to most lost, over the whole period', () => {
    const [first, second] = periodPositions(positionStatements(), ['2026-11', '2026-12']);
    expect(first).toMatchObject({ label: 'Aave v3 Core', result: 193, opening: 600, closing: 793, earned: 130, costs: -67, prices: 130, coins: { owned: ['wstETH'], owed: ['USDC', 'USDT'] } });
    expect(second).toMatchObject({ location: 'wallet', result: 30, paidIn: -120, difference: -3 });
    // A position that was closed before the period ended has no closing value.
    expect(periodPositions(positionStatements().filter(p => p.month === '2026-11'), ['2026-11', '2026-12'])[0]!.closing).toBe(0);
  });
  it('checks what the wallet has and what it earned apart', () => {
    const r = full(), states = (x: WalletMonthsReport, period = 'all') => reportChecks(x, selectPeriod(x, period)).map(c => c.state);
    expect(states(r)).toEqual(['unavailable', 'checked', 'unavailable']);
    r.closing = { overviewUsd: 1100, replayUsd: 1100, differenceUsd: 0, valuedAt: r.anchor.savedAt, fallback: false, partial: false, closingOnly: [], unavailable: [] };
    expect(states(r)).toEqual(['checked', 'checked', 'unavailable']);
    // A correct balance does not prove the earnings: two gaps that cancel still count.
    Object.assign(r.statement![0]!, { unclassifiedIn: 400, unclassifiedOut: -400 });
    expect(states(r)).toEqual(['checked', 'partly', 'unavailable']); expect(states(r, '2026-12')).toEqual(['checked', 'checked', 'unavailable']); expect(reportChecks(r, r)[1]!.why).toBe('$800.00 in Nov 2026 could not be explained.');
    r.closing.partial = true; expect(states(r)[0]).toBe('partly');
    delete r.coverage.measured; expect(states(r)[1]).toBe('unavailable');
  });
});

describe('GET /api/wallet-history/:address/months and /ledger', () => {
  let server: Server, base: string;
  let progressBody: unknown = null;
  const progress = vi.fn(async () => progressBody as never);
  const months = vi.fn(async (a: string) => a === address ? report() : null), ledger = vi.fn(async () => ({ version: 1 as const, address, generatedAt: '', rows: [] }));
  const recent = vi.fn(async (r: { address: string; to: string }) => ({ address: r.address, since: r.to, checkedAt: '2026-12-17T10:00:00.000Z', rows: [{ time: '2026-12-17T09:00:00.000Z', network: 'ethereum' as const, hash: '0xab', category: 'Spam', valueUsd: 0, changes: '', notes: 'Only spam tokens moved, by another address.' }], failedNetworks: [] }));
  beforeAll(async () => {
    server = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, null, null, { months, ledger, progress }, recent as never).listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const a = server.address(); if (!a || typeof a === 'string') throw new Error(); base = `http://127.0.0.1:${a.port}`;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  it('returns the report, caches it, 404s for wallets not rebuilt, and rejects invalid wallets', async () => {
    const r = await fetch(`${base}/api/wallet-history/0x5cA1ab1e0000000000000000000000000000beef/months`);
    expect(r.status).toBe(200);
    expect((await r.json()).months).toHaveLength(2);
    await fetch(`${base}/api/wallet-history/${address}/months`);
    expect(months).toHaveBeenCalledTimes(1);
    expect((await fetch(`${base}/api/wallet-history/0x1111111111111111111111111111111111111111/months`)).status).toBe(404);
    expect((await fetch(`${base}/api/wallet-history/${address}/ledger`)).status).toBe(200);
    expect((await fetch(`${base}/api/wallet-history/0x123/months`)).status).toBe(400);
  });
  it('serves rebuild progress, and drops the cached report once a rebuild finished after it was read', async () => {
    expect((await fetch(`${base}/api/wallet-history/${address}/progress`)).status).toBe(404);
    await fetch(`${base}/api/wallet-history/${address}/months`);
    const calls = months.mock.calls.length;
    await new Promise(r => setTimeout(r, 10));
    progressBody = { version: 1, address, status: 'done', startedAt: '2026-12-17T12:00:00.000Z', updatedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), from: '2026-08-01T00:00:00.000Z', step: 'Finished', percent: 100, networks: [] };
    const original = Date.now; Date.now = () => original() + 11_000;
    try {
      const r = await fetch(`${base}/api/wallet-history/${address}/progress`);
      expect(r.status).toBe(200); expect((await r.json()).percent).toBe(100);
      await fetch(`${base}/api/wallet-history/${address}/months`);
      expect(months.mock.calls.length).toBe(calls + 1);
    } finally { Date.now = original; }
  });
  it('reads transactions after the daily rebuild once per wallet (cached), 404 when the wallet is not rebuilt', async () => {
    const r = await fetch(`${base}/api/wallet-history/${address}/recent`);
    expect(r.status).toBe(200);
    const body = await r.json();
    expect(body.since).toBe(report().to); expect(body.rows[0]).toMatchObject({ category: 'Spam' });
    await fetch(`${base}/api/wallet-history/${address}/recent`);
    expect(recent).toHaveBeenCalledTimes(1);
    expect((await fetch(`${base}/api/wallet-history/0x1111111111111111111111111111111111111111/recent`)).status).toBe(404);
  });
});

describe('Wallet months store', () => {
  it('reads the report from Drive and rejects other files', async () => {
    const files = new Map([[walletMonthsName(address), JSON.stringify(report())]]);
    const store = createWalletMonthsStore({ find: async n => files.has(n) ? { id: n, version: '1' } : null, download: async id => files.get(id)! });
    expect((await store.months(address))?.months).toHaveLength(2);
    expect(await store.months('0x0000000000000000000000000000000000000001')).toBeNull();
    expect(() => parseWalletMonths({ version: 99 })).toThrow();
  });
});

describe('History period reconciliation', () => {
  it('cuts every table to the chosen month, and still knows the earlier Net income', () => {
    const data = { ...report(), statement: statement(), positionStatements: positionStatements() };
    const dec = selectPeriod(data,'2026-12');
    expect(dec.positionRates).toHaveLength(0);
    expect(dec.statement!.map(m => m.month)).toEqual(['2026-12']); expect(dec.positionStatements).toHaveLength(2);
    expect(dec.holdings[0].usd).toEqual([1175,null]);
    expect(dec.netValueByChain[0].other).toEqual([25,0]);
    expect(dec.columns).toEqual(data.columns.slice(1));
    expect(earlierNetIncome(data)).toBeNull();
    for (const m of data.months) m.pnl = { operatingIncome: 105, operatingExpenses: -45, netOperating: 60, gas: -5, execution: -30, liquidation: 0, released: 10, closedPools: 20, openPools: 0, realized: 0, unrealized: 240, total: m.market + 50, deposits: 0, withdrawals: -100, internalVolume: 0, unresolved: 0 };
    expect(earlierNetIncome(data)).toBe(100);
  });
});

describe('Wallet overview closing valuation', () => {
  const portfolio = {
    address, updatedAt: report().anchor.savedAt, protocols: [],
    wallets: ['Ethereum','Avalanche'].map((chain,i) => ({
      chain, status:'ok', pricedValueUsd: i ? 50 : 1150, unpricedCount:0,
      tokens:[{address:'native',symbol:i ? 'AVAX' : 'ETH',balance:1,valueUsd:i ? 50 : 1150}],
    })),
  } as unknown as Portfolio;
  it('changes only the closing valuation and keeps changes of coverage out of performance', () => {
    const r: WalletMonthsReport = { ...report(), statement: statement() }, before = periodStatement(r.statement!, r.columns);
    closeAtOverview(r,portfolio,null);
    expect(periodStatement(r.statement!, r.columns)).toMatchObject({closing:1200,adjustment:50,closingOnly:50,totals:before.totals,rounding:0});
    expect(r.closing).toMatchObject({differenceUsd:0,closingOnly:['avalanche'],fallback:true});
    expect(r.holdings.find(h => h.symbol === 'AVAX')?.usd).toEqual([null,null,50]);
    expect(selectPeriod(r,'2026-11').months).toEqual([report().months[0]]);
    const html = renderToStaticMarkup(createElement(MonthsReport,{report:r}));
    expect(html).toContain('older saved snapshot');
    expect(html).toContain('2026-12-16 21:34:35 UTC');
    expect(html).toContain('Wallet overview reconciliation');
  });
  /** Trading 300, vaults 250, staked 50 USDC on Hyperliquid's own exchange, at $1 each. */
  const onHyperliquid = (extra: object = {}) => ({ ...portfolio, hyperliquid: { status: 'ok', updatedAt: portfolio.updatedAt, warnings: [], usdcUsd: 1, accounts: [{
    address, name: null, mode: 'separate', perpUsdc: 300, perps: [], pools: [], balances: [], loans: [], loanHealthFactor: null, vaults: [{ address: '0x1', name: 'HLP', equityUsdc: 250 }],
    staked: { amount: 2, leaving: 0, valueUsdc: 50 }, margin: null, netUsdc: 600, unpriced: 0, officialUsdc: null }], ...extra } }) as unknown as Portfolio;
  it('keeps money on Hyperliquid’s exchange apart from Ethereum and never calls it a gain', () => {
    const r: WalletMonthsReport = { ...report(), statement: statement() }, before = periodStatement(r.statement!, r.columns);
    closeAtOverview(r, onHyperliquid(), null);
    expect(r.closing).toMatchObject({ overviewUsd: 1800, differenceUsd: 0, closingOnly: ['avalanche', 'hyperliquid'], unavailable: [] });
    expect(r.netValueByChain.map(c => [c.network, c.values.at(-1)])).toEqual([['ethereum', 1150], ['avalanche', 50], ['hyperliquid', 600]]);
    expect(r.holdings.filter(h => h.network === 'hyperliquid').map(h => [h.label, h.usd])).toEqual([['Trading account and coins', [null, null, 300]], ['Vaults', [null, null, 250]], ['Staked HYPE', [null, null, 50]]]);
    // 50 on Avalanche and 600 on Hyperliquid have no earlier value; only the other 50 is a difference in valuation.
    const p = periodStatement(r.statement!, r.columns);
    expect(p).toMatchObject({ closing: 1800, closingOnly: 650, adjustment: 50, rounding: 0, totals: before.totals });
    expect(reportProblems(r).filter(x => x.kind === 'lines' || x.kind === 'overview')).toEqual([]);
    const seen = past(r)!; expect(change(seen)).toBe('Up $150 from 1 Nov 2026 to 16 Dec'); expect(leftOut(seen)).toBe('$650 on Avalanche and Hyperliquid has no history yet, so it is not in this change.');
    expect(seen.why.reduce((s, l) => s + l.usd, 0)).toBeCloseTo(150, 2);
    const html = renderToStaticMarkup(createElement(MonthsReport, { report: r }));
    expect(html).toContain('Closing balances only · Avalanche, Hyperliquid'); expect(html).toContain('Counted for the first time, without a history'); expect(html).toContain('The change leaves out $650.00 without a history: Avalanche, Hyperliquid');
  });
  it('says so when Hyperliquid could not be read, and never as $0', () => {
    const r = report(); closeAtOverview(r, onHyperliquid({ status: 'error', accounts: [] }), null);
    expect(r.closing).toMatchObject({ overviewUsd: 1200, partial: true, closingOnly: ['avalanche'], unavailable: ['hyperliquid'] });
    expect(renderToStaticMarkup(createElement(MonthsReport, { report: r }))).toContain('<th scope="row">Hyperliquid</th><td class="numeric">Not rebuilt</td><td class="numeric">Not rebuilt</td><td class="numeric">Unavailable</td>');
    const unused = report(); closeAtOverview(unused, onHyperliquid({ accounts: [] }), null); expect(unused.netValueByChain.some(c => c.network === 'hyperliquid')).toBe(false);
  });
  it('rejects another wallet, another valuation time or an unknown total', () => {
    for (const changed of [{address:'different'}, {updatedAt:'2026-12-17'}, {wallets:[]}])
      expect(() => closeAtOverview(report(),{...portfolio,...changed},null)).toThrow();
  });
  it('retries stale API successes and rejects a cached check older than the published balance', async () => {
    const now = Date.parse('2026-12-18T10:27:00Z');
    const stamps = ['2026-12-17T09:59:21Z', '2026-12-18T10:22:00Z', '2026-12-18T10:27:00Z'];
    const fetcher: typeof fetch = async input => Response.json(String(input).includes('rewards')
      ? { address, status:'ok', networks:[] } : {...portfolio, updatedAt: stamps.shift()});
    const result = await freshCheck(address,fetcher,['https://one.test'],async()=>{},now - 60_000,()=>now);
    expect(result?.savedAt).toBe('2026-12-18T10:27:00Z');
    expect(stamps).toHaveLength(0);
  });
  it('protects both Drive files even when a later job generates an older valuation', async () => {
    const candidate = report();
    candidate.anchor.file = 'fresh wallet check';
    candidate.anchor.savedAt = '2026-12-17T09:59:21.000Z';
    candidate.generatedAt = '2026-12-18T10:39:40.829Z';
    closeAtOverview(candidate, {...portfolio, updatedAt:candidate.anchor.savedAt}, null);
    const previous = report();
    previous.anchor.savedAt = '2026-12-18T07:28:07.000Z';
    const store = {
      find: async (name:string) => ({ id:name, version:'1' }),
      download: async () => JSON.stringify(previous),
      upload: vi.fn(async () => ({id:'unused'})), update: vi.fn(async () => {}),
    };
    const ledger = { version:1 as const, address, generatedAt:candidate.generatedAt, rows:[] };
    await expect(publishHistory(store, candidate, ledger)).rejects.toThrow('newer History');
    candidate.anchor.file = 'google-drive:old.json';
    await expect(publishHistory(store, candidate, ledger)).rejects.toThrow('fresh');
    expect(store.update).not.toHaveBeenCalled();
    expect(store.upload).not.toHaveBeenCalled();
    candidate.anchor.file = 'fresh wallet check';
    previous.anchor.savedAt = '2026-12-16T07:28:07.000Z';
    await publishHistory(store, candidate, ledger);
    expect(store.update).toHaveBeenCalledTimes(2);
    expect(renderToStaticMarkup(createElement(MonthsReport,{report:candidate}))).toContain('Last successful fresh valuation</strong> · 2026-12-17 09:59:21 UTC');
  });
  it('watchdog catches missed and fallback runs, and skips wallets already refreshed for this UTC day', () => {
    const r = report(), start = Date.parse(r.from);
    const due = dailyDeadline(Date.parse('2026-12-16T19:17:00Z'));
    expect(due).toBe(Date.parse('2026-12-16T01:17:00Z'));
    expect(dailyDeadline(Date.parse('2026-12-17T00:30:00Z'))).toBe(due);
    expect(needsRebuild(undefined,due,start)).toBe(true);
    expect(needsRebuild(r,due,start)).toBe(true);
    r.anchor.file = 'fresh wallet check';
    expect(needsRebuild(r,due,start)).toBe(false);
    expect(needsRebuild(r,due,start-1)).toBe(true);
    expect(needsRebuild(r,due+86_400_000,start)).toBe(true);
  });
  it('tries alternate servers and keeps rewards from the successful attempt', async () => {
    const urls: string[] = [];
    const fetcher: typeof fetch = async input => {
      const url = new URL(String(input));
      if (url.pathname.includes('rewards')) return Response.json({address,status:'ok',networks:[],source:url.host});
      urls.push(url.host);
      return urls.length === 1 ? new Response(null,{status:503}) : Response.json({...portfolio, updatedAt:new Date().toISOString()});
    };
    const result = await freshCheck(address,fetcher,['https://one.test','https://two.test'],async()=>{});
    expect(urls).toEqual(['one.test','two.test']);
    expect(result?.rewards).toMatchObject({source:'two.test'});
  });
  it('exhausts retries and returns no valuation when all reads fail', async () => {
    const fetcher = vi.fn(async () => Response.json({...portfolio,updatedAt:new Date().toISOString(),wallets:[]}));
    expect(await freshCheck(address,fetcher,['https://one.test'],async()=>{})).toBeNull();
    expect(fetcher).toHaveBeenCalledTimes(6);
  });
});
