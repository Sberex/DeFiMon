import { expect, it } from 'vitest';
import { defaultAlertRules } from '../src/alert-rules';
import type { WalletHistoryFile } from '../src/wallet-history';
import type { Asset, Portfolio, Position } from '../src/types';
import { MERKL_GAP_GRACE_MS, advancePositionAlerts, emptyPositionAlertState, emptyPositionNotifications, enabledPositionWatches, evaluatePosition, parsePositionAlertState, parsePositionNotifications, type PositionWatch } from '../server/position-alert-tracker';
import { telegramAlertEnabled, telegramAlertText } from '../server/telegram-alerts';
const time = (i: number) => new Date(Date.parse('2026-12-14T06:00:00.000Z') + i * 300000).toISOString();
const address = '0x5929d94eb4c41d91955154465a58a531ad4cf7b8', positionId = 'lido-lend-market-0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29';
const history = (rules = { borrow: true, hf: true, apr: 3 as number | null }, updatedAt = time(0)): WalletHistoryFile => ({ version: 1, wallets: [{ address, lastCheckedAt: time(0), manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'lido-lend', positionId, updatedAt, rules: { ...defaultAlertRules(), borrowAprAboveSupplyApr: rules.borrow, healthFactorBelow: { enabled: rules.hf, threshold: 1.01 }, positionAprBelow: { enabled: rules.apr !== null, thresholdPercent: rules.apr } } }] }] });
const rate = (apr: number) => ({ apr, apy: apr, source: { kind: 'protocol' } }) as unknown as Asset['supplyRate'];
// The owner's Lido Lend wstETH / WETH position from the 14 Dec 2026 screenshot.
function portfolio(hf = 1.0193, wethBorrowApr = 0.031216, staking = 0.022656): Portfolio {
  const assets = [
    { symbol: 'WETH', address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', supplied: 0, borrowed: 30.8024, priceUsd: 1446.46, supplyRate: rate(0.026), borrowRate: rate(wethBorrowApr) },
    { symbol: 'wstETH', address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', supplied: 25.5916, borrowed: 0, collateral: true, priceUsd: 1804.17, supplyRate: rate(0), intrinsicSupplyRate: rate(staking) },
  ] as unknown as Asset[];
  const position = { id: positionId, label: 'Lido Lend · wstETH / WETH', suppliedUsd: 46171.59, debtUsd: 44554.38, healthFactor: hf, risk: 'high', assets, notes: [], marketAddress: '0x026a770badc7126c7252Ef8d407E5b9C56147491' } as unknown as Position;
  return { address, chain: 'Ethereum', blockNumber: '24000000', updatedAt: time(0), protocols: [{ id: 'lido-lend', name: 'Lido Lend', status: 'ok', coverage: '', positions: [position] }] };
}
const watch = (h = history()) => enabledPositionWatches(h)[0];
it('reads the three saved rules and evaluates the screenshot position: borrow 3.12% > supply 2.27%, APR -21% < 3%, HF 1.0193 not below 1.01', () => {
  const w = watch(); expect(w).toMatchObject({ borrowAprAboveSupplyApr: true, healthFactorBelow: true, positionAprBelowPercent: 3 });
  const o = evaluatePosition(portfolio(), w, time(1));
  expect(o.status).toBe('ok');
  expect(o.metrics!.supplyApr).toBeCloseTo(0.022656, 6); expect(o.metrics!.borrowApr).toBeCloseTo(0.031216, 6);
  expect(o.metrics!.positionApr! * 100).toBeCloseTo(-21.3, 0);
  expect(o.metrics!.conditions).toEqual({ 'borrow-apr-above-supply-apr': true, 'health-factor-below': false, 'apr-below': true });
});
type Run = ReturnType<typeof advancePositionAlerts>;
const step = (h: WalletHistoryFile, s: Run | null, p: Portfolio, i: number, ratesComplete = true) => advancePositionAlerts(h, s?.state ?? emptyPositionAlertState(), s?.notifications ?? emptyPositionNotifications(), [evaluatePosition(p, watch(h), time(i), ratesComplete)], time(i));
it('alerts only after two readings in a row agree, does not repeat while true, and re-arms after it clears', () => {
  const h = history();
  let s = step(h, null, portfolio(), 1); expect(s.added).toBe(0);
  expect(s.state.watches[0].candidates).toEqual({ 'borrow-apr-above-supply-apr': time(1), 'apr-below': time(1) });
  s = step(h, s, portfolio(), 2); expect(s.added).toBe(2); expect(s.notifications.notifications.map(n => n.type).sort()).toEqual(['position-apr-below', 'position-borrow-apr-above-supply-apr']);
  expect(s.state.watches[0].candidates).toBeUndefined();
  s = step(h, s, portfolio(), 3); expect(s.added).toBe(0);
  s = step(h, s, portfolio(1.005), 4); expect(s.added).toBe(0);
  s = step(h, s, portfolio(1.005), 5); expect(s.added).toBe(1);
  expect(s.notifications.notifications.at(-1)).toMatchObject({ type: 'position-health-factor-below', healthFactor: 1.005, healthFactorThreshold: 1.01, previousCheckedAt: time(4) });
  s = step(h, s, portfolio(1.0193, 0.01), 6); expect(s.added).toBe(0);
  s = step(h, s, portfolio(), 7); expect(s.added).toBe(0);
  s = step(h, s, portfolio(), 8); expect(s.added).toBe(2);
  expect(parsePositionAlertState(s.state)).toEqual(s.state); expect(parsePositionNotifications(s.notifications)).toEqual(s.notifications);
});
it('ignores a single odd reading between normal ones', () => {
  const h = history();
  let s = step(h, null, portfolio(1.0193, 0.01), 1);
  s = step(h, s, portfolio(1.0193, 0.01), 2);
  s = step(h, s, portfolio(), 3); expect(s.added).toBe(0);
  s = step(h, s, portfolio(1.0193, 0.01), 4); expect(s.added).toBe(0);
  s = step(h, s, portfolio(), 5); expect(s.added).toBe(0);
  expect(s.notifications.notifications).toHaveLength(0);
});
// The 15 Dec 2026 false alert: Aave v4 USDe supply earns ~0% from the protocol and 5.25% from a Merkl campaign.
function aaveV4(merkl: boolean) {
  const usde = { symbol: 'USDe', address: '0x4c9edd5852cd905f086c759e8383e09bff1e68b3', supplied: 171343.07, borrowed: 0, collateral: true, priceUsd: 0.9997, supplyRate: rate(0.0000155), ...(merkl ? { merklSupplyRate: rate(0.0525) } : {}) };
  const usdc = { symbol: 'USDC', address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', supplied: 0, borrowed: 156153.18, priceUsd: 0.9998, supplyRate: rate(0.0371), borrowRate: rate(0.0477) };
  const position = { id: 'aave-v4-0xba1B3D55D249692b669A164024A838309B7508AF', label: 'Aave v4 · ETHENA ECOSYSTEM', suppliedUsd: 171289.44, debtUsd: 156124.61, healthFactor: 1.0196, risk: 'watch', assets: [usde, usdc], notes: [] } as unknown as Position;
  return { address, chain: 'Ethereum', blockNumber: '24000000', updatedAt: time(0), protocols: [{ id: 'aave-v4', name: 'Aave v4', status: 'ok', coverage: '', positions: [position] }] } as Portfolio;
}
const v4History = (): WalletHistoryFile => ({ version: 1, wallets: [{ address, lastCheckedAt: time(0), manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'aave-v4', positionId: 'aave-v4-0xba1B3D55D249692b669A164024A838309B7508AF', updatedAt: time(0), rules: { ...defaultAlertRules(), borrowAprAboveSupplyApr: true, healthFactorBelow: { enabled: true, threshold: 1.01 } } }] }] });
it('treats a Merkl rate that briefly disappears as unknown, so supply APR 0.00% does not raise a false alert', () => {
  const h = v4History();
  expect(evaluatePosition(aaveV4(true), watch(h), time(1)).metrics).toMatchObject({ merklApplied: true, conditions: { 'borrow-apr-above-supply-apr': false } });
  let s = step(h, null, aaveV4(true), 1); s = step(h, s, aaveV4(true), 2);
  s = step(h, s, aaveV4(false), 3); s = step(h, s, aaveV4(false), 4); s = step(h, s, aaveV4(true), 5);
  expect(s.notifications.notifications).toHaveLength(0);
  expect(s.state.watches[0].active['borrow-apr-above-supply-apr']).toBe(false);
  // A campaign that really ended (missing for longer than the grace period) counts again.
  const minutes = MERKL_GAP_GRACE_MS / 300000;
  for (let i = 6; i <= 6 + minutes + 2; i++) s = step(h, s, aaveV4(false), i);
  expect(s.notifications.notifications.map(n => n.type)).toEqual(['position-borrow-apr-above-supply-apr']);
});
it('keeps the last verified result on unknown values and failed checks; closed positions and disabled rules stop alerts', () => {
  const h = history(), w = watch(h);
  let s = step(h, step(h, null, portfolio(), 1), portfolio(), 2); expect(s.added).toBe(2);
  const missingMerkl = evaluatePosition(portfolio(), w, time(3), false);
  expect(missingMerkl.metrics!.conditions['borrow-apr-above-supply-apr']).toBeNull();
  s = advancePositionAlerts(h, s.state, s.notifications, [missingMerkl], time(3)); expect(s.state.watches[0].active['borrow-apr-above-supply-apr']).toBe(true);
  s = advancePositionAlerts(h, s.state, s.notifications, [{ watch: w, checkedAt: time(4), blockNumber: null, status: 'error', message: 'x' }], time(4));
  expect(s.state.watches[0].active['apr-below']).toBe(true);
  s = step(h, s, portfolio(), 5); expect(s.added).toBe(0);
  const closed = portfolio(); closed.protocols[0].positions = [];
  expect(evaluatePosition(closed, w, time(6)).status).toBe('inactive');
  const failed = portfolio(); failed.protocols[0].status = 'error';
  expect(evaluatePosition(failed, w, time(6)).status).toBe('error');
  expect(advancePositionAlerts(history({ borrow: false, hf: false, apr: null }), s.state, s.notifications, [], time(7)).state.watches).toHaveLength(0);
});
it('starts fresh after a rule is edited and Telegram skips alerts for rules edited later', () => {
  const h = history();
  const s = step(h, step(h, null, portfolio(), 1), portfolio(), 2);
  const edited = history({ borrow: true, hf: true, apr: 5 }, time(3));
  const again = step(edited, step(edited, s, portfolio(), 4), portfolio(), 5); expect(again.added).toBe(2);
  const old = s.notifications.notifications[0];
  expect(telegramAlertEnabled(old, h)).toBe(true); expect(telegramAlertEnabled(old, edited)).toBe(false);
});
it('formats short Telegram messages', () => {
  const h = history(), first = step(h, null, portfolio(), 0);
  const s = advancePositionAlerts(h, first.state, first.notifications, [evaluatePosition(portfolio(), watch(h), '2026-12-14T18:30:00.000Z')], '2026-12-14T18:30:00.000Z');
  const byType = Object.fromEntries(s.notifications.notifications.map(n => [n.type, telegramAlertText(n).split('\n')]));
  expect(byType['position-borrow-apr-above-supply-apr']).toEqual(['Borrow APR is higher than supply APR', `Wallet: ${address}`, 'Chain: Ethereum', 'Market: Lido Lend · wstETH / WETH', 'Supply APR: 2.27%', 'Borrow APR: 3.12%', 'Observed: 14/12/2026, 20:30:00 EET (Kyiv)']);
  expect(byType['position-apr-below'].slice(0, 1)).toEqual(['Position total APR is lower than 3%']);
  expect(byType['position-apr-below']).toContain('Net value: $1,617.21');
  expect(byType['position-apr-below'].some(l => /^Position APR: -21\.\d\d%$/.test(l))).toBe(true);
});
