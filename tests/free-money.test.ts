import { describe, expect, it } from 'vitest';
import config from '../config/config.json';
import { advanceFreeMoney, advanceMarket, emptyFreeMoneyAlerts, emptyFreeMoneyState, freeMoneyWatches, parseFreeMoneyAlerts, parseFreeMoneyState, type FreeMoneyMarket } from '../server/free-money';
import type { BorrowRoom, FreeMoneyObservation, FreeMoneyReading } from '../server/free-money-reader';
import { telegramAlertEnabled } from '../server/telegram-alerts';
import { defaultAlertRules, type AlertRules } from '../src/alert-rules';
import type { WalletHistoryFile } from '../src/wallet-history';
const address = '0x1111111111111111111111111111111111111111', market = '0x2222222222222222222222222222222222222222', token = '0x3333333333333333333333333333333333333333', positionId = `morpho-market-0x${'4'.repeat(64)}`;
const at = (minutes: number) => new Date(Date.parse('2026-12-20T10:00:00.000Z') + minutes * 60_000).toISOString(), DAY = 288, WAIT = config.alerts.freeMoneyWaitDays;
const reading = (free: number, change: Partial<FreeMoneyReading> = {}): FreeMoneyReading => ({ market, marketAddress: market, token, symbol: 'USDC', decimals: 6, rawAmount: String(Math.round(free * 1e6)), label: 'wstETH / USDC', note: '', borrowApr: 0.05, side: 'borrowed', own: 100, ...change });
/** One reading every 5 minutes, and after which of them something was told. */
function readings(change: Partial<FreeMoneyReading>, ...parts: [free: number, checks: number][]) {
  let m: FreeMoneyMarket | undefined, i = 0; const told: string[] = [];
  for (const [free, checks] of parts) for (let n = 0; n < checks; n++) { i++; const step = advanceMarket(m, reading(free, change), at(i * 5), String(i)); m = step.market; if (step.told) told.push(`${step.told}@${i}`); }
  return { told, market: m! };
}
const down = 1000 * (1 - config.alerts.freeMoneyFallPercent / 100), up = 1000 * (1 + config.alerts.freeMoneyRisePercent / 100);
describe('what is told about the free money of a market', () => {
  it('compares with the last message, waits for a second reading and stays silent for small changes', () => {
    expect(readings({}, [1000, 3], [down + 1, 5], [up - 1, 5]).told).toEqual([]);
    expect(readings({}, [1000, 3], [down, 5]).told).toEqual(['fell@5']); expect(readings({}, [1000, 3], [up, 5]).told).toEqual(['grew@5']);
    expect(readings({}, [1000, 3], [down, 1], [1000, 3], [down, 1], [1000, 1]).told).toEqual([]);
    const { market } = readings({}, [1000, 3], [down, 5]); expect(market.base).toEqual({ rawAmount: String(down * 1e6), at: at(25) });
  });
  it('waits some days before the next one about the same market, and compares with what was told', () => {
    const { told } = readings({}, [1000, 3], [500, 2], [200, WAIT * DAY + 4]); expect(told).toEqual(['fell@5', `fell@${5 + WAIT * DAY}`]);
    // Back where it was: nothing to tell once the wait is over.
    expect(readings({}, [1000, 3], [500, 2], [200, 50], [500, WAIT * DAY]).told).toEqual(['fell@5']);
  });
  it('leaves out changes that are small against what the wallet has there', () => {
    expect(readings({ own: 100 }, [10, 2], [4, 3], [19, 3]).told).toEqual([]); expect(readings({ own: null }, [10, 2], [4, 3]).told).toEqual(['fell@4']);
    expect(readings({ own: 100 }, [0, 2], [5, 3], [60, 3]).told).toEqual(['grew@7']);
  });
  it('tells when a deposit can no longer be taken out as a whole, and again only after it could be', () => {
    const lent = { side: 'lent' as const, own: 100 };
    expect(readings(lent, [1000, 3], [99, 400]).told).toEqual(['short@5']); expect(readings({ own: 100 }, [120, 3], [99, 5]).told).toEqual([]);
    // It was enough in between, and a day has passed.
    expect(readings(lent, [1000, 3], [99, 10], [101, DAY], [99, 3]).told).toEqual(['short@5', `short@${5 + 8 + DAY + 2}`]);
    expect(readings(lent, [1000, 3], [99, 10], [101, 10], [99, 10]).told).toEqual(['short@5']);
    // An earlier message about a change does not hold it back.
    expect(readings(lent, [1000, 3], [400, 5], [90, 5]).told).toEqual(['fell@5', 'short@10']);
    expect(readings(lent, [40, 3]).told).toEqual(['short@2']); expect(readings({ ...lent, own: null }, [1000, 3], [900, 5]).told).toEqual([]);
  });
});
const { borrowMoreBelowTargetPoints: UNDER, borrowMoreAgainTimes: AGAIN, borrowMoreWaitMinutes } = config.alerts, HOUR = borrowMoreWaitMinutes / 5;
/** A market of 1,000 coins with a target of 90%, by its use in percent. */
const at90 = (use: number, change: Partial<BorrowRoom> = {}): Partial<FreeMoneyReading> => ({ rawAmount: String(Math.round((1000 - use * 10) * 1e6)), room: { target: .9, use: use / 100, amount: Math.max(0, 900 - use * 10), limited: false, apr: .03, ...change } });
function uses(own: number | null, ...parts: [reading: number | Partial<FreeMoneyReading>, checks: number][]) {
  let m: FreeMoneyMarket | undefined, i = 0; const told: string[] = [];
  for (const [use, checks] of parts) for (let n = 0; n < checks; n++) { i++; const step = advanceMarket(m, reading(0, { own, ...(typeof use === 'number' ? at90(use) : use) }), at(i * 5), String(i), { changes: false, borrowMore: true }); m = step.market; if (step.told) told.push(`${step.told}@${i}`); }
  return { told, market: m! };
}
describe('"You can borrow more"', () => {
  const open = 90 - UNDER;
  it('is told by the first reading under the target after the market was at it, and not by one just below', () => {
    expect(uses(10, [95, 3], [open, 5]).told).toEqual(['opened@4']); expect(uses(10, [90, 1], [open, 1]).told).toEqual(['opened@2']);
    expect(uses(10, [95, 3], [90 - UNDER / 2, 5]).told).toEqual([]); expect(uses(10, [95, 3], [90 - UNDER / 2, 5], [open, 1]).told).toEqual(['opened@9']);
    expect(uses(10, [95, 1], [open, 1]).market).toMatchObject({ openedAt: at(10), offered: { at: at(10) } }); expect(uses(10, [95, 1], [open, 1]).market.full).toBeUndefined();
  });
  it('is told again when the market was full in between, but not within an hour, and then as soon as the hour is over', () => {
    expect(uses(10, [95, 1], [open, 5], [95, HOUR], [open, 5]).told).toEqual(['opened@2', `opened@${7 + HOUR}`]);
    expect(uses(10, [95, 1], [open, 1], [95, 1], [open, HOUR + 5]).told).toEqual(['opened@2', `opened@${2 + HOUR}`]); expect(uses(10, [95, 1], [open, 1], [95, 1], [open, 3], [95, HOUR]).told).toEqual(['opened@2']);
  });
  it('is told once more when much more can be borrowed than the last message said', () => {
    const twice = 90 - UNDER * AGAIN; expect(uses(10, [95, 1], [open, 2], [twice + UNDER / 4, 5], [twice, 5]).told).toEqual(['opened@2', 'more@9']);
    expect(uses(10, [twice, 3], [90 - UNDER * AGAIN * AGAIN, 3]).told).toEqual(['more@4']);
  });
  it('stays silent for a market that was open from the start, for a deposit, for an amount that is small against the loan, and without a target', () => {
    expect(uses(10, [50, 20]).told).toEqual([]); expect(uses(10, [95, 1], [{ ...at90(open), side: 'lent' }, 3]).told).toEqual([]);
    expect(uses(100_000, [95, 1], [open, 3]).told).toEqual([]); expect(uses(null, [95, 1], [open, 3]).told).toEqual(['opened@2']);
    // A reading without a target changes nothing of what is known.
    expect(uses(10, [95, 1], [{ room: null }, 3], [open, 2]).told).toEqual(['opened@5']);
  });
  it('counts a market whose borrowing cap is used up as full', () => {
    expect(uses(10, [at90(50, { amount: 0, limited: true }), 2], [at90(50, { amount: 60, limited: true }), 2]).told).toEqual(['opened@3']);
  });
  it('is one message, not two, when the free money grew at the same moment, and later changes are compared with it', () => {
    let m: FreeMoneyMarket | undefined; const told: string[] = [], both = { changes: true, borrowMore: true };
    [95, 95, 80, 80, 80, 95, 95].forEach((use, i) => { const step = advanceMarket(m, reading(0, { own: 10, ...at90(use) }), at(i * 5), String(i), both); m = step.market; if (step.told) told.push(`${step.told}@${i}`); });
    expect(told).toEqual(['opened@2', 'fell@6']);
  });
});
const history = (rules: Partial<AlertRules> = { newLiquidityAdded: true }, updatedAt = at(0)): WalletHistoryFile => ({ version: 1, wallets: [{ address, lastCheckedAt: at(0), manualLiquidationPrices: [], alerts: [{ network: 'ethereum', protocol: 'morpho', positionId, updatedAt, rules: { ...defaultAlertRules(), ...rules } }] }] });
const seen = (h: WalletHistoryFile, free: number, i: number, change: Partial<FreeMoneyObservation> = {}): FreeMoneyObservation => ({ watch: freeMoneyWatches(h)[0], checkedAt: at(i * 5), blockNumber: String(i), status: 'ok', readings: [reading(free, { side: 'lent' })], ...change });
type Run = ReturnType<typeof advanceFreeMoney>;
const step = (h: WalletHistoryFile, s: Run | null, o: FreeMoneyObservation) => advanceFreeMoney(h, s?.state ?? emptyFreeMoneyState(), s?.notifications ?? emptyFreeMoneyAlerts(), [o], o.checkedAt, 'schedule', id => ({ morpho: 'Morpho' })[id] ?? id);
describe('the watched positions', () => {
  it('carry over from any of the three older rules, where the market can be read', () => {
    for (const rules of [{ newLiquidityAdded: true }, { liquidityWithdrawn: true }, { utilizationAbove: { enabled: true, thresholdPercent: 90 } }]) expect(freeMoneyWatches(history(rules))).toMatchObject([{ address, network: 'ethereum', protocol: 'morpho', positionId, ruleUpdatedAt: at(0), changes: true }]);
    expect(freeMoneyWatches(history({}))).toEqual([]); const savings = history(); savings.wallets[0].alerts![0].protocol = 'sky'; expect(freeMoneyWatches(savings)).toEqual([]);
  });
  it('write one message with the amounts, and keep what they know when a reading fails', () => {
    const h = history(); let s = step(h, null, seen(h, 1000, 1));
    s = step(h, s, seen(h, 1000, 2, { status: 'error', readings: [], message: 'No answer' })); expect(s.state.watches[0]).toMatchObject({ status: 'error', message: 'No answer', markets: [{ rawAmount: '1000000000' }] });
    s = step(h, s, seen(h, 400, 3)); expect(s.added).toBe(0); s = step(h, s, seen(h, 400, 4)); expect(s.added).toBe(1);
    const [n] = s.notifications.notifications; expect(n).toMatchObject({ type: 'free-money', kind: 'fell', address, positionId, timestamp: at(20) });
    expect(n.text.split('\n')).toEqual([`Free money in your market fell by ${config.alerts.freeMoneyFallPercent}% or more`, `Wallet: ${address}`, 'Chain: Ethereum', 'Market: Morpho · wstETH / USDC', 'Free now: 400 USDC, it was 1,000 on 20 Dec, 12:05', 'Your deposit here: 100 USDC', 'Borrow APR: 5.00%', 'If more of it is borrowed, you may have to wait to take your deposit out.', 'Observed: 20 Dec, 12:20 (Kyiv)']);
    s = step(h, s, seen(h, 60, 5)); s = step(h, s, seen(h, 60, 5 + DAY)); expect(s.notifications.notifications.at(-1)!.text).toContain('You can’t take out your whole deposit now'); expect(s.notifications.notifications.at(-1)!.text).toContain('Free now: 60 of your 100 USDC');
    expect(parseFreeMoneyState(JSON.parse(JSON.stringify(s.state)))).toEqual(s.state); expect(parseFreeMoneyAlerts(JSON.parse(JSON.stringify(s.notifications)))).toEqual(s.notifications);
    expect(telegramAlertEnabled(n, h)).toBe(true); expect(telegramAlertEnabled(n, history({}))).toBe(false); expect(telegramAlertEnabled(n, history(undefined, at(60)))).toBe(false);
  });
  it('say what can be borrowed when the market of a loan falls under its target', () => {
    const h = history({ borrowMore: true }), loan = (use: number, i: number, change: Partial<BorrowRoom> = {}) => seen(h, 0, i, { readings: [reading(0, { ...at90(use, change), label: 'wstETH / WETH', symbol: 'WETH' })] });
    expect(freeMoneyWatches(h)).toMatchObject([{ changes: false, borrowMore: true }]);
    let s = step(h, null, loan(95, 1)); s = step(h, s, loan(80, 2)); expect(s.added).toBe(1); const [n] = s.notifications.notifications; expect(n).toMatchObject({ kind: 'opened', timestamp: at(10) });
    expect(n.text.split('\n')).toEqual(['You can borrow more now', `Wallet: ${address}`, 'Chain: Ethereum', 'Market: Morpho · wstETH / WETH', 'Lent out: 80% of the market, its target is 90%', 'You can borrow about 100 WETH before it is back at the target', 'Borrow APR: 5.00%, about 3.00% once all of that is borrowed', 'Free now: 200 WETH, it was 50 on 20 Dec, 12:05', 'Your loan here: 100 WETH', 'A larger loan lowers your health factor, so look at it first.', 'Observed: 20 Dec, 12:10 (Kyiv)']);
    s = step(h, s, loan(60, 3, { amount: 100 * AGAIN + 10, limited: true })); const more = s.notifications.notifications.at(-1)!; expect(more.kind).toBe('more'); expect(more.text).toContain('Now you can borrow even more'); expect(more.text).toContain(`You can borrow about ${100 * AGAIN + 10} WETH. The lender’s limits leave no more\nBorrow APR: 5.00%\nFree now: 400 WETH, it was 200 on 20 Dec, 12:10`);
    expect(parseFreeMoneyState(JSON.parse(JSON.stringify(s.state)))).toEqual(s.state); expect(parseFreeMoneyAlerts(JSON.parse(JSON.stringify(s.notifications)))).toEqual(s.notifications);
    const broken = structuredClone(s.state) as any; broken.watches[0].markets[0].offered.amount = 'all'; expect(() => parseFreeMoneyState(broken)).toThrow();
    // Each of the two alerts about a market has its own switch.
    expect(telegramAlertEnabled(n, h)).toBe(true); expect(telegramAlertEnabled(n, history({ liquidityWithdrawn: true }))).toBe(false); expect(telegramAlertEnabled(n, history({ newLiquidityAdded: true }))).toBe(true); expect(telegramAlertEnabled(n, history({ newLiquidityAdded: true, borrowMore: false }))).toBe(false);
    expect(telegramAlertEnabled({ ...n, kind: 'fell' }, h)).toBe(false);
  });
  it('start again with an edited rule, a closed position or another kind of position, and ignore an older block', () => {
    const h = history(), first = step(h, null, seen(h, 1000, 10));
    const edited = history({ liquidityWithdrawn: true }, at(55)); expect(step(edited, first, seen(edited, 400, 12)).state.watches[0].markets[0].base.rawAmount).toBe('400000000');
    expect(step(h, first, seen(h, 1000, 11, { status: 'inactive', readings: [] })).state.watches[0]).toMatchObject({ status: 'inactive', markets: [] });
    expect(step(h, first, seen(h, 400, 11, { readings: [reading(400)] })).state.watches[0].markets[0]).toMatchObject({ side: 'borrowed', base: { rawAmount: '400000000' } });
    expect(step(h, first, seen(h, 400, 11, { blockNumber: '9' })).state.watches[0].markets[0]).toMatchObject({ rawAmount: '1000000000' });
    expect(advanceFreeMoney(history({}), first.state, first.notifications, [], at(60)).state.watches).toEqual([]);
  });
  it('refuse a broken file instead of writing over it', () => {
    const h = history(), s = step(h, null, seen(h, 1000, 1)), broken = (change: (f: any) => void) => { const f = structuredClone(s.state) as any; change(f); return () => parseFreeMoneyState(f); };
    expect(broken(f => { f.watches[0].markets[0].base.rawAmount = '-1'; })).toThrow(); expect(broken(f => { f.watches[0].markets[0].side = 'both'; })).toThrow(); expect(broken(f => { f.watches.push(f.watches[0]); })).toThrow();
    expect(() => parseFreeMoneyState({ version: 2 })).toThrow(); expect(() => parseFreeMoneyAlerts({ version: 1, notifications: [{ id: 'x' }] })).toThrow();
    expect(() => step(h, s, seen(h, NaN, 2))).toThrow();
  });
});
