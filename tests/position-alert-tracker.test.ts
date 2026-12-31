import { expect, it } from 'vitest';
import { defaultAlertRules } from '../src/alert-rules';
import type { WalletHistoryFile } from '../src/wallet-history';
import type { Asset, Portfolio, Position } from '../src/types';
import { MERKL_GAP_GRACE_MS, advancePositionAlerts, emptyPositionAlertState, emptyPositionNotifications, enabledPositionWatches, evaluatePosition, parsePositionAlertState, parsePositionNotifications, type PositionWatch } from '../server/position-alert-tracker';
import { telegramAlertEnabled, telegramAlertText } from '../server/telegram-alerts';
import { riskLevelBands } from '../src/app-config';
import { usualBands } from '../src/risk-outlook';
import config from '../config/config.json';
const staked = usualBands({ riskBands: 'pegged', pegFamily: 'ETH' });
const time = (i: number) => new Date(Date.parse('2026-12-14T06:00:00.000Z') + i * 300000).toISOString();
const address = '0x5ca1ab1e0000000000000000000000000000beef', positionId = 'lido-lend-market-0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29';
const history = (rules = { borrow: true, hf: true, apr: 3 as number | null }, updatedAt = time(0)): WalletHistoryFile => ({ version: 1, wallets: [{ address, lastCheckedAt: time(0), manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'lido-lend', positionId, updatedAt, rules: { ...defaultAlertRules(), borrowAprAboveSupplyApr: rules.borrow, healthFactorBelow: { enabled: rules.hf, threshold: 1.01 }, positionAprBelow: { enabled: rules.apr !== null, thresholdPercent: rules.apr } } }] }] });
const rate = (apr: number) => ({ apr, apy: apr, source: { kind: 'protocol' } }) as unknown as Asset['supplyRate'];
// The owner's Lido Lend wstETH / WETH position from the 14 Dec 2026 screenshot.
function portfolio(hf = 1.0193, wethBorrowApr = 0.031216, staking = 0.022656): Portfolio {
  const assets = [
    { symbol: 'WETH', address: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', supplied: 0, borrowed: 30.8024, priceUsd: 1446.46, supplyRate: rate(0.026), borrowRate: rate(wethBorrowApr) },
    { symbol: 'wstETH', address: '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', supplied: 25.5916, borrowed: 0, collateral: true, priceUsd: 1804.17, supplyRate: rate(0), intrinsicSupplyRate: rate(staking) },
  ] as unknown as Asset[];
  const position = { id: positionId, label: 'Lido Lend · wstETH / WETH', suppliedUsd: 46171.59, debtUsd: 44554.38, healthFactor: hf, risk: hf <= 1 ? 'liquidatable' : hf < staked.highBelow ? 'high' : hf < staked.watchBelow ? 'watch' : 'lower', riskBands: 'pegged', pegFamily: 'ETH', assets, notes: [], marketAddress: '0x026a770badc7126c7252Ef8d407E5b9C56147491' } as unknown as Position;
  return { address, chain: 'Ethereum', blockNumber: '24000000', updatedAt: time(0), protocols: [{ id: 'lido-lend', name: 'Lido Lend', status: 'ok', coverage: '', positions: [position] }] };
}
const watch = (h = history()) => enabledPositionWatches(h)[0];
it('reads the three saved rules and evaluates the screenshot position: borrow 3.12% > supply 2.27%, APR -21% < 3%, and no forced sale near at HF 1.0193', () => {
  const w = watch(); expect(w).toMatchObject({ borrowAprAboveSupplyApr: true, healthFactorBelow: true, positionAprBelowPercent: 3 });
  const o = evaluatePosition(portfolio(), w, time(1));
  expect(o.status).toBe('ok');
  expect(o.metrics!.supplyApr).toBeCloseTo(0.022656, 6); expect(o.metrics!.borrowApr).toBeCloseTo(0.031216, 6);
  expect(o.metrics!.positionApr! * 100).toBeCloseTo(-21.3, 0);
  expect(o.metrics!.conditions).toEqual({ 'borrow-apr-above-supply-apr': true, 'health-factor-below': false, 'forced-sale-close': false, 'apr-below': true });
});
type Run = ReturnType<typeof advancePositionAlerts>;
const step = (h: WalletHistoryFile, s: Run | null, p: Portfolio, i: number, ratesComplete = true) => advancePositionAlerts(h, s?.state ?? emptyPositionAlertState(), s?.notifications ?? emptyPositionNotifications(), [evaluatePosition(p, watch(h), time(i), ratesComplete)], time(i));
const within = (part: number) => 1 + (staked.highBelow - 1) * part, high = within(0.9), urgent = within(1 - config.alerts.urgentPartPercent / 100) - 0.0001;
it('alerts only after two readings in a row agree, does not repeat while true, and re-arms after it clears', () => {
  const h = history();
  let s = step(h, null, portfolio(), 1); expect(s.added).toBe(0);
  expect(s.state.watches[0].candidates).toEqual({ 'borrow-apr-above-supply-apr': time(1), 'apr-below': time(1) });
  s = step(h, s, portfolio(), 2); expect(s.added).toBe(2); expect(s.notifications.notifications.map(n => n.type).sort()).toEqual(['position-apr-below', 'position-borrow-apr-above-supply-apr']);
  expect(s.state.watches[0].candidates).toBeUndefined();
  s = step(h, s, portfolio(), 3); expect(s.added).toBe(0);
  s = step(h, s, portfolio(high), 4); expect(s.added).toBe(0);
  s = step(h, s, portfolio(high), 5); expect(s.added).toBe(1);
  expect(s.notifications.notifications.at(-1)).toMatchObject({ type: 'position-health-factor-below', healthFactor: high, healthFactorThreshold: staked.highBelow, previousCheckedAt: time(4) });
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
  const position = { id: 'aave-v4-0xba1B3D55D249692b669A164024A838309B7508AF', label: 'Aave v4 · ETHENA ECOSYSTEM', suppliedUsd: 171289.44, debtUsd: 156124.61, healthFactor: 1.0196, risk: 'watch', riskBands: 'pegged', pegFamily: 'USD', assets: [usde, usdc], notes: [] } as unknown as Position;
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
const saleOnly = history({ borrow: false, hf: true, apr: null });
const types = (s: Run) => s.notifications.notifications.map(n => n.type.replace('position-', ''));
/** Runs one reading after the other, `every` five-minute checks apart, and says after which of them a message was written. */
function readings(...parts: [hf: number, checks: number][]) {
  let s: Run | null = null, i = 0; const told: string[] = [];
  for (const [hf, checks] of parts) for (let n = 0; n < checks; n++) { i++; s = step(saleOnly, s, portfolio(hf), i); if (s.added) told.push(`${types(s).slice(-s.added).join('+')}@${i}`); }
  return { told, state: s! };
}
const DAY = 288;
it('tells a loan at High risk by its own limits, and once more when it is closer to a forced sale', () => {
  const { told, state } = readings([1.0193, 2], [high, 3], [urgent, 5]);
  expect(told).toEqual(['health-factor-below@4', 'forced-sale-close@7']);
  expect(state.notifications.notifications[1]).toMatchObject({ healthFactorThreshold: within(1 - config.alerts.urgentPartPercent / 100), sale: { now: false, lower: false } });
  // Straight into the urgent part: one message, not two.
  expect(readings([1.0193, 2], [urgent, 5]).told).toEqual(['forced-sale-close@4']);
});
it('waits before it repeats the same message, unless the loan was back at Lower risk', () => {
  const watch = (staked.highBelow + staked.watchBelow) / 2, lower = staked.watchBelow + 0.01, week = config.alerts.sameWarningDays * DAY, days = config.alerts.urgentRepeatDays * DAY;
  expect(readings([high, 2], [watch, 2], [high, 4]).told).toEqual(['health-factor-below@2']);
  expect(readings([high, 2], [watch, week], [high, 2]).told).toEqual(['health-factor-below@2', `health-factor-below@${week + 4}`]);
  expect(readings([high, 2], [lower, 2], [high, 2]).told).toEqual(['health-factor-below@2', 'health-factor-below@6']);
  // One odd reading at Lower risk does not end the wait.
  expect(readings([high, 2], [lower, 1], [high, 4]).told).toEqual(['health-factor-below@2']);
  expect(readings([urgent, 2], [high, 2], [urgent, 4]).told).toEqual(['forced-sale-close@2']);
  expect(readings([urgent, 2], [high, days], [urgent, 2]).told).toEqual(['forced-sale-close@2', `forced-sale-close@${days + 4}`]);
});
it('goes by the limits of the loan: past prices, an end date, a limit for the debt, and coins that wait for past prices', () => {
  const w = watch(saleOnly), conditions = (change: Partial<Position>) => { const p = portfolio(); p.protocols[0].positions[0] = { ...p.protocols[0].positions[0], ...change }; const m = evaluatePosition(p, w, time(1)).metrics!; return { near: m.conditions['health-factor-below'], close: m.conditions['forced-sale-close'], sale: m.sale }; };
  const at = Date.parse(time(0)) / 1000, term = (days: number) => ({ kind: 'loan', symbol: 'WETH', due: 31, endsAt: at + days * 86_400, readAt: at, marketApr: null, lockedApr: 0.03 }) as unknown as Position['term'];
  const past = { limits: { highBelow: 1.3, watchBelow: 1.6 }, past: { share: 0.12, weeks: 700, limits: { highBelow: 1.3, watchBelow: 1.6 } }, raisedFrom: 'watch' as const };
  const raised = conditions({ riskBands: undefined, pegFamily: undefined, healthFactor: 1.25, risk: 'high', riskOutlook: past });
  expect(raised).toMatchObject({ near: true, close: false, sale: { limits: { high: 1.3, urgent: 1 + 0.3 * (1 - config.alerts.urgentPartPercent / 100), lowerFrom: 1.6 } } }); expect(raised.sale!.why).toContain('In 12% of the weeks');
  expect(conditions({ healthFactor: 1.4, risk: 'high', term: term(6) })).toMatchObject({ near: true, close: false, sale: { repayUsd: null, addUsd: null } });
  expect(conditions({ healthFactor: 1.4, risk: 'high', term: term(1) })).toMatchObject({ near: true, close: true });
  expect(conditions({ healthFactor: 1.4, risk: 'liquidatable', term: term(-1) })).toMatchObject({ near: true, close: true, sale: { now: true } });
  const debtLimit = { symbol: 'USDS', coins: 1000, owed: 999.9, apr: 0.005, collateral: { symbol: 'gOHM', coins: 1 } };
  expect(conditions({ riskBands: undefined, pegFamily: undefined, debtLimit, healthFactor: 1.0001, risk: 'high', riskOutlook: { limits: { highBelow: 1.00011, watchBelow: 1.0005 } } })).toMatchObject({ near: true, close: false, sale: { limits: null, fallPercent: null, repayUsd: null } });
  // Staked BNB without past prices has the usual label. Only the closest limits are certain then.
  const waiting = (healthFactor: number) => conditions({ riskBands: undefined, pegFamily: 'BNB', healthFactor, risk: 'high' });
  expect(waiting(1.05)).toMatchObject({ near: null, close: false }); expect(waiting(riskLevelBands.peggedCoins.highBelow - 0.0001)).toMatchObject({ near: true });
  expect(conditions({ healthFactor: null, risk: 'unknown' })).toMatchObject({ near: null, close: null });
  expect(conditions({ healthFactor: null, risk: 'high', riskBands: undefined, pegFamily: undefined })).toMatchObject({ near: true, close: false });
  expect(conditions({ debtUsd: 0, healthFactor: null, risk: 'no-debt', assets: portfolio().protocols[0].positions[0].assets.map(a => ({ ...a, borrowed: 0 })) })).toEqual({ near: false, close: false, sale: undefined });
});
it('reads the results saved before the urgent message existed', () => {
  const saved = readings([1.0193, 2]).state, old = structuredClone(saved.state) as any;
  delete old.watches[0].active['forced-sale-close']; delete old.watches[0].metrics.conditions['forced-sale-close']; delete old.watches[0].metrics.sale;
  expect(parsePositionAlertState(old).watches[0].active['forced-sale-close']).toBeNull();
  const next = advancePositionAlerts(saleOnly, old, saved.notifications, [evaluatePosition(portfolio(urgent), watch(saleOnly), time(3))], time(3));
  expect(step(saleOnly, next, portfolio(urgent), 4).added).toBe(1);
  old.watches[0].metrics.sale = { now: false }; expect(() => parsePositionAlertState(old)).toThrow();
});
it('says how far away the sale is and what brings the loan back to Lower risk', () => {
  const message = (...parts: [number, number][]) => telegramAlertText(readings(...parts).state.notifications.notifications.at(-1)!).split('\n');
  const text = message([high, 2]), short = (n: number) => Number(n.toFixed(3));
  expect(text.slice(0, 5)).toEqual(['High risk: a forced sale is near', `Wallet: ${address}`, 'Chain: Ethereum', 'Market: Lido Lend · wstETH / WETH', `Health factor: ${high.toFixed(4)}, High risk starts below ${short(staked.highBelow)}`]);
  expect(text[5]).toBe(`The sale starts when the collateral falls another ${((1 - 1 / high) * 100).toFixed(1)}% against the loan`);
  // Paying back this much, or adding this much, gives the health factor where Lower risk starts.
  const [, repay, add] = text[6].match(/pay back about \$([\d,]+) or add about \$([\d,]+)/)!.map(v => Number(v.replaceAll(',', '')));
  expect(high * 44554.38 / (44554.38 - repay)).toBeCloseTo(staked.watchBelow, 4); expect(high * (46171.59 + add) / 46171.59).toBeCloseTo(staked.watchBelow, 4);
  expect(message([urgent, 2])[0]).toBe('Urgent: a forced sale is close');
  const now = message([0.999, 2]); expect(now[0]).toBe('A forced sale can start now'); expect(now[4]).toBe('Health factor: 0.9990'); expect(now.join(' ')).not.toMatch(/another|Back at/);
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
