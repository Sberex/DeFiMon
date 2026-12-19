import { closeAtOverview } from '../server/tx-history/closing';
import { dailyDeadline, needsRebuild, publishHistory } from '../scripts/history-publication';
import { freshCheck } from '../scripts/history-check';
import type { Portfolio } from '../src/types';
import { incomeParts, periodTotals, selectPeriod } from '../src/history-period';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createApp } from '../server/app';
import { createWalletMonthsStore } from '../server/wallet-months-store';
import { MonthsReport } from '../src/WalletMonths';
import { WALLET_MONTHS_VERSION, parseWalletMonths, walletMonthsName, type WalletMonthsReport } from '../src/wallet-months';

const address = '0x5929d94eb4c41d91955154465a58a531ad4cf7b8';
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
  it('shows every approved section with the report figures', () => {
    const html = renderToStaticMarkup(createElement(MonthsReport, { report: report() }));
    for (const heading of ['What moved Net value', 'Months', 'Expected and earned, by month', 'Rates by position, each month', 'Net value by network', 'Wallet rebuilt at each month start', 'Transactions']) expect(html).toContain(heading);
    expect(html).toContain('Nov 2026');
    expect(html).toContain('1–16 Dec 2026');
    expect(html).toContain('$1,100');
    expect(html).toContain('Other');
    // Unpriced is shown as Unavailable, never as $0.
    expect(html).not.toContain('wstETH</small></td><td class="numeric">$0');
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
    const r = await fetch(`${base}/api/wallet-history/0x5929D94eb4C41D91955154465a58a531Ad4CF7b8/months`);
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
  it('separates closed pool results from rewards and keeps independent rounding visible', () => {
    const data = report();
    const m = data.months[0];
    m.income.rewards = 25;
    m.income.swapsAndGas = -35;
    m.pnl = { operatingIncome: 105, operatingExpenses: -45, netOperating: 60, gas: -5,
      execution: -30, liquidation: 0, released: 10, closedPools: 20, openPools: 0,
      realized: 0, unrealized: 240, total: 300, deposits: 0, withdrawals: -100, internalVolume: 0, unresolved: 0 };
    expect(incomeParts(m)).toEqual({rates:60, rewards:5, costs:-5, trading:-10, difference:0, income:50});
    data.months[1].netValueEnd = 1099.97;
    expect(periodTotals(data.months)).toMatchObject({pnl:300, income:100, market:200, difference:-0.03});
    const dec = selectPeriod(data,'2026-12');
    expect(dec.positionRates).toHaveLength(0);
    expect(dec.holdings[0].usd).toEqual([1175,null]);
    expect(dec.netValueByChain[0].other).toEqual([25,0]);
    expect(dec.columns).toEqual(data.columns.slice(1));
  });
});

describe('Wallet Overview closing valuation', () => {
  const portfolio = {
    address, updatedAt: report().anchor.savedAt, protocols: [],
    wallets: ['Ethereum','Avalanche'].map((chain,i) => ({
      chain, status:'ok', pricedValueUsd: i ? 50 : 1150, unpricedCount:0,
      tokens:[{address:'native',symbol:i ? 'AVAX' : 'ETH',balance:1,valueUsd:i ? 50 : 1150}],
    })),
  } as unknown as Portfolio;
  it('changes only the closing valuation and keeps changes of coverage out of performance', () => {
    const r = report(), before = periodTotals(r.months);
    closeAtOverview(r,portfolio,null);
    expect(periodTotals(r.months)).toMatchObject({end:1200,adjustment:100,pnl:before.pnl,income:before.income,difference:0});
    expect(r.closing).toMatchObject({differenceUsd:0,closingOnly:['avalanche'],fallback:true});
    expect(r.holdings.find(h => h.symbol === 'AVAX')?.usd).toEqual([null,null,50]);
    expect(selectPeriod(r,'2026-11').months).toEqual([report().months[0]]);
    const html = renderToStaticMarkup(createElement(MonthsReport,{report:r}));
    expect(html).toContain('older saved snapshot');
    expect(html).toContain('2026-12-16 21:34:35 UTC');
    expect(html).toContain('Wallet Overview reconciliation');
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
