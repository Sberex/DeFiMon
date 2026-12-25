import { describe, expect, it, vi } from 'vitest';
import type { InfoRequest } from '../server/hyperliquid/client';
import { readExchangePast } from '../server/hyperliquid/past';
import { createHyperliquidReader } from '../server/hyperliquid/reader';
import { freeOn, stakeMonth, type StakeEvent, type StakeReward } from '../server/hyperliquid/staking';
import { growthSince, leaderPartAt, vaultMonth, type VaultRecord } from '../server/hyperliquid/vaults';
import { rebuildExchange, timesBeforeLeaders } from '../server/tx-history/exchange';
import { hyperliquidTotals } from '../src/hyperliquid';
const DAY = 86_400_000, NOW = Date.UTC(2026, 11, 25), WALLET = '0x' + 'a'.repeat(40), VAULT = '0x' + 'd'.repeat(40), LEADER = '0x' + 'e'.repeat(40);
const record = (points: Partial<Record<'day' | 'month' | 'allTime', [number, number, number][]>>): VaultRecord => Object.entries(points).map(([k, p]) => [k, { accountValueHistory: p.map(([t, v]) => [t, String(v)]), pnlHistory: p.map(([t, , g]) => [t, String(g)]) }]);
/** The vault doubles in 100 days, falls by a quarter in 10, and gains a tenth in the last 10. Its month record begins with the fall. */
const vault = record({ allTime: [[NOW - 120 * DAY, 1_000, 0], [NOW - 20 * DAY, 2_000, 1_000], [NOW, 1_650, 650]], month: [[NOW - 20 * DAY, 2_000, 0], [NOW - 10 * DAY, 1_500, -500], [NOW, 1_650, -350]] });

describe('a share of a Hyperliquid vault', () => {
  it('follows the vault, with the closest record where there is one', () => {
    expect(growthSince(vault, NOW - 120 * DAY)).toBeCloseTo((1 + 1_000 / 1_000) * (1 - 500 / 2_000) * 1.1, 6);
    expect(growthSince(vault, NOW - 10 * DAY)).toBeCloseTo(1.1, 6); expect(growthSince(vault, NOW - 5 * DAY)).toBeCloseTo(1.05, 6); expect(growthSince(vault, NOW)).toBe(1); expect(growthSince(vault, NOW - 121 * DAY)).toBeNull();
    const m = vaultMonth(vault, NOW)!; expect(m.days).toBe(30); expect(m.fall).toBeCloseTo(0.25, 6); expect(m.largestFall).toBeCloseTo(0.25, 6); expect(m.result).toBeCloseTo(1.1 * 0.75 * 1.1 - 1, 6);
  });
  it('is not moved by money that comes or goes, and never loses more than everything', () => {
    expect(growthSince(record({ allTime: [[0, 1_000, 0], [DAY, 9_000, 0], [2 * DAY, 9_900, 900]] }), 0)).toBeCloseTo(1.1, 6);
    expect(vaultMonth(record({ allTime: [[NOW - 5 * DAY, 100, 0], [NOW, 0, -300]] }), NOW)).toMatchObject({ days: 5, result: -1, fall: 1 }); expect(vaultMonth([], NOW)).toBeNull();
  });
  it('knows the leader’s part of an earlier day from the moves since then', () => {
    // 500 went in 20 days ago and 300 of it, shares once worth 200, came out 10 days ago. Today's share: (500 × 0.75 − 300) × 1.1 = 82.50.
    const share = { fee: 0.1, equity: 82.5, paid: 50, record: vault }, moves = [{ time: NOW - 20 * DAY, vault: VAULT, usdc: 500, paid: 250 }, { time: NOW - 10 * DAY, vault: VAULT, usdc: -300, paid: -200 }];
    expect(leaderPartAt(share, moves, NOW)).toBeCloseTo(3.25, 6); expect(leaderPartAt(share, moves, NOW - 10 * DAY - 1)).toBeCloseTo(0.1 * (375 - 250), 4); expect(leaderPartAt(share, moves, NOW - 21 * DAY)).toBe(0);
    // Before the vault's record begins nothing is known, unless the wallet was not in it yet.
    expect(leaderPartAt(share, moves, NOW - 200 * DAY)).toBe(0); expect(leaderPartAt(share, [], NOW - 200 * DAY)).toBe(0); expect(leaderPartAt(share, [{ time: NOW - 300 * DAY, vault: VAULT, usdc: 1, paid: 1 }], NOW - 200 * DAY)).toBeNull();
  });
});

const flat = { marginSummary: { accountValue: '0' }, crossMarginSummary: { accountValue: '0' }, crossMaintenanceMarginUsed: '0', assetPositions: [] };
/** 1,000 USDC and 5,000 in a vault, of which 3,000 were paid in. The leader takes 10%. */
const wallet = (changes: { details?: object | null; official?: number } = {}) => vi.fn(async (r: InfoRequest) => {
  const followerState = { vaultEquity: '5000', pnl: '2000', allTimePnl: '2600', vaultEntryTime: 1 }, details = { name: 'Test vault', leader: LEADER, leaderCommission: 0.1, isClosed: false, maxDistributable: 900, followerState, portfolio: vault, ...changes.details };
  if (r.type === 'vaultDetails') { if (r.vaultAddress === WALLET) return null; if (changes.details === null) throw new Error('down'); return details; }
  return ({ perpDexs: [null], allPerpMetas: [{ collateralToken: 0 }], perpCategories: [], spotMetaAndAssetCtxs: [{ tokens: [{ index: 0, name: 'USDC', evmContract: null }], universe: [] }, []], subAccounts: null, userAbstraction: 'default', clearinghouseState: flat,
    spotClearinghouseState: { balances: [{ coin: 'USDC', token: 0, total: '1000' }] }, borrowLendUserState: { tokenToState: [], healthFactor: null }, userVaultEquities: [{ vaultAddress: VAULT, equity: '5000' }], delegatorSummary: { delegated: '0', undelegated: '0', totalPendingWithdrawal: '0' },
    portfolio: [['day', { accountValueHistory: [[NOW, String(changes.official ?? 6_000)]] }]] } as Record<string, unknown>)[r.type];
});
const read = (info: ReturnType<typeof wallet>) => createHyperliquidReader({ info: info as never, node: null, now: () => NOW, usdcPrice: async () => 1 })(WALLET);
describe('net value of a vault share', () => {
  it('is what a withdrawal pays, and is still compared with Hyperliquid’s own total', async () => {
    const r = await read(wallet()), v = r.accounts[0]!.vaults[0]!; expect(r).toMatchObject({ status: 'ok', warnings: [] });
    expect(v).toMatchObject({ equityUsdc: 4_800, leaderPartUsdc: 200, paidUsdc: 3_000, allTimePnlUsdc: 2_400, payableUsdc: 900 }); expect(hyperliquidTotals(r)).toMatchObject({ valueUsd: 5_800, vaultsUsd: 4_800 });
    expect((await read(wallet({ official: 5_000 }))).warnings[0]).toContain('DeFiMon counts 6,000 USDC, Hyperliquid says 5,000');
  });
  it('has no leader’s part after a loss, for the leader, and without a fee', async () => {
    for (const details of [{ followerState: { vaultEquity: '5000', pnl: '-100', allTimePnl: '-100', vaultEntryTime: 1 } }, { leader: WALLET }, { leaderCommission: 0 }]) expect((await read(wallet({ details }))).accounts[0]!.vaults[0]).toMatchObject({ equityUsdc: 5_000, leaderPartUsdc: 0 });
  });
  it('says so when the leader’s part could not be read', async () => {
    const r = await read(wallet({ details: null })); expect(r.status).toBe('partial'); expect(r.accounts[0]!.vaults[0]).toMatchObject({ equityUsdc: 5_000, leaderPartUsdc: null });
    expect(r.warnings).toEqual(['The main account: the leader’s part of the profit could not be read for 1 vault. The value there is before it, so it can be too high.', 'Not read this time: vault details. Nothing else in the value is affected.']);
  });
});

describe('staked HYPE', () => {
  const prices = new Map(Array.from({ length: 31 }, (_, i) => [NOW - (30 - i) * DAY, 100 - i])), daily = (amount: string): StakeReward[] => Array.from({ length: 30 }, (_, i) => ({ time: NOW - (29 - i) * DAY, source: 'delegation', totalAmount: amount }));
  const month = (r: { events?: StakeEvent[]; rewards?: StakeReward[]; delegated?: number; total?: number }) => stakeMonth({ rewards: daily('0.1'), events: [], delegated: 1_003, total: 1_003, price: 70, prices, now: NOW, ...r });
  it('keeps the rewards apart from the price', () => {
    const m = month({}); expect(m.rewards).toBeCloseTo(3, 6); expect(m.rate).toBeCloseTo(0.1 / 1_001.4 * 365, 4);
    // Each reward at its day's price: 0.1 × (99 + 98 + … + 70). The coins lost $1 a day.
    expect(m.rewardsUsdc).toBeCloseTo(0.1 * 2_535, 6); expect(m.priceUsdc).toBeCloseTo(-30 * 1_001.45, 0);
  });
  it('does not take a deposit for a reward or a price gain', () => {
    const at = NOW - 15 * DAY + 1, events: StakeEvent[] = [{ time: at, delta: { cDeposit: { amount: '500' } } }, { time: at, delta: { delegate: { amount: '500', isUndelegate: false } } }], m = month({ events, delegated: 1_503, total: 1_503 });
    expect(m.rewards).toBeCloseTo(3, 6); expect(m.rate).toBeCloseTo(3 / (30 * 1_001.4 + 14 * 500) * 365, 3); expect(m.priceUsdc).toBeCloseTo(-30 * 1_001.45 - 14 * 500, -1);
  });
  it('leaves unknown what a missing price would decide, and leaves a commission out of the rate', () => {
    const m = stakeMonth({ rewards: daily('0.1'), events: [], delegated: 1_003, total: 1_003, price: 70, prices: new Map(), now: NOW }); expect(m).toMatchObject({ rewardsUsdc: null, priceUsdc: null }); expect(m.rate).not.toBeNull();
    expect(month({ rewards: [{ time: NOW - DAY, source: 'commission', totalAmount: '5' }] })).toMatchObject({ rewards: 5, rate: null });
  });
  it('knows when coins on their way out are free', () => {
    const out = (time: number, phase: string): StakeEvent => ({ time, delta: { withdrawal: { amount: '1', phase } } }); expect(freeOn([out(NOW - 9 * DAY, 'initiated'), out(NOW - 2 * DAY, 'finalized'), out(NOW - 3 * DAY, 'initiated'), out(NOW - DAY, 'initiated')], NOW)).toBe(NOW + 6 * DAY); expect(freeOn([], NOW)).toBeNull();
  });
});

describe('a vault share in History', () => {
  const sec = (ms: number) => ms / 1000, start = NOW - 10 * DAY, series = (points: [number, number, number][]) => ({ accountValueHistory: points.map(([t, v]) => [t, String(v)]), pnlHistory: points.map(([t, , p]) => [t, String(p)]) });
  const info = async (r: InfoRequest) => r.type === 'portfolio' ? [['allTime', series([[start, 750, 0], [NOW, 825, 75]])]] : r.type === 'subAccounts' ? null : r.type === 'userNonFundingLedgerUpdates' ? [] : r.type === 'vaultDetails' ? { portfolio: vault } : (() => { throw new Error(r.type); })();
  const past = async (saved?: { time: string; usd: number; lowUsd: number; highUsd: number; leaderUsd?: number }[]) => (await readExchangePast(info as never, { wallet: WALLET, accounts: [WALLET], times: saved ? [] : [sec(start)], leaderTimes: timesBeforeLeaders([sec(start)], saved), vaults: [{ account: WALLET, address: VAULT, fee: 0.1, equity: 825, paid: 250 }], from: sec(start), end: sec(NOW) }))!;
  const rebuild = async (saved?: Parameters<typeof past>[0]) => rebuildExchange(await past(saved), { boundaries: [sec(start)], anchorTime: sec(NOW), closingUsd: 825 - 57.5, saved, usdc: () => 1 });
  it('starts a month after the leader’s part too, so the first month shows no false loss', async () => {
    const { values, result } = await rebuild(); expect(values).toMatchObject([{ usd: 700, lowUsd: 700, leaderUsd: 50 }]); expect(result.lines.filter(l => l.line === 'exchange-result').map(l => l.usd)).toEqual([67.5]);
  });
  it('corrects a saved month start once', async () => {
    const old = [{ time: new Date(start).toISOString(), usd: 750, lowUsd: 740, highUsd: 760 }], first = await rebuild(old); expect(first.values).toEqual([{ time: old[0]!.time, usd: 700, lowUsd: 690, highUsd: 710, leaderUsd: 50 }]);
    expect((await rebuild(first.values)).values).toEqual(first.values);
  });
});
