import { describe, expect, it, vi } from 'vitest';
import { hyperliquidFixture as fixture } from '../e2e/fixtures/hyperliquid';
import { chainSpotPrices } from '../server/hyperliquid/chain-prices';
import { createInfo, createNodeInfo, HyperliquidBusy, type Info, type InfoRequest } from '../server/hyperliquid/client';
import { createHyperliquidReader, spotPrices, unavailableHyperliquid } from '../server/hyperliquid/reader';
import { getCombinedPortfolio } from '../server/portfolio';
import { alchemyHyperliquid } from '../server/tx-history/alchemy';
import { example } from '../src/example';
import { accountUsdc, hyperliquidTotals, liquidationDistance } from '../src/hyperliquid';
import { breakLoss, forcedSaleAt, pieces, RISK_RATES, totalFall } from '../src/losses';
import { networkNetValues } from '../src/network-net-values';
import { portfolioTotals } from '../src/portfolio-totals';
import type { Portfolio } from '../src/types';
const WALLET = '0x' + 'a'.repeat(40), SUB = '0x' + 'b'.repeat(40), HLP = '0xdfc24b077bc1425ad1dea75bcb6f8158e10df303', NOW = Date.UTC(2026, 11, 22);

/** An account in Hyperliquid's own words. The open position's profit of 200 is inside the equity of 3,000. */
function api(options: { mode?: string; official?: number; subs?: object[] | null; vault?: boolean; fail?: string; user?: Record<string, unknown> } = {}) {
  const usual: Record<string, unknown> = {
    perpDexs: [null, { name: 'xyz' }], allPerpMetas: [{ collateralToken: 0 }, { collateralToken: 0 }], perpCategories: [['xyz:TSLA', 'stocks']],
    spotMetaAndAssetCtxs: [{ tokens: [{ index: 0, name: 'USDC', evmContract: null }, { index: 150, name: 'HYPE', evmContract: null }, { index: 7, name: 'NOPRICE', evmContract: null }], universe: [{ name: '@107', tokens: [150, 0] }] }, [{ coin: '@107', markPx: '50' }]],
    allMids: { '#10': '0.4' }, allBorrowLendReserveStates: [[0, { borrowYearlyRate: '0.05', supplyYearlyRate: '0.028', ltv: '0' }], [150, { borrowYearlyRate: '0.05', supplyYearlyRate: '0', ltv: '0.65' }]],
    subAccounts: options.subs ?? null, vaultDetails: null, userAbstraction: options.mode ?? 'default',
    spotClearinghouseState: { balances: [{ coin: 'USDC', token: 0, total: '4000' }, { coin: 'HYPE', token: 150, total: '10' }, { coin: '+10', total: '100' }] },
    borrowLendUserState: { tokenToState: [[150, { supply: { value: '20' }, borrow: { value: '0' } }], [0, { supply: { value: '0' }, borrow: { value: '300' } }]], healthFactor: '2.1' },
    userVaultEquities: [{ vaultAddress: HLP, equity: '700', lockedUntilTimestamp: NOW + 1000 }, { vaultAddress: '0x' + 'c'.repeat(40), equity: '0.000002' }],
    delegatorSummary: { delegated: '2', undelegated: '0', totalPendingWithdrawal: '1' },
    metaAndAssetCtxs: [{ universe: [{ name: 'BTC' }] }, [{ markPx: '40000', funding: '0.00001' }]], ...options.user,
  };
  const flat = { marginSummary: { accountValue: '0' }, crossMarginSummary: { accountValue: '0' }, crossMaintenanceMarginUsed: '0', assetPositions: [] };
  const main = { marginSummary: { accountValue: '3000' }, crossMarginSummary: { accountValue: '3000' }, crossMaintenanceMarginUsed: '300', assetPositions: [{ position: { coin: 'BTC', szi: '-0.5', leverage: { type: 'cross', value: 10 }, entryPx: '40400', positionValue: '20000', unrealizedPnl: '200', liquidationPx: '46000', marginUsed: '2000', cumFunding: { sinceOpen: '-15' } } }] };
  return vi.fn(async (r: InfoRequest) => {
    if (r.type === options.fail) throw new Error('down');
    if (r.type === 'portfolio') return [['day', { accountValueHistory: [[NOW, String(r.user === SUB ? 40 : options.official ?? 9590)]] }]];
    if (r.type === 'clearinghouseState') return r.dex ? flat : main;
    if (r.type === 'vaultDetails') return r.vaultAddress === HLP ? { name: 'HLP', leader: '0x1', apr: 0.08, leaderCommission: 0, isClosed: false, followerState: { allTimePnl: '50', vaultEntryTime: 1 }, portfolio: [['day', { accountValueHistory: [[NOW, '1000000']] }]] } : options.vault ? { name: 'x' } : null;
    return usual[r.type];
  });
}
const read = (info: ReturnType<typeof api>, usdc: number | null = 1) => createHyperliquidReader({ info: info as never, node: null, now: () => NOW, usdcPrice: async () => usdc })(WALLET);

describe('Hyperliquid reader', () => {
  // Coins 4,000 + 500 + 40, lending 1,000 − 300, vault 700, staked 150. Trading equity 3,000 only when it is kept apart.
  it('adds trading equity when the account keeps it apart', async () => {
    const r = await read(api({ official: 9090 })), a = r.accounts[0]!;
    expect(r.status).toBe('ok'); expect(a.mode).toBe('separate'); expect(a.netUsdc).toBeCloseTo(9090, 6); expect(a.margin).toEqual({ ratio: 0.1, limit: 1 });
    expect(a.perps[0]).toMatchObject({ coin: 'BTC', side: 'short', size: 0.5, markPrice: 40_000, liquidationPrice: 46_000, fundingUsdc: 15 }); expect(a.perps[0]!.fundingApr).toBeCloseTo(0.0876, 6);
    expect(a.vaults).toHaveLength(1); expect(a.vaults[0]).toMatchObject({ name: 'HLP', equityUsdc: 700, lockedUntil: NOW + 1000, allTimePnlUsdc: 50 });
    expect(a.balances.find(b => b.outcome)).toMatchObject({ amount: 100, valueUsdc: 40 });
  });
  it('never counts trading equity twice when the coin balance holds it', async () => {
    const r = await read(api({ mode: 'unifiedAccount', official: 6090 }));
    expect(r.status).toBe('ok'); expect(r.accounts[0]).toMatchObject({ mode: 'unified', perpUsdc: 0 }); expect(r.accounts[0]!.netUsdc).toBeCloseTo(6090, 6); expect(r.accounts[0]!.margin!.ratio).toBeCloseTo(300 / 4000, 6);
  });
  it('never counts loans twice in a portfolio-margin account', async () => {
    const r = await read(api({ mode: 'portfolioMargin', official: 5390 }));
    expect(r.status).toBe('ok'); expect(r.accounts[0]!.netUsdc).toBeCloseTo(5390, 6); expect(r.accounts[0]!.loans).toHaveLength(2);
  });
  it('reports a difference from Hyperliquid’s own total', async () => {
    const r = await read(api({ official: 12_000 })); expect(r.status).toBe('partial'); expect(r.warnings.join()).toContain('Hyperliquid says 12,000');
  });
  it('says so when a coin has no price or USDC has no dollar price', async () => {
    const r = await read(api({ official: 9090, user: { spotClearinghouseState: { balances: [{ coin: 'USDC', token: 0, total: '4540' }, { coin: 'NOPRICE', token: 7, total: '5' }] } } }));
    expect(r.status).toBe('partial'); expect(r.accounts[0]!.unpriced).toBe(1); expect(r.accounts[0]!.balances.find(b => b.symbol === 'NOPRICE')!.valueUsdc).toBeNull();
    const noDollar = await read(api({ official: 9090 }), null); expect(noDollar.status).toBe('partial'); expect(hyperliquidTotals(noDollar)).toMatchObject({ hasKnown: false, valueUsd: 0, vaultsUsd: null });
  });
  it('reads sub-accounts as accounts of their own', async () => {
    const info = api({ official: 9090, subs: [{ name: 'Second', subAccountUser: SUB }] }), r = await read(info);
    expect(r.accounts.map(a => a.name)).toEqual([null, 'Second']); expect(info).toHaveBeenCalledWith({ type: 'userVaultEquities', user: SUB });
  });
  it('stops after two questions for a wallet that is not there', async () => {
    const info = api({ official: 0 }), r = await read(info); expect(r).toMatchObject({ status: 'ok', accounts: [] }); expect(info).toHaveBeenCalledTimes(2); expect(hyperliquidTotals(r).partial).toBe(false);
  });
  it('does not call a vault’s own money the wallet’s', async () => { const r = await read(api({ vault: true })); expect(r.accounts).toEqual([]); expect(r.warnings[0]).toContain('is a Hyperliquid vault'); });
  it('keeps a failed read unknown', async () => {
    for (const fail of ['portfolio', 'clearinghouseState', 'userVaultEquities']) { const r = await read(api({ fail })); expect(r.status).toBe('error'); expect(r.accounts).toEqual([]); expect(hyperliquidTotals(r)).toMatchObject({ hasKnown: false, partial: true }); }
  });
  it('prices coins that trade only against another coin', () => {
    const p = spotPrices({ tokens: [], universe: [{ name: 'B', tokens: [2, 1] }, { name: 'A', tokens: [1, 0] }] }, [{ coin: 'A', markPx: '2' }, { coin: 'B', markPx: '3' }]); expect(p.get(2)).toBe(6);
  });
  it('waits and asks again while Hyperliquid gets too many requests', async () => {
    const f = vi.fn().mockImplementation(async () => f.mock.calls.length < 4 ? new Response('', { status: 429 }) : Response.json([])); expect(await createInfo(f as never, { waits: [0, 0, 0] })({ type: 'x' })).toEqual([]); expect(f).toHaveBeenCalledTimes(4);
  });
  it('stops asking in the end, and at once when the question itself is refused', async () => {
    const busy = vi.fn(async () => new Response('', { status: 429 })); await expect(createInfo(busy as never, { waits: [0, 0] })({ type: 'x' })).rejects.toBeInstanceOf(HyperliquidBusy); expect(busy).toHaveBeenCalledTimes(3);
    const wrong = vi.fn(async () => new Response('', { status: 422 })); await expect(createInfo(wrong as never, { waits: [0, 0] })({ type: 'x' })).rejects.toThrow('422'); expect(wrong).toHaveBeenCalledTimes(1);
  });
  it('holds other requests back after a refusal', async () => {
    const at: number[] = [], f = vi.fn(async () => { at.push(Date.now()); return at.length === 1 ? new Response('', { status: 429 }) : Response.json([]); }), info = createInfo(f as never, { waits: [80] });
    const first = info({ type: 'a' }); await new Promise(r => setTimeout(r, 20)); await Promise.all([first, info({ type: 'b' })]); expect(at).toHaveLength(3); expect(at[1]! - at[0]!).toBeGreaterThanOrEqual(75);
  });
  it('says why it is unknown, and does not hold the wallet check up for long', async () => {
    const reader = (info: Info, giveUpMs?: number) => createHyperliquidReader({ info, usdcPrice: async () => 1, giveUpMs })('0x00000000219ab540356cBB839Cbe05303d7705Fa');
    const busy = await reader(async () => { throw new HyperliquidBusy(); }); expect(busy).toMatchObject({ status: 'error', accounts: [] }); expect(busy.warnings[0]).toContain('too many requests');
    expect(await reader(() => new Promise(() => {}), 10)).toMatchObject({ status: 'error', accounts: [] });
  });
});

describe('Hyperliquid through a data provider', () => {
  const refused = () => vi.fn(async () => { throw new HyperliquidBusy(); });
  const chainPrices = async (markets: { name: string }[]) => markets.map(m => ({ coin: m.name, markPx: m.name === '@107' ? '50' : null }));
  const spotMeta = { tokens: [{ index: 0, name: 'USDC', szDecimals: 8, evmContract: null }, { index: 150, name: 'HYPE', szDecimals: 2, evmContract: null }], universe: [{ name: '@107', index: 107, tokens: [150, 0] }] };
  const coins = { balances: [{ coin: 'USDC', token: 0, total: '4000' }, { coin: 'HYPE', token: 150, total: '10' }] };
  const at = (node: ReturnType<typeof api>, info: unknown, usdc = 1) => createHyperliquidReader({ node: node as never, info: info as never, chainPrices, now: () => NOW, usdcPrice: async () => usdc })(WALLET);
  const user = { spotMeta, userRole: { role: 'user' }, spotClearinghouseState: coins };
  it('gives the whole value while Hyperliquid itself refuses, and says what is missing', async () => {
    const r = await at(api({ user }), refused()), a = r.accounts[0]!;
    // Coins 4,000 + 500, trading 3,000, lending 1,000 − 300, vault 700, staked 150.
    expect(r.status).toBe('ok'); expect(a.netUsdc).toBeCloseTo(9050, 6); expect(a.officialUsdc).toBeNull(); expect(a.vaults[0]).toMatchObject({ name: 'Hyperliquidity Provider (HLP)', equityUsdc: 700, leaderPartUsdc: 0, month: null });
    expect(r.warnings).toEqual(['Not read this time: current funding rates, vault details, staking rewards and Hyperliquid’s own total to compare with. The value is not affected.']);
    expect(hyperliquidTotals(r)).toMatchObject({ hasKnown: true, partial: false, valueUsd: 9050 });
  });
  it('compares with Hyperliquid’s own total when it is given', async () => {
    const node = api({ user }); expect(await at(node, api({ official: 9050 }))).toMatchObject({ status: 'ok', warnings: ['Not read this time: staking rewards. The value is not affected.'] }); expect(node).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'portfolio' }));
    expect((await at(api({ user }), api({ official: 12_000 }))).status).toBe('partial');
  });
  it('asks Hyperliquid when the provider fails, and stays unknown when both do', async () => {
    const down = vi.fn(async () => { throw new Error('down'); });
    const r = await at(down as never, api({ official: 9090 })); expect(r.status).toBe('ok'); expect(r.accounts[0]!.netUsdc).toBeCloseTo(9090, 6);
    expect(await at(down as never, refused())).toMatchObject({ status: 'error', accounts: [] });
  });
  it('knows an unused wallet and a vault from their role, without Hyperliquid’s service', async () => {
    const info = refused(), unused = await at(api({ user: { ...user, userRole: { role: 'missing' } } }), info); expect(unused).toMatchObject({ status: 'ok', accounts: [], warnings: [] }); expect(info).not.toHaveBeenCalled();
    expect((await at(api({ user: { ...user, userRole: { role: 'vault' } } }), refused())).warnings[0]).toContain('is a Hyperliquid vault');
  });
  it('reads sub-accounts without their totals, and leaves unused ones out', async () => {
    const subs = [{ name: 'Second', subAccountUser: SUB, clearinghouseState: { marginSummary: { accountValue: '3000' } } }], r = await at(api({ user, subs }), refused());
    expect(r.accounts.map(a => a.name)).toEqual([null, 'Second']); expect(r.status).toBe('ok');
    const none = { ...user, spotClearinghouseState: { balances: [] }, borrowLendUserState: { tokenToState: [], healthFactor: null }, userVaultEquities: [], delegatorSummary: { delegated: '0', undelegated: '0', totalPendingWithdrawal: '0' } }, plain = api({ user: none });
    const flat = vi.fn(async (q: InfoRequest) => q.type === 'clearinghouseState' ? { marginSummary: { accountValue: '0' }, crossMarginSummary: { accountValue: '0' }, crossMaintenanceMarginUsed: '0', assetPositions: [] } : plain(q));
    expect(await at(flat as never, refused())).toMatchObject({ status: 'ok', accounts: [], warnings: [] });
  });
  it('keeps a coin without a price on chain unknown', async () => {
    const extra = { ...coins, balances: [...coins.balances, { coin: 'X', token: 7, total: '5' }] }, r = await at(api({ user: { ...user, spotClearinghouseState: extra } }), refused());
    expect(r.status).toBe('partial'); expect(r.accounts[0]!.unpriced).toBe(1);
  });
  it('does not use an answer from a node that is behind', async () => {
    const f = vi.fn(async () => Response.json({ time: NOW - 600_000 })); await expect(createNodeInfo('https://node.example/info', f as never, () => NOW)({ type: 'clearinghouseState' })).rejects.toThrow('behind');
  });
  it('scales prices read on chain, and never turns a missing answer into zero', async () => {
    const word = (n: number) => `0x${n.toString(16).padStart(64, '0')}`, readContract = vi.fn(async () => [{ success: true, returnData: word(68_587_000) }, { success: false, returnData: '0x' }, { success: true, returnData: word(0) }]);
    expect(await chainSpotPrices([{ name: '@107', index: 107, sizeDecimals: 2 }, { name: 'B', index: 1, sizeDecimals: 0 }, { name: 'C', index: 2, sizeDecimals: 0 }], { readContract } as never)).toEqual([{ coin: '@107', markPx: '68.587' }, { coin: 'B', markPx: null }, { coin: 'C', markPx: null }]);
  });
  it('is found through the owner’s Alchemy key only', () => {
    expect(alchemyHyperliquid({ ALCHEMY_API_KEY: 'test-key-123' })).toBe('https://hyperliquid-mainnet.g.alchemy.com/v2/test-key-123/info'); expect(alchemyHyperliquid({})).toBeNull();
  });
});

describe('Hyperliquid in the app', () => {
  const portfolio: Portfolio = { ...example, hyperliquid: fixture };
  it('has a fixture that adds up', () => expect(accountUsdc(fixture.accounts[0]!)).toBeCloseTo(120_500, 2));
  it('enters net value and the network breakdown once', () => {
    expect(portfolioTotals(portfolio, null).netPortfolioValue! - portfolioTotals(example, null).netPortfolioValue!).toBeCloseTo(120_500, 6);
    expect(networkNetValues(portfolio).find(r => r.chain === 'Hyperliquid')?.netValueUsd).toBeCloseTo(120_500, 6);
    expect(networkNetValues({ ...example, hyperliquid: unavailableHyperliquid() }).some(r => r.chain === 'Hyperliquid')).toBe(false);
  });
  it('is read only when a reader is given, and a crash of it does not lose the networks', async () => {
    const load = async () => example, wallet = '0x00000000219ab540356cBB839Cbe05303d7705Fa';
    expect((await getCombinedPortfolio(wallet, load)).hyperliquid).toBeUndefined();
    expect((await getCombinedPortfolio(wallet, load, {}, async () => { throw new Error('x'); })).hyperliquid?.status).toBe('error');
  });
  it('measures the distance to a forced closing on both sides', () => expect(fixture.accounts[0]!.perps.map(liquidationDistance)).toEqual([0.5, 0.5]));
  it('splits into pieces that add up to the net value and fall with their coins', () => {
    const own = pieces(portfolio).filter(p => p.chain === 'Hyperliquid'); expect(own.reduce((s, p) => s + p.own, 0)).toBeCloseTo(120_500, 1);
    for (const p of own) expect(p.coins.reduce((s, c) => s + c.usd, 0)).toBeCloseTo(p.owned, 1);
    const trading = own.filter(p => p.kind === 'trading'); expect(trading).toHaveLength(1); expect(trading[0]!.closesAfter).toBe(0.5);
    // BTC falls 10%: the long position loses 2,400 and the coin 1,200.
    expect(totalFall(trading, c => c.moves === 'BTC' ? 0.1 : 0)).toMatchObject({ loss: expect.closeTo(3_600, 2), forcedSales: 0 }); expect(totalFall(trading, c => c.moves === 'BTC' ? 0.5 : 0).forcedSales).toBe(1);
    // An open position is no loan: its size carries no loan interest and is not money kept in USDC.
    expect(trading[0]!.debt).toBe(0); expect(breakLoss(trading[0]!, 'USDC')).toBeCloseTo(25_000 * RISK_RATES.coinBreak.lostPercent / 100, 2);
    expect(forcedSaleAt(trading, c => c.moves === 'BTC')!.fall).toBeCloseTo(0.5, 6);
  });
});
