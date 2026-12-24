import { beforeEach, expect, it, vi } from 'vitest';
import { createRecentSearches } from '../server/recent-searches';
import type { ComparisonTarget, MarketAlternative, MarketSearch } from '../src/market-comparison';
const coin = (n: number) => `0x${n.toString(16).padStart(40, 'a')}`, minute = 60_000;
const loan: ComparisonTarget = { id: 'loan', network: 'ethereum', supplied: coin(1), borrowed: coin(2) }, deposit: ComparisonTarget = { id: 'deposit', network: 'base', supplied: coin(3), deposit: 30_000 };
let time = 0, status: MarketSearch['coverage'][number]['status'] = 'ok';
const search = vi.fn(async (targets: ComparisonTarget[]): Promise<MarketSearch> => ({
  targetIds: targets.map(t => t.id), checkedAt: new Date(time).toISOString(), coverage: [{ protocol: 'Aave v3', network: 'ethereum', status }],
  tokenDiscovery: targets.map(t => ({ network: t.network, token: t.supplied, status: 'manual', matches: {}, sources: [], warnings: [] })),
  alternatives: targets.map(t => ({ targetId: t.id, market: t.supplied, supplyApr: search.mock.calls.length }) as MarketAlternative), leftOut: targets.map(t => ({ targetId: t.id, market: t.supplied }) as NonNullable<MarketSearch['leftOut']>[number]),
}));
const start = () => createRecentSearches(search, { now: () => time, keepMs: 10 * minute });
beforeEach(() => { search.mockClear(); time = Date.parse('2026-12-24T17:00:00Z'); status = 'ok'; });

it('answers the same question again without a search, under the ids of whoever asks', async () => {
  const ask = start(), first = await ask([loan, deposit]);
  expect(first).toMatchObject({ targetIds: ['loan', 'deposit'], checkedAt: '2026-12-24T17:00:00.000Z', coverage: [{ status: 'ok' }] });
  time += 9 * minute;
  // Another wallet: other ids, other letter case, only one of the two.
  const other = await ask([{ ...loan, id: 'other', supplied: loan.supplied.toUpperCase().replace('0X', '0x') }]);
  expect(search).toHaveBeenCalledTimes(1);
  expect(other).toMatchObject({ targetIds: ['other'], checkedAt: '2026-12-24T17:00:00.000Z', alternatives: [{ targetId: 'other', market: coin(1) }], leftOut: [{ targetId: 'other', market: coin(1) }], tokenDiscovery: [{ token: coin(1) }] });
  expect(other.alternatives).toHaveLength(1); expect(other.tokenDiscovery).toHaveLength(1);
  time += 2 * minute; await ask([loan]);
  expect(search).toHaveBeenCalledTimes(2);
});
it('searches only for what is new, and gives the time of the oldest reading', async () => {
  const ask = start(); await ask([loan]); time += 3 * minute; status = 'partial';
  const both = await ask([loan, deposit]);
  expect(search.mock.calls.map(([targets]) => targets.map(t => t.id))).toEqual([['loan'], ['deposit']]);
  expect(both).toMatchObject({ checkedAt: '2026-12-24T17:00:00.000Z', alternatives: [{ targetId: 'loan', supplyApr: 1 }, { targetId: 'deposit', supplyApr: 2 }] });
  // One lender, read twice: it is complete only when both readings were.
  expect(both.coverage).toEqual([{ protocol: 'Aave v3', network: 'ethereum', status: 'partial' }]);
});
it('takes a deposit that grew by its interest for the same, but not another amount, role or network', async () => {
  const ask = start(); await ask([deposit]);
  await ask([{ ...deposit, deposit: 30_000.4 }]); expect(search).toHaveBeenCalledTimes(1);
  for (const other of [{ ...deposit, deposit: 31_000 }, { ...deposit, deposit: undefined }, { ...deposit, network: 'arbitrum' as const }, { ...deposit, ownNetworkOnly: true as const }, { ...loan, supplied: loan.borrowed!, borrowed: loan.supplied }]) await ask([other]);
  expect(search).toHaveBeenCalledTimes(6);
});
it('shares a search that is still running, also with a request for new rates', async () => {
  const ask = start(), [a, b, c] = await Promise.all([ask([loan]), ask([{ ...loan, id: 'b' }]), ask([{ ...loan, id: 'c' }], true)]);
  expect(search).toHaveBeenCalledTimes(1);
  expect([a, b, c].map(r => r!.alternatives[0]!.targetId)).toEqual(['loan', 'b', 'c']);
});
it('reads new rates when asked, but not those of the last minute', async () => {
  const ask = start(); await ask([loan]);
  time += minute / 2; await ask([loan], true); expect(search).toHaveBeenCalledTimes(1);
  time += minute; expect((await ask([loan], true)).alternatives[0]!.supplyApr).toBe(2);
  // Everybody gets the new ones now.
  expect((await ask([loan])).alternatives[0]!.supplyApr).toBe(2); expect(search).toHaveBeenCalledTimes(2);
});
it('keeps a search that mostly failed for two minutes, and one that stopped not at all', async () => {
  const ask = start(); status = 'error'; await ask([loan]);
  time += minute; await ask([loan]); expect(search).toHaveBeenCalledTimes(1);
  await ask([loan], true); expect(search).toHaveBeenCalledTimes(2);
  time += 3 * minute; status = 'ok'; await ask([loan]); expect(search).toHaveBeenCalledTimes(3);
  search.mockRejectedValueOnce(new Error('stopped'));
  await expect(ask([loan, deposit])).rejects.toThrow('stopped');
  expect((await ask([loan, deposit])).alternatives).toHaveLength(2); expect(search).toHaveBeenCalledTimes(5);
});
it('forgets the oldest when it holds many, but never what the request itself uses', async () => {
  const ask = start(); await ask([loan]);
  const many = Array.from({ length: 125 }, (_, i): ComparisonTarget => ({ id: `t${i}`, network: 'base', supplied: coin(100 + i) }));
  expect((await ask([loan, ...many])).alternatives).toHaveLength(126); expect(search).toHaveBeenCalledTimes(2);
  await ask([loan]); expect(search).toHaveBeenCalledTimes(3);
});
it('searches every time when nothing is to be kept', async () => {
  const ask = createRecentSearches(search, { now: () => time, keepMs: 0 }); await ask([loan]); await ask([loan]);
  expect(search).toHaveBeenCalledTimes(2);
});
