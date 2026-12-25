import { describe, expect, it } from 'vitest';
import { listed } from './fixtures/merkl-wallet';
import { snapshot } from './fixtures/cookbook';
import { bestPositions } from '../server/chatgpt/positions';
import { counted, overview } from '../server/chatgpt/plugin';
import { countSharesOnce } from '../server/exchanges/count-once';
import { createMerklList, withMerkl, withShareProgrammes } from '../server/merkl-list';
import type { ChainClient } from '../server/rpc';
import { COOKBOOK_MIN_APR, cookbookPositions, emptyCookbook, parseCookbook, updateCookbook } from '../src/cookbook';
import type { ExchangeResult, ExchangeShare } from '../src/exchanges';
import type { HyperliquidResult } from '../src/hyperliquid';
import { applyMerklApr } from '../src/merkl-rates';
import { monthlyMerkl } from '../src/merkl-wallet';
import { portfolioTotals } from '../src/portfolio-totals';
import { rewardsNote } from '../src/simple-view';
import type { MerklRewards, Portfolio } from '../src/types';

/** Made-up shares of a made-up pool of GMX and a vault of Hyperliquid. */
const wallet = `0x${'1'.repeat(40)}`, GLV = `0x${'a'.repeat(40)}`, OTHER = `0x${'b'.repeat(40)}`, VAULT = `0x${'c'.repeat(40)}`;
const share = (over: Partial<ExchangeShare> = {}): ExchangeShare => ({ id: GLV, name: 'GLV [BTC-USDC]', kind: 'pool', url: null, amount: 1000, symbol: 'GLV', valueUsd: 12_000, paidUsd: null, resultUsd: null, wayOut: 'At once', freeOn: null, notes: [], coin: 'USDC', token: { chain: 'Arbitrum', address: GLV }, ...over });
const gmx = (...shares: ExchangeShare[]): ExchangeResult => ({ exchange: 'gmx', url: '', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares });
const vaults = { status: 'ok', updatedAt: '', warnings: [], usdcUsd: 1, accounts: [{ vaults: [{ address: VAULT, equityUsdc: 6_000 }], perps: [], coins: [], staked: null, netUsdc: 6_000 }] } as unknown as HyperliquidResult;
const hold = (id: string, targetToken: string, apr: number, chainId = 42161, over: object = {}) => listed({ id, chainId, type: 'ERC20LOGPROCESSOR', name: `Hold ${id}`, campaigns: [{ type: 'ERC20LOGPROCESSOR', rewardToken: { type: 'TOKEN', isTest: false }, params: { targetToken, ...over } }] }, apr);
const client = {} as ChainClient, rewards = { address: wallet, status: 'ok', aprStatus: 'ok', updatedAt: '', networks: [], opportunities: [] } as MerklRewards;
/** A check of all networks as the server puts it together: each network first, then the exchanges beside them. */
async function all(opportunities: object[], exchanges: ExchangeResult[], hyperliquid?: HyperliquidResult): Promise<Portfolio> {
  const fetcher = (async (url: string) => Response.json(opportunities.filter(o => String((o as { chainId: number }).chainId) === new URL(url).searchParams.get('chainId')))) as unknown as typeof fetch;
  const list = createMerklList({ fetcher }), wallets: Portfolio['wallets'] = [{ chain: 'Arbitrum', status: 'ok', pricedValueUsd: 12_000, unpricedCount: 0, coverage: '', tokens: [{ address: GLV, symbol: 'GLV', balance: 1000, priceUsd: 12, valueUsd: 12_000 }] }];
  const base = { address: wallet, chain: 'All networks', blockNumber: null, updatedAt: '2026-12-25T12:00:00Z', protocols: [], wallets } as unknown as Portfolio;
  const parts = await Promise.all((['arbitrum', 'hyperevm'] as const).map(async n => withMerkl(base, n, await list.lookup(n, client)).merkl!));
  return withShareProgrammes({ ...base, merkl: { networks: parts.flatMap(p => p.networks), programmes: parts[0]!.programmes }, exchanges, ...(hyperliquid ? { hyperliquid } : {}), wallets: countSharesOnce(wallets, exchanges) }, list.remembered);
}

describe('shares of exchanges', () => {
  it('get the reward of their own address once, where the share is counted', async () => {
    const p = await all([hold('1', GLV, .06), hold('2', OTHER, .5)], [gmx(share(), share({ id: 'staked', token: undefined }))]), result = applyMerklApr(p, rewards), [own, staked] = result.portfolio.exchanges![0]!.shares;
    expect(own!.merkl).toMatchObject({ parts: [{ name: 'Hold 1', basis: 'share' }] }); expect(own!.merkl!.apr).toBeCloseTo(.06, 10); expect(own!.merkl!.monthlyUsd).toBeCloseTo(60);
    // The same coin in the wallet table is only named there, and a stake without a coin of its own gets nothing.
    expect(result.portfolio.wallets![0]!.tokens[0]!.merklSupplyRate).toBeUndefined(); expect(staked!.merkl).toBeUndefined();
    expect(result.lines).toMatchObject([{ id: '1', positions: 1, chain: 'Arbitrum' }]);
    expect(portfolioTotals(result.portfolio, rewards).totalInterest?.nplUsd).toBeCloseTo(60); expect(monthlyMerkl(result.portfolio)).toBeCloseTo(60);
    expect(applyMerklApr(result.portfolio, rewards).portfolio).toEqual(result.portfolio);
  });
  it('leave a share without a value to the wallet table', async () => {
    const p = applyMerklApr(await all([hold('1', GLV, .06)], [gmx(share({ valueUsd: null }))]), rewards).portfolio;
    expect(p.exchanges![0]!.shares[0]!.merkl).toBeUndefined(); expect(p.wallets![0]!.tokens[0]!.merklSupplyRate?.apr).toBeCloseTo(.06, 10);
  });
  it('are found when the wallet does not hold the coin itself, and vaults of Hyperliquid by their address', async () => {
    const p = applyMerklApr(await all([hold('1', OTHER, .1), hold('2', VAULT, .02, 999)], [gmx(share({ id: OTHER, token: { chain: 'Arbitrum', address: OTHER.toUpperCase().replace('0X', '0x') } }))], vaults), rewards).portfolio;
    expect(p.exchanges![0]!.shares[0]!.merkl?.monthlyUsd).toBeCloseTo(100); expect(p.hyperliquid!.accounts[0]!.vaults[0]!.merkl?.monthlyUsd).toBeCloseTo(10);
  });
  it('pay nothing when the whole reward goes to one address', async () => {
    const p = applyMerklApr(await all([hold('1', GLV, .06, 42161, { hooks: [{ hookType: 29 }] })], [gmx(share())]), rewards);
    expect(p.portfolio.exchanges![0]!.shares[0]!.merkl).toBeUndefined(); expect(p.lines).toEqual([]);
  });
  it('are named in the answers of the plugins', async () => {
    const p = await all([hold('1', GLV, .06)], [gmx(share())]), seen = overview(p, rewards, counted(p, rewards));
    expect(seen.exchanges[0]!.poolsAndStakes[0]).toMatchObject({ name: 'GLV [BTC-USDC]', merklAprPercent: 6, merklMonthlyUsd: 60, merklFirstEndsAt: expect.any(String) });
    expect(seen.estimatedMonthlyNplUsd).toBeCloseTo(60); expect(seen.partialReasons.join()).toContain('only what Merkl pays for their shares');
  });
});

describe('Cookbook', () => {
  const at = Date.parse('2026-11-21T00:00:00Z'), later = Date.parse('2026-12-02T00:00:00Z');
  const saved = (own: number, reward: number, endsAt?: string) => {
    const p = snapshot(own), [supply] = p.protocols[0]!.positions[0]!.assets;
    supply!.merklSupplyRate = { apr: reward, note: '', components: [{ id: 'a', name: 'Lend Collateral', listedApr: reward, appliedApr: reward, note: '', ...(endsAt ? { endsAt } : {}) }] };
    return parseCookbook(updateCookbook(emptyCookbook(), p));
  };
  it('takes a reward out of the rate once it has ended, and says so', () => {
    // Twice the money is supplied than is its own, so 5% on it is 10% for the position.
    const file = saved(COOKBOOK_MIN_APR + .1, .05, '2026-12-01T00:00:00Z'), before = cookbookPositions(file, at)[0]!, after = cookbookPositions(file, later)[0]!;
    expect(before.ended).toBeUndefined(); expect(after.apr).toBeCloseTo(before.apr - .1); expect(after.monthlyNplUsd).toBeCloseTo(before.monthlyNplUsd - 1000 * .05 / 12);
    expect(after.ended).toEqual({ names: ['Lend Collateral'], endedAt: '2026-12-01T00:00:00Z', savedApr: before.apr }); expect(after.position.assets[0]!.merklSupplyRate).toBeUndefined();
    expect(bestPositions(file, {}, later).positions[0]).toMatchObject({ aprPercent: after.apr * 100, rewardsEndedAt: '2026-12-01T00:00:00Z', aprPercentAtSnapshot: before.apr * 100 });
    expect(bestPositions(file, {}, at).positions[0]!.suppliedAssets[0]).toMatchObject({ ofWhichRewards: { aprPercent: 5, firstEndsAt: '2026-12-01T00:00:00Z' } });
  });
  it('drops a position that only the ended reward lifted over the limit, and keeps snapshots without an end', () => {
    const file = saved(COOKBOOK_MIN_APR - .05, .05, '2026-12-01T00:00:00Z');
    expect(cookbookPositions(file, at)).toHaveLength(1); expect(cookbookPositions(file, later)).toEqual([]);
    expect(cookbookPositions(saved(COOKBOOK_MIN_APR - .05, .05), later)).toHaveLength(1);
  });
});
it('says in Simple view what part of the income is rewards', () => { expect(rewardsNote(258)).toBe('About $260 of it is extra rewards, which can change or stop at any time.'); expect(rewardsNote(3)).toBe(''); });
