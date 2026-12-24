import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeFunctionResult, parseAbi, toFunctionSelector, zeroAddress, type Address, type Hex } from 'viem';
import { hookClassOf } from '../src/pools';
import { sqrtRatioAtTick } from '../server/uniswap/math';
import { createPast } from '../server/liquidity/past';
import { infinityHookRights, infinityPoolId, nftPlaces, readNfts } from '../server/liquidity/nft';
import { readLiquidity } from '../server/liquidity/reader';
import type { PoolCatalog } from '../server/liquidity/catalog';
import type { ChainClient } from '../server/rpc';
const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, W = at(0xaaaa), NOW = 10_000_000n, Q128 = 1n << 128n, E18 = 10n ** 18n;
const word = (...values: (bigint | number)[]) => `0x${values.map(v => BigInt.asUintN(256, BigInt(v)).toString(16).padStart(64, '0')).join('')}` as Hex, id = (signature: string) => toFunctionSelector(`function ${signature}`), text = (s: string) => encodeAbiParameters([{ type: 'string' }], [s]), num = (data: Hex, i: number) => BigInt(`0x${data.slice(10 + i * 64, 74 + i * 64)}`);
const [POSITIONS, FACTORY, FARM, INFINITY, MANAGER] = [1, 2, 3, 4, 5].map(n => at(0xf0 + n)), [POOL, SMALL, LM, A, B, CAKE] = [21, 22, 23, 31, 32, 33].map(at), HOOK = at(0x7777);
const place = { key: 'pancakeswap:v3', exchange: 'pancakeswap', name: 'PancakeSwap v3', form: 'v3' as const, manager: POSITIONS, factory: FACTORY, farm: FARM }, infinite = { key: 'pancakeswap:infinity', exchange: 'pancakeswap', name: 'PancakeSwap Infinity', form: 'infinity' as const, manager: INFINITY, poolManager: MANAGER };
const key = (hooks: Address, parameters = 0n) => ({ currency0: zeroAddress as Address, currency1: B, hooks, poolManager: MANAGER, fee: 500, parameters: word(parameters) });
const LIQUIDITY = 10n ** 22n, big = 10n ** 26n;
interface World { counts?: Partial<Record<string, bigint | null>>; hookRefuses?: boolean; poolBalance?: bigint; indexed?: bigint[] }
/** One position in the wallet (7), one in the farm (8), one in a pool of 2 coins (9), and an Infinity position (5). All between ticks -1000 and 1000, at price 1. */
function chain(w: World = {}) {
  const state = (t: string, data: Hex, block: bigint): Hex | null => {
    const call = data.slice(0, 10), old = block < NOW, asks = (s: string) => call === id(s);
    if (t === FARM || t === POSITIONS || t === INFINITY) {
      if (asks('balanceOf(address)')) { const n = w.counts && t in w.counts ? w.counts[t]! : t === POSITIONS ? 2n : t === FARM ? 1n : 0n; return n === null ? null : word(n); }
      if (asks('tokenOfOwnerByIndex(address,uint256)')) return word(t === FARM ? 8n : num(data, 1) ? 9n : 7n);
      if (asks('ownerOf(uint256)')) return word(BigInt(num(data, 0) === 5n ? W : at(1)));
      if (asks('userPositionInfos(uint256)')) return word(LIQUIDITY, 2n * LIQUIDITY, 0, 0, 0, 0, BigInt(W), 0, 0);
      if (asks('pendingCake(uint256)')) return word(4n * E18);
      if (asks('CAKE()')) return word(BigInt(CAKE));
      if (asks('positions(uint256)')) return t === INFINITY ? encodeAbiParameters([{ type: 'tuple', components: [{ type: 'address', name: 'currency0' }, { type: 'address', name: 'currency1' }, { type: 'address', name: 'hooks' }, { type: 'address', name: 'poolManager' }, { type: 'uint24', name: 'fee' }, { type: 'bytes32', name: 'parameters' }] }, { type: 'int24' }, { type: 'int24' }, { type: 'uint128' }, { type: 'uint256' }, { type: 'uint256' }, { type: 'address' }], [key(HOOK, 1n << 4n), -1000, 1000, LIQUIDITY, 0n, 0n, zeroAddress])
        : word(0, 0, BigInt(A), BigInt(B), num(data, 0) === 9n ? 100 : 500, -1000, 1000, LIQUIDITY, 0, 0, E18, 0);
    }
    if (t === FACTORY) return word(BigInt(num(data, 2) === 100n ? SMALL : POOL));
    if (t === LM) return asks('getRewardGrowthInside(int24,int24)') ? word(old ? 0n : Q128 / 1000n) : null;
    if (t === POOL || t === SMALL || t === MANAGER) {
      const growth = old ? 0n : Q128 / 1000n;
      if (asks('lmPool()')) return word(BigInt(LM));
      if (asks('slot0()') || asks('getSlot0(bytes32)')) return word(sqrtRatioAtTick(0), 0, 0, 0);
      if (asks('feeGrowthGlobal0X128()') || asks('feeGrowthGlobal1X128()')) return word(growth);
      if (asks('getFeeGrowthGlobals(bytes32)')) return word(growth, growth);
      if (asks('ticks(int24)') || asks('getPoolTickInfo(bytes32,int24)')) return word(1, 1, 0, 0, 0, 0, 0, 1);
    }
    if ([A, B, CAKE].includes(t as Address)) return asks('symbol()') ? text(t === A ? 'AAA' : t === B ? 'BBB' : 'CAKE') : asks('decimals()') ? word(18) : asks('balanceOf(address)') ? word(num(data, 0) === BigInt(SMALL) ? E18 : w.poolBalance ?? big) : null;
    return null;
  };
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber }),
    request: async () => ({ transfers: (w.indexed ?? [5n]).map(n => ({ category: 'erc721', to: W, rawContract: { address: INFINITY }, blockNum: '0x1', erc721TokenId: `0x${n.toString(16)}` })) }),
    call: async ({ data, blockNumber, stateOverride }: { data: Hex; blockNumber: bigint; stateOverride?: unknown }) => {
      const { args } = decodeFunctionData({ abi: mc, data });
      return { data: encodeFunctionResult({ abi: mc, functionName: 'aggregate3', result: args![0].map(c => {
        if (stateOverride && c.callData.startsWith(id('modifyLiquidities(bytes,uint256)'))) return { success: !w.hookRefuses, returnData: w.hookRefuses ? refusal : '0x' };
        if (stateOverride) return { success: true, returnData: word(0) };
        const r = state(c.target.toLowerCase(), c.callData, blockNumber); return { success: r !== null, returnData: r ?? '0x' };
      }) }) };
    },
  } as unknown as ChainClient;
  return { client, past: createPast({ clientFor: (_n, fallback) => fallback ? null : client }) };
}
const mc = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[])']);
const refusal = encodeErrorResult({ abi: parseAbi(['error WrappedError(address target, bytes4 selector, bytes reason, bytes details)']), args: [HOOK, '0x21d0ee70', '0x', '0x'] });
const list = (ranges: string[] = []): PoolCatalog => ({ version: 1, updatedAt: '2026-12-24T00:00:00Z', minimumPoolUsd: 10_000, networks: { bsc: { coins: {}, shares: [], ranges: { pancakeswap: ranges } } } });
const read = async (w: World = {}, options: { ranges?: string[]; prices?: Record<string, number>; places?: Parameters<typeof readNfts>[5] } = {}) => {
  const c = chain(w), all = await readLiquidity(c.client, W, NOW, 'bsc', { catalog: async () => list(options.ranges), past: c.past, prices: (async () => new Map(Object.entries(options.prices ?? { [A]: 1, [B]: 1, [CAKE]: 2, '0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c': 1 }))) as never, nfts: (a, b, n, net, cat) => readNfts(a, b, n, net, cat, options.places ?? [place]) });
  return (name: string) => all.find(r => r.name === name)!;
};

describe('position NFTs', () => {
  it('takes the contracts of every exchange from its description', () => {
    expect(nftPlaces('bsc').map(p => p.name).sort()).toEqual(['Lista v3', 'PancakeSwap Infinity', 'PancakeSwap v3', 'SushiSwap v3']);
    expect(nftPlaces('monad')).toMatchObject([{ name: 'PancakeSwap v3', farm: undefined }]); expect(nftPlaces('polygon').some(p => p.exchange === 'pancakeswap')).toBe(false);
  });
  it('counts positions in the wallet and in the farm, with fees, CAKE and the last 30 days', async () => {
    const r = (await read())('PancakeSwap v3'); expect(r.status).toBe('ok'); expect(r.message).toContain('less than $10,000'); expect(r.positions.map(p => p.tokenId).sort()).toEqual(['7', '8']);
    const [farmed, held] = ['8', '7'].map(n => r.positions.find(p => p.tokenId === n)!);
    // Liquidity of 10,000 coins between ticks -1000 and 1000 at price 1 is 10,000 × (1 - 1.0001^-500) of each coin.
    const each = 10_000 * (1 - 1.0001 ** -500); for (const t of held.tokens) expect(t.balance).toBeCloseTo(each, 6);
    // 10 coins of each fee counter, and one coin written down before.
    expect(held.tokens.map(t => t.fees)).toEqual([expect.closeTo(11, 6), expect.closeTo(10, 6)]); expect(held.netValueUsd).toBeCloseTo(2 * each + 21); expect(held).toMatchObject({ inRange: true, feeTier: 500 }); expect(held.stakedIn).toBeUndefined();
    expect(held.profit).toMatchObject({ days: 30 }); expect(held.profit!.feesUsd).toBeCloseTo(20); expect(held.profit!.rewardsUsd).toBeUndefined();
    expect(farmed.stakedIn).toBe('the PancakeSwap v3 farm'); expect(farmed.rewards).toMatchObject([{ symbol: 'CAKE', amount: 4, valueUsd: 8 }]); expect(farmed.netValueUsd).toBeCloseTo(held.netValueUsd! + 8);
    // The farm counts twice the liquidity for this owner: 20 CAKE.
    expect(farmed.profit!.rewardsUsd).toBeCloseTo(40);
  });
  it('says when positions could not be counted, and never reports nothing instead', async () => {
    const r = (await read({ counts: { [POSITIONS]: null, [FARM]: 0n } }))('PancakeSwap v3'); expect(r).toMatchObject({ status: 'error', positions: [] }); expect(r.message).toContain('did not say how many');
    expect((await read({ counts: { [POSITIONS]: null } }))('PancakeSwap v3')).toMatchObject({ status: 'partial', positions: [{ tokenId: '8' }] });
  });
  it('needs half of the threshold in priced coins when the other coin has no price', async () => {
    const half = (await read({ poolBalance: 6_000n * E18 }, { prices: { [A]: 1, [CAKE]: 2 } }))('PancakeSwap v3'); expect(half.positions).toHaveLength(2); expect(half.positions[0].netValueUsd).toBeNull(); expect(half.status).toBe('partial');
    expect((await read({ poolBalance: 4_000n * E18 }, { prices: { [A]: 1 } }))('PancakeSwap v3').positions).toEqual([]);
    expect((await read({}, { prices: {} }))('PancakeSwap v3').positions).toEqual([]);
  });
});
describe('PancakeSwap Infinity', () => {
  const pool = infinityPoolId(key(HOOK, 1n << 4n)), only = { places: [infinite], ranges: [pool] }, one = { counts: { [INFINITY]: 1n } };
  it('reads a hook’s rights from the pool key', () => {
    expect(infinityHookRights('0x10')).toBe(0x200); expect(hookClassOf(infinityHookRights('0x10'))).toBe('exit'); expect(hookClassOf(infinityHookRights(word(1n << 13n)))).toBe('payout'); expect(hookClassOf(infinityHookRights(word(1n << 10n)))).toBe('own-price'); expect(infinityHookRights(word(0xffff0000n))).toBe(0);
  });
  it('locks a position whose hook refuses the way out, and keeps its value', async () => {
    const r = (await read({ ...one, hookRefuses: true }, only))('PancakeSwap Infinity'); expect(r.positions).toMatchObject([{ tokenId: '5', locked: true, hookClass: 'exit', exit: { outcome: 'refused', by: 'hook' } }]); expect(r.positions[0].netValueUsd).toBeGreaterThan(900); expect(r.positions[0].tokens[0].symbol).toBe('BNB');
  });
  it('leaves out pools that are not in the daily list, and says when an NFT is missing', async () => {
    const small = (await read(one, { places: [infinite] }))('PancakeSwap Infinity'); expect(small).toMatchObject({ status: 'ok', positions: [] }); expect(small.message).toContain('$10,000');
    expect((await read({ counts: { [INFINITY]: 2n } }, only))('PancakeSwap Infinity')).toMatchObject({ status: 'partial', positions: [{ tokenId: '5' }] });
    expect((await read({ counts: { [INFINITY]: 1n }, indexed: [6n] }, only))('PancakeSwap Infinity')).toMatchObject({ status: 'error', positions: [] });
  });
});
