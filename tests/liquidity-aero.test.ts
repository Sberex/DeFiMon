import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi, toFunctionSelector, type Address, type Hex } from 'viem';
import type { PoolPosition } from '../src/pools';
import { sqrtRatioAtTick } from '../server/uniswap/math';
import { encodeScan } from '../server/liquidity/balance-scan';
import { parsePoolCatalog, type PoolCatalog } from '../server/liquidity/catalog';
import { nftPlaces, readNfts } from '../server/liquidity/nft';
import { createPast } from '../server/liquidity/past';
import { profitBetween, type PoolModel } from '../server/liquidity/profit';
import { gaugeReads } from '../server/liquidity/range';
import { readLiquidity } from '../server/liquidity/reader';
import { solidlyFees, solidlyModel } from '../server/liquidity/share';
import type { ChainClient } from '../server/rpc';
const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, W = at(0xaaaa), NOW = 10_000_000n, Q128 = 1n << 128n, E18 = 10n ** 18n, HUGE = 1n << 256n;
const word = (...values: (bigint | number)[]) => `0x${values.map(v => BigInt.asUintN(256, BigInt(v)).toString(16).padStart(64, '0')).join('')}` as Hex, id = (signature: string) => toFunctionSelector(`function ${signature}`), text = (s: string) => encodeAbiParameters([{ type: 'string' }], [s]), num = (data: Hex, i: number) => BigInt(`0x${data.slice(10 + i * 64, 74 + i * 64)}`);
const [POSITIONS, OLD_POSITIONS, FACTORY, VOTER] = [1, 2, 3, 4].map(n => at(0xf0 + n)), [POOL, GAUGE, OLD_GAUGE, LATER_GAUGE, BASIC, BASIC_GAUGE] = [21, 22, 23, 24, 25, 26].map(at), [A, B, AERO] = [31, 32, 33].map(at), LIQUIDITY = 10n ** 22n;
const slip = { exchange: 'aero', name: 'Aero Slipstream', form: 'slipstream' as const, factory: FACTORY }, places = [{ ...slip, key: 'aero:slipstream', manager: POSITIONS, voter: VOTER, reward: AERO }, { ...slip, key: 'aerodrome:slipstream', exchange: 'aerodrome', name: 'Aerodrome Slipstream', manager: OLD_POSITIONS }];
const mc = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[])']);
/** Two staked positions (1 and 2) and one in the wallet (3) at Aero, one in an old gauge (4) and one in a later gauge with a penalty (5). Price 1, range from -1000 to 1000. */
function chain() {
  const state = (t: string, data: Hex, block: bigint): Hex | null => {
    const call = data.slice(0, 10), old = block < NOW, asks = (s: string) => call === id(s), growth = old ? 0n : Q128 / 1000n;
    if (t === POSITIONS || t === OLD_POSITIONS) return asks('balanceOf(address)') ? word(t === POSITIONS ? 1 : 0) : asks('tokenOfOwnerByIndex(address,uint256)') ? word(3) : asks('positions(uint256)') ? word(0, 0, BigInt(A), BigInt(B), 100, -1000, 1000, LIQUIDITY, 5, 0, E18, 0) : null;
    if (t === FACTORY) return asks('getPool(address,address,int24)') ? word(BigInt(POOL)) : null;
    if (t === VOTER) return asks('projectedCumulativeRewardShare(address)') ? word(5n * E18) : null;
    if ([GAUGE, OLD_GAUGE, LATER_GAUGE].includes(t as Address)) {
      if (asks('stakedLength(address)')) return word(t === GAUGE ? 2 : 1);
      if (asks('stakedValues(address)')) return t === GAUGE ? word(32, 2, 1, 2) : word(32, 1, t === OLD_GAUGE ? 4 : 5);
      // Aero's gauge adds 7 AERO from earlier to every answer.
      if (asks('earned(address,uint256[])')) return t === GAUGE ? word(num(data, 2) ? 10n * E18 : 7n * E18) : null;
      if (asks('earned(address,uint256)')) return t === GAUGE ? null : word(2n * E18);
      if (asks('rewards(uint256)')) return word(E18);
      if (asks('depositTimestamp(uint256)')) return t === LATER_GAUGE ? word(1) : null;
      if (asks('rewardToken()')) return t === GAUGE ? null : word(BigInt(AERO));
      if (asks('lastCumulativeRewardShare()')) return word(5n * E18);
    }
    if (t === POOL) {
      if (asks('slot0()')) return word(sqrtRatioAtTick(0), 0, 0, 0);
      if (asks('feeGrowthGlobal0X128()') || asks('feeGrowthGlobal1X128()')) return word(growth);
      if (asks('ticks(int24)')) return word(1, 1, 1, 0, 0, 0, 0, 1);
      if (asks('fee()')) return word(400);
      if (asks('stakedLiquidity()')) return word(LIQUIDITY);
      // The counter inside a range runs through zero.
      if (asks('getRewardGrowthInside(int24,int24,uint256)')) return word(old ? HUGE - Q128 / 1000n : Q128 / 1000n);
      if (asks('rewardRate()') || asks('rewardReserve()') || asks('lastUpdated()')) return word(0);
    }
    if (t === '0xca11bde05977b3631167028862be2a173976ca11') return word(block);
    if (t === BASIC) {
      if (asks('getReserves()')) return word(100_000n * E18, 100_000n * E18, 0);
      if (asks('totalSupply()')) return word(1_000n * E18); if (asks('index0()') || asks('index1()')) return word(old ? E18 : 2n * E18);
      if (asks('balanceOf(address)')) return word(10n * E18); if (asks('claimable0(address)')) return word(3n * E18); if (asks('claimable1(address)')) return word(0); if (asks('supplyIndex0(address)') || asks('supplyIndex1(address)')) return word(E18);
    }
    if (t === BASIC_GAUGE) return asks('balanceOf(address)') ? word(20n * E18) : asks('earned(address)') ? word(4n * E18) : asks('projectedRewardPerToken()') ? word(old ? E18 : 3n * E18) : null;
    if ([A, B, AERO, '0x3f5bf3edac59d650d8fdf9657a71f2f904a3a4ee'].includes(t)) return asks('symbol()') ? text(t === A ? 'AAA' : t === B ? 'BBB' : 'AERO') : asks('decimals()') ? word(18) : asks('balanceOf(address)') ? word(10n ** 26n) : null;
    return null;
  };
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber }),
    call: async ({ to, data, blockNumber }: { to?: string; data: Hex; blockNumber: bigint }) => {
      if (!to) { const question = data.slice(4, 12), targets = data.slice(encodeScan(W, []).length).match(/.{40}/g) ?? []; return { data: `0x${targets.map(t => (state(`0x${t}`, `0x${question}${W.slice(2).padStart(64, '0')}`, blockNumber) ?? `0x${'f'.repeat(64)}`).slice(2)).join('')}` as Hex }; }
      const { args } = decodeFunctionData({ abi: mc, data });
      return { data: encodeFunctionResult({ abi: mc, functionName: 'aggregate3', result: args![0].map(c => { const r = state(c.target.toLowerCase(), c.callData, blockNumber); return { success: r !== null, returnData: r ?? '0x' }; }) }) };
    },
  } as unknown as ChainClient;
  return { client, past: createPast({ clientFor: (_n, fallback) => fallback ? null : client }) };
}
const catalog = (): PoolCatalog => parsePoolCatalog({ version: 1, updatedAt: '2026-12-24T00:00:00Z', minimumPoolUsd: 10_000, networks: { base: { coins: { [A]: ['AAA', 18], [B]: ['BBB', 18] }, shares: [{ exchange: 'aero', name: 'Aero Basic', kind: 'solidly', pool: BASIC, coins: [A, B], stakes: [['aero-gauge', BASIC_GAUGE]] }], gauges: { 'aero:slipstream': [GAUGE], 'aerodrome:slipstream': [OLD_GAUGE, LATER_GAUGE] } } } });
const read = async () => { const c = chain(), all = await readLiquidity(c.client, W, NOW, 'base', { catalog: async () => catalog(), past: c.past, prices: (async () => new Map(Object.entries({ [A]: 1, [B]: 1, [AERO]: 0.5, '0x3f5bf3edac59d650d8fdf9657a71f2f904a3a4ee': 0.5 }))) as never, nfts: (a, b, n, net, cat) => readNfts(a, b, n, net, cat, places) }); return (name: string) => all.find(r => r.name === name)!; };

describe('Aero, Aerodrome and Velodrome', () => {
  it('takes every version of the position contract from the descriptions', () => {
    const base = nftPlaces('base').filter(p => p.form === 'slipstream'); expect(base.map(p => p.key).sort()).toEqual(['aero:slipstream', 'aerodrome:slipstream', 'aerodrome:slipstream-2', 'aerodrome:slipstream-3']); expect(new Set(base.map(p => p.manager)).size).toBe(4);
    expect(base.filter(p => p.voter && p.reward).map(p => p.key)).toEqual(['aero:slipstream']); expect(nftPlaces('arc').some(p => p.key === 'aero:slipstream')).toBe(true);
  });
  it('reads staked positions from the gauges, with AERO and without trading fees', async () => {
    const r = (await read())('Aero Slipstream'); expect(r.status).toBe('ok'); const [one, two, held] = ['1', '2', '3'].map(n => r.positions.find(p => p.tokenId === n)!);
    expect(one).toMatchObject({ stakedIn: 'the Aero Slipstream gauge', feeTier: 400, inRange: true }); expect(held.stakedIn).toBeUndefined();
    // Fees written down before are still paid out; the counter goes on for the voters.
    expect(one.tokens.map(t => t.fees)).toEqual([1, 0]); expect(held.tokens.map(t => t.fees)).toEqual([expect.closeTo(11), expect.closeTo(10)]);
    // 7 AERO from earlier come with every answer and count once: 10 and 3.
    expect([one, two].map(p => p.rewards![0].amount).sort()).toEqual([10, 3]); expect(one.rewards![0]).toMatchObject({ symbol: 'AERO', priceUsd: 0.5 });
    expect(one.profit).toMatchObject({ days: 30, feesUsd: 0 }); expect(one.profit!.rewardsUsd).toBeCloseTo(10); expect(held.profit!.feesUsd).toBeCloseTo(20); expect(held.profit!.rewardsUsd).toBeUndefined();
  });
  it('adds what an old gauge keeps beside its answer, and not where the answer has it', async () => {
    const r = (await read())('Aerodrome Slipstream'), amount = (n: string) => r.positions.find(p => p.tokenId === n)!.rewards![0].amount;
    expect(amount('4')).toBe(3); expect(amount('5')).toBe(2); expect(r.positions[0].notes.join(' ')).toContain('stopped paying'); expect(r.positions[0].url).toBe('https://aerodrome.finance/dash');
  });
  it('shows the fees of a pool share in the wallet beside it, and none for a staked one', async () => {
    const r = (await read())('Aero Basic'), held = r.positions.find(p => !p.stakedIn)!, staked = r.positions.find(p => p.stakedIn)!; expect(r.receiptTokens).toEqual([BASIC]);
    // 10 of 1,000 LP tokens; one step of the counter for each, and 3 coins written down before.
    expect(held.tokens.map(t => [t.balance, t.fees])).toEqual([[1000, 13], [1000, 10]]); expect(held.feesInside).toBeUndefined(); expect(held.netValueUsd).toBe(2023); expect(held.profit).toMatchObject({ feesUsd: 20, impermanentLossUsd: 0 });
    expect(staked).toMatchObject({ stakedIn: 'the Aero Basic gauge', feesUsd: 0, rewards: [{ symbol: 'AERO', amount: 4 }], profit: { feesUsd: 0, rewardsUsd: 20 } }); expect(staked.netValueUsd).toBe(4002);
  });
  it('keeps gauges apart by exchange and refuses a list with a wrong or repeated one', () => {
    expect(catalog().networks.base!.gauges).toEqual({ 'aero:slipstream': [GAUGE], 'aerodrome:slipstream': [OLD_GAUGE, LATER_GAUGE] });
    for (const list of [[GAUGE, GAUGE], ['0x12']]) expect(() => parsePoolCatalog({ ...catalog(), networks: { base: { coins: {}, shares: [], gauges: { 'aero:slipstream': list } } } })).toThrow();
  });
});
describe('the reward counter of a gauge', () => {
  const inside = 3n * Q128, staked = 4n * E18;
  it('adds what ran up since the pool was last used, only inside the range', () => {
    const fresh = gaugeReads(POOL, GAUGE, -10, 10, VOTER); expect(fresh.reads).toHaveLength(4);
    expect(fresh.earned([inside, staked, 9n * E18, E18], 0)).toEqual([5n * Q128]); expect(fresh.earned([inside, staked, 9n * E18, E18], 10)).toEqual([inside]); expect(fresh.earned([inside, 0n, 9n * E18, E18], 0)).toEqual([inside]);
  });
  it('never pays more from an old pool than its reserve', () => {
    const old = gaugeReads(POOL, OLD_GAUGE, -10, 10), row = (reserve: bigint) => [inside, staked, E18, reserve, 100n, 108n];
    expect(old.earned(row(100n * E18), 0)).toEqual([5n * Q128]); expect(old.earned(row(4n * E18), 0)).toEqual([4n * Q128]); expect(old.earned(row(0n), 0)).toEqual([inside]);
  });
  it('is unknown when a part did not answer, and never zero', () => { expect(gaugeReads(POOL, GAUGE, -10, 10, VOTER).earned([inside, staked, null, E18], 0)).toEqual([null]); expect(gaugeReads(POOL, OLD_GAUGE, -10, 10).earned([inside, staked, E18, E18, null, 5n], 0)).toEqual([null]); });
  it('can run through zero, but not backwards', () => {
    const position = { tokens: [{ priceUsd: 1, decimals: 18 }] } as PoolPosition, model: PoolModel = { position, reads: [], parse: () => null, rewards: [{ units: E18, scale: 1n, decimals: 18, priceUsd: 2 }] }, paid = (a: bigint, b: bigint) => profitBetween(model, { amounts: [1], earned: [a] }, { amounts: [1], earned: [b] }, 30)!.rewardsUsd;
    expect(paid(HUGE - 2n, 3n)).toBe(10); expect(paid(3n, 1n)).toBeNull();
  });
});
describe('fees beside a pool', () => {
  it('are unknown when the pool did not say them', () => { expect(solidlyFees([1n, null, 0n, 0n], E18, [E18, E18], [18, 18])).toBeNull(); expect(solidlyFees([E18, 0n, 0n, 0n], 2n * E18, [E18, E18], [18, 18])).toEqual([3, 2]); });
  it('need every answer of the pool', () => { const m = solidlyModel({ tokens: [{ decimals: 18 }, { decimals: 6 }] } as PoolPosition, BASIC, E18, false); expect(m.parse([[E18, 10n ** 6n, 0n], 2n * E18, 1n, 2n])).toEqual({ amounts: [0.5, 0.5], counters: [1n, 2n] }); expect(m.parse([[E18, E18, 0n], 0n, 1n, 2n])).toBeNull(); expect(m.parse([null, E18, 1n, 2n])).toBeNull(); });
});
