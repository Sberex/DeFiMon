import { describe, expect, it, vi } from 'vitest';
import { checkLimits, testExits } from '../scripts/limit-check.js';
import { LIMIT_ALERTS_PATH, advanceLimitAlerts, emptyLimitAlerts, parseLimitAlerts } from '../server/limit-alerts.js';
import { telegramAlertEnabled, telegramAlertText } from '../server/telegram-alerts.js';
import { exitSummary, readExit, type ExitCoin } from '../src/exits.js';
import { crossings } from '../src/limits.js';
import type { Portfolio } from '../src/types.js';
import { mergeWalletHistory, parseWalletHistory } from '../src/wallet-history.js';
// Manifest step 8: one message when a limit is crossed or a position weakens.
const address = '0x5ca1ab1e0000000000000000000000000000beef', USD3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48';
const asset = (symbol: string, token: string, supplied: number, borrowed: number, limit: number | null) => ({ symbol, address: token, supplied, borrowed, priceUsd: 1, collateral: supplied > 0, liquidationThreshold: limit, liquidationPriceUsd: null, supplyRate: { apr: 0.05, note: '' }, borrowRate: { apr: 0.05, note: '' } });
const portfolio = (healthFactor = 1.5) => ({ address, chain: 'Ethereum', updatedAt: '2026-12-22T10:00:00.000Z', blockNumber: '1', wallets: [], protocols: [{ id: 'aave-v3', name: 'Aave v3', chain: 'Ethereum', status: 'ok', coverage: '', positions: [
  { id: 'loop', label: 'USD3 / USDC', suppliedUsd: 100_000, debtUsd: 60_000, healthFactor, risk: 'lower', notes: [], assets: [asset('USD3', USD3, 100_000, 0, 0.9), asset('USDC', USDC, 0, 60_000, null)] }] }] }) as unknown as Portfolio;
const coin: ExitCoin = { network: 'ethereum', token: USD3, symbol: 'USD3', amount: 100_000, inVault: false, usd: 100_000, holders: [] };
const closed = exitSummary([readExit(coin, { network: 'ethereum', token: USD3, checkedAt: '', redemption: { state: 'closed', amount: 0 }, sale: { state: 'quoted', usd: 30_000 } })]);
const open = exitSummary([readExit(coin, { network: 'ethereum', token: USD3, checkedAt: '', redemption: { state: 'open', amount: 100_000 }, sale: { state: 'quoted', usd: 99_900, fair: true } })]);
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 2)).toISOString();

describe('what is over a limit', () => {
  it('names the issuer and the protocol that hold too much, and every position with something wrong', () => {
    expect(crossings(portfolio(), 100_000, open).map(c => c.id)).toEqual(['protocol:Aave v3', 'issuer:3Jane']);
    const found = crossings(portfolio(), 100_000, closed); expect(found.map(c => c.id)).toEqual(['protocol:Aave v3', 'issuer:3Jane', 'slow-exit', 'impaired:Ethereum:loop']);
    expect(found[0]!.text).toBe('Aave v3 holds 40% of your net value. Your limit is 25%.'); expect(found[2]!.text).toBe('70% of your money can’t be had within 7 days, or nobody says when. Your limit is 15%.');
    expect(found[3]!.text).toBe('USD3 / USDC (Aave v3, Ethereum): Withdrawals of USD3 are closed: its vault pays almost nothing today.');
  });
  it('says nothing about ways out that were not tested, and nothing without a net value', () => {
    expect(crossings(portfolio(), 1_000_000, null)).toEqual([]); expect(crossings(portfolio(0.99), 1_000_000, null).map(c => c.id)).toEqual(['impaired:Ethereum:loop']); expect(crossings(portfolio(), 0, open)).toEqual([]);
    const unknown = exitSummary([readExit(coin, null)]); expect(crossings(portfolio(), 1_000_000, unknown)).toEqual([]);
  });
});
describe('the pool a loan comes from', () => {
  const model = (borrowed: number) => ({ model: 'lines', pool: 'usdc', borrowed, supplied: borrowed / 0.8, today: 0.04, curve: [{ to: 0.9, a: 0.04 }, { a: 0.6 }] });
  const borrowed = (healthFactor: number, pool: number) => { const p = portfolio(healthFactor), usdc = p.protocols[0]!.positions[0]!.assets[1]!; Object.assign(usdc, { loanRate: model(pool), borrowRate: { apr: 0.04, note: '' } }); return p; };
  it('tells you when most of its loans are yours, and when a full pool would soon close yours', () => {
    expect(crossings(borrowed(1.5, 100_000), 1_000_000, null)).toEqual([{ id: 'pool:usdc', text: 'You owe 60% of everything lent out in one pool of USDC (Aave v3, Ethereum), so your own steps set its rate. Your limit is 35%.' }]);
    expect(crossings(borrowed(1.5, 1_000_000), 1_000_000, null)).toEqual([]);
    expect(crossings(borrowed(1.005, 1_000_000), 1_000_000, null)).toEqual([{ id: 'weakened:Ethereum:loop', text: expect.stringMatching(/If its pool fills up and stays full, interest alone leads to a forced sale after \d days?\.$/) }]);
  });
});
describe('one message per crossing', () => {
  const wallet = { address, since: day(1) }, a = { id: 'issuer:A', text: 'A holds too much.' }, b = { id: 'bad-month', text: 'A bad month costs too much.' };
  it('tells everything once, then only what is new', () => {
    const first = advanceLimitAlerts(emptyLimitAlerts(), wallet, [a], day(2)); expect(first.told).toBe(1); expect(first.file.notifications[0]!.text).toBe(`DeFiMon · One new warning\nWallet: ${address}\n• A holds too much.\nChecked: 2 Dec 2026, 04:00 (Kyiv)`);
    const second = advanceLimitAlerts(first.file, wallet, [a, b], day(3)); expect(second.told).toBe(1); expect(second.file.notifications[1]!.text).not.toContain('A holds');
    expect(advanceLimitAlerts(second.file, wallet, [a, b], day(4)).told).toBe(0);
  });
  it('a value that swings around its limit is one crossing; after a quiet week it is a new one', () => {
    let file = advanceLimitAlerts(emptyLimitAlerts(), wallet, [a], day(2)).file; file = advanceLimitAlerts(file, wallet, [], day(3)).file;
    const again = advanceLimitAlerts(file, wallet, [a], day(5)); expect(again.told).toBe(0);
    expect(advanceLimitAlerts(again.file, wallet, [a], day(12)).told).toBe(1);
  });
  it('turning it off and on again starts afresh, and other wallets stay as they are', () => {
    const other = advanceLimitAlerts(emptyLimitAlerts(), { ...wallet, address: address.replace('beef', 'cafe') }, [a], day(2)).file, file = advanceLimitAlerts(other, wallet, [a], day(2)).file; expect(file.watches).toHaveLength(2);
    expect(advanceLimitAlerts(file, { address, since: day(3) }, [a], day(3)).told).toBe(1);
  });
  it('refuses a damaged file', () => { expect(() => parseLimitAlerts({ version: 1, watches: [{ address: 'x' }], notifications: [] })).toThrow('retained'); expect(() => parseLimitAlerts(null)).toThrow(); });
});
describe('after a rebuild', () => {
  it('saves the new warnings, and tries again when another job wrote in between', async () => {
    let saved: unknown = null, version = 0, clash = true; const files = { read: vi.fn(async (path: string) => { expect(path).toBe(LIMIT_ALERTS_PATH); return saved ? { data: saved, version: String(version) } : null; }), write: vi.fn(async (_path: string, data: unknown) => { if (clash) { clash = false; return 'conflict' as const; } saved = data; version++; return 'ok' as const; }) };
    expect(await checkLimits(files, { address, since: day(1) }, portfolio(), 100_000, day(2), async () => closed)).toBe(4); expect(files.write).toHaveBeenCalledTimes(2);
    expect(await checkLimits(files, { address, since: day(1) }, portfolio(), 100_000, day(3), async () => closed)).toBe(0);
  });
  it('asks the next server when one does not answer, and gives up without guessing', async () => {
    const reading = { network: 'ethereum', token: USD3, checkedAt: '', redemption: { state: 'open', amount: 100_000 }, sale: { state: 'quoted', usd: 99_900 } }, answer = vi.fn(async (url: URL) => url.host === 'one.test' ? new Response('', { status: 503 }) : Response.json({ exits: [reading] }));
    expect((await testExits(portfolio(), answer as never, ['https://one.test', 'https://two.test']))!.week).toBe(100_000); expect(await testExits(portfolio(), (async () => { throw new Error('down'); }) as never, ['https://one.test'])).toBeNull();
  });
});
describe('the switch', () => {
  const wallet = (limitAlerts?: object) => ({ version: 1, wallets: [{ address, lastCheckedAt: day(1), manualLiquidationPrices: [], ...(limitAlerts ? { limitAlerts } : {}) }] });
  const note = { id: 'a'.repeat(64), type: 'limit' as const, address, timestamp: day(3), text: 'DeFiMon · One new warning' };
  it('is kept with the wallet, the latest choice wins, and a damaged one is refused', () => {
    const on = parseWalletHistory(wallet({ enabled: true, updatedAt: day(2) })), off = parseWalletHistory(wallet({ enabled: false, updatedAt: day(4) }));
    expect(on.wallets[0]!.limitAlerts).toEqual({ enabled: true, updatedAt: day(2) }); expect(mergeWalletHistory(off, on).wallets[0]!.limitAlerts!.enabled).toBe(false); expect(mergeWalletHistory(on, parseWalletHistory(wallet())).wallets[0]!.limitAlerts!.enabled).toBe(true);
    expect(() => parseWalletHistory(wallet({ enabled: 'yes', updatedAt: day(2) }))).toThrow();
  });
  it('is asked again right before the message is sent', () => {
    expect(telegramAlertText(note)).toBe(note.text); expect(telegramAlertEnabled(note, parseWalletHistory(wallet({ enabled: true, updatedAt: day(2) })))).toBe(true);
    expect(telegramAlertEnabled(note, parseWalletHistory(wallet({ enabled: false, updatedAt: day(4) })))).toBe(false); expect(telegramAlertEnabled(note, parseWalletHistory(wallet({ enabled: true, updatedAt: day(4) })))).toBe(false); expect(telegramAlertEnabled(note, parseWalletHistory(wallet()))).toBe(false);
  });
});
