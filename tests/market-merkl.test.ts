import { describe, expect, it, vi } from 'vitest';
import live from './fixtures/merkl-live.json';
import { strategyMarket } from './fixtures/strategies';
import { createMerklList, readProgrammes } from '../server/merkl-list';
import { createMarketMerkl, createMarketRewards } from '../server/market-merkl';
import { marketReaders } from '../server/market-search';
import { countOnce, lendersWithPlaces, marketPlaces, rateWith } from '../src/merkl-programmes';
import { networks } from '../server/networks';
import type { ChainClient } from '../server/rpc';
import type { DiscoveryAsset } from '../src/market-discovery';
// Merkl's own answers of 25 December 2026, with the fields that DeFiMon reads.
const now = Date.parse('2026-12-25T15:20:00Z');
const copy = () => structuredClone(live) as any[];
const programme = (list: any[], name: string, type?: string) => list.find(o => o.name.startsWith(name) && (!type || o.type === type));
const coin = { usde: '0x4c9edd5852cd905f086c759e8383e09bff1e68b3', usdc: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', ausd: '0x00000000efe302beaa2b3e6e1b18d08d69a9012a' };
const aavePool = '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2', monadPool = '0x69a5f9ad4f97ea89f2ddac7e8c5e3f4b8b9d1234';
/** Aave's receipts say which pool and coin they belong to. */
const receipts: Record<string, [string, string]> = {};
const p = (o: any) => o.campaigns[0].params, own = copy();
receipts[p(programme(own, 'Lend USDe on Aave (')).targetToken.toLowerCase()] = [aavePool, coin.usde];
receipts[p(programme(own, 'Lend USDe on Aave (')).hooks.find((h: any) => h.hookType === 14).borrowBytesLike[0].toLowerCase()] = [aavePool, coin.usde];
receipts[p(programme(own, 'Lend AUSD on Aave')).lendingToken.toLowerCase()] = [monadPool, coin.ausd];
for (const t of p(programme(own, 'Lend AUSD on Aave')).borrowTokens) receipts[t.toLowerCase()] = [monadPool, coin.ausd];
const client = { multicall: vi.fn(async ({ contracts }: any) => contracts.map((c: any) => { const known = receipts[c.address.toLowerCase()]; return known ? { status: 'success', result: known[c.functionName === 'POOL' ? 0 : 1] } : { status: 'failure', error: Error('no') }; })) } as unknown as ChainClient;
function setup(list: any[] = copy(), clock = { at: now }) {
  const fetcher = vi.fn(async (url: string | URL | Request) => new Response(JSON.stringify(list.filter(o => String(o.chainId) === new URL(String(url)).searchParams.get('chainId')))));
  const merkl = createMerklList({ fetcher: fetcher as typeof fetch, now: () => clock.at }), rewards = createMarketRewards(merkl);
  return { merkl, fetcher, clock, apply: createMarketMerkl(rewards), rewards };
}
const asset = (address: string, name = 'Coin'): DiscoveryAsset => ({ address, name, category: 'Stablecoin', intrinsicApr: 0 });
const morphoId = '0x54cf9be57fdfa6457a660991907434ff9d295c465a603a50126ff647d50b7354';
const baseUsde = () => strategyMarket({ protocol: 'Morpho', network: 'base', market: morphoId, supplyApr: 0, totalSupplyApr: 0, borrowApr: .0397, supplyAsset: asset(coin.usde), borrowAsset: asset(coin.usdc) });

describe('the market that showed 0%', () => {
  it('pays 4.75% on USDe collateral, and nothing on the loan', async () => {
    const [m] = (await setup().apply([baseUsde()], client, 'base')).markets;
    expect(m.merklSupplyApr).toBeCloseTo(.0475, 4); expect(m.totalSupplyApr).toBeCloseTo(.0475, 4); expect(m.borrowApr).toBe(.0397); expect(m.merklBorrowApr).toBe(0);
    expect(m.merklPrograms).toHaveLength(1); expect(m.merklPrograms![0].url).toBe('https://app.merkl.xyz/opportunities/15882969063492504801'); expect(m.merklPrograms![0].endAt).toBe('2027-01-01T00:00:00.000Z');
  });
  it('keeps the reward for listed wallets out of the rate of its lending side', async () => {
    const [m] = (await setup().apply([{ ...baseUsde(), supplyAsset: asset(coin.usdc), borrowAsset: null, borrowApr: null }], client, 'base')).markets;
    expect(m.merklSupplyApr).toBeUndefined(); expect(m.otherRewards).toMatchObject([{ access: 'some', side: 'supply', why: 'Only for a list of wallets' }]);
  });
  it('is found by the market number: the same coins in another market get nothing', async () => {
    const other = { ...baseUsde(), market: morphoId.replace('54cf', '54ce') }, elsewhere = { ...baseUsde(), network: 'ethereum' as const };
    expect((await setup().apply([other], client, 'base')).markets[0].merklPrograms).toBeUndefined();
    expect((await setup().apply([elsewhere], client, 'ethereum')).markets[0].merklPrograms).toBeUndefined();
  });
  it('is found in every market of Morpho when Merkl pays for lending the coin in any of them', async () => {
    const o = structuredClone(programme(copy(), 'Deposit USDe as collateral')); Object.assign(o, { id: '77', type: 'MORPHOSUPPLY_SINGLETOKEN' }); Object.assign(o.campaigns[0], { id: '77-c', type: 'MORPHOSUPPLY_SINGLETOKEN', params: { targetToken: coin.usdc, hooks: [] } });
    const lend = { ...baseUsde(), supplyAsset: asset(coin.usdc), borrowAsset: null, borrowApr: null }, find = async (m: ReturnType<typeof baseUsde>) => (await setup([o]).apply([m], client, 'base')).markets[0].merklPrograms?.length ?? 0;
    expect(await find(lend)).toBe(1); expect(await find({ ...lend, supplyAsset: asset(coin.ausd) })).toBe(0); expect(await find(baseUsde())).toBe(0); expect(await find({ ...lend, protocol: 'Lista DAO' })).toBe(0);
    expect(await find({ ...lend, market: aavePool })).toBe(0);
  });
});
describe('what is really paid', () => {
  it('does not count the lender’s interest again when Merkl promises a total rate', async () => {
    const m = strategyMarket({ protocol: 'Aave v3', network: 'monad', market: monadPool, supplyApr: .0223, totalSupplyApr: .0223, supplyAsset: asset(coin.ausd), borrowAsset: null, borrowApr: null });
    const [found] = (await setup().apply([m], client, 'monad')).markets;
    expect(programme(copy(), 'Lend AUSD on Aave').apr).toBeCloseTo(5.2, 2); expect(found.merklSupplyApr).toBeCloseTo(.0297, 3); expect(found.totalSupplyApr).toBeCloseTo(.052, 3);
    // Net lending: borrowing the same coin takes the reward away.
    expect((await setup().apply([{ ...m, borrowAsset: asset(coin.ausd), borrowApr: .03 }], client, 'monad')).markets[0].merklPrograms).toBeUndefined();
  });
  it('falls when more money joins, except where the rate is fixed', () => {
    const reward = { apr: .1, dailyUsd: 100, sharedUsd: 365_000, steady: false };
    expect(rateWith(reward, 0)).toBe(.1); expect(rateWith(reward, 365_000)).toBeCloseTo(.05, 12); expect(rateWith({ ...reward, steady: true }, 365_000)).toBe(.1);
  });
  it('does not count a reward that almost nobody shares yet: one deposit would change it completely', async () => {
    const list = copy(), o = programme(list, 'Deposit USDe as collateral'); o.tvl = 5;
    expect((await setup(list).apply([baseUsde()], client, 'base')).markets[0].merklSupplyApr).toBeUndefined();
  });
});
describe('conditions', () => {
  const usde = () => strategyMarket({ protocol: 'Aave v3', network: 'ethereum', market: aavePool, supplyApr: .0006, totalSupplyApr: .0006, supplyAsset: asset(coin.usde), borrowAsset: asset(coin.usdc) });
  it('needs a loan, says the highest health factor, and pays nothing when an excluded coin is borrowed', async () => {
    const s = setup(), { markets } = await s.apply([usde(), { ...usde(), borrowAsset: null, borrowApr: null }, { ...usde(), borrowAsset: asset(coin.usde) }], client, 'ethereum');
    expect(markets[0].merklPrograms).toMatchObject([{ side: 'supply', maximumHealthFactor: 2 }]); expect(markets[0].merklSupplyApr).toBeCloseTo(.0469, 3);
    expect(markets[1].merklPrograms).toBeUndefined(); expect(markets[2].merklPrograms).toBeUndefined();
  });
  it('leaves a reward out when its conditions can’t be checked, or are of a new kind', async () => {
    const noReceipt = { multicall: async ({ contracts }: any) => contracts.map((c: any) => receipts[c.address.toLowerCase()] && c.address.toLowerCase() === p(programme(own, 'Lend USDe on Aave (')).targetToken.toLowerCase() ? { status: 'success', result: receipts[c.address.toLowerCase()][c.functionName === 'POOL' ? 0 : 1] } : { status: 'failure' }) } as unknown as ChainClient;
    const [unread] = (await setup().apply([usde()], noReceipt, 'ethereum')).markets; expect(unread.merklPrograms).toBeUndefined(); expect(unread.otherRewards).toMatchObject([{ access: 'unknown', apr: null }]);
    const list = copy(); p(programme(list, 'Deposit USDe as collateral')).hooks = [{ hookType: 99 }];
    const [m] = (await setup(list).apply([baseUsde()], client, 'base')).markets; expect(m.merklPrograms).toBeUndefined(); expect(m.otherRewards).toMatchObject([{ access: 'unknown' }]);
  });
  it('reads each condition of Merkl’s list as it is meant', () => {
    const { programmes } = readProgrammes(live, now / 1000), of = (name: string) => programmes.filter(x => x.name.startsWith(name));
    expect(of('Supply USDG to the GMX Dollar Vault')).toEqual([]); // all of it goes to one address
    expect(of('Hold Morini')).toEqual([]); // a coin that does not exist yet
    expect(of('[Robinhood Users Only]').every(x => x.access === 'some')).toBe(true);
    const list = copy(), o = programme(list, 'Deposit USDe as collateral'); p(o).hooks = [{ hookType: 32, defaultBoost: 'zero' }];
    expect(readProgrammes([o], now / 1000).programmes[0]).toMatchObject({ access: 'some', why: 'Only for invited wallets' });
    p(o).hooks = [{ hookType: 32, defaultBoost: 'score' }]; expect(readProgrammes([o], now / 1000).programmes[0].access).toBe('open');
    expect(readProgrammes([o], now / 1000 + 30 * 86400).programmes).toEqual([]); // ended
  });
});
describe('nothing twice', () => {
  const [hub, spoke] = [p(programme(own, 'Supply GOOGLc', 'AAVE_V4_HUB_SUPPLY')), p(programme(own, 'Supply GOOGLc', 'AAVE_V4_SPOKE_SUPPLY'))], loan = p(programme(own, 'Borrow USDC', 'AAVE_V4_SPOKE_BORROW'));
  it('counts an Aave Hub and its Spoke once, and adds two different programmes on the loan', async () => {
    const m = strategyMarket({ protocol: 'Aave v4', network: 'base', market: spoke.spokeAddress, route: `${hub.hubAddress.toLowerCase()}/${hub.assetId}:${loan.hubAddress.toLowerCase()}/${loan.hubAssetId}`, supplyApr: 0, totalSupplyApr: 0, borrowApr: .05 });
    const [found] = (await setup().apply([m], client, 'base')).markets, side = (s: string) => found.merklPrograms!.filter(x => x.side === s);
    expect(side('supply')).toHaveLength(1); expect(found.merklSupplyApr).toBeCloseTo(.0185, 3);
    expect(side('borrow')).toHaveLength(2); expect(found.merklBorrowApr).toBeCloseTo(.0151, 3); expect(found.borrowApr).toBeCloseTo(.05 - .0151, 3);
    expect(found.otherRewards).toMatchObject([{ access: 'some', why: 'Only for new deposits' }]);
  });
  it('keeps the upper one where the lower one does not match', () => {
    expect(countOnce([{ id: 'hub', above: [] }, { id: 'spoke', above: ['hub'] }]).map(x => x.id)).toEqual(['spoke']); expect(countOnce([{ id: 'hub', above: [] }]).map(x => x.id)).toEqual(['hub']);
  });
});
describe('each kind of lender', () => {
  it('finds rewards of Fluid smart vaults on both sides, and of a pair at Compound', async () => {
    const vault = p(programme(own, 'Lend GHO-USDC on Fluid')).vault, c = p(programme(own, 'Borrow WETH with pufETH'));
    const [fluid] = (await setup().apply([strategyMarket({ protocol: 'Fluid', network: 'ethereum', market: vault, borrowApr: .04, totalSupplyApr: .04 })], client, 'ethereum')).markets;
    expect(fluid.merklSupplyApr).toBeCloseTo(.0161, 3); expect(fluid.merklBorrowApr).toBeCloseTo(.0179, 3);
    const pair = strategyMarket({ protocol: 'Compound', network: 'ethereum', market: c.targetToken, supplyAsset: asset(c.collateralToken) });
    expect((await setup().apply([pair, { ...pair, supplyAsset: asset(coin.usde) }], client, 'ethereum')).markets.map(m => m.otherRewards)).toMatchObject([[{ access: 'some', side: 'borrow', why: 'Only while the loan is at most 80% of the collateral' }], undefined]);
  });
  it('reports a kind it does not know, and shows it only where the programme names the place itself', () => {
    const o = { ...programme(copy(), 'Stake into the Curve PYcrvUSD gauge'), tokens: [{ address: coin.usdc }] }, target = p(o).targetToken.toLowerCase(); o.campaigns[0].type = 'BRAND_NEW'; o.campaigns[0].parentCampaignId = null; p(o).otherCoin = coin.usdc;
    expect(readProgrammes([o], now / 1000)).toMatchObject({ unplaced: [{ type: 'BRAND_NEW' }], programmes: [{ access: 'unknown', places: [`token:1:${target}|supply`] }] });
  });
  it('gives every lender that is searched its places, so a new one can’t forget its rewards', () => {
    expect([...new Set(Object.values(marketReaders).map(r => r.name))].filter(name => !lendersWithPlaces.includes(name))).toEqual([]);
    for (const protocol of lendersWithPlaces) for (const borrowed of [undefined, coin.usdc]) expect(marketPlaces(1, { protocol, network: 'ethereum', market: aavePool, route: `${aavePool}/1:${aavePool}/2` }, { supplied: coin.usde, borrowed })?.length, protocol).toBeGreaterThan(0);
    expect(marketPlaces(1, { protocol: 'New lender', network: 'ethereum', market: aavePool }, {})).toBeNull();
  });
});
describe('the list', () => {
  it('is loaded once for everybody and again after some minutes', async () => {
    const s = setup(); await Promise.all([s.apply([baseUsde()], client, 'base'), s.apply([baseUsde()], client, 'base')]); await s.apply([baseUsde()], client, 'base');
    expect(s.fetcher).toHaveBeenCalledTimes(1); s.clock.at += 16 * 60_000; await s.apply([baseUsde()], client, 'base'); expect(s.fetcher).toHaveBeenCalledTimes(2);
  });
  it('uses the last good one for some hours when Merkl does not answer, and then says that rewards are not known', async () => {
    const s = setup(); await s.apply([baseUsde()], client, 'base'); s.fetcher.mockImplementation(async () => { throw Error('private-key'); });
    s.clock.at += 3_600_000; const old = await s.apply([baseUsde()], client, 'base'); expect(old.markets[0].merklSupplyApr).toBeCloseTo(.0475, 3); expect(old.coverage[0]).toMatchObject({ status: 'partial', message: 'Merkl does not answer now. Its list of 2026-12-25 15:20 UTC is used.' });
    s.clock.at += 6 * 3_600_000; const gone = await s.apply([baseUsde()], client, 'base'); expect(gone.markets[0]).toEqual(baseUsde()); expect(gone.coverage[0].status).toBe('error'); expect(gone.messages.join(' ')).toContain('exclude unverified'); expect(JSON.stringify(gone)).not.toContain('private-key');
  });
  it('covers every network once', async () => {
    const s = setup(); await s.merkl.all(); expect(s.fetcher).toHaveBeenCalledTimes(Object.keys(networks).length);
  });
});
