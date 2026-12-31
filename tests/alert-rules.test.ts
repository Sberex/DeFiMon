import { expect, it } from 'vitest';
import { alertPositions, retainedAlertPositions, defaultAlertRules, parsePositionAlertInput, presentRules, rulesToSave } from '../src/alert-rules';
import { mergeWalletHistory, parseWalletHistory } from '../src/wallet-history';
import { example } from '../src/example';
import { networks } from '../server/networks';
const address = example.address.toLowerCase(), day = '2026-11-22T10:00:00.000Z', later = '2026-11-22T11:00:00.000Z';
const input = { network: 'ethereum' as const, protocol: 'aave-v3', positionId: 'AAVE-MAIN', rules: defaultAlertRules() };
it('validates all five rules with explicit percent units, zero and negative APR thresholds, and one health factor for all', () => {
  const rules = { ...defaultAlertRules(), borrowAprAboveSupplyApr: true, newLiquidityAdded: true, utilizationAbove: { enabled: true, thresholdPercent: 0 }, healthFactorBelow: { enabled: true, threshold: 1.01 }, positionAprBelow: { enabled: true, thresholdPercent: -5 } };
  expect(parsePositionAlertInput({ ...input, rules }).rules).toEqual(rules);
  for (const rules of [
    { ...input.rules, utilizationAbove: { enabled: true, thresholdPercent: null } },
    ...[-1, 101, Infinity, '90'].map(thresholdPercent => ({ ...input.rules, utilizationAbove: { enabled: true, thresholdPercent } })),
    ...[1, 2, NaN, '1.01', undefined].map(threshold => ({ ...input.rules, healthFactorBelow: { enabled: true, threshold } })),
    { ...input.rules, positionAprBelow: { enabled: true, thresholdPercent: NaN } },
    { ...input.rules, unexpected: true },
  ]) expect(() => parsePositionAlertInput({ ...input, rules })).toThrow();
  // A rule saved before config.json got another number stays valid and follows the new one.
  expect(parsePositionAlertInput({ ...input, rules: { ...rules, healthFactorBelow: { enabled: true, threshold: 1.02 } } }).rules).toEqual(rules);
  const rysk = { network: 'ethereum', protocol: 'rysk', positionId: `ethereum:0x${'1'.repeat(40)}:1:0x${'2'.repeat(40)}` }, saved = (healthFactorBelow: unknown) => ({ ...rysk, rules: { ...defaultAlertRules(), healthFactorBelow, rysk: { enabled: true } } });
  expect(parsePositionAlertInput(saved({ enabled: false, threshold: 1.02 })).rules.healthFactorBelow).toEqual(defaultAlertRules().healthFactorBelow);
  expect(() => parsePositionAlertInput(saved({ enabled: true, threshold: 1.01 }))).toThrow();
  expect(() => parsePositionAlertInput({ ...input, network: 'moon' })).toThrow();
  expect(() => parsePositionAlertInput({ ...input, positionId: '' })).toThrow();
});
it('merges per-position alert timestamps independently of manual prices and latest wallet check, including disabling every rule', () => {
  const first = { version: 1 as const, wallets: [{ address, lastCheckedAt: later, manualLiquidationPrices: [], alerts: [{ ...input, rules: { ...input.rules, borrowAprAboveSupplyApr: true }, updatedAt: day }, { ...input, network: 'base' as const, updatedAt: day }] }] };
  const next = { version: 1 as const, wallets: [{ address, lastCheckedAt: day, manualLiquidationPrices: [{ network: 'ethereum' as const, protocol: 'aave-v3', positionId: 'prices', updatedAt: later, pricesUsd: { '0x1111111111111111111111111111111111111111': 12 } }], alerts: [{ ...input, positionId: 'aave-main', updatedAt: later }] }] };
  const merged = parseWalletHistory(mergeWalletHistory(first, next));
  expect(merged.wallets[0].lastCheckedAt).toBe(later);
  expect(merged.wallets[0].alerts).toHaveLength(2);
  expect(merged.wallets[0].alerts?.find(a => a.network === 'ethereum')?.rules.borrowAprAboveSupplyApr).toBe(false);
  expect(merged.wallets[0].manualLiquidationPrices).toHaveLength(1);
  expect(mergeWalletHistory(merged, first)).toEqual(merged);
  expect(() => parseWalletHistory({ version: 1, wallets: [{ ...next.wallets[0], alerts: [{ ...input, updatedAt: 'yesterday' }] }] })).toThrow();
});
it('lists only active overview lending/deposit positions, excluding bad debt, empty and unreadable markets and wallet tokens', () => {
  const p = structuredClone(example), template = p.protocols[0].positions[0];
  const supply = structuredClone(template); supply.id = 'deposit'; supply.debtUsd = 0; supply.assets = [{ ...supply.assets[0], supplied: 10, borrowed: 0, collateral: false }]; supply.depositOnly = true;
  const empty = { ...structuredClone(template), id: 'empty', suppliedUsd: 0, debtUsd: 0, assets: [] };
  const bad = { ...structuredClone(template), id: 'bad', suppliedUsd: 1, debtUsd: 100, collateralValueUsd: 1 };
  p.protocols = [{ ...p.protocols[0], positions: [template, supply, empty, bad, { ...empty, id: 'unreadable', suppliedUsd: null }] }];
  expect(alertPositions(p).map(x => x.position.id)).toEqual([template.id, 'deposit']);
  p.protocols[0].status = 'error'; expect(alertPositions(p)).toEqual([]);
});


it('defaults older saved rules to no new-liquidity alert and rejects non-boolean selections', () => {
  const { newLiquidityAdded, ...legacy } = defaultAlertRules();
  expect(parsePositionAlertInput({ ...input, rules: legacy }).rules.newLiquidityAdded).toBe(false);
  for (const value of [null, 'true', 1]) expect(() => parsePositionAlertInput({ ...input, rules: { ...legacy, newLiquidityAdded: value } })).toThrow();
  const saved = parseWalletHistory({ version: 1, wallets: [{ address, lastCheckedAt: day, manualLiquidationPrices: [], alerts: [{ ...input, rules: { ...legacy, newLiquidityAdded: true }, updatedAt: later }] }] });
  expect(saved.wallets[0].alerts?.[0].rules.newLiquidityAdded).toBe(true);
});

it('retains only enabled saved alerts for closed positions without changing overview or crossing chains', () => {
  const p = structuredClone(example), protocol = p.protocols[0];
  const saved = { network: 'ethereum' as const, protocol: protocol.id, positionId: 'closed', updatedAt: day, rules: { ...defaultAlertRules(), newLiquidityAdded: true } };
  protocol.positions = []; p.protocols = [protocol];
  expect(retainedAlertPositions(p, [saved, saved])).toMatchObject([{ closed: true, position: { id: 'closed', suppliedUsd: 0, debtUsd: 0 } }]);
  expect(alertPositions(p)).toEqual([]);
  expect(retainedAlertPositions(p, [{ ...saved, rules: defaultAlertRules() }])).toEqual([]);
  expect(retainedAlertPositions(p, [{ ...saved, network: 'base' }])[0].closed).toBe(false);
  for (const field of ['borrowAprAboveSupplyApr', 'newLiquidityAdded', 'liquidityWithdrawn', 'utilizationAbove', 'healthFactorBelow', 'positionAprBelow'] as const) {
    const rules = defaultAlertRules();
    if (typeof rules[field] === 'boolean') Object.assign(rules, { [field]: true });
    else Object.assign(rules, { [field]: { ...rules[field] as object, enabled: true, ...(field === 'healthFactorBelow' ? {} : { thresholdPercent: 5 }) } });
    expect(retainedAlertPositions(p, [{ ...saved, rules }])).toHaveLength(1);
  }
});
it('does not manufacture zero balances after incomplete checks or for active risk-excluded positions', () => {
  const p = structuredClone(example), protocol = p.protocols[0], position = protocol.positions[0];
  const saved = { network: 'ethereum' as const, protocol: protocol.id, positionId: position.id, updatedAt: day, rules: { ...defaultAlertRules(), borrowAprAboveSupplyApr: true } };
  position.suppliedUsd = 1; position.debtUsd = 100; position.collateralValueUsd = 1;
  expect(retainedAlertPositions(p, [saved])).toEqual([]);
  protocol.positions = [];
  protocol.status = 'error'; expect(retainedAlertPositions(p, [saved])[0]).toMatchObject({ closed: false, position: { suppliedUsd: null, debtUsd: null } });
  protocol.status = 'partial'; expect(retainedAlertPositions(p, [saved])[0].closed).toBe(false);
  protocol.balanceDiscoveryComplete = true; expect(retainedAlertPositions(p, [saved])[0].closed).toBe(true);
  protocol.status = 'ok'; protocol.balanceDiscoveryComplete = false; expect(retainedAlertPositions(p, [saved])[0].closed).toBe(false);
  protocol.balanceDiscoveryComplete = true; p.networks = [{ chain: 'Ethereum', status: 'error', blockNumber: null, updatedAt: day }];
  expect(retainedAlertPositions(p, [saved])[0].closed).toBe(false);
});

it('restores legacy preferences with withdrawal alerts off and validates the new boolean', () => {
  const { liquidityWithdrawn, ...legacy } = defaultAlertRules();
  expect(parsePositionAlertInput({ ...input, rules: legacy }).rules.liquidityWithdrawn).toBe(false);
  expect(parsePositionAlertInput({ ...input, rules: { ...legacy, liquidityWithdrawn: true } }).rules.liquidityWithdrawn).toBe(true);
  for (const value of [null, 'true', 1]) expect(() => parsePositionAlertInput({ ...input, rules: { ...legacy, liquidityWithdrawn: value } })).toThrow();
});
it('reads the older rules as the alerts that replaced them, and saves what the form shows', () => {
  const present = (rules: object) => presentRules({ ...defaultAlertRules(), ...rules }), own = (thresholdPercent: number | null, enabled = true) => ({ positionAprBelow: { enabled, thresholdPercent } }), rates = { borrowAprAboveSupplyApr: true };
  expect(present({})).toEqual({ forcedSale: false, costsBelowPercent: null, freeMoney: false, borrowMore: false });
  expect(present({ healthFactorBelow: { enabled: true, threshold: 1.01 } }).forcedSale).toBe(true);
  // "Borrow APR above supply APR" is a level of 0. With a level of its own too, the one that is reached first counts.
  expect([rates, own(3), own(-2), own(3, false), { ...rates, ...own(3) }, { ...rates, ...own(-2) }].map(r => present(r).costsBelowPercent)).toEqual([0, 3, -2, null, 3, 0]);
  expect([{ newLiquidityAdded: true }, { liquidityWithdrawn: true }, { utilizationAbove: { enabled: true, thresholdPercent: 90 } }, own(3)].map(r => present(r).freeMoney)).toEqual([true, true, true, false]);
  // "New liquidity added" also asked for what "You can borrow more" says. A choice made since then counts as it is.
  expect([{ newLiquidityAdded: true }, { liquidityWithdrawn: true }, { newLiquidityAdded: true, borrowMore: false }, { borrowMore: true }].map(r => present(r).borrowMore)).toEqual([true, false, false, true]);
  expect(parsePositionAlertInput({ ...input, rules: defaultAlertRules() }).rules).not.toHaveProperty('borrowMore'); expect(() => parsePositionAlertInput({ ...input, rules: { ...defaultAlertRules(), borrowMore: 'yes' } })).toThrow();
  for (const forcedSale of [true, false]) for (const freeMoney of [true, false]) for (const enabled of [true, false]) for (const borrowMore of [true, false]) {
    const rules = rulesToSave({ forcedSale, costs: { enabled, percent: 1.5 }, freeMoney, borrowMore });
    expect(parsePositionAlertInput({ ...input, rules }).rules).toEqual(rules); expect(presentRules(rules)).toEqual({ forcedSale, costsBelowPercent: enabled ? 1.5 : null, freeMoney, borrowMore }); expect(rules.positionAprBelow.thresholdPercent).toBe(1.5);
  }
});
it('takes an alert for every lender of every network, also for 3jane, whose name starts with a digit', () => {
  const ids = Object.entries(networks).flatMap(([network, n]) => n.protocolIds.map(protocol => ({ network, protocol }))); expect(ids.map(x => x.protocol)).toContain('3jane');
  for (const id of ids) expect(parsePositionAlertInput({ ...input, ...id })).toMatchObject(id);
  expect(() => parsePositionAlertInput({ ...input, protocol: '-aave' })).toThrow();
});
