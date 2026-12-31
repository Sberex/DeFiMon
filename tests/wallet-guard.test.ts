import { describe, expect, it, vi } from 'vitest';
import config from '../config/config.json';
import { readCoinPrices } from '../server/coin-prices.js';
import { watchKey } from '../server/liquidity-alert-tracker.js';
import { advancePositionAlerts, emptyPositionAlertState, emptyPositionNotifications, enabledPositionWatches, evaluatePosition, parsePositionAlertState, type PositionObservation, type PositionWatch } from '../server/position-alert-tracker.js';
import { telegramAlertEnabled, telegramAlertText } from '../server/telegram-alerts.js';
import { advanceCoin, advanceGuard, applyScan, coinsOf, emptyWalletGuard, failedScan, guardPlaces, guardedWallets, loansFound, onlyGuarded, parseWalletGuard, scanDue, type CoinPrices, type GuardCoin, type WalletGuardFile } from '../server/wallet-guard.js';
import { networks } from '../server/networks.js';
import { networkNames } from '../src/networks.js';
import type { NetworkId, Portfolio } from '../src/types.js';
import { parseWalletHistory, type WalletHistoryFile } from '../src/wallet-history.js';
import { defaultAlertRules } from '../src/alert-rules.js';
// One switch for all loans and coins of a wallet: "A coin loses its price", "DeFiMon can't see your loans" and the loans without a rule.
const { coinFallPercent: FALL, coinFallMinutes: WAIT, coinFallAgainPercent: AGAIN, blindMinutes: BLIND, newLoanHours: HOURS, mostWatchedWallets: MOST } = config.alerts;
const start = Date.parse('2026-12-31T06:00:00.000Z'), at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
const address = '0x5ca1ab1e0000000000000000000000000000beef', on = { address, since: at(0) };
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', sUSDe = '0x9d39a5de30e57443bff2a8307a4256c8797a3497', WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', wstETH = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', UNI = '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984';
const asset = (symbol: string, token: string, supplied: number, borrowed: number, priceUsd = 1) => ({ symbol, address: token, supplied, borrowed, priceUsd, collateral: supplied > 0, liquidationThreshold: supplied > 0 ? 0.9 : null, liquidationPriceUsd: null, supplyRate: { apr: 0.05, note: '' }, borrowRate: { apr: 0.04, note: '' } });
const lender = (id: string, status: string, positions: object[], chain = 'Ethereum') => ({ id, name: id, chain, status, coverage: '', positions });
const loop = (healthFactor = 1.5, id = 'loop') => ({ id, label: 'sUSDe / USDC', suppliedUsd: 120_000, debtUsd: 60_000, healthFactor, risk: 'lower', notes: [], assets: [asset('sUSDe', sUSDe, 100_000, 0, 1.2), asset('USDC', USDC, 0, 60_000)] });
const portfolio = (protocols: object[], more: object = {}) => ({ address, chain: 'Ethereum', updatedAt: at(0), blockNumber: '1', wallets: [], protocols, ...more }) as unknown as Portfolio;
const history = (loanAlerts?: object, alerts?: object[], wallet = address): WalletHistoryFile => parseWalletHistory({ version: 1, wallets: [{ address: wallet, lastCheckedAt: at(0), manualLiquidationPrices: [], ...(alerts ? { alerts } : {}), ...(loanAlerts ? { loanAlerts } : {}) }] });
const none: CoinPrices = { now: new Map(), usual: new Map() }, check = (observations: PositionObservation[], prices = none) => ({ observations, keyOf: watchKey, prices });
const read = (p: Portfolio, when: string) => loansFound(p, 'ethereum', on, new Set(), watchKey).map(w => evaluatePosition(p, w, when, true));
const failed = (watch: PositionWatch, when: string): PositionObservation => ({ watch, checkedAt: when, blockNumber: null, status: 'error', message: 'down' });

describe('which wallets are watched', () => {
  it('takes only the first few that were switched on, because every message goes to one chat', () => {
    const wallets = Array.from({ length: MOST + 2 }, (_, i) => ({ address: `0x${String(i + 1).repeat(40).slice(0, 40)}`, lastCheckedAt: at(0), manualLiquidationPrices: [], loanAlerts: { enabled: i !== 0, updatedAt: at(100 - i) } }));
    const found = guardedWallets(parseWalletHistory({ version: 1, wallets })); expect(found).toHaveLength(MOST);
    expect(found[0]!.address).toBe(wallets.at(-1)!.address); expect(found.map(w => w.address)).not.toContain(wallets[0]!.address);
  });
});

describe('the full reading', () => {
  const full = portfolio([lender('aave-v3', 'ok', [loop()]), lender('euler-v2', 'ok', []), lender('morpho', 'ok', [{ ...loop(), id: 'deposit', debtUsd: 0, assets: [asset('USDC', '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', 5_000, 0)] }], 'Base'), lender('fluid', 'unavailable', []), lender('kinza', 'not-integrated', [])],
    { wallets: [{ chain: 'Ethereum', tokens: [{ address: USDC, symbol: 'USDC', valueUsd: 900 }, { address: WETH, symbol: 'WETH', valueUsd: 9_000 }, { address: UNI, symbol: 'UNI', valueUsd: 9_000 }, { address: wstETH, symbol: 'wstETH', valueUsd: 4_000 }, { address: sUSDe, symbol: 'sUSDe', valueUsd: 7_000, excludedReason: 'spam' }] }] });
  it('is due at once, then every few hours, and after an hour when a lender did not answer', () => {
    const empty = emptyWalletGuard(); expect(scanDue(empty, on, start)).toBe(true);
    const done = applyScan(empty, on, portfolio([lender('aave-v3', 'ok', [])]), at(1)); expect(scanDue(done, on, start + 61 * 60_000)).toBe(false); expect(scanDue(done, on, start + (HOURS * 60 + 1) * 60_000)).toBe(true);
    const gaps = applyScan(empty, on, full, at(1)); expect(scanDue(gaps, on, start + 30 * 60_000)).toBe(false); expect(scanDue(gaps, on, start + 62 * 60_000)).toBe(true);
    const down = failedScan(empty, on, at(1)); expect(scanDue(down, on, start + 5 * 60_000)).toBe(false); expect(scanDue(down, on, start + 62 * 60_000)).toBe(true);
    expect(scanDue(done, { address, since: at(5) }, start + 6 * 60_000)).toBe(true);
  });
  it('remembers where there are loans or deposits, and which dollar, BTC and ETH coins are held', () => {
    const file = applyScan(emptyWalletGuard(), on, full, at(1)), w = file.wallets[0]!;
    expect(w.places).toEqual(['base:morpho', 'ethereum:aave-v3']); expect(w.scan).toEqual({ at: at(1), complete: false });
    expect(w.searched).toMatchObject({ 'ethereum:euler-v2': at(1), 'ethereum:fluid': on.since }); expect(w.searched).not.toHaveProperty('ethereum:kinza');
    expect([...guardPlaces(file, on)]).toEqual([['base', ['morpho']], ['ethereum', ['aave-v3']]]);
    // Borrowed coins, plain ETH, coins that follow nothing and spam are left out, and small amounts.
    expect(coinsOf(full).map(c => [c.symbol, c.follows, Math.round(c.usd)])).toEqual([['sUSDe', 'USD', 120_000], ['USDC', 'USD', 5_000], ['wstETH', 'ETH', 4_000]]);
    expect(parseWalletGuard(JSON.parse(JSON.stringify(file)))).toEqual(file);
  });
  it('keeps what was known about a lender that does not answer, and about a network that is not there', () => {
    let file = applyScan(emptyWalletGuard(), on, portfolio([lender('aave-v3', 'ok', [loop()]), lender('morpho', 'ok', [loop()], 'Base')]), at(1));
    file = applyScan(file, on, portfolio([lender('aave-v3', 'unavailable', [])]), at(60)); expect(file.wallets[0]!.places).toEqual(['base:morpho', 'ethereum:aave-v3']); expect(file.wallets[0]!.coins.map(c => c.symbol)).toEqual(['sUSDe']);
    file = applyScan(file, on, portfolio([lender('aave-v3', 'ok', []), lender('morpho', 'ok', [], 'Base')]), at(120)); expect(file.wallets[0]).toMatchObject({ places: [], coins: [] });
  });
  it('can save every lender of every network', () => {
    const all = Object.entries(networks).flatMap(([id, n]) => n.protocolIds.map(p => ({ ...lender(p, 'ok', [loop()]), chain: networkNames[id as NetworkId] })));
    const file = applyScan(emptyWalletGuard(), on, portfolio(all), at(1)); expect(parseWalletGuard(file).wallets[0]!.places).toHaveLength(all.length); expect([...guardPlaces(file, on).values()].flat()).toHaveLength(all.length);
  });
  it('refuses a damaged file, and forgets a wallet whose switch is off', () => {
    expect(() => parseWalletGuard({ version: 1, wallets: [{ address }], notifications: [] })).toThrow('retained'); expect(() => parseWalletGuard(null)).toThrow('retained');
    expect(onlyGuarded(applyScan(emptyWalletGuard(), on, full, at(1)), []).wallets).toEqual([]);
  });
});

describe('a loan without a rule of its own', () => {
  it('is watched for a forced sale from the first reading, and forgotten when it is closed', () => {
    const h = history({ enabled: true, updatedAt: at(0) }), near = portfolio([lender('aave-v3', 'ok', [loop(1.0001)])]); let s = { state: emptyPositionAlertState(), notifications: emptyPositionNotifications(), added: 0 };
    const step = (p: Portfolio, minutes: number) => { const known = enabledPositionWatches(h, s.state.watches.map(w => w.watch)); s = advancePositionAlerts(h, s.state, s.notifications, [...known, ...loansFound(p, 'ethereum', on, new Set(known.map(watchKey)), watchKey)].map(w => evaluatePosition(p, w, at(minutes), true)), at(minutes)); };
    step(near, 5); expect(s.state.watches).toHaveLength(1); expect(s.state.watches[0]!.watch).toMatchObject({ auto: true, healthFactorBelow: true, borrowAprAboveSupplyApr: false, positionAprBelowPercent: null }); expect(s.added).toBe(0);
    step(near, 10); expect(s.added).toBe(1); expect(s.notifications.notifications[0]!.type).toBe('position-forced-sale-close'); expect(telegramAlertEnabled(s.notifications.notifications[0]!, h)).toBe(true);
    expect(parsePositionAlertState(JSON.parse(JSON.stringify(s.state)))).toEqual(s.state);
    // The message is not sent when the switch is off, or was turned on after it.
    expect(telegramAlertEnabled(s.notifications.notifications[0]!, history({ enabled: false, updatedAt: at(0) }))).toBe(false); expect(telegramAlertEnabled(s.notifications.notifications[0]!, history({ enabled: true, updatedAt: at(11) }))).toBe(false);
    step(portfolio([lender('aave-v3', 'ok', [])]), 15); expect(s.state.watches).toEqual([]);
  });
  it('leaves out the remains of a loan, but not one of unknown size', () => {
    const debt = (debtUsd: number | null) => loansFound(portfolio([lender('aave-v3', 'ok', [{ ...loop(), debtUsd }])]), 'ethereum', on, new Set(), watchKey).length;
    expect([debt(0.01), debt(config.losses.minimumUsd), debt(null)]).toEqual([0, 1, 1]);
  });
  it('adds the forced sale to positions that have other rules, and leaves them alone without the switch', () => {
    const rule = { network: 'ethereum', protocol: 'aave-v3', positionId: 'loop', updatedAt: at(0), rules: { ...defaultAlertRules(), borrowAprAboveSupplyApr: true } };
    expect(enabledPositionWatches(history(undefined, [rule]))[0]).toMatchObject({ healthFactorBelow: false }); expect(enabledPositionWatches(history({ enabled: true, updatedAt: at(0) }, [rule]))).toEqual([expect.objectContaining({ healthFactorBelow: true, borrowAprAboveSupplyApr: true })]);
    const auto = { address, network: 'ethereum', protocol: 'aave-v3', positionId: 'other', ruleUpdatedAt: at(0), borrowAprAboveSupplyApr: false, healthFactorBelow: true, positionAprBelowPercent: null, auto: true } as const;
    expect(enabledPositionWatches(history(undefined, [rule]), [auto])).toHaveLength(1); expect(enabledPositionWatches(history({ enabled: true, updatedAt: at(0) }, [rule]), [auto, auto])).toHaveLength(2);
  });
});

describe('DeFiMon can’t see your loans', () => {
  const p = portfolio([lender('aave-v3', 'ok', [loop()])]), scanned = applyScan(emptyWalletGuard(), on, p, at(1)), watch = loansFound(p, 'ethereum', on, new Set(), watchKey)[0]!;
  const seen = (file: WalletGuardFile, minutes: number) => advanceGuard(file, on, check(read(p, at(minutes))), at(minutes)), blind = (file: WalletGuardFile, minutes: number) => advanceGuard(file, on, check([failed(watch, at(minutes))]), at(minutes));
  it('says it once after an hour without a reading, with the last health factor, and once more when it is over', () => {
    let s = seen(scanned, 5); expect(s.told).toBe(0); s = blind(s.file, 4 + BLIND); expect(s.told).toBe(0); s = blind(s.file, 5 + BLIND); expect(s.told).toBe(1);
    expect(s.file.notifications[0]!.text).toBe(`DeFiMon can’t see one of your loans\nWallet: ${address}\nSince 31 Dec, 08:05 no reading worked, so no alert about a forced sale can come. Look at the lender yourself.\n• sUSDe / USDC on Ethereum: health factor 1.5000 at 31 Dec, 08:05\nObserved: 31 Dec, 09:05 (Kyiv)`);
    s = blind(s.file, 10 + BLIND); expect(s.told).toBe(0); s = seen(s.file, 15 + BLIND); expect(s.told).toBe(1); expect(s.file.notifications[1]!.text).toContain('DeFiMon sees your loans again'); expect(s.file.notifications[1]!.text).toContain('It could not read them from 31 Dec, 08:05 to 31 Dec, 09:15 (Kyiv).');
    expect(seen(s.file, 20 + BLIND).told).toBe(0); expect(telegramAlertText(s.file.notifications[0]!)).toContain('can’t see'); expect(telegramAlertEnabled(s.file.notifications[0]!, history({ enabled: true, updatedAt: at(0) }))).toBe(true); expect(telegramAlertEnabled(s.file.notifications[0]!, history())).toBe(false);
  });
  it('tells a gap in which no check ran at all when the checks are back', () => {
    const s = seen(seen(scanned, 5).file, 300); expect(s.told).toBe(1); expect(s.file.notifications[0]!.text).toContain('It could not read them from 31 Dec, 08:05 to 31 Dec, 13:00 (Kyiv).');
  });
  it('says nothing about a loan that is closed or not watched any more', () => {
    const file = seen(scanned, 5).file; expect(advanceGuard(file, on, check([{ watch, checkedAt: at(90), blockNumber: '1', status: 'inactive', message: 'closed' }]), at(90)).told).toBe(0); expect(advanceGuard(file, on, check([]), at(90)).told).toBe(0);
  });
  it('says when the wallet was never read, and when a lender does not answer for four full readings', () => {
    let s = advanceGuard(failedScan(emptyWalletGuard(), on, at(5)), on, check([]), at(BLIND)); expect(s.told).toBe(1); expect(s.file.notifications[0]!.text).toContain('The wallet could not be read since you turned the switch on'); expect(advanceGuard(s.file, on, check([]), at(BLIND + 5)).told).toBe(0);
    const partly = applyScan(emptyWalletGuard(), on, portfolio([lender('aave-v3', 'ok', []), lender('fluid', 'unavailable', [])]), at(1)), day = 4 * HOURS * 60;
    expect(advanceGuard(partly, on, check([]), at(BLIND)).told).toBe(0); s = advanceGuard(applyScan(partly, on, portfolio([lender('aave-v3', 'ok', []), lender('fluid', 'unavailable', [])]), at(day - 1)), on, check([]), at(day)); expect(s.told).toBe(1); expect(s.file.notifications[0]!.text).toContain(`For ${4 * HOURS} hours or more these lenders did not answer`); expect(s.file.notifications[0]!.text).toContain('• Ethereum: fluid');
  });
});

describe('a coin loses its price', () => {
  const coin: GuardCoin = { source: `ethereum:${sUSDe}`, symbol: 'sUSDe', follows: 'USD', usd: 120_000, where: [{ name: 'aave-v3 on Ethereum', usd: 120_000 }], usual: { price: 1.2, at: at(0) } };
  const price = (fall: number, minutes: number): CoinPrices => ({ now: new Map([[coin.source, { price: 1.2 * (1 - fall / 100), at: at(minutes) }]]), usual: new Map() });
  const run = (steps: [fall: number, minutes: number, readAt?: number][], from = coin) => steps.reduce((s, [fall, minutes, readAt]) => { const next = advanceCoin(s.coin, price(fall, readAt ?? minutes), at(minutes)); return { coin: next.coin, told: [...s.told, ...(next.told === undefined ? [] : [Math.round(next.told * 10) / 10])] }; }, { coin: from, told: [] as number[] });
  it('waits until it stays low for an hour, then tells it once, and again when it falls much further', () => {
    const low = FALL + 0.5; expect(run([[low, 5], [low, 4 + WAIT]]).told).toEqual([]); expect(run([[low, 5], [low, 5 + WAIT], [low + 1, 20 + WAIT]]).told).toEqual([low]);
    expect(run([[low, 5], [low, 5 + WAIT], [low + AGAIN - 0.1, 20 + WAIT], [low + AGAIN + 1, 30 + WAIT]]).told).toEqual([low, low + AGAIN + 1]);
  });
  it('needs a new price, not the first low one read again', () => { expect(run([[5, 5], [5, 5 + WAIT, 4]]).told).toEqual([]); });
  it('starts the hour again after one good price, and is armed again after an hour back at its price', () => {
    expect(run([[5, 5], [0, 30], [5, 35], [5, 10 + WAIT]]).told).toEqual([]);
    const down = run([[5, 5], [5, 5 + WAIT]]); expect(run([[0, 100], [5, 110], [5, 110 + WAIT]], down.coin).told).toEqual([]); expect(run([[0, 100], [0, 100 + WAIT], [5, 170 + WAIT], [5, 170 + 2 * WAIT]], down.coin).told).toEqual([5]);
  });
  it('keeps the usual price from before the fall, and says nothing without a price', () => {
    const down = run([[5, 5], [5, 5 + WAIT]]).coin; const later = advanceCoin(down, { now: price(5, 500).now, usual: new Map([[coin.source, 1.14]]) }, at(500)); expect(later.coin.usual!.price).toBe(1.2);
    expect(advanceCoin({ ...coin, lowSince: at(5) }, none, at(500))).toEqual({ coin: { ...coin, lowSince: at(5) } });
  });
  it('writes the price, the fall and where the coin is', () => {
    const file: WalletGuardFile = { version: 1, wallets: [{ address, since: on.since, scan: { at: at(1), complete: true }, searched: { 'ethereum:aave-v3': at(1) }, places: [], coins: [{ ...coin, lowSince: at(5) }], loans: {} }], notifications: [] };
    const s = advanceGuard(file, on, check([], price(5, 5 + WAIT)), at(5 + WAIT)); expect(s.told).toBe(1);
    expect(s.file.notifications[0]!.text).toBe(`A coin loses its price: sUSDe\nWallet: ${address}\nPrice: $1.1400, 5.0% under its usual $1.2000 of the last 7 days\nYou had about $120,000 of it before the fall: aave-v3 on Ethereum ($120,000)\nBehind a loan, its fall brings a forced sale closer.\nObserved: 31 Dec, 09:05 (Kyiv)`); expect(parseWalletGuard(s.file)).toEqual(s.file);
    // The same coin on a second network is told in the same message.
    const base = { ...coin, source: `base:${sUSDe}`, usd: 5_000, where: [{ name: 'morpho on Base', usd: 5_000 }], lowSince: at(5) }, both = { ...file, wallets: [{ ...file.wallets[0]!, coins: [...file.wallets[0]!.coins, base] }] };
    const two = advanceGuard(both, on, check([], { now: new Map([...price(5, 5 + WAIT).now, [base.source, { price: 1.1, at: at(5 + WAIT) }]]), usual: new Map() }), at(5 + WAIT)); expect(two.told).toBe(1);
    expect(two.file.notifications[0]!.text).toContain('Price: $1.1000, 8.3% under'); expect(two.file.notifications[0]!.text).toContain('about $125,000 of it before the fall: aave-v3 on Ethereum ($120,000), morpho on Base ($5,000)');
  });
});

describe('prices of coins', () => {
  const hour = Math.floor(start / 3_600_000) * 3600, list = (price: number, n = 168) => Array.from({ length: n }, (_, i) => ({ timestamp: hour - i * 3600, price }));
  it('asks DefiLlama for coins only, and measures a coin that follows ETH in ETH', async () => {
    const asked: string[] = [], fetcher = vi.fn(async (url: string) => { const u = decodeURIComponent(url); asked.push(u); const name = u.match(/chart\/([^?]+)/)?.[1];
      return Response.json(name ? { coins: { [name]: { prices: list(name.startsWith('coingecko') ? 2_000 : name.endsWith(wstETH) ? 2_500 : 1) } } } : { coins: { [`ethereum:${wstETH}`]: { price: 2_400, timestamp: start / 1000 }, 'coingecko:ethereum': { price: 2_000, timestamp: start / 1000 }, [`ethereum:${USDC}`]: { price: 0.99, timestamp: start / 1000 - 3 * 3600 } } }); });
    const got = await readCoinPrices([{ source: `ethereum:${wstETH}`, follows: 'ETH' }, { source: `ethereum:${USDC}`, follows: 'USD' }], fetcher as never, () => start);
    expect(got.now.get(`ethereum:${wstETH}`)).toEqual({ price: 1.2, at: at(0) }); expect(got.usual.get(`ethereum:${wstETH}`)).toBe(1.25);
    // A price of three hours ago says nothing about now.
    expect(got.now.has(`ethereum:${USDC}`)).toBe(false); expect(got.usual.get(`ethereum:${USDC}`)).toBe(1); expect(asked.join()).not.toContain(address);
  });
  it('asks nothing without coins, does not ask again for a usual price that is still fresh, and survives a service that is down', async () => {
    const down = vi.fn(async () => new Response('', { status: 500 })); expect((await readCoinPrices([], down as never)).now.size).toBe(0); expect(down).not.toHaveBeenCalled();
    const got = await readCoinPrices([{ source: `ethereum:${USDC}`, follows: 'USD', usual: { price: 1, at: at(0) } }], down as never, () => start + 60_000); expect(down).toHaveBeenCalledTimes(1); expect([got.now.size, got.usual.size]).toEqual([0, 0]);
    expect((await readCoinPrices([{ source: `ethereum:${USDC}`, follows: 'USD' }], down as never, () => start)).usual.size).toBe(0);
  });
});
