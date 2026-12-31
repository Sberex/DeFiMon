import { expect, it } from 'vitest';
import { defaultAlertRules } from '../src/alert-rules';
import type { SavedWallet } from '../src/wallet-history';
import { monitorStatus } from '../src/monitor-status';
const now = Date.parse('2026-11-22T18:30:00.000Z'), recent = '2026-11-22T18:25:00.000Z';
const rule = { network: 'ethereum' as const, protocol: 'morpho', positionId: 'one', updatedAt: recent, rules: { ...defaultAlertRules(), healthFactorBelow: { enabled: true, threshold: 1.01 } } };
const wallet: SavedWallet = { address: '0x1111111111111111111111111111111111111111', lastCheckedAt: recent, manualLiquidationPrices: [], alerts: [rule] };
const state = () => ({ version: 1, lastRunAt: recent, lastScheduledRunAt: recent, lastRunEvent: 'schedule', watches: [{ watch: { address: wallet.address, network: rule.network, protocol: rule.protocol, positionId: rule.positionId, ruleUpdatedAt: rule.updatedAt }, checkedAt: recent, status: 'ok' }] });
it('never treats an active workflow or fresh manual run as proof that scheduling works', () => {
  expect(monitorStatus(null, wallet, now).warning).toBe(true);
  expect(monitorStatus({ ...state(), lastScheduledRunAt: null, lastRunEvent: 'workflow_dispatch' }, wallet, now)).toMatchObject({ warning: true, text: expect.stringContaining('no scheduled run') });
  expect(monitorStatus(state(), wallet, now).warning).toBe(false);
});
it('warns on overdue scheduled runs even when a newer manual check succeeded', () => {
  expect(monitorStatus({ ...state(), lastScheduledRunAt: '2026-11-22T18:00:00.000Z', lastRunEvent: 'workflow_dispatch' }, wallet, now)).toMatchObject({ warning: true, text: expect.stringContaining('overdue') });
});
it('requires recent successful readings for every currently enabled preference', () => {
  for (const status of ['error', 'unsupported', 'inactive', 'pending']) {
    const s = state(); s.watches[0].status = status;
    expect(monitorStatus(s, wallet, now).warning).toBe(true);
  }
  const changed = state(); changed.watches[0].watch.ruleUpdatedAt = '2026-11-22T18:20:00.000Z';
  expect(monitorStatus(changed, wallet, now)).toMatchObject({ warning: true, text: expect.stringContaining('current preferences') });
  const stale = state(); stale.watches[0].checkedAt = '2026-11-22T18:00:00.000Z';
  expect(monitorStatus(stale, wallet, now).warning).toBe(true);
  expect(monitorStatus(state(), { ...wallet, alerts: [] }, now)).toMatchObject({ warning: false, text: expect.stringContaining('No position alerts') });
});

it('checks the alert about free money apart from the alerts about the position', () => {
  const marketWallet = { ...wallet, alerts: [{ ...rule, rules: { ...defaultAlertRules(), utilizationAbove: { enabled: true, thresholdPercent: 90 } } }] };
  expect(monitorStatus(state(), marketWallet, now, 'free-money')).toMatchObject({ warning: false, text: expect.stringContaining('Recent scheduled free money checks') });
  expect(monitorStatus(state(), marketWallet, now).text).toContain('No position alerts');
  expect(monitorStatus({ ...state(), lastScheduledRunAt: null }, marketWallet, now, 'free-money').warning).toBe(true);
});
it('recognizes recent external triggers for both parts without mistaking them for native cron', () => {
  const external = { ...state(), lastScheduledRunAt: null, lastExternalRunAt: recent, lastRunEvent: 'external_scheduler' };
  expect(monitorStatus(external, wallet, now)).toMatchObject({ warning: false, text: expect.stringContaining('externally triggered position'), lastScheduledRunAt: null, lastExternalRunAt: recent });
  const marketWallet = { ...wallet, alerts: [{ ...rule, rules: { ...defaultAlertRules(), utilizationAbove: { enabled: true, thresholdPercent: 90 } } }] };
  expect(monitorStatus(external, marketWallet, now, 'free-money')).toMatchObject({ warning: false, text: expect.stringContaining('externally triggered free money') });
  expect(monitorStatus({ ...external, lastExternalRunAt: '2026-11-22T18:00:00.000Z', lastRunEvent: 'workflow_dispatch' }, wallet, now)).toMatchObject({ warning: true, text: expect.stringContaining('overdue') });
  expect(monitorStatus({ ...external, lastExternalRunAt: 'invalid' }, wallet, now).warning).toBe(true);
  expect(monitorStatus({ ...external, watches: [] }, wallet, now).warning).toBe(true);
  const failed = structuredClone(external); failed.watches[0].status = 'error'; expect(monitorStatus(failed, wallet, now).warning).toBe(true);
});

it('counts each of the older rules for the alert that replaced it', () => {
  const only = (rules: object) => ({ ...wallet, alerts: [{ ...rule, rules: { ...defaultAlertRules(), ...rules } }] }), told = (rules: object, kind: 'positions' | 'free-money') => !monitorStatus(state(), only(rules), now, kind).text.startsWith('No ');
  for (const rules of [{ newLiquidityAdded: true }, { liquidityWithdrawn: true }, { borrowMore: true }]) { expect(told(rules, 'free-money')).toBe(true); expect(told(rules, 'positions')).toBe(false); }
  for (const rules of [{ borrowAprAboveSupplyApr: true }, { positionAprBelow: { enabled: true, thresholdPercent: 2 } }]) { expect(told(rules, 'positions')).toBe(true); expect(told(rules, 'free-money')).toBe(false); }
});
