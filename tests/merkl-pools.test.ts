import { parseAbi } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeChain, type Say } from './fixtures/chain';
import { createMerklList, withMerkl } from '../server/merkl-list';
import { createMerklPools } from '../server/merkl-pools';
import { nftPlaces } from '../server/liquidity/nft';
import { uniswapDeployments, v3Deployments } from '../server/uniswap/deployments';
import settings from '../config/config.json';
import { applyMerklApr } from '../src/merkl-rates';
import { poolPlaces, type WalletMerkl } from '../src/merkl-wallet';
import type { MerklProgramme } from '../src/merkl-programmes';
import { againstHolding, poolRewardsMonthly, type PoolPosition, type PoolProfit, type PoolResult } from '../src/pools';
import { portfolioTotals } from '../src/portfolio-totals';
import type { Portfolio } from '../src/types';
import { allPools } from '../src/uniswap';
const at = (c: string) => `0x${c.repeat(40)}`, POOL = `0x${'5'.repeat(64)}`, WALLET = at('a'), NOW = Date.parse('2026-12-25T12:00:00Z'), day = '2026-12-24';
// Evaluate rewards at the same instant as the simulated chain and Merkl responses.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });
const coin = (address: string) => ({ address, symbol: 'A', decimals: 18, balance: 1, fees: 0, priceUsd: 1, valueUsd: 1, feesUsd: 0 });
const profit: PoolProfit = { days: 30, startBlock: '100', endBlock: '1000', averageUsd: 10_000, resultUsd: 50, feesUsd: 60, impermanentLossUsd: -10 };
const position = (over: Partial<PoolPosition> = {}): PoolPosition => ({ id: '7', tokenId: '7', pool: POOL, liquidity: '100', activeLiquidity: '1000', tokens: [coin(at('1')), coin(at('2'))], liquidityUsd: 10_000, feesUsd: 0, netValueUsd: 10_000, feeTier: 500, inRange: true, tickLower: -10, tickUpper: 10, url: '', notes: [], ...over });
/** $100 a day for a pool with $200,000 in it: 18.25% on average. */
const programme = (over: Partial<MerklProgramme> = {}): MerklProgramme => ({ id: 'p1', opportunity: 'o1', name: 'A pool', url: 'https://app.merkl.xyz/opportunities/o1', chainId: 143, access: 'open', places: [`pool:143:${POOL}|supply`], netOf: [], apr: .1825, dailyUsd: 100, sharedUsd: 200_000, steady: false, startsAt: '2026-12-01T00:00:00Z', endsAt: '2027-01-02T00:00:00Z', above: [], aboveOpportunities: [], noDebtIn: [], excludedWallets: [], pool: { fees: .7, token0: .15, token1: .15, outOfRange: false }, ...over });
const wallet = (positions: PoolPosition[], programmes: MerklProgramme[], paid?: WalletMerkl['paid'], more: Partial<PoolResult> = {}): Portfolio => ({ address: WALLET, chain: 'Monad', blockNumber: '1000', updatedAt: '', protocols: [], wallets: [], merkl: { networks: [{ chain: 'Monad', status: 'ok', readAt: '' }], programmes, ...(paid ? { paid } : {}) },
  liquidity: [{ network: 'monad', chain: 'Monad', exchange: 'hyperswap', name: 'HyperSwap v3', status: 'ok', blockNumber: '1000', positions, coverage: '', receiptTokens: [], ...more }] });
const rated = (p: Portfolio) => { const r = applyMerklApr(p, null); return { ...r, positions: allPools(r.portfolio).flatMap(x => x.positions) }; };

describe('what a pool position earns now', () => {
  it('stops counting pool rewards exactly when the programme ends', () => {
    const offer = programme(), p = wallet([position()], [offer]);
    vi.setSystemTime(Date.parse(offer.endsAt) - 1);
    expect(rated(p).positions[0].merkl?.apr).toBeCloseTo(.31025, 10);
    vi.setSystemTime(Date.parse(offer.endsAt));
    const result = rated(p);
    expect(result.positions[0].merkl).toBeUndefined();
    expect(result.lines).toEqual([]);
  });
  it('follows its part of the active liquidity and of the money, not the average of the pool', () => {
    // A tenth of the active liquidity, a twentieth of the money: 0.7 × 10% + 0.3 × 5% = 8.5% of $100 a day.
    const { positions: [p], lines } = rated(wallet([position()], [programme()]));
    expect(p.merkl!.apr).toBeCloseTo(8.5 * 365 / 10_000, 10); expect(p.merkl!.monthlyUsd).toBeCloseTo(8.5 * 365 / 12, 8);
    expect(p.merkl!.parts).toMatchObject([{ id: 'p1', basis: 'estimate', averageApr: .1825 }]);
    // The table names the rate of this wallet, too.
    expect(lines).toMatchObject([{ id: 'o1', chain: 'Monad', positions: 1 }]); expect(lines[0].apr).toBeCloseTo(.31025, 10);
  });
  it('is nothing out of range, unless the programme pays for that', () => {
    const away = position({ inRange: false }), none = rated(wallet([away], [programme()]));
    expect(none.positions[0].merkl).toBeUndefined(); expect(none.lines).toMatchObject([{ positions: 0, reason: 'This position is out of range, so it earns nothing now.' }]);
    // Only the part for the coins is left then.
    expect(rated(wallet([away], [programme({ pool: { fees: .7, token0: .15, token1: .15, outOfRange: true } })])).positions[0].merkl!.apr).toBeCloseTo(1.5 * 365 / 10_000, 10);
  });
  it('is not known, and never zero, without the active liquidity or a price', () => {
    for (const [over, reason] of [[{ activeLiquidity: undefined }, /how much liquidity is active/], [{ liquidityUsd: null }, /no price/]] as const) {
      const r = rated(wallet([position(over)], [programme()])); expect(r.positions[0].merkl).toBeUndefined(); expect(r.lines[0].reason).toMatch(reason);
    }
    // A programme that pays for coins alone needs no active liquidity.
    expect(rated(wallet([position({ activeLiquidity: undefined })], [programme({ pool: { fees: 0, token0: .5, token1: .5, outOfRange: false } })])).positions[0].merkl!.apr).toBeCloseTo(.1825, 10);
  });
  it('follows what Merkl paid the day before when the estimate is far from it', () => {
    const paid = (usd: number, on = day) => [{ opportunity: 'o1', day: on, usd }], far = settings.merkl.poolPaidFarApart;
    const near = rated(wallet([position()], [programme()], paid(8))).positions[0].merkl!; expect(near.parts[0].basis).toBe('estimate'); expect(near.apr).toBeCloseTo(.31025, 10); expect(near.paid).toEqual({ day, usd: 8 });
    const less = rated(wallet([position()], [programme()], paid(8.5 / far / 2))).positions[0].merkl!; expect(less.parts[0].basis).toBe('paid'); expect(less.apr).toBeCloseTo(.31025 / far / 2, 10);
    const more = rated(wallet([position()], [programme()], paid(8.5 * far * 2))).positions[0].merkl!; expect(more.apr).toBeCloseTo(.31025 * far * 2, 10);
    // Two positions share the amount by their estimates.
    const two = rated(wallet([position(), position({ id: '8', tokenId: '8', liquidity: '300' })], [programme()], paid(1))).positions.map(p => p.merkl!); expect(two.reduce((s, m) => s + m.apr * 10_000 / 365, 0)).toBeCloseTo(1, 10); expect(two[1].apr).toBeGreaterThan(two[0].apr);
    // Another position earned it yesterday and is out of range now, or the programme began during that day: the amount says nothing.
    expect(rated(wallet([position(), position({ id: '8', tokenId: '8', inRange: false })], [programme()], paid(100))).positions[0].merkl!.parts[0].basis).toBe('estimate');
    const young = rated(wallet([position()], [programme({ startsAt: `${day}T13:00:00Z` })], paid(1))).positions[0].merkl!; expect(young.parts[0].basis).toBe('estimate'); expect(young.paid).toBeUndefined();
  });
  it('has one rate for everybody who holds a share, in the wallet or in the gauge', () => {
    const lp = at('b'), gauge = at('c'), one = programme({ id: 'p2', opportunity: 'o2', places: [`token:143:${gauge}|supply`], pool: undefined, apr: .1 }), share = (id: string, stakedIn?: string) => position({ id, tokenId: undefined, pool: lp, inRange: null, activeLiquidity: undefined, ...(stakedIn ? { stakedIn } : {}) });
    const [held, staked] = rated(wallet([share(lp), share(gauge, 'the Curve gauge')], [one])).positions;
    expect(held.merkl).toBeUndefined(); expect(staked.merkl).toMatchObject({ apr: .1, parts: [{ basis: 'share' }] });
    expect(poolPlaces(143, share(gauge, 'the Curve gauge'))).toEqual([`token:143:${gauge}`]);
    // The farm owns a numbered position while it is staked.
    expect(poolPlaces(143, position({ stakedIn: 'the farm' }))).toEqual([]);
  });
  it('counts once in Monthly NPL, also when nothing else earns interest', () => {
    const r = rated(wallet([position()], [programme()])), month = 8.5 * 365 / 12; expect(poolRewardsMonthly(allPools(r.portfolio))).toBeCloseTo(month, 8);
    expect(portfolioTotals(r.portfolio, null).totalInterest).toMatchObject({ earnedUsd: expect.closeTo(month, 8), nplUsd: expect.closeTo(month, 8) });
    // Working it out again changes nothing.
    expect(rated(r.portfolio).positions[0].merkl).toEqual(r.positions[0].merkl);
  });
});
it('adds what Merkl paid to the 30-day result only for a position that kept its size', () => {
  expect(againstHolding(profit)).toBe(50); expect(againstHolding(profit, { usd: 20, days: 30, sameSize: true })).toBe(70);
  for (const m of [{ usd: 20, days: 30, sameSize: false }, { usd: 20, days: 30 }, { usd: null, days: 30, sameSize: true }]) expect(againstHolding(profit, m)).toBe(50);
});

describe('what the server reads for the pools of a wallet', () => {
  const abi = parseAbi(['function liquidity() view returns(uint128)', 'function getLiquidity(bytes32) view returns(uint128)', 'function subscriber(uint256) view returns(address)', 'function pid() view returns(uint256)', 'function balanceOf(address) view returns(uint256)', 'function getPositionLiquidity(uint256) view returns(uint128)', 'function positions(uint256) view returns(uint256,uint256,uint256,uint256,uint256,int256,int256,uint256)']);
  const seconds = (iso: string) => Date.parse(iso) / 1000, reward = { type: 'TOKEN', price: 2, decimals: 18, isTest: false, chainId: 143, address: at('9') };
  const campaign = (id: string, over: object = {}, params: object = {}) => ({ id, campaignId: `0x${id}`, opportunityId: 'o1', type: 'UNISWAP_V4', computeChainId: 143, distributionChainId: 143, startTimestamp: seconds('2026-12-15T12:00:00Z'), endTimestamp: seconds('2027-01-02T00:00:00Z'), dailyRewards: 100, rewardToken: reward, params: { poolId: POOL, weightFees: 7000, weightToken0: 1500, weightToken1: 1500, hooks: [], whitelist: [], blacklist: [], ...params }, ...over });
  const opportunity = (campaigns: object[]) => ({ id: 'o1', chainId: 143, status: 'LIVE', name: 'A pool', tvl: 200_000, tokens: [], campaigns });
  const row = (id: string, reason: string, amount: string, over: object = {}) => ({ opportunityId: 'o1', campaignId: `0x${id}`, reason, amount, pending: '0', claimed: '0', ...over }), whole = (n: number) => String(BigInt(n) * 10n ** 18n);
  function merkl(answers: { live: object[]; ended?: object[]; rows?: object[]; token?: object; yesterday?: number }, down: RegExp | null = null) {
    const asked: string[] = [];
    const fetcher = (async (input: any) => {
      const url = String(input); asked.push(url); if (down?.test(url)) return new Response('', { status: 503 });
      return Response.json(url.includes('/v4/opportunities') ? [opportunity(answers.live)] : url.includes('/campaigns/') ? [...answers.live, ...answers.ended ?? []] : url.includes('/earned/') ? { opportunities: [{ opportunity: { id: 'o1' }, amountUSD: answers.yesterday ?? 8 }, { opportunity: { id: 'other' }, amountUSD: 5 }] } : [{ chain: { id: 143 }, rewards: [{ token: { decimals: 18, price: 2, ...answers.token }, breakdowns: answers.rows ?? [] }] }]);
    }) as typeof fetch;
    return { asked, fetcher };
  }
  async function read(m: ReturnType<typeof merkl>, say: Say, positions: PoolPosition[], more: Partial<PoolResult> = {}) {
    const client = fakeChain(abi, say, () => NOW / 1000), portfolio = wallet(positions, [], undefined, more), list = await createMerklList({ fetcher: m.fetcher, now: () => NOW }).lookup('monad', client);
    const paid = await createMerklPools({ fetcher: m.fetcher, now: () => NOW, past: async (_n, _b, days) => ({ client, number: 100n, timestamp: NOW / 1000 - days * 86_400 }) })(portfolio, 'monad', client, 1000n, list);
    return { client, paid, positions: portfolio.liquidity![0].positions, portfolio: withMerkl(portfolio, 'monad', list, paid) };
  }
  const uniswap = { exchange: 'uniswap', name: 'Uniswap v4' }, d = uniswapDeployments.monad!, bare = (over: Partial<PoolPosition> = {}) => position({ activeLiquidity: undefined, profit: { ...profit }, ...over });
  const v4: Say = (target, fn, args) => fn === 'getLiquidity' && target === d.stateView.toLowerCase() && args[0] === POOL ? 1000n : fn === 'getPositionLiquidity' ? 95n : fn === 'subscriber' ? at('0') : undefined;
  it('reads the active liquidity and the payments of each position, by its number', async () => {
    const m = merkl({ live: [campaign('new')], ended: [campaign('old', { startTimestamp: seconds('2026-11-15T12:00:00Z'), endTimestamp: seconds('2026-12-05T12:00:00Z') }), campaign('gone', { startTimestamp: seconds('2026-10-01T00:00:00Z'), endTimestamp: seconds('2026-11-01T00:00:00Z') }), campaign('points', { rewardToken: { ...reward, type: 'POINT' } })],
      rows: [row('new', '7_123', whole(10), { pending: whole(1) }), row('new', `UNISWAP_V4_${POOL}_8`, whole(3)), row('old', `UNISWAP_V4_${POOL}_7`, whole(20)), row('gone', '7', whole(500)), row('points', '7', whole(900))], yesterday: 17 });
    const { positions: [a, b], paid, portfolio } = await read(m, v4, [bare(), bare({ id: '8', tokenId: '8' })], uniswap);
    // $22 of the programme that runs, and half of the $40 that the earlier one paid: ten of its twenty days are in the last 30.
    expect(a.activeLiquidity).toBe('1000'); expect(a.merklPaid).toEqual({ usd: expect.closeTo(42, 8), days: 30, sameSize: true }); expect(b.merklPaid!.usd).toBeCloseTo(6, 8);
    expect(paid).toEqual([{ opportunity: 'o1', day, usd: 17 }]); expect(rated(portfolio).positions[0].merkl!.apr).toBeCloseTo(.31025, 8);
    expect(m.asked.filter(u => u.includes('/users/')).every(u => u.includes(WALLET))).toBe(true);
  });
  it('keeps the payment out of the result when the size changed or was not readable', async () => {
    const live = merkl({ live: [campaign('new')], rows: [row('new', '7', whole(10))] }), size = (v: bigint | null): Say => (t, fn, args, block) => fn === 'getPositionLiquidity' ? v : v4(t, fn, args, block);
    for (const v of [0n, 50n, null]) expect((await read(live, size(v), [bare()], uniswap)).positions[0].merklPaid).toMatchObject({ sameSize: false });
    // Without a result there is nothing to compare with.
    expect((await read(live, v4, [bare({ profit: undefined })], uniswap)).positions[0].merklPaid).toEqual({ usd: expect.closeTo(20, 8), days: 30 });
  });
  it('asks Uniswap v3 and its copies for the size in their own contracts', async () => {
    const pool = at('4'), place = nftPlaces('monad').find(p => p.form === 'v3')!, live = merkl({ live: [campaign('new', { type: 'UNISWAP_V3' }, { poolAddress: pool, poolId: undefined })], rows: [row('new', `X_${pool}_7`, whole(10))] });
    for (const [more, manager] of [[{ exchange: 'uniswap', name: 'Uniswap v3' }, v3Deployments.monad!.v3Manager], [{ exchange: place.exchange, name: place.name }, place.manager]] as const) {
      const say: Say = (t, fn) => fn === 'liquidity' && t === pool ? 500n : fn === 'positions' && t === manager.toLowerCase() ? [0n, 0n, 0n, 0n, 0n, -10n, 10n, 100n] : undefined;
      expect((await read(live, say, [bare({ pool })], more)).positions[0]).toMatchObject({ activeLiquidity: '500', merklPaid: { sameSize: true } });
    }
  });
  it('finds shares that Merkl names by a number: a sign-up contract of Uniswap v4 and a pool at Convex', async () => {
    const contract = at('d'), signed = await read(merkl({ live: [campaign('new', { type: 'UNISWAP_V4_SUBSCRIPTION' }, { subscriptionContract: contract })] }), (t, fn, a, b) => fn === 'subscriber' && t === d.v4Manager.toLowerCase() && a[0] === 7n ? contract : v4(t, fn, a, b), [bare()], uniswap);
    expect(signed.positions[0].merklPlaces).toEqual([`subscribed:143:${contract}:${POOL}`]); expect(rated(signed.portfolio).positions[0].merkl!.apr).toBeCloseTo(.31025, 8);
    const stake = at('e'), convex = await read(merkl({ live: [campaign('new', { type: 'CONVEX' }, { poolId: 605 })], rows: [row('main', 'ERC20_anything', whole(10), { subCampaignId: '0xnew' })] }), (t, fn) => t !== stake ? undefined : fn === 'pid' ? 605n : fn === 'balanceOf' ? 100n : undefined, [bare({ id: stake, tokenId: undefined, pool: at('f'), stakedIn: 'Convex', inRange: null })], { exchange: 'curve', name: 'Curve' });
    expect(convex.positions[0]).toMatchObject({ merklPlaces: ['convex:143:605'], merklPaid: { usd: expect.closeTo(20, 8), sameSize: true } }); expect(rated(convex.portfolio).positions[0].merkl!.parts[0].basis).toBe('share');
  });
  it('says "not known" when Merkl or a price is missing, and asks nothing for a wallet without pools', async () => {
    const live = { live: [campaign('new')], rows: [row('new', '7', whole(10))] };
    expect((await read(merkl(live, /\/rewards\?/), v4, [bare()], uniswap)).positions[0].merklPaid).toEqual({ usd: null, days: 30 });
    expect((await read(merkl(live, /\/campaigns\//), v4, [bare()], uniswap)).positions[0].merklPaid).toEqual({ usd: null, days: 30 });
    expect((await read(merkl({ ...live, token: { price: undefined } }), v4, [bare()], uniswap)).positions[0].merklPaid).toMatchObject({ usd: null });
    expect((await read(merkl(live, /\/earned\//), v4, [bare()], uniswap)).paid).toEqual([]);
    const none = merkl(live); await read(none, v4, []); expect(none.asked.filter(u => u.includes('/users/'))).toEqual([]);
  });
});
