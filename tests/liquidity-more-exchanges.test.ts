import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi, toFunctionSelector, zeroAddress, type Address, type Hex } from 'viem';
import published from '../analysis/pool-catalog.json';
import { sqrtRatioAtTick } from '../server/uniswap/math';
import { parsePoolCatalog, type CatalogShare, type PoolCatalog } from '../server/liquidity/catalog';
import { createPast } from '../server/liquidity/past';
import { listPairs } from '../server/liquidity/pair-list';
import { binSlots, proposedPositions, readMetric, shareSlot, type Proposed } from '../server/liquidity/metric';
import { appUrl, nftPlaces } from '../server/liquidity/nft';
import { readLiquidity, unavailableLiquidity } from '../server/liquidity/reader';
import { askMetric } from '../src/app-config';
import { poolContract } from '../server/protocol-descriptions';
import { networkOrder } from '../src/networks';
import type { NetworkId } from '../src/types';
import type { ChainClient } from '../server/rpc';
const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, W = at(0xaaaa), NOW = 10_000_000n, Q128 = 1n << 128n, E18 = 10n ** 18n, big = 10n ** 26n;
const word = (...values: (bigint | number)[]) => `0x${values.map(v => BigInt.asUintN(256, BigInt(v)).toString(16).padStart(64, '0')).join('')}` as Hex, id = (signature: string) => toFunctionSelector(`function ${signature}`), text = (s: string) => encodeAbiParameters([{ type: 'string' }], [s]);
const num = (data: Hex, i: number) => BigInt(`0x${data.slice(10 + i * 64, 74 + i * 64)}`), words = (...values: (bigint | number)[]) => encodeAbiParameters([{ type: 'bytes32[]' }], [values.map(v => word(v))]);
const [POOL, SMALL, A, B, GAUGE] = [21, 22, 31, 32, 41].map(at), coins: Record<string, [string, number]> = { [A]: ['AAA', 18], [B]: ['BBB', 18] };
const mc = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[])']);
type State = (target: string, data: Hex, block: bigint) => Hex | null;
/** One network whose contracts answer with `state`; null refuses. */
function chain(state: State) {
  const answer = (t: string, data: Hex, block: bigint): Hex | null => {
    const own = state(t, data, block); if (own !== null) return own;
    return coins[t] ? data.startsWith(id('symbol()')) ? text(coins[t][0]) : data.startsWith(id('decimals()')) ? word(coins[t][1]) : data.startsWith(id('balanceOf(address)')) ? word(num(data, 0) === BigInt(SMALL) ? E18 : big) : null : null;
  };
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber }),
    call: async ({ to, data, blockNumber }: { to?: string; data: Hex; blockNumber: bigint }) => {
      if (!to) throw new Error('CreateContractSizeLimit');
      const { args } = decodeFunctionData({ abi: mc, data });
      return { data: encodeFunctionResult({ abi: mc, functionName: 'aggregate3', result: args![0].map(c => { const r = answer(c.target.toLowerCase(), c.callData, blockNumber); return { success: r !== null, returnData: r ?? '0x' }; }) }) };
    },
  } as unknown as ChainClient;
  return { client, past: createPast({ clientFor: (_n, fallback) => fallback ? null : client }) };
}
const list = (network: NetworkId, shares: CatalogShare[] = []): PoolCatalog => parsePoolCatalog({ version: 1, updatedAt: '2026-12-24T00:00:00Z', minimumPoolUsd: 10_000, networks: { [network]: { coins, shares } } });
const read = async (network: NetworkId, state: State, options: { shares?: CatalogShare[]; proposed?: Proposed[]; prices?: Record<string, number> } = {}) => {
  const c = chain(state), all = await readLiquidity(c.client, W, NOW, network, { catalog: async () => list(network, options.shares), past: c.past, prices: (async () => new Map(Object.entries(options.prices ?? { [A]: 1, [B]: 1 }))) as never, metric: (client, wallet, block, n) => readMetric(client, wallet, block, n, async () => options.proposed ?? []) });
  return (name: string) => all.find(r => r.name === name)!;
};

describe('position NFTs of the exchanges that copy Uniswap v3 or run on Algebra', () => {
  it('takes their contracts from the descriptions, and links a page for each', () => {
    const names = (n: NetworkId) => nftPlaces(n).map(p => `${p.name}, ${p.form}`).sort();
    expect(names('hyperevm')).toEqual(['HyperSwap v3, v3', 'Project X, v3', 'nest, integral']); expect(names('polygon')).toEqual(['QuickSwap v3, algebra', 'SushiSwap v3, v3']);
    for (const p of networkOrder.flatMap(n => nftPlaces(n))) if (p.exchange !== 'pancakeswap') expect(appUrl[p.exchange], p.exchange).toMatch(/^https:/);
  });
  const range = (tokens: [string, string]) => [0, 0, BigInt(tokens[0]), BigInt(tokens[1])], L = 10n ** 22n, each = 10_000 * (1 - 1.0001 ** -500), growth = (block: bigint) => block < NOW ? 0n : Q128 / 1000n;
  it('reads QuickSwap v3 in the wallet and behind the farm’s own NFT', async () => {
    const [positions, factory, farm] = ['positions', 'factory', 'farm'].map(part => poolContract('quickswap', 'v3', part, 'polygon')!);
    const state = (l2: bigint | null): State => (t, data, block) => {
      const asks = (s: string) => data.startsWith(id(s));
      if (asks('balanceOf(address)') && (t === positions || t === farm)) return word(1);
      if (asks('tokenOfOwnerByIndex(address,uint256)')) return word(t === farm ? 70 : 7);
      if (t === farm && asks('l2Nfts(uint256)')) return l2 === null ? null : num(data, 0) === 70n ? word(0, 0, l2) : null;
      if (t === positions && asks('positions(uint256)')) return word(...range([A, B]), -1000, 1000, L, 0, 0, E18, 0);
      if (t === factory && asks('poolByPair(address,address)')) return word(BigInt(POOL));
      if (t === POOL) { if (asks('globalState()')) return word(sqrtRatioAtTick(0), 0, 450, 0, 0, 0, 1); if (asks('totalFeeGrowth0Token()') || asks('totalFeeGrowth1Token()')) return word(growth(block)); if (asks('ticks(int24)')) return word(1, 1, 0, 0, 0, 0, 0, 1); }
      return null;
    };
    const r = (await read('polygon', state(8n)))('QuickSwap v3'); expect(r.positions.map(p => p.tokenId).sort()).toEqual(['7', '8']);
    const [held, farmed] = ['7', '8'].map(n => r.positions.find(p => p.tokenId === n)!); expect(held.stakedIn).toBeUndefined(); expect(farmed).toMatchObject({ stakedIn: 'the QuickSwap v3 farm', feeTier: 450, inRange: true, pool: POOL });
    for (const p of [held, farmed]) { expect(p.tokens[0].balance).toBeCloseTo(each, 6); expect(p.tokens[0].fees).toBeCloseTo(1 + 10, 6); expect(p.profit!.feesUsd).toBeCloseTo(20, 6); }
    // The farm's reward is not known, and the page says so instead of showing nothing.
    expect(r).toMatchObject({ status: 'partial', message: expect.stringContaining('reward of a staked position could not be read') }); expect(farmed.notes.join()).toContain('What the farm still owes is not known');
    const lost = (await read('polygon', state(null)))('QuickSwap v3'); expect(lost.status).toBe('partial'); expect(lost.positions.map(p => p.tokenId)).toEqual(['7']);
  });
  it('shows NEST as unknown where the voters get the trading fees, and only there', async () => {
    const [positions, factory, nest] = ['positions', 'factory', 'reward'].map(part => poolContract('nest', 'cl', part, 'hyperevm')!);
    const state = (community: number): State => (t, data, block) => {
      const asks = (s: string) => data.startsWith(id(s));
      if (asks('balanceOf(address)') && !coins[t]) return word(t === positions ? 1 : 0);
      if (t === positions) return asks('tokenOfOwnerByIndex(address,uint256)') ? word(7) : asks('positions(uint256)') ? word(...range([A, B]), -1000, 1000, L, 0, 0, 0, 0) : null;
      if (t === factory) return asks('poolByPair(address,address)') ? word(BigInt(POOL)) : null; if (t === nest) return asks('symbol()') ? text('NEST') : asks('decimals()') ? word(18) : null;
      // The bounds of the later Algebra pools name their neighbours before the counters.
      if (t === POOL) { if (asks('globalState()')) return word(sqrtRatioAtTick(0), 0, 3000, 0, community, 1); if (asks('totalFeeGrowth0Token()') || asks('totalFeeGrowth1Token()')) return word(community === 1000 ? 0n : growth(block)); if (asks('ticks(int24)')) return word(1, 1, -887220, 887220, 0, 0); }
      return null;
    };
    const voters = (await read('hyperevm', state(1000)))('nest'), [p] = voters.positions; expect(voters.status).toBe('partial'); expect(p.rewards).toMatchObject([{ symbol: 'NEST', amount: null, valueUsd: null }]); expect(p.netValueUsd).toBeCloseTo(2 * each, 4); expect(p.feesUsd).toBe(0); expect(p.notes.join()).toContain('voters');
    const owners = (await read('hyperevm', state(150)))('nest'), [q] = owners.positions; expect(owners.status).toBe('ok'); expect(q.rewards).toBeUndefined(); expect(q.tokens.map(t => t.fees)).toEqual([expect.closeTo(10, 6), expect.closeTo(10, 6)]);
  });
});

describe('Metric', () => {
  const factory = poolContract('metric', 'v1', 'factory', 'base')!, mine: Proposed = { pool: POOL, salt: 5n, bins: [-1, 0] };
  /** Bin -1 holds coins of B and bin 0 coins of A; the wallet has a quarter and a half of them. A has 6 decimals, kept with 18 inside. */
  const state = (options: { refuses?: boolean; fake?: boolean; shares?: bigint } = {}): State => {
    const [low, high, lowAll, highAll] = binSlots([-1, 0]), shares = options.shares ?? 100n;
    const kept: Record<string, bigint> = { [word(0)]: BigInt.asUintN(16, 0n) << 8n, [word(1)]: 200_000n * E18 << 128n | 200_000n * E18, [low]: 40_000n * E18 << 104n, [high]: 30_000n * E18, [lowAll]: 400n, [highAll]: 200n, [shareSlot(W, 5n, -1)]: shares, [shareSlot(W, 5n, 0)]: shares };
    return (t, data) => {
      const asks = (s: string) => data.startsWith(id(s));
      if (t === factory && asks('isPool(address)')) return word(options.fake ? 0 : 1); if (t !== POOL) return null;
      if (data.startsWith(id('getImmutables()'))) return word(BigInt(factory), BigInt(A), BigInt(B), 1, 1, 0, 0, 0, 0, -5, 5, ...Array(7).fill(0), 0, 0, options.refuses ? 1 : 0, 0, 0, 0);
      return data.startsWith(id('extsload(bytes32[])')) ? words(...Array.from({ length: Number(num(data, 1)) }, (_, i) => kept[word(num(data, i + 2))] ?? 0n)) : null;
    };
  };
  it('counts the coins of each bin by the wallet’s shares, read from the pool’s storage', async () => {
    const r = (await read('base', state(), { proposed: [mine] }))('Metric'), [p] = r.positions; expect(r.status).toBe('ok');
    expect(p.tokens.map(t => t.balance)).toEqual([15_000, 10_000]); expect(p).toMatchObject({ netValueUsd: 25_000, bins: 2, inRange: true, feesInside: true, feeTier: null }); expect(p.notes).toHaveLength(1);
    expect((await read('base', state({ refuses: true }), { proposed: [mine] }))('Metric').positions[0].notes.join()).toContain('can refuse');
  });
  it('is switched off: its service gets no wallet address, and the page does not claim to have checked it', async () => {
    expect(askMetric).toBe(false); const asked: string[] = [], real = globalThis.fetch; globalThis.fetch = (async (url: unknown) => { asked.push(String(url)); throw new Error('offline'); }) as typeof fetch;
    try {
      const c = chain(state()), all = await readLiquidity(c.client, W, NOW, 'base', { catalog: async () => list('base'), past: c.past, prices: (async () => new Map()) as never });
      expect(all.length).toBeGreaterThan(0); expect(all.map(r => r.exchange)).not.toContain('metric'); expect(asked.filter(u => u.includes('metric'))).toEqual([]);
    } finally { globalThis.fetch = real; }
    for (const n of networkOrder) expect(unavailableLiquidity(n).map(r => r.exchange)).not.toContain('metric');
  });
  it('believes the network and not the service', async () => {
    expect((await read('base', state({ shares: 0n }), { proposed: [mine] }))('Metric')).toMatchObject({ status: 'ok', positions: [] });
    expect((await read('base', state({ fake: true }), { proposed: [mine] }))('Metric')).toMatchObject({ status: 'error', positions: [], message: expect.stringContaining('unknown') });
  });
  it('says so when the service does not answer or answers nonsense', async () => {
    const row = { poolAddress: POOL, provider: W, salt: '5', bins: [{ binIdx: 0 }, { binIdx: -1 }, { binIdx: 0 }] }, get = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await proposedPositions('base', W, get([row, { ...row, bins: [] }]))).toEqual([mine]);
    for (const bad of [{ provider: at(1) }, { poolAddress: 'x' }, { salt: '-1' }, { salt: String(1n << 80n) }, { bins: [{ binIdx: 1.5 }] }]) await expect(proposedPositions('base', W, get([{ ...row, ...bad }]))).rejects.toThrow('Unexpected answer');
    await expect(proposedPositions('base', W, get({}))).rejects.toThrow(); await expect(proposedPositions('base', W, get([], 500))).rejects.toThrow('HTTP 500');
    const { problems } = await readMetric({} as ChainClient, W, NOW, 'base', async () => { throw new Error('down'); }); expect(problems.get('Metric')).toContain('unknown'); expect((await readMetric({} as ChainClient, W, NOW, 'polygon', async () => { throw new Error('never asked'); })).problems.size).toBe(0);
  });
});

describe('Balancer', () => {
  const pool = at(51), key = `${pool}${'0'.repeat(21)}123` as Hex, bal = '0xba100000625a3754423978a60c9317c58a424e3d';
  const share = (extra: Partial<CatalogShare>): CatalogShare => ({ exchange: 'balancer', name: 'Balancer v2', kind: 'balancer', pool, coins: [A, B], ...extra });
  /** `minted`: the pool also lists its own LP token, most of which nobody owns. */
  const state = (supply: 'actual' | 'virtual' | 'total'): State => (t, data) => {
    const asks = (s: string) => data.startsWith(id(s));
    if (t === poolContract('balancer', 'v2', 'vault', 'ethereum')) return asks('getPoolTokens(bytes32)') ? encodeAbiParameters([{ type: 'address[]' }, { type: 'uint256[]' }, { type: 'uint256' }], [[A, pool, B], [20_000n * E18, big, 30_000n * E18], 1n]) : null;
    if (t === poolContract('balancer', 'v3', 'vault', 'ethereum')) return asks('getPoolTokenInfo(address)') ? encodeAbiParameters([{ type: 'address[]' }, { type: 'tuple[]', components: [{ type: 'uint8' }, { type: 'address' }, { type: 'bool' }] }, { type: 'uint256[]' }, { type: 'uint256[]' }], [[A, B], [[0, zeroAddress, false], [0, zeroAddress, false]], [20_000n * E18, 30_000n * E18], [1n, 1n]]) : null;
    if (t === pool) return asks('balanceOf(address)') ? word(100n * E18) : asks('getActualSupply()') ? supply === 'actual' ? word(1000n * E18) : null : asks('getVirtualSupply()') ? supply === 'virtual' ? word(1000n * E18) : null : asks('totalSupply()') ? word(supply === 'total' ? 1000n * E18 : big) : null;
    if (t === GAUGE) return asks('balanceOf(address)') || asks('working_balances(address)') ? word(50n * E18) : asks('claimable_tokens(address)') ? word(3n * E18) : null;
    if (t === bal) return asks('symbol()') ? text('BAL') : asks('decimals()') ? word(18) : null;
    return null;
  };
  it('divides by the LP tokens that somebody owns, and says to take the coins out', async () => {
    for (const supply of ['actual', 'virtual', 'total'] as const) {
      const r = (await read('ethereum', state(supply), { shares: [share({ id: key })] }))('Balancer v2'), [p] = r.positions; expect(r.status).toBe('ok');
      expect(p.tokens.map(t => t.balance)).toEqual([2_000, 3_000]); expect(p).toMatchObject({ netValueUsd: 5_000, closing: true, url: 'https://legacy.balancer.fi/' }); expect(p.notes.join()).toContain('Take the coins out');
    }
    const [v3] = (await read('ethereum', state('total'), { shares: [share({ name: 'Balancer v3' })] }))('Balancer v3').positions; expect(v3.tokens.map(t => t.balance)).toEqual([2_000, 3_000]);
  });
  it('counts what is in the gauge, with the BAL that still waits', async () => {
    const r = (await read('ethereum', state('actual'), { shares: [share({ id: key, stakes: [['balancer-gauge', GAUGE]] })], prices: { [A]: 1, [B]: 1, [bal]: 0.5 } }))('Balancer v2'), staked = r.positions.find(p => p.stakedIn)!;
    expect(r.positions).toHaveLength(2); expect(staked).toMatchObject({ stakedIn: 'the Balancer gauge', rewards: [{ symbol: 'BAL', amount: 3, valueUsd: 1.5 }] }); expect(staked.netValueUsd).toBeCloseTo(2_501.5);
  });
  it('accepts only a whole pool id in the list', () => {
    expect(() => list('ethereum', [share({ id: '0x12' })])).toThrow('Invalid pool catalog'); expect(() => list('ethereum', [share({ id: key })])).not.toThrow();
    const known = parsePoolCatalog(published).networks.ethereum!.shares.filter(s => s.exchange === 'balancer'); expect(known.length).toBeGreaterThan(0); for (const s of known) expect(s.id === undefined).toBe(s.name === 'Balancer v3');
  });
});

describe('the pairs of a Uniswap v2 factory', () => {
  const row = (i: number) => [i, 1, 2, i * 10, i * 20].map(v => word(v).slice(2)).join('');
  /** A node that has gas for `most` pairs in one request. */
  const node = (most: number, asked: number[] = []) => ({ call: async ({ data }: { data: Hex }) => { const [, from, to] = data.slice(2).match(/.{64}/g)!.map(w => Number(BigInt(`0x${w}`))); asked.push(to - from); if (to - from > most) throw new Error('out of gas'); return { data: `0x${Array.from({ length: to - from }, (_, i) => row(from + i)).join('')}` as Hex }; } }) as unknown as ChainClient;
  it('come in order, whatever a free node allows in one request', async () => {
    for (const most of [500, 130]) { const pairs = await listPairs(node(most), at(9), 1_203, NOW); expect(pairs).toHaveLength(1_203); expect(pairs[1_202]).toEqual({ pool: at(1_202), coins: [at(1), at(2)], reserves: [12_020n, 24_040n] }); expect(new Set(pairs.map(p => p.pool)).size).toBe(1_203); }
  });
  it('are never cut short in silence', async () => {
    await expect(listPairs(node(10), at(9), 600, NOW)).rejects.toThrow('out of gas'); await expect(listPairs({ call: async () => ({ data: '0x' }) } as unknown as ChainClient, at(9), 3, NOW)).rejects.toThrow('did not list its pairs');
  });
});
