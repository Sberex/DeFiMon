import { afterEach, expect, it, vi } from 'vitest';
import { snapshot } from './fixtures/cookbook';

async function withThreshold(percent: number) {
  vi.resetModules();
  vi.doMock('../config/config.json', () => ({ default: { cookbook: { minimumAprPercent: percent, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 }, testCases: { minimumPositions: 3 } } }));
  return import('../src/cookbook');
}
afterEach(() => { vi.doUnmock('../config/config.json'); vi.resetModules(); });

it('applies a changed config threshold to capture, legacy snapshots, summaries and merging', async () => {
  const old = await withThreshold(14);
  const saved = old.updateCookbook(old.emptyCookbook(), snapshot(.2));
  const higher = await withThreshold(25);
  // The old file remains readable even though its threshold metadata differs.
  const loaded = higher.parseCookbook(saved);
  expect(higher.cookbookPositions(loaded)).toEqual([]);
  expect(higher.cookbookSuppliedAssets(higher.cookbookPositions(loaded))).toEqual([]);
  expect(higher.cookbookPositions(higher.updateCookbook(higher.emptyCookbook(), snapshot(.25)))).toEqual([]);
  expect(higher.cookbookPositions(higher.updateCookbook(higher.emptyCookbook(), snapshot(.26)))).toHaveLength(1);
  expect(higher.mergeCookbooks(loaded, higher.emptyCookbook()).minimumApr).toBe(.25);
  expect(higher.updateCookbook(loaded, snapshot(.3)).minimumApr).toBe(.25);
  const lower = await withThreshold(12.5);
  expect(lower.cookbookPositions(lower.parseCookbook(saved))).toHaveLength(1);
  expect(lower.cookbookPositions(lower.updateCookbook(lower.emptyCookbook(), snapshot(.125)))).toEqual([]);
  expect(lower.cookbookPositions(lower.updateCookbook(lower.emptyCookbook(), snapshot(.13)))).toHaveLength(1);
});

it('validates the setting and supports zero without a hidden 14% fallback', async () => {
  const { parseAppConfig } = await import('../src/app-config');
  for (const value of [null, {}, { cookbook: {} }, ...[-1, Infinity, NaN, '14', null].map(minimumAprPercent => ({ cookbook: { minimumAprPercent } }))]) {
    expect(() => parseAppConfig(value)).toThrow('cookbook.minimumAprPercent');
  }
  const pegged = { minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 };
  for (const key of ['savingsEthMinimumAprPercent', 'savingsBtcMinimumAprPercent'] as const) {
    for (const bad of [undefined, -1, Infinity, NaN, '5', null]) expect(() => parseAppConfig({ cookbook: { ...pegged, [key]: bad }, testCases: { minimumPositions: 3 } })).toThrow(`cookbook.${key}`);
  }
  expect(parseAppConfig({ cookbook: pegged, testCases: { minimumPositions: 3 } }).cookbook).toEqual(pegged);
  const zero = await withThreshold(0);
  expect(zero.COOKBOOK_MIN_APR).toBe(0);
  expect(zero.cookbookPositions(zero.updateCookbook(zero.emptyCookbook(), snapshot(.01)))).toHaveLength(1);
  expect(() => zero.parseCookbook({ ...zero.emptyCookbook(), minimumApr: '14' })).toThrow();
});

it('takes the smallest pool from the config file and refuses a wrong amount', async () => {
  const { parseAppConfig, minimumPoolUsd } = await import('../src/app-config');
  const base = { cookbook: { minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 }, testCases: { minimumPositions: 3 } };
  expect(minimumPoolUsd).toBe(10_000);
  for (const bad of [undefined, null, -1, Infinity, NaN, '10000']) expect(() => parseAppConfig({ ...base, liquidityPools: { minimumPoolUsd: bad } })).toThrow('liquidityPools.minimumPoolUsd');
  for (const usd of [0, 25_000]) expect(parseAppConfig({ ...base, liquidityPools: { minimumPoolUsd: usd } }).liquidityPools.minimumPoolUsd).toBe(usd);
  expect(parseAppConfig(base).liquidityPools).toEqual({ minimumPoolUsd: 10_000, askMetric: false });
  expect(parseAppConfig({ ...base, liquidityPools: { minimumPoolUsd: 1, askMetric: true } }).liquidityPools.askMetric).toBe(true); expect(() => parseAppConfig({ ...base, liquidityPools: { minimumPoolUsd: 1, askMetric: 'no' } })).toThrow('liquidityPools.askMetric');
});

it('validates the minimum position count without accepting zero, fractions or string values', async () => {
  const { parseAppConfig } = await import('../src/app-config');
  const base = { cookbook: { minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 } };
  for (const minimumPositions of [undefined, null, 0, -1, 1.5, Infinity, NaN, '3', Number.MAX_SAFE_INTEGER + 1]) {
    expect(() => parseAppConfig({ ...base, testCases: { minimumPositions } })).toThrow('testCases.minimumPositions');
  }
  for (const minimumPositions of [1, 3, 4]) expect(parseAppConfig({ ...base, testCases: { minimumPositions } }).testCases.minimumPositions).toBe(minimumPositions);
});
