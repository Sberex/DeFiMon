import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, keccak256, parseAbi, toFunctionSelector, type Address, type Hex } from 'viem';
import type { PoolPosition } from '../src/pools';
import { dexResolverAbi } from '../server/abis/fluid';
import { binsEarned, binsModel, encodeWalk, walkBins } from '../server/liquidity/bins';
import { parsePoolCatalog, type PoolCatalog } from '../server/liquidity/catalog';
import { createPast } from '../server/liquidity/past';
import { readAll, storage } from '../server/liquidity/reads';
import { readLiquidity } from '../server/liquidity/reader';
import { fluidModel } from '../server/liquidity/share';
import type { ChainClient } from '../server/rpc';
const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, W = at(0xaaaa), NOW = 10_000_000n, Q128 = 1n << 128n, E18 = 10n ** 18n, ZERO = 2 ** 23;
const hex = (v: bigint | number) => BigInt(v).toString(16).padStart(64, '0'), word = (...values: (bigint | number)[]) => `0x${values.map(hex).join('')}` as Hex, id = (signature: string) => toFunctionSelector(`function ${signature}`), text = (s: string) => encodeAbiParameters([{ type: 'string' }], [s]), num = (data: Hex, i: number) => Number(BigInt(`0x${data.slice(10 + i * 64, 74 + i * 64)}`));
const [LFJ, PHARAOH, EMPTY, HOOK, LFJ_HOOK] = [1, 2, 3, 4, 5].map(n => at(0xb0 + n)), [X, Y, PHAR] = [31, 32, 33].map(at);
const mc = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[])']), slot = (bin: number) => BigInt(keccak256(encodeAbiParameters([{ type: 'uint256' }, { type: 'uint256' }], [BigInt(bin), 6n])));
interface World { refuse?: string[]; storage?: boolean; layout?: Address; late?: boolean }
/** Two pools with a balance in the bins ZERO and ZERO - 1, 10% of each. 30 days ago the pool had 1% less in every bin. */
function chain(w: World = {}) {
  const walks: number[] = [], state = (t: string, data: Hex, block: bigint): Hex | null => {
    const asks = (s: string) => data.slice(0, 10) === id(s), old = block < NOW, grown = (v: bigint) => old ? v * 100n / 101n : v;
    if (t === LFJ || t === PHARAOH) {
      if (asks('getActiveId()')) return word(ZERO); if (asks('totalSupply(uint256)')) return word(w.late && old ? 0n : 1_000n * E18);
      if (asks('getBin(uint24)')) return num(data, 0) === ZERO ? word(grown(5_050n * E18), grown(5_050n * 10n ** 6n)) : word(0n, grown(1_010n * 10n ** 6n));
      if (asks('getLBHooksParameters()')) return word(BigInt(t === LFJ ? LFJ_HOOK : HOOK) + (0x151n << 160n));
    }
    if (t === HOOK || t === LFJ_HOOK) return asks('getRewardToken()') ? word(BigInt(PHAR)) : asks('getPendingRewards(address,uint256[])') ? word(3n * E18) : null;
    if (t === PHAR) return asks('symbol()') ? text('PHAR') : asks('decimals()') ? word(18) : null;
    return null;
  };
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber }),
    call: async ({ to, data, blockNumber, stateOverride }: { to?: string; data: Hex; blockNumber: bigint; stateOverride?: unknown[] }) => {
      if (!to) {
        const pools = data.slice(encodeWalk(W, []).length).match(/.{40}/g)!.map(p => `0x${p}`); walks.push(pools.length); if (pools.some(p => w.refuse?.includes(p))) throw new Error('execution reverted');
        const held = pools.flatMap((p, i) => p === EMPTY ? [] : [ZERO, ZERO - 1].map(bin => word((BigInt(394 + i * 20) << 32n) + BigInt(bin), 100n * E18).slice(2))); return { data: `0x${hex(4)}${held.join('')}` as Hex };
      }
      if (stateOverride) { if (w.storage === false) throw new Error('state override is not supported'); return { data: `0x${data.slice(2).match(/.{64}/g)!.map(k => { const s = BigInt(`0x${k}`); return hex(s === 0n ? BigInt(w.layout ?? PHARAOH) : s === 1n ? BigInt(PHAR) + (7n << 160n) : s === slot(ZERO) ? (blockNumber < NOW ? Q128 : 3n * Q128) / 100n : 0n); }).join('')}` as Hex }; }
      const { args } = decodeFunctionData({ abi: mc, data });
      return { data: encodeFunctionResult({ abi: mc, functionName: 'aggregate3', result: args![0].map(c => { const r = state(c.target.toLowerCase(), c.callData, blockNumber); return { success: r !== null, returnData: r ?? '0x' }; }) }) };
    },
  } as unknown as ChainClient;
  return { client, walks, past: createPast({ clientFor: (_n, fallback) => fallback ? null : client }) };
}
const catalog = (): PoolCatalog => parsePoolCatalog({ version: 1, updatedAt: '2026-12-24T00:00:00Z', minimumPoolUsd: 10_000, networks: { avalanche: { coins: { [X]: ['XXX', 18], [Y]: ['USDC', 6] }, shares: [], bins: { 'lfj:bins-v2.2': [[EMPTY, X, Y, 10, 50], [LFJ, X, Y, 10, 100]], 'pharaoh:dlmm': [[PHARAOH, X, Y, 5, 100]] } } } });
const read = async (w: World = {}) => { const c = chain(w), all = await readLiquidity(c.client, W, NOW, 'avalanche', { catalog: async () => catalog(), past: c.past, prices: (async () => new Map(Object.entries({ [X]: 1, [Y]: 1, [PHAR]: 0.5 }))) as never }); return (name: string) => all.find(r => r.name === name)!; };

describe('pools of bins', () => {
  it('shows the coins of all bins together, with the fees that stayed in them', async () => {
    const r = (await read())('LFJ'), [p] = r.positions; expect(r).toMatchObject({ status: 'ok', exchange: 'lfj' }); expect(r.positions).toHaveLength(1);
    expect(p).toMatchObject({ pool: LFJ, bins: 2, tickLower: ZERO - 1, tickUpper: ZERO + 1, inRange: true, feesInside: true, feeTier: null }); expect(p.tokens.map(t => t.balance)).toEqual([505, 606]);
    // Everything in the bins grew by 1% at the same prices, so that is all fees.
    expect(p.profit).toMatchObject({ days: 30 }); expect(p.profit!.resultUsd).toBeCloseTo(11); expect(p.profit!.impermanentLossUsd).toBeCloseTo(0, 0);
  });
  it('counts rewards that wait, and says when those of the last days are not known', async () => {
    const all = await read(), lfj = all('LFJ').positions[0], pharaoh = all('Pharaoh DLMM').positions[0]; expect(lfj.rewards).toMatchObject([{ symbol: 'PHAR', amount: 3, valueUsd: 1.5 }]); expect(lfj.netValueUsd).toBeCloseTo(1112.5);
    expect(lfj.profit!.rewardsUsd).toBeNull(); expect(lfj.notes.join(' ')).toContain('no public record');
    // 100 shares × 2/100 of a PHAR each.
    expect(pharaoh.profit!.rewardsUsd).toBeCloseTo(1); expect(pharaoh.notes.join(' ')).not.toContain('no public record');
    expect((await read({ storage: false }))('Pharaoh DLMM').positions[0].profit!.rewardsUsd).toBeNull(); expect((await read({ layout: LFJ }))('Pharaoh DLMM').positions[0].profit!.rewardsUsd).toBeNull();
  });
  it('has no profit figure when a bin had no owner then', async () => { const p = (await read({ late: true }))('LFJ').positions[0]; expect(p.profit).toBeUndefined(); expect(p.profitNote).toContain('too new'); });
  it('names a pool that did not answer and still shows the others', async () => {
    const all = await read({ refuse: [LFJ] }); expect(all('LFJ')).toMatchObject({ status: 'error', positions: [] }); expect(all('LFJ').message).toContain('did not answer'); expect(all('Pharaoh DLMM').positions).toHaveLength(1);
  });
  it('plans its requests by the number of bins, and does not repeat them when the network is down', async () => {
    const c = chain(); await walkBins(c.client, W, [LFJ, PHARAOH, EMPTY].map(pool => ({ pool, bins: 2_500 })), NOW); expect(c.walks).toEqual([2, 1]);
    let asked = 0; const down = { call: async () => { asked++; throw new Error('503 Service Unavailable'); } } as unknown as ChainClient; expect(await walkBins(down, W, [LFJ, EMPTY].map(pool => ({ pool, bins: 10 })), NOW)).toEqual([null, null]); expect(asked).toBe(1);
  });
  it('values each bin at its own price for the counter', () => {
    const m = binsModel({ tokens: [{ decimals: 18 }, { decimals: 18 }] } as PoolPosition, LFJ, 100, [{ id: ZERO + 1, shares: 1n }]); expect(m.reads).toHaveLength(3);
    expect(m.parse([ZERO, [1000n, 500n], 1n])).toMatchObject({ index: 1000 * 1.01 + 500, tick: ZERO }); expect(m.parse([ZERO, [1000n, 500n], 0n])).toBeNull(); expect(m.parse([null, [1n, 1n], 1n])).toBeNull();
    expect(binsEarned(null, LFJ, PHAR, [])).toBeNull();
  });
  it('refuses a list with a repeated pool, an unknown coin or no step', () => {
    for (const list of [[[LFJ, X, Y, 10, 5], [LFJ, X, Y, 10, 5]], [[LFJ, X, PHAR, 10, 5]], [[LFJ, X, Y, 0, 5]], [[LFJ, X, Y, 10]]]) { const c = structuredClone(catalog()) as { networks: { avalanche: { bins: unknown } } }; c.networks.avalanche.bins = { 'lfj:bins-v2.2': list }; expect(() => parsePoolCatalog(c)).toThrow(); }
  });
});
describe('reads of storage', () => {
  it('go beside the ordinary ones and keep their place', async () => {
    const c = chain(), ask = { target: LFJ, data: id('getActiveId()'), decode: (d: Hex) => Number(BigInt(d)) }; expect(await readAll(c.client, [ask, storage(HOOK, [0n]), ask], NOW)).toEqual([ZERO, [BigInt(PHARAOH)], ZERO]);
    expect(await readAll(chain({ storage: false }).client, [storage(HOOK, [0n]), ask], NOW)).toEqual([null, ZERO]);
  });
});
describe('a Fluid pool share outside a vault', () => {
  const position = { tokens: [{ decimals: 6 }, { decimals: 18 }] } as PoolPosition, state = (per0: bigint, supply = 1_000n * E18) => ({ totalSupplyShares: supply, token0PerSupplyShare: per0, token1PerSupplyShare: per0 ? E18 : 0n });
  it('is worth its part of the pool, and grows with the exchange price', () => {
    const m = fluidModel(position, at(1), at(2), at(3), 10n * E18); expect(m.reads.map(r => r.target)).toEqual([at(1), at(3)]); expect(dexResolverAbi.some(f => f.name === 'getDexState')).toBe(true);
    expect(m.parse([state(10n ** 6n), [2n * E18, false]])).toEqual({ amounts: [20, 20], share: 0.02 });
  });
  it('is unknown when the resolver answers with zeros', () => { const m = fluidModel(position, at(1), at(2), at(3), E18); expect(m.parse([state(0n), [E18, false]])).toBeNull(); expect(m.parse([null, [E18, false]])).toBeNull(); expect(m.parse([state(1n), null])).toBeNull(); });
});
