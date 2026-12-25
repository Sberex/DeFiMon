import { describe, expect, it } from 'vitest';
import checks from '../config/merkl-check-wallets.json';
import { listed } from './fixtures/merkl-wallet';
import { checkedWallet, coverageText, merklCoverage, paidOn, reportCoverage, walletsOfDay, type MerklCoverage } from '../server/merkl-coverage';
import { readProgrammes, withMerkl, type MerklReading } from '../server/merkl-list';
import { networkOrder } from '../src/networks';
import type { MerklRewards, Portfolio } from '../src/types';

const coin = `0x${'d'.repeat(40)}`, wallet = `0x${'1'.repeat(40)}`, now = Date.now() / 1000;
/** `apr` 0.365 on a million dollars is $1,000 a day. */
const programme = (id: string, type: string, usd: number, params: object = {}, parent?: string) => {
  const o = listed({ id, chainId: 8453, type, name: `Reward ${id}`, campaigns: [{ type, rewardToken: { type: 'TOKEN', isTest: false }, params }] }, usd * 365 / 1_000_000);
  if (parent) o.campaigns[0].parentCampaignId = parent;
  return o;
};
const reading = (...all: object[]): MerklReading => readProgrammes(all, now);

describe('the share of Merkl’s money that DeFiMon does not place', () => {
  it('counts unknown kinds and unknown conditions once each, and conditions that are understood not at all', () => {
    const c = merklCoverage({ base: reading(
      programme('1', 'ERC20LOGPROCESSOR', 700, { targetToken: coin }), programme('2', 'ERC20LOGPROCESSOR', 100, { targetToken: coin, whitelist: [wallet] }),
      // The address in it leads to a possible reward, so it is among the programmes as well.
      programme('3', 'BRAND_NEW', 150, { vault: coin }), programme('4', 'ERC20LOGPROCESSOR', 50, { targetToken: coin, hooks: [{ hookType: 999 }] }), programme('5', 'BRAND_NEW', 150, {}, '3-c0'),
    ) });
    expect(c.totalUsd).toBeCloseTo(1000); expect(c.missingUsd).toBeCloseTo(200); expect(c.percent).toBeCloseTo(20);
    expect(c.kinds.map(k => [k.type, Math.round(k.dailyUsd), k.programmes.map(p => p.name)])).toEqual([['BRAND_NEW', 150, ['Reward 3']], ['Known place', 50, ['Reward 4']]]);
    expect(c.unread).toHaveLength(networkOrder.length - 1);
  });
  it('is written in words, without the marks that strangers put into names', () => {
    const c = merklCoverage({ base: reading(programme('3', 'BRAND_NEW', 150)) }); c.kinds[0]!.programmes[0]!.name = '@owner | <img src=x> `run` [a](https://b.c)';
    const text = coverageText(c, [{ address: wallet, chain: 'Base', foundUsd: 12, found: 1, missed: [{ id: '../x)(javascript:alert', name: 'B', usd: 3, why: 'Not read' }] }, { address: coin, chain: 'Base', foundUsd: null, found: 0, missed: [] }]);
    expect(text).toContain('For $150 of it, or 100.0%'); expect(text).toContain('| BRAND NEW | Its place is not known | $150 |'); expect(text).toContain('1 found, $12 that day. 1 not found: B, $3 (Not read)'); expect(text).toContain('could not be checked');
    expect(text).not.toMatch(/@owner|<img|`run`|\]\(https:\/\/b\.c|javascript/);
  });
});

describe('the issue on GitHub', () => {
  const at = (percent: number, unread: MerklCoverage['unread'] = []): MerklCoverage => ({ totalUsd: 1000, missingUsd: percent * 10, percent, kinds: [], unread });
  const run = async (c: MerklCoverage, issues: object[], limit = 5) => {
    const asked: [string, string, { state?: string; title?: string; body?: string }?][] = [];
    const fetcher = (async (url: string, o: RequestInit) => { asked.push([o.method!, new URL(url).pathname, ...(o.body ? [JSON.parse(String(o.body))] : []) as []]); return Response.json(o.method === 'GET' ? issues : {}); }) as typeof fetch;
    return { result: await reportCoverage(c, 'Text', { token: 't', repository: 'a/b', fetcher, limit }), asked };
  };
  const mine = { number: 7, body: 'Old <!-- merkl-coverage -->' };
  it('is opened once, kept up to date, and closed when the share is below the limit again', async () => {
    const opened = await run(at(6), [{ number: 3, body: 'Something else' }]); expect(opened.result).toBe('opened'); expect(opened.asked[1]).toMatchObject(['POST', '/repos/a/b/issues', { title: 'DeFiMon misses 6% of the money that Merkl pays' }]);
    const updated = await run(at(6), [mine]); expect(updated.result).toBe('updated'); expect(updated.asked[1]).toEqual(['PATCH', '/repos/a/b/issues/7', { body: 'Text\n\n<!-- merkl-coverage -->' }]);
    const closed = await run(at(4), [mine]); expect(closed.result).toBe('closed'); expect(closed.asked[1]![2]).toMatchObject({ state: 'closed' });
    expect((await run(at(4), [])).asked).toHaveLength(1);
  });
  it('stays open while a network could not be read', async () => { expect((await run(at(4, ['Base']), [mine])).result).toBe('nothing'); });
});

describe('public test wallets', () => {
  const list = reading(programme('1', 'ERC20LOGPROCESSOR', 700, { targetToken: coin }));
  const portfolio = withMerkl({ address: wallet, chain: 'Base', blockNumber: null, updatedAt: '', protocols: [], wallets: [{ chain: 'Base', status: 'ok', pricedValueUsd: 1000, unpricedCount: 0, coverage: '', tokens: [{ address: coin, symbol: 'X', balance: 1000, priceUsd: 1, valueUsd: 1000 }] }] }, 'base', { status: 'ok', readAt: '', at: place => list.programmes.filter(p => p.places.includes(place)) });
  const rewards = (...ids: string[]) => ({ address: wallet, status: 'ok', aprStatus: 'ok', updatedAt: '', networks: [], opportunities: ids.map(id => ({ id, chainId: 8453, protocol: '', type: '', action: 'HOLD', name: `Reward ${id}`, identifier: '', apr: .1, campaigns: [] })) }) as unknown as MerklRewards;
  const paid = (...ids: string[]) => ids.map(id => ({ id, name: `Reward ${id}`, usd: 10 }));
  it('are compared with what Merkl paid them, so a closed position is no gap', () => {
    expect(checkedWallet(portfolio, rewards('1', '8', '9'), 'Base', paid('1', '9'))).toMatchObject({ found: 1, foundUsd: 10, missed: [{ name: 'Reward 9', usd: 10, why: 'No position was found' }] });
    expect(checkedWallet(portfolio, rewards('1'), 'Base', paid('1', '7')).missed).toMatchObject([{ id: '7', why: 'The programme has ended, or its place is not known' }]);
  });
  it('count a reward as found when Merkl names its upper level and DeFiMon counts the lower one', () => {
    const two = structuredClone(portfolio); two.merkl!.programmes[0]!.aboveOpportunities = ['50'];
    expect(checkedWallet(two, rewards('1'), 'Base', paid('50', '51'))).toMatchObject({ found: 1, foundUsd: 10, missed: [{ id: '51' }] });
  });
  it('leave out points and small change', async () => {
    const asked: string[] = [], fetcher = (async (url: string) => { asked.push(url); return Response.json({ opportunities: [{ amountUSD: 0, opportunity: { id: '1', name: 'Points' } }, { amountUSD: 25.5, opportunity: { id: '2', name: 'Coins' } }] }); }) as unknown as typeof fetch;
    expect(await paidOn('2026-12-24', wallet, 8453, fetcher)).toEqual([{ id: '2', name: 'Coins', usd: 25.5 }]); expect(asked[0]).toContain('day=2026-12-24&chainIds=8453');
    await expect(paidOn('2026-12-24', wallet, 8453, (async () => new Response('', { status: 500 })) as unknown as typeof fetch)).rejects.toThrow();
  });
  it('are not called missing when the wallet or the list could not be read', () => {
    expect(checkedWallet(portfolio, { ...rewards('9'), aprStatus: 'error' }, 'Base', paid('9')).foundUsd).toBeNull();
    expect(checkedWallet({ ...portfolio, merkl: { networks: [{ chain: 'Base', status: 'missing', readAt: null }], programmes: [] } } as Portfolio, rewards('9'), 'Base', paid('9')).foundUsd).toBeNull();
    // Another network without an answer says nothing about this one.
    const other = { ...portfolio, merkl: { ...portfolio.merkl!, networks: [...portfolio.merkl!.networks, { chain: 'Polygon', status: 'missing', readAt: null }] } } as Portfolio;
    expect(checkedWallet(other, rewards('1'), 'Base', paid('1')).foundUsd).toBe(10);
  });
  it('all have their turn', () => {
    const seen = new Set(Array.from({ length: checks.wallets.length }, (_, day) => walletsOfDay(checks.wallets, day, 3)).flat()); expect(seen.size).toBe(checks.wallets.length);
    expect(walletsOfDay(['a'], 5, 3)).toEqual(['a']); expect(checks.wallets.every(w => /^0x[\da-f]{40}$/i.test(w.address) && networkOrder.includes(w.network as never))).toBe(true);
  });
});
