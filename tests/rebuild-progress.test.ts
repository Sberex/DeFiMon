import { isRebuildActive } from '../src/wallet-months';
import { describe, expect, it } from 'vitest';
import { createProgressTracker } from '../server/tx-history/progress';

describe('rebuild progress tracker', () => {
  it('keeps quiet jobs active through the workflow limit and releases abandoned runs', () => {
    const tracker = createProgressTracker('0xabc', ['ethereum'], 0, () => 0);
    tracker.event({ stage: 'prices' });
    expect(isRebuildActive(tracker.snapshot(), 350 * 60_000)).toBe(true);
    expect(isRebuildActive(tracker.snapshot(), 360 * 60_000)).toBe(false);
    tracker.finish(true);
    expect(isRebuildActive(tracker.snapshot(), 1000)).toBe(false);
  });
  it('moves through networks, prices, rebuild and report, and reaches 100% only when finished', () => {
    let now = Date.parse('2026-12-17T13:00:00.000Z');
    const t = createProgressTracker('0xABC', ['ethereum', 'plasma'], Date.parse('2026-08-01T00:00:00.000Z') / 1000, () => now);
    expect(t.snapshot()).toMatchObject({ status: 'running', percent: 0, from: '2026-08-01T00:00:00.000Z', address: '0xabc' });
    t.event({ stage: 'scan', network: 'ethereum', done: 10, total: 20 });
    expect(t.snapshot().step).toBe('Ethereum: finding transactions (10 of 20)');
    expect(t.snapshot().percent).toBe(11); // 0.25 of Ethereum's half of 85%
    t.event({ stage: 'receipts', network: 'plasma', done: 50, total: 100 });
    const mid = t.snapshot();
    expect(mid.networks.map(n => n.step)).toEqual(['done', 'receipts']);
    expect(mid.percent).toBe(70);
    t.event({ stage: 'prices' }); expect(t.snapshot().percent).toBe(85);
    t.event({ stage: 'report' }); expect(t.snapshot().percent).toBe(95);
    now += 60_000; t.finish(true);
    expect(t.snapshot()).toMatchObject({ status: 'done', percent: 100, finishedAt: '2026-12-17T13:01:00.000Z' });
  });
  it('records a failure in plain words', () => {
    const t = createProgressTracker('0xabc', ['base'], 0);
    t.finish(false, 'The rebuild stopped with an error; the previous history stays on the page.');
    expect(t.snapshot()).toMatchObject({ status: 'failed', step: 'Failed', error: expect.stringContaining('previous history stays') });
  });
});
