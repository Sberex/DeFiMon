import { describe, expect, it, vi } from 'vitest';
import type { Server } from 'node:http';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import config from '../config/config.json';
import { createApp } from '../server/app';
import { compoundPage } from '../server/lender-pages';
import { readRoom, roomMarket, roomMarkets } from '../server/market-room';
import { advanceRoomAlert, advanceRoomAlerts, emptyRoomNotifications, emptyRoomState, parseRoomNotifications, parseRoomState, roomChoices, type RoomMemory, type RoomObservation } from '../server/room-alerts';
import { createRoomService, observeRoom } from '../server/room-reader';
import { telegramAlertEnabled, telegramAlertText } from '../server/telegram-alerts';
import { createWalletHistoryStore } from '../server/wallet-history-store';
import { monitorStatus } from '../src/monitor-status';
import { fitsNow, mergeRoomAlerts, parseRoomAlertInput, roomAmount, suggestedAmount, type RoomAlert, type RoomCoin } from '../src/room-alerts';
import { forVisitor, mergeWalletHistory, parseWalletHistory, type WalletHistoryFile } from '../src/wallet-history';
const { roomAgainTimes: AGAIN, roomWaitMinutes: WAIT, mostRoomAlerts: MOST } = config.alerts;
const wallet = '0x1111111111111111111111111111111111111111', comet = '0xc3d688b66703497daa19211eedff47f25384cdc3', cbBTC = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', WBTC = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599';
const start = Date.parse('2027-01-01T09:00:00.000Z'), at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
const alert = (more: Partial<RoomAlert> = {}): RoomAlert => ({ network: 'ethereum', protocol: 'compound', market: comet, reserve: cbBTC, least: 0.25, enabled: true, symbol: 'cbBTC', updatedAt: at(0), ...more });
const history = (...roomAlerts: RoomAlert[]): WalletHistoryFile => ({ version: 1, wallets: [{ address: wallet, lastCheckedAt: at(0), manualLiquidationPrices: [], roomAlerts }] });
const coin = (free: number | null, more: Partial<RoomCoin> = {}): RoomCoin => ({ reserve: cbBTC, token: cbBTC, symbol: 'cbBTC', cap: 900, free, open: true, ...more });

describe('the saved choice', () => {
  it('takes only a known shape, and keeps addresses in one form', () => {
    const { symbol: _s, updatedAt: _u, ...input } = alert({ market: comet.toUpperCase().replace('0X', '0x') }); expect(parseRoomAlertInput(input).market).toBe(comet); expect(parseRoomAlertInput({ ...input, protocol: 'aave-v4', reserve: `${WBTC}/3` }).reserve).toBe(`${WBTC}/3`);
    for (const wrong of [{ least: 0 }, { least: NaN }, { least: '1' }, { network: 'mars' }, { market: 'x' }, { reserve: `${cbBTC}/a` }, { reserve: '' }, { enabled: 1 }, { protocol: '../x' }, { more: 1 }]) expect(() => parseRoomAlertInput({ ...input, ...wrong })).toThrow('above zero');
  });
  it('is kept with the wallet, where the latest choice wins, and is not shown to visitors of a closed wallet', () => {
    const on = history(alert()), off = history(alert({ enabled: false, updatedAt: at(5) })); expect(parseWalletHistory(JSON.parse(JSON.stringify(on))).wallets[0].roomAlerts).toEqual([alert()]);
    expect(mergeWalletHistory(off, on).wallets[0].roomAlerts).toEqual(off.wallets[0].roomAlerts); expect(mergeRoomAlerts([alert()], [alert({ reserve: WBTC })])).toHaveLength(2);
    expect(forVisitor({ wallet: on.wallets[0], persistence: { mode: 'drive', synced: true } }).wallet).not.toHaveProperty('roomAlerts');
    for (const wrong of [{ symbol: '' }, { updatedAt: 'today' }]) expect(() => parseWalletHistory(history(alert(wrong)))).toThrow();
  });
  it('can be on for a limited number of markets, all wallets together', async () => {
    let now = start; const store = createWalletHistoryStore({ path: join(await mkdtemp(join(tmpdir(), 'room-')), 'h.json'), dataFiles: null, now: () => now += 1000, privateWallets: () => new Set() });
    const { symbol: _s, updatedAt: _u, ...input } = alert(), place = (i: number) => ({ ...input, reserve: `0x${String(i).padStart(40, '0')}` }); await expect(store.saveRoomAlert(wallet, input, 'cbBTC')).rejects.toThrow('Check this wallet'); await store.recordCheck(wallet, 'web');
    for (let i = 1; i <= MOST; i++) await store.saveRoomAlert(wallet, place(i), 'X'); await expect(store.saveRoomAlert(wallet, place(MOST + 1), 'X')).rejects.toThrow('Turn one off first');
    // A new amount for one that is on, turning one off, and then another one in its place.
    expect((await store.saveRoomAlert(wallet, { ...place(1), least: 3 }, 'X')).wallet!.roomAlerts![0]).toMatchObject({ least: 3, enabled: true });
    const off = (await store.saveRoomAlert(wallet, { ...place(1), enabled: false })).wallet!.roomAlerts![0]; expect(off).toMatchObject({ enabled: false, symbol: 'X', least: 3 });
    expect((await store.saveRoomAlert(wallet, place(MOST + 1), 'Y')).wallet!.roomAlerts!.filter(a => a.enabled)).toHaveLength(MOST); expect((await store.saveRoomAlert(wallet, { ...place(99), enabled: false })).wallet!.roomAlerts).toHaveLength(MOST + 1);
  });
  it('shows amounts rounded down, and suggests an amount that is easy to read', () => {
    expect([0.00002347, 1.40999, 0.29, 6322.95, 900, 0, 208.62147].map(roomAmount)).toEqual(['0.00002347', '1.409', '0.29', '6,322', '900', '0', '208.6']);
    expect([suggestedAmount(49_457, 10_000), suggestedAmount(1, 10_000), suggestedAmount(1_605, 10_000), suggestedAmount(4.1, 10_000), suggestedAmount(null, 10_000), suggestedAmount(1e-8, 10_000)]).toEqual([0.2, 10_000, 5, 2_500, null, null]);
  });
});

describe('when to tell', () => {
  const run = (steps: [fits: number, minute: number][], least = 0.25) => { let memory: RoomMemory = {}; return steps.flatMap(([fits, minute]) => { const s = advanceRoomAlert(memory, fits, least, at(minute)); memory = s.memory; return s.told ? [`${minute} ${s.told}`] : []; }); };
  it('tells at once when the amount fits, then is silent until the market filled up again', () => {
    expect(run([[0, 0], [0.2, 5], [1, 10], [1, 15], [0.9, 20 + WAIT]])).toEqual(['10 opened']);
    expect(run([[1, 0], [0.1, 5], [1, 5 + WAIT]])).toEqual(['0 opened', `${5 + WAIT} opened`]);
  });
  it('waits between two messages, and tells it then if the room is still there', () => {
    expect(run([[1, 0], [0, 5], [1, 10], [1, 15], [1, WAIT]])).toEqual(['0 opened', `${WAIT} opened`]); expect(run([[1, 0], [0, 5], [1, 10], [0, 15], [0, WAIT]])).toEqual(['0 opened']);
  });
  it('tells it once more when much more fits, also when the cap is gone', () => {
    expect(run([[1, 0], [AGAIN, 5], [AGAIN - 0.01, WAIT], [AGAIN, WAIT + 5], [AGAIN * 1.5, 2 * WAIT + 5]])).toEqual(['0 opened', `${WAIT + 5} more`]); expect(run([[1, 0], [Infinity, WAIT], [Infinity, 3 * WAIT]])).toEqual(['0 opened', `${WAIT} more`]);
  });
  it('counts a market that takes no deposits as full', () => { expect([fitsNow(coin(5, { open: false })), fitsNow(coin(null)), fitsNow(coin(5))]).toEqual([0, Infinity, 5]); });
});

describe('the five-minute check', () => {
  const observe = (h: WalletHistoryFile, minute: number, c: RoomCoin | undefined, more: Partial<RoomObservation> = {}): RoomObservation[] => roomChoices(h).map(watch => ({ watch, checkedAt: at(minute), blockNumber: String(1000 + minute), status: 'ok', coin: c, priceUsd: 50_000, ...more }));
  const step = (h: WalletHistoryFile, file: ReturnType<typeof advanceRoomAlerts> | null, o: RoomObservation[], minute: number) => advanceRoomAlerts(h, parseRoomState(JSON.parse(JSON.stringify(file?.state ?? emptyRoomState()))), parseRoomNotifications(JSON.parse(JSON.stringify(file?.notifications ?? emptyRoomNotifications()))), o, at(minute), 'schedule');
  it('writes what fits, the cap and what fitted before, and Telegram sends it while the alert is on', () => {
    const h = history(alert()); let f = step(h, null, observe(h, 5, coin(0.00002347)), 5); expect(f.added).toBe(0); f = step(h, f, observe(h, 10, coin(1.00002347)), 10); expect(f.added).toBe(1);
    const n = f.notifications.notifications[0]!; expect(n.text).toBe(`There is room for your cbBTC now\nWallet: ${wallet}\nChain: Ethereum\nMarket: Compound · USDC market\nYou can deposit up to 1 cbBTC (about $50,001)\nThe cap of the market is 900 cbBTC\nAt 1 Jan, 11:05 there was room for 0.00002347\nOthers can take this room before you. It can be gone within hours.\nhttps://app.compound.xyz/markets/usdc-mainnet\nObserved: 1 Jan, 11:10 (Kyiv)`);
    expect(telegramAlertText(n)).toBe(n.text); expect(telegramAlertEnabled(n, h)).toBe(true); for (const other of [history(alert({ enabled: false })), history(alert({ updatedAt: at(30) })), history(alert({ reserve: WBTC })), history()]) expect(telegramAlertEnabled(n, other)).toBe(false);
    // The same reading again changes nothing.
    expect(step(h, f, observe(h, 10, coin(1.00002347)), 10)).toMatchObject({ added: 0, state: f.state });
  });
  it('names a cap that was raised or taken away, and a market that was closed before', () => {
    const h = history(alert()); let f = step(h, null, observe(h, 5, coin(0)), 5); expect(step(h, f, observe(h, 10, coin(300, { cap: 1200 })), 10).notifications.notifications[0]!.text).toContain('The cap is 1,200 cbBTC now, it was 900');
    expect(step(h, f, observe(h, 10, coin(null, { cap: null })), 10).notifications.notifications[0]!.text).toContain('You can deposit any amount of cbBTC: the market has no cap for it');
    f = step(h, null, observe(h, 5, coin(0, { cap: 0, open: false })), 5); const text = step(h, f, observe(h, 10, coin(40)), 10).notifications.notifications[0]!.text; expect(text).toContain('the market took no deposits of it'); expect(text).not.toContain('it was 0');
  });
  it('keeps the last reading when one fails or comes from an older block, and starts anew with a new amount', () => {
    const h = history(alert()), f = step(h, null, observe(h, 5, coin(1)), 5); expect(f.added).toBe(1);
    const failed = step(h, f, observe(h, 10, undefined, { status: 'error', message: 'down' }), 10); expect(failed.state.watches[0]).toMatchObject({ status: 'error', message: 'down', now: { free: 1 }, told: { amount: 1 } }); expect(step(h, failed, observe(h, 15, coin(1)), 15).added).toBe(0);
    const behind = step(h, f, observe(h, 10, coin(0), { blockNumber: '900' }), 10); expect(behind.state.watches[0]).toMatchObject({ status: 'ok', now: { free: 1 }, told: { amount: 1 } });
    const larger = history(alert({ least: 0.5, updatedAt: at(7) })); expect(step(larger, f, observe(larger, 10, coin(1)), 10).added).toBe(1);
    const gone = step(history(alert({ enabled: false, updatedAt: at(7) })), f, [], 10); expect(gone.state.watches).toEqual([]); expect(gone.notifications.notifications).toHaveLength(1);
    expect(step(h, null, [], 5).state.watches[0]).toMatchObject({ status: 'pending' });
  });
  it('checks only the first ones, refuses broken files, and the page can see that it runs', () => {
    const many = history(...Array.from({ length: MOST + 5 }, (_, i) => alert({ reserve: `0x${String(i + 1).padStart(40, '0')}`, updatedAt: at(MOST + 5 - i) }))); expect(roomChoices(many)).toHaveLength(MOST); expect(roomChoices(many)[0]!.ruleUpdatedAt).toBe(at(1));
    expect(() => parseRoomState({ ...emptyRoomState(), watches: [{}] })).toThrow('not replaced'); expect(() => parseRoomNotifications({ version: 1, notifications: [{ id: 'x' }] })).toThrow('not replaced');
    const h = history(alert()), f = step(h, null, observe(h, 5, coin(0)), 5), status = (minute: number, state: unknown = f.state) => monitorStatus(state, h.wallets[0], start + minute * 60_000, 'room');
    expect(status(8)).toMatchObject({ warning: false, text: 'Recent scheduled full market checks are confirmed for your markets.' }); expect(status(40).warning).toBe(true); expect(status(8, null).warning).toBe(true); expect(monitorStatus(null, history().wallets[0], start, 'room').warning).toBe(false);
  });
});

/** Answers by the name of the function, as a market would. */
function client(answers: Record<string, (args: readonly any[], address: string) => unknown>) {
  const answer = ({ functionName, args = [], address }: any) => { const a = answers[functionName]; if (!a) throw new Error(`No ${functionName}`); return a(args, address.toLowerCase()); };
  return { getChainId: async () => 1, getBlockNumber: vi.fn(async () => 1_000n), readContract: vi.fn(async (c: any) => answer(c)),
    multicall: vi.fn(async ({ contracts, allowFailure }: any) => contracts.map((c: any) => { if (allowFailure === false) return answer(c); try { return { status: 'success', result: answer(c) }; } catch { return { status: 'failure' }; } })) } as any;
}
const compound = (used = 89_999_997_653n, paused = false) => client({
  numAssets: () => 2, isSupplyPaused: () => paused, getAssetInfo: ([i]) => i === 0 ? { asset: cbBTC, scale: 10n ** 8n, supplyCap: 900n * 10n ** 8n } : { asset: WBTC, scale: 10n ** 8n, supplyCap: 0n },
  totalsCollateral: ([a]) => [String(a).toLowerCase() === cbBTC ? used : 0n, 0n], symbol: (_, address) => { if (address === WBTC) throw new Error(); return 'cbBTC'; },
}), USDC = roomMarket('ethereum', 'compound', comet)!;
describe('reading the caps', () => {
  it('lists every market once, without lenders that have no caps, and links Compound’s own pages', () => {
    const keys = roomMarkets.map(m => `${m.network}:${m.protocol}:${m.market}`); expect(new Set(keys).size).toBe(keys.length); expect(roomMarkets.every(m => m.market === m.market.toLowerCase() && m.url.startsWith('https://'))).toBe(true); expect(roomMarkets.some(m => ['benqi', 'flux', 'compound-v2'].includes(m.protocol))).toBe(false);
    expect(USDC).toMatchObject({ name: 'Compound · USDC market', url: 'https://app.compound.xyz/markets/usdc-mainnet' }); expect(roomMarket('base', 'compound', comet)).toBeUndefined(); expect(compoundPage('ethereum', wallet)).toBe('https://app.compound.xyz/markets');
  });
  it('reads Compound: what is left under the cap, a cap of zero and a paused market take nothing', async () => {
    expect(await readRoom(compound(), USDC, 1n)).toEqual({ complete: true, coins: [coin(0.00002347), { reserve: WBTC, token: WBTC, symbol: 'Unknown coin', cap: 0, free: 0, open: false }] });
    expect((await readRoom(compound(89_999_997_653n - 10n ** 8n), USDC, 1n)).coins[0]!.free).toBe(1.00002347); expect((await readRoom(compound(0n, true), USDC, 1n)).coins[0]).toMatchObject({ free: 0, open: false });
  });
  it('reads Aave v3: a coin without a cap, a frozen one, and one that was closed with a cap of one coin', async () => {
    const tokens = [1, 2, 3, 4].map(i => `0x${String(i).repeat(40)}`), ACTIVE = 1n << 56n, decimals = 6n << 48n, cap = (n: bigint) => n << 116n, bits = [cap(100n), 0n, cap(100n) | 1n << 57n, cap(1n)], pool = client({
      getPoolDataProvider: () => WBTC, getPool: () => cbBTC, getAllReservesTokens: () => tokens.map((tokenAddress, i) => ({ symbol: `T${i}`, tokenAddress })), getConfiguration: ([t]) => ({ data: bits[tokens.indexOf(t)]! | ACTIVE | decimals }),
      getReserveData: () => [0n, 1_000_000n, 40_000_000n, 0n, 0n, 0n, 0n, 0n, 0n, 2n * 10n ** 27n, 0n, 0],
    });
    // What the pool owes its treasury, 1 coin at twice its first value, counts under the cap too.
    expect((await readRoom(pool, roomMarket('ethereum', 'spark', roomMarkets.find(m => m.protocol === 'spark')!.market)!, 1n)).coins.map(({ cap, free, open }) => [cap, free, open])).toEqual([[100, 58, true], [null, null, true], [100, 0, false], [1, 0, false]]);
  });
  it('reads Aave v4 by hub and number, and says when a coin is missing', async () => {
    const hub = '0x5555555555555555555555555555555555555555', market = roomMarkets.find(m => m.protocol === 'aave-v4')!, spoke = (broken: boolean) => client({
      getReserveCount: () => 2n, getReserve: ([i]) => ({ underlying: cbBTC, hub, assetId: Number(i) + 7, decimals: 8, flags: 4 }), symbol: () => 'cbBTC', decimals: () => 8, getSpokeAddedAssets: () => 30n * 10n ** 8n,
      getSpoke: ([id]) => { if (broken && id === 8n) throw new Error(); return { addCap: id === 7n ? 50 : (1n << 40n) - 1n, active: true, halted: false }; },
    });
    expect(await readRoom(spoke(false), market, 1n)).toEqual({ complete: true, coins: [coin(20, { reserve: `${hub}/7`, cap: 50 }), coin(null, { reserve: `${hub}/8`, cap: null })] }); expect(await readRoom(spoke(true), market, 1n)).toMatchObject({ complete: false, coins: [{ reserve: `${hub}/7` }] });
  });
  it('reads each market once for all who wait for it, and tells a failure from a coin that is gone', async () => {
    const c = compound(), prices = vi.fn(async () => new Map([[cbBTC, { priceUsd: 50_000 } as any]])), choices = roomChoices(history(alert(), alert({ reserve: wallet, symbol: 'OLD' }))), seen = await observeRoom(choices, () => c, prices, () => start); expect(c.getBlockNumber).toHaveBeenCalledTimes(1);
    expect(seen.map(o => [o.watch.alert.symbol, o.status, o.coin?.free, o.priceUsd]).sort()).toEqual([['OLD', 'inactive', undefined, undefined], ['cbBTC', 'ok', 0.00002347, 50_000]]);
    const noPrice = await observeRoom(choices.slice(0, 2), () => c, async () => { throw new Error(); }, () => start); expect(noPrice.some(o => o.status === 'ok' && o.priceUsd === null)).toBe(true);
    for (const broken of [{ ...c, multicall: async () => { throw new Error('secret-url'); } }, { ...c, getChainId: async () => 2 }]) { const o = await observeRoom(choices, () => broken, prices, () => start); expect(o.every(x => x.status === 'error' && !x.message!.includes('secret'))).toBe(true); }
    expect((await observeRoom(roomChoices(history(alert({ market: wallet }))), () => c, prices, () => start))[0]!.status).toBe('inactive');
  });
});

describe('the form on the Alerts page', () => {
  it('asks a market once a minute, and saves only a coin with a cap under its name from the chain', async () => {
    let now = start; const c = compound(), loadRoom = createRoomService(() => c, async () => new Map([[cbBTC, { priceUsd: 49_500 } as any]]), () => now); const first = await loadRoom(USDC); expect(first.coins[0]).toMatchObject({ symbol: 'cbBTC', suggested: suggestedAmount(49_500, config.alerts.roomSuggestedUsd), priceUsd: 49_500 });
    await loadRoom(USDC); expect(c.getBlockNumber).toHaveBeenCalledTimes(1); now += 61_000; await loadRoom(USDC); expect(c.getBlockNumber).toHaveBeenCalledTimes(2);
    const store = createWalletHistoryStore({ path: join(await mkdtemp(join(tmpdir(), 'room-api-')), 'h.json'), dataFiles: null, privateWallets: () => new Set() }); await store.recordCheck(wallet, 'web');
    const args: unknown[] = Array(createApp.length); args[5] = store; args[24] = loadRoom; const server: Server = createApp(...args as Parameters<typeof createApp>).listen(0, '127.0.0.1'); await new Promise<void>(r => server.once('listening', r));
    const a = server.address(); if (!a || typeof a === 'string') throw new Error(); const base = `http://127.0.0.1:${a.port}`, post = async (body: unknown) => { const r = await fetch(`${base}/api/wallet-history/${wallet}/room-alerts`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, json: await r.json() }; };
    try {
      expect((await (await fetch(`${base}/api/room-markets`)).json()).markets).toHaveLength(roomMarkets.length); expect((await (await fetch(`${base}/api/room-markets/ethereum/compound/${comet}`)).json()).coins[0].free).toBe(0.00002347); for (const path of [`ethereum/compound/${wallet}`, `mars/compound/${comet}`, `ethereum/compound/${comet}?x=1`]) expect((await fetch(`${base}/api/room-markets/${path}`)).status).toBe(400);
      const { symbol: _s, updatedAt: _u, ...input } = alert(), ok = await post(input); expect(ok.status).toBe(200); expect(ok.json.wallet.roomAlerts).toMatchObject([{ symbol: 'cbBTC', least: 0.25, enabled: true }]);
      for (const wrong of [{ ...input, symbol: 'https://x' }, { ...input, least: 0 }, { ...input, reserve: wallet }, { ...input, market: wallet }]) expect((await post(wrong)).status).toBe(400);
      expect((await post({ ...input, enabled: false })).json.wallet.roomAlerts).toMatchObject([{ symbol: 'cbBTC', enabled: false }]);
    } finally { await new Promise<void>((resolve, reject) => server.close(e => e ? reject(e) : resolve())); }
  });
});
