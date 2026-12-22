import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { createApp } from '../server/app';
import { createHistorySummaryStore } from '../server/history-summary-store';
import { combinedExample } from '../src/example';
import { compactPortfolio, compactRewards } from '../src/wallet-snapshot-compact';
import { portfolio as aprPortfolioFn, rewards as aprRewardsFn } from './fixtures/merkl-apr';
const aprPortfolio = aprPortfolioFn(), aprRewards = aprRewardsFn();
import { merklExample } from '../src/merkl-example';
import { applyMerklApr } from '../src/merkl-rates';
import { overviewProtocols } from '../src/risk-assessment';
import { portfolioTotals } from '../src/portfolio-totals';
import { chartPoints, extraIssues, standingIssues, historySummaryName, isSnapshotFileFor, mergeHistorySummary, metricChange, parseHistorySummary, summarizeSnapshot, type HistoryPoint } from '../src/history-summary';
import type { Portfolio } from '../src/types';

const address = combinedExample.address.toLowerCase();
const snapshot = (portfolio: Portfolio = structuredClone(combinedExample), savedAt = '2026-12-15T10:00:00.000Z') => ({ address, savedAt, reason: 'scheduled' as const, portfolio, rewards: structuredClone(merklExample) });
const point = (savedAt: string, netValueUsd: number | null, partial = false): HistoryPoint => ({ file: `${address}-${savedAt.replace(/:/g, '-').replace('.', '-')}.json`, savedAt, reason: 'scheduled', netValueUsd, suppliedUsd: null, borrowedUsd: null, monthlyNplUsd: null, apr: null, lowestHealthFactor: null, partial, issues: partial ? ['Euler · Base: not fully checked'] : [], positions: [] });

describe('History summary points', () => {
  it('uses exactly the Wallet overview arithmetic for Net value, NPL and APR', () => {
    const p = summarizeSnapshot(snapshot(), 'a.json');
    const full = applyMerklApr(structuredClone(combinedExample), merklExample).portfolio;
    const totals = portfolioTotals({ ...full, protocols: overviewProtocols(full.protocols) }, merklExample);
    expect(p.netValueUsd).toBeCloseTo(totals.netPortfolioValue!, 2);
    expect(p.monthlyNplUsd).toBeCloseTo(totals.totalInterest!.nplUsd!, 2);
    expect(p.apr).toBeCloseTo(totals.totalInterest!.nplUsd! * 12 / totals.netPortfolioValue!, 5);
    expect(p.positions.length).toBeGreaterThan(0);
    expect(p.positions.every(x => x.key.includes(':'))).toBe(true);
  });
  it('keeps Merkl APR in a saved (compact) snapshot, so NPL matches Wallet overview', () => {
    const live = summarizeSnapshot({ version: 3, address: aprPortfolio.address, savedAt: '2026-12-16T05:00:00.000Z', reason: 'manual', portfolio: structuredClone(aprPortfolio), rewards: structuredClone(aprRewards) }, 'live.json');
    const saved = summarizeSnapshot({ version: 3, address: aprPortfolio.address, savedAt: '2026-12-16T05:00:00.000Z', reason: 'manual', portfolio: compactPortfolio(structuredClone(aprPortfolio)), rewards: compactRewards(structuredClone(aprRewards)) }, 'saved.json');
    expect(aprRewards.opportunities?.length).toBeGreaterThan(0);
    expect(saved.monthlyNplUsd).toBe(live.monthlyNplUsd);
    expect(saved.apr).toBe(live.apr);
  });
  it('older snapshots saved without Merkl campaigns show NPL and APR as unavailable, not without Merkl', () => {
    const { opportunities: _o, ...lost } = structuredClone(aprRewards);
    const p = summarizeSnapshot({ version: 2, address: aprPortfolio.address, savedAt: '2026-12-15T05:00:00.000Z', reason: 'scheduled', portfolio: structuredClone(aprPortfolio), rewards: lost }, 'old.json');
    expect(p.monthlyNplUsd).toBeNull(); expect(p.apr).toBeNull(); expect(p.netValueUsd).not.toBeNull();
    expect(p.positions.every(x => x.monthlyNplUsd === null && x.apr === null)).toBe(true);
    expect(p.issues.join(' ')).toContain('Merkl reward rates were not saved');
  });
  it('older snapshots borrow Merkl campaigns from the latest save that has them, labelled as an estimate', () => {
    const { opportunities, ...lost } = structuredClone(aprRewards);
    const live = summarizeSnapshot({ version: 3, address: aprPortfolio.address, savedAt: '2026-12-16T05:00:00.000Z', reason: 'manual', portfolio: structuredClone(aprPortfolio), rewards: structuredClone(aprRewards) }, 'live.json');
    const p = summarizeSnapshot({ version: 2, address: aprPortfolio.address, savedAt: '2026-12-15T05:00:00.000Z', reason: 'scheduled', portfolio: structuredClone(aprPortfolio), rewards: lost }, 'old.json', opportunities);
    expect(p.monthlyNplUsd).toBe(live.monthlyNplUsd); expect(p.apr).toBe(live.apr);
    expect(p.issues).toContain('Merkl reward rates estimated from the latest save that has them');
  });
  it('marks an incomplete check as partial with the reason, and never turns unknown into zero', () => {
    const broken = structuredClone(combinedExample);
    broken.protocols[0] = { ...broken.protocols[0], status: 'error', message: 'RPC timeout', positions: [] };
    const p = summarizeSnapshot(snapshot(broken), 'b.json');
    expect(p.partial).toBe(true);
    expect(p.issues.join(' ')).toContain(broken.protocols[0].name);
  });
  it('lowest health factor ignores positions without borrowing', () => {
    const p = summarizeSnapshot(snapshot(), 'c.json');
    const borrowing = p.positions.filter(x => x.healthFactor !== null && x.risk !== 'no-debt').map(x => x.healthFactor!);
    if (borrowing.length) expect(p.lowestHealthFactor).toBe(Math.min(...borrowing));
  });
});

describe('History summary file', () => {
  it('merges new points by file name, oldest first, and validates', () => {
    const a = point('2026-12-15T10:00:00.000Z', 100), b = point('2026-12-15T11:00:00.000Z', 110);
    const first = mergeHistorySummary(null, address, [b], new Date('2026-12-15T12:00:00Z'));
    const merged = mergeHistorySummary(first, address, [a, { ...b, netValueUsd: 111 }]);
    expect(merged.points.map(p => p.netValueUsd)).toEqual([100, 111]);
    expect(parseHistorySummary(JSON.parse(JSON.stringify(merged)))).toEqual(merged);
    expect(() => parseHistorySummary({ ...merged, points: [{ ...a, netValueUsd: 'x' }] })).toThrow();
  });
  it('changes include partial snapshots, which show what could be checked', () => {
    const points = [point('2026-12-15T10:00:00.000Z', 100), point('2026-12-15T11:00:00.000Z', 40, true), point('2026-12-15T12:00:00.000Z', 120)];
    expect(metricChange(points, 'netValueUsd')).toMatchObject({ now: 120, start: 100, change: 20, lowValue: 40, highValue: 120 });
  });
  it('names standing gaps once and flags only extra gaps per snapshot', () => {
    const standing = (savedAt: string, net: number, extra: string[] = []) => ({ ...point(savedAt, net, true), issues: ['Wallet tokens · Base: not fully checked', ...extra] });
    const points = [standing('2026-12-15T10:00:00.000Z', 100), standing('2026-12-15T11:00:00.000Z', 40, ['Morpho · Avalanche: not fully checked']), standing('2026-12-15T12:00:00.000Z', 120), point('2026-12-15T13:00:00.000Z', 130)];
    const gaps = standingIssues(points);
    expect([...gaps]).toEqual(['Wallet tokens · Base: not fully checked']);
    expect(points.map(p => extraIssues(p, gaps).length)).toEqual([0, 1, 0, 0]);
    expect(chartPoints(points)).toHaveLength(4);
  });
  it('recognizes only this wallet’s snapshot file names', () => {
    expect(isSnapshotFileFor(address, `${address}-2026-12-15T10-00-00-000Z.json`)).toBe(true);
    expect(isSnapshotFileFor(address, historySummaryName(address))).toBe(false);
    expect(isSnapshotFileFor(address, `0x${'2'.repeat(39)}3-2026-12-15T10-00-00-000Z.json`)).toBe(false);
  });
  it('the Drive store refuses a write when the file changed since it was read', async () => {
    const files = new Map<string, { id: string; version: string; body: string }>();
    const drive = { find: vi.fn(async (name: string) => files.get(name) ?? null), download: vi.fn(async (id: string) => [...files.values()].find(f => f.id === id)!.body), upload: vi.fn(async (name: string, body: string) => { files.set(name, { id: name, version: '1', body }); return { id: name }; }), update: vi.fn(async (id: string, body: string) => { const f = files.get(id)!; files.set(id, { ...f, version: String(Number(f.version) + 1), body }); }) };
    const store = createHistorySummaryStore(drive);
    const summary = mergeHistorySummary(null, address, [point('2026-12-15T10:00:00.000Z', 100)]);
    expect(await store.write(summary, null)).toBe('ok');
    const read = await store.read(address);
    expect(read?.summary.points).toHaveLength(1);
    expect(await store.write(summary, null)).toBe('conflict');
    expect(await store.write(summary, read!.version)).toBe('ok');
  });
});

describe('GET /api/wallet-history/:address/summary', () => {
  let server: Server, base: string;
  const read = vi.fn(async () => ({ summary: mergeHistorySummary(null, address, [point('2026-12-15T10:00:00.000Z', 100)]), version: '1' }));
  beforeAll(async () => {
    server = createApp(undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, null, { read, write: vi.fn() }).listen(0, '127.0.0.1');
    await new Promise<void>(resolve => server.once('listening', resolve));
    const a = server.address(); if (!a || typeof a === 'string') throw new Error(); base = `http://127.0.0.1:${a.port}`;
  });
  afterAll(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  it('returns the saved points, caches them, and rejects invalid wallets', async () => {
    const r1 = await fetch(`${base}/api/wallet-history/${combinedExample.address}/summary`);
    expect(r1.status).toBe(200);
    expect((await r1.json()).points[0].netValueUsd).toBe(100);
    await fetch(`${base}/api/wallet-history/${combinedExample.address}/summary`);
    expect(read).toHaveBeenCalledTimes(1);
    expect((await fetch(`${base}/api/wallet-history/0x123/summary`)).status).toBe(400);
  });
});
