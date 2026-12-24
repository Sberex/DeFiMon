import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeErrorResult, encodeFunctionResult, parseAbi, type Address, type Hex } from 'viem';
import { againstHolding, hookClass, poolProfit, yearlyRate, type PoolPosition, type PoolToken } from '../src/pools';
import { addProfits, profitBetween, type PoolModel } from '../server/liquidity/profit';
import { createPast } from '../server/liquidity/past';
import { applyExit, OWNER_CODE, refusedBy, rehearse } from '../server/liquidity/exit';
import { v2Model } from '../server/liquidity/share';
import { v3Model } from '../server/liquidity/range';
import { valuePosition } from '../server/liquidity/value';
import type { ChainClient } from '../server/rpc';
const address = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address;
const token = (n: number, balance: number, priceUsd: number | null, fees: number | null = 0): PoolToken => ({ address: address(n), symbol: `T${n}`, decimals: 6, balance, fees, priceUsd, valueUsd: null, feesUsd: null });
const position = (tokens: PoolToken[], extra: Partial<PoolPosition> = {}): PoolPosition => ({ id: '1', pool: address(9), liquidity: '1000', tokens, liquidityUsd: null, feesUsd: null, netValueUsd: null, feeTier: 3000, inRange: true, url: 'https://example.org', notes: [], ...extra });

describe('profit from two readings', () => {
  it('compares with holding at today’s prices and splits fees from impermanent loss', () => {
    // 100 A and 100 B went in; today the pool holds 80 A and 120 B for the owner and paid 1 A and 2 B beside it.
    const p = poolProfit({ then: { amounts: [100, 100] }, now: { amounts: [80, 120] }, paid: [1, 2], prices: [2, 1], days: 30 })!;
    expect(p).toMatchObject({ days: 30, averageUsd: 290, resultUsd: -16, feesUsd: 4, impermanentLossUsd: -20 });
    expect(p.coinYieldUsd).toBeUndefined();
    expect(yearlyRate(p.resultUsd, p)).toBeCloseTo(-16 / 290 * 365 / 30);
  });
  it('reads fees that stay in the pool from its counter, without what the coins earned by themselves', () => {
    // The counter grew 1%; half of the pool is a savings coin that grew 1.2% by itself, so 0.4% are fees.
    const p = poolProfit({ then: { amounts: [500, 500], index: 1, rates: [1, 1] }, now: { amounts: [502, 502], index: 1.01, rates: [1, 1.012] }, prices: [1, 1], days: 30 })!;
    expect(p.feesUsd).toBeCloseTo(1002 * 0.004); expect(p.coinYieldUsd).toBeCloseTo(1002 * 0.006); expect(p.resultUsd).toBeCloseTo(4);
    expect(p.impermanentLossUsd).toBeCloseTo(4 - 1002 * 0.004);
  });
  it('gives the holder of a growing balance the same growth', () => {
    const p = poolProfit({ then: { amounts: [100], index: 1, grows: [1] }, now: { amounts: [100.5], index: 1.005, grows: [1.004] }, prices: [1], days: 30 })!;
    expect(p.resultUsd).toBeCloseTo(0.1); expect(p.feesUsd).toBeCloseTo(100.25 * 0.001); expect(p.coinYieldUsd).toBeCloseTo(100.25 * 0.004);
  });
  it('never takes an unknown price for zero, but does not need the price of a coin that was never there', () => {
    expect(poolProfit({ then: { amounts: [1, 1] }, now: { amounts: [1, 1] }, prices: [1, null], days: 30 })).toBeNull();
    expect(poolProfit({ then: { amounts: [1, 0] }, now: { amounts: [1, 0] }, paid: [0, 1], prices: [1, null], days: 30 })).toBeNull();
    expect(poolProfit({ then: { amounts: [1, 0] }, now: { amounts: [1, 0] }, paid: [0.1, 0], prices: [1, null], days: 30 })).toMatchObject({ resultUsd: 0.1 });
    expect(poolProfit({ then: { amounts: [1] }, now: { amounts: [1] }, prices: [1], days: 0 })).toBeNull();
  });
  it('adds rewards to what the owner has more than a holder', () => {
    const p = { days: 30, startBlock: '1', endBlock: '2', averageUsd: 100, resultUsd: -1, feesUsd: 0, impermanentLossUsd: -1 };
    expect(againstHolding({ ...p, rewardsUsd: 3 })).toBe(2); expect(againstHolding({ ...p, rewardsUsd: null })).toBe(-1); expect(againstHolding(p)).toBe(-1);
  });
});

/** A network whose blocks take one second. `state(functionData, block)` answers a call, null refuses it. */
function chain(state: (target: string, data: Hex, block: bigint) => Hex | null, options: { oldest?: bigint } = {}) {
  const requests: bigint[] = [];
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => { if (blockNumber < (options.oldest ?? 0n)) throw new Error('missing trie node'); return { number: blockNumber, timestamp: blockNumber }; },
    call: async ({ data, blockNumber }: { data: Hex; blockNumber: bigint }) => {
      if (blockNumber < (options.oldest ?? 0n)) throw new Error('missing trie node');
      requests.push(blockNumber); return { data: answer(data, (t, d) => state(t, d, blockNumber)) };
    },
  } as unknown as ChainClient;
  return { client, requests, at: createPast({ clientFor: (_n, fallback) => fallback ? null : client }) };
}
const mc = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[])']);
function answer(data: Hex, one: (target: string, data: Hex) => Hex | null): Hex {
  const { args } = decodeFunctionData({ abi: mc, data });
  return encodeFunctionResult({ abi: mc, functionName: 'aggregate3', result: args![0].map(c => { const r = one(c.target, c.callData); return { success: r !== null && !r.startsWith('0x90bfb865'), returnData: r ?? '0x' }; }) });
}
const words = (...values: bigint[]) => encodeAbiParameters(values.map(() => ({ type: 'uint256' as const })), values);
const END = 10_000_000n, DAY = 86_400n;

describe('two readings of a pool', () => {
  const pair = (state: (block: bigint) => [bigint, bigint, bigint] | null) => (_t: string, data: Hex, block: bigint) => { const s = state(block); return !s ? null : data.startsWith('0x0902f1ac') ? words(s[0], s[1], 0n) : words(s[2]); };
  it('needs few requests for any number of positions and shares the old block', async () => {
    const { client, requests, at } = chain(pair(block => block === END ? [1_010_000n, 1_010_000n, 1_000_000n] : [1_000_000n, 1_000_000n, 1_000_000n]));
    const models = Array.from({ length: 40 }, () => v2Model(position([token(1, 0.5, 1), token(2, 0.5, 1)]), address(9), 500_000n));
    await addProfits(client, 'ethereum', END, models, at);
    expect(requests).toHaveLength(2);
    for (const m of models) { expect(m.position.profit).toMatchObject({ days: 30, startBlock: String(END - 30n * DAY), endBlock: String(END) }); expect(m.position.profit!.feesUsd).toBeCloseTo(0.01); expect(m.position.profit!.impermanentLossUsd).toBeCloseTo(0); }
  });
  it('uses 7 days, then 1 day, for a younger pool and says so when there is no reading at all', async () => {
    const born = (days: bigint) => pair(block => block < END - days * DAY - 100n ? null : [1_000_000n, 1_000_000n, 1_000_000n]);
    for (const [age, days] of [[8n, 7], [2n, 1]] as const) {
      const { client, at } = chain(born(age)), m = v2Model(position([token(1, 1, 1), token(2, 1, 1)]), address(9), 1_000_000n);
      await addProfits(client, 'ethereum', END, [m], at); expect(m.position.profit?.days).toBe(days);
    }
    const { client, at } = chain(born(0n)), m = v2Model(position([token(1, 1, 1), token(2, 1, 1)]), address(9), 1_000_000n);
    await addProfits(client, 'ethereum', END, [m], at); expect(m.position.profit).toBeUndefined(); expect(m.position.profitNote).toContain('too new');
  });
  it('says why there is no figure when old blocks are missing or a coin has no price', async () => {
    const { client, at } = chain(pair(() => [1n, 1n, 1n]), { oldest: END - 1n }), m = v2Model(position([token(1, 1, 1), token(2, 1, 1)]), address(9), 1n);
    await addProfits(client, 'monad', END, [m], at); expect(m.position.profitNote).toContain('no block from 30 days ago');
    const other = chain(pair(() => [1_000_000n, 1_000_000n, 1_000_000n])), n = v2Model(position([token(1, 1, 1), token(2, 1, null)]), address(9), 1_000_000n);
    await addProfits(other.client, 'monad', END, [n], other.at); expect(n.position.profitNote).toContain('no price');
  });
  it('refuses a price range that was closed and opened again between the readings', () => {
    const p = position([token(1, 1, 1), token(2, 1, 1)]), m = v3Model(p, address(9), 1_000_000n, -100, 100), Q96 = 1n << 96n, Q128 = 1n << 128n;
    const row = (g: bigint, outside: bigint, gross = 1n) => m.parse([[Q96, 0], g, g, [gross, 0n, outside, outside], [gross, 0n, 0n, 0n]]);
    expect(row(Q128, 0n, 0n)).toBeNull();
    const then = row(3n * Q128, 0n)!, good = row(4n * Q128, 0n)!, reset = row(4n * Q128, 4n * Q128)!;
    expect(good.counters![0] - then.counters![0]).toBe(Q128); expect(reset.counters![0]).toBe(0n);
    expect(profitBetween(m, then, good, 30)?.feesUsd).toBeCloseTo(2); expect(profitBetween(m, then, reset, 30)).toBeNull();
  });
  it('counts rewards beside the result and marks them unknown when a counter went back or has no price', () => {
    const base = v2Model(position([token(1, 1, 1)]), address(9), 1n), m: PoolModel = { ...base, rewards: [{ units: 10n, scale: 1n, decimals: 1, priceUsd: 2 }] }, at = (n: bigint | null) => ({ amounts: [100], earned: [n] });
    expect(profitBetween(m, at(1n), at(4n), 30)?.rewardsUsd).toBe(6);
    expect(profitBetween(m, at(4n), at(1n), 30)?.rewardsUsd).toBeNull(); expect(profitBetween(m, at(null), at(1n), 30)?.rewardsUsd).toBeNull();
    expect(profitBetween({ ...m, rewards: [{ ...m.rewards![0], priceUsd: null }] }, at(1n), at(4n), 30)?.rewardsUsd).toBeNull();
  });
});

it('finds the block of a day on a network that changed its speed, and keeps it', async () => {
  // Two seconds a block until block 5,000,000, then half a second.
  const time = (n: bigint) => n < 5_000_000n ? n * 2n : 10_000_000n + (n - 5_000_000n) / 2n; let reads = 0;
  const client = { getBlock: async ({ blockNumber }: { blockNumber: bigint }) => { reads++; return { number: blockNumber, timestamp: time(blockNumber) }; } } as unknown as ChainClient;
  const at = createPast({ clientFor: () => client }), found = (await at('monad', 6_000_000n, 30))!;
  expect(Math.abs(Number(time(6_000_000n)) - found.timestamp - 30 * 86_400)).toBeLessThan(30 * 864);
  const before = reads; await at('monad', 6_000_100n, 30); expect(reads).toBe(before);
  await expect(at('base', 200_000n, 30)).rejects.toThrow();
});

describe('hooks and the exit rehearsal', () => {
  it('reads what a hook may do from the last 14 bits of its address', () => {
    expect(hookClass(undefined)).toBe('none'); expect(hookClass(address(0))).toBe('none');
    for (const [bits, kind] of [[0x2000, 'watches'], [0x00c0, 'watches'], [0x0044, 'trade'], [0x0088, 'own-price'], [0x0200, 'exit'], [0x0100, 'exit'], [0x0101, 'payout']] as const) expect(hookClass(address(0x10000 + bits))).toBe(kind);
  });
  const wrapped = parseAbi(['error WrappedError(address target, bytes4 selector, bytes reason, bytes details)']);
  const refusal = (target: Address, selector: Hex) => encodeErrorResult({ abi: wrapped, args: [target, selector, '0x', '0x'] });
  it('tells a hook that refuses from a coin that refuses', () => {
    const coins = [address(1), address(2)], hook = address(7);
    expect(refusedBy(refusal(hook, '0x21d0ee70'), coins, hook)).toBe('hook');
    expect(refusedBy(refusal(address(2), '0xa9059cbb'), coins, hook)).toBe('coin');
    expect(refusedBy('0x', coins, hook)).toBe('pool');
  });
  it('acts as the owner in one simulated call and measures what arrives', async () => {
    const owner = address(5); let seen: Record<string, unknown> = {}, left = false;
    const client = { call: async (args: Record<string, unknown>) => { seen = args; return { data: answer(args.data as Hex, target => { if (target.toLowerCase() === address(8)) { left = true; return '0x'; } return words(left ? 150n : 100n); }) }; } } as unknown as ChainClient;
    expect(await rehearse(client, owner, 5n, [address(1), address(0)], [{ target: address(8), data: '0x01' }])).toEqual({ got: [50n, 50n] });
    expect(seen).toMatchObject({ account: owner, to: owner, blockNumber: 5n, stateOverride: [{ address: owner, code: OWNER_CODE }] });
    const refusing = { call: async (args: { data: Hex }) => ({ data: answer(args.data, target => target.toLowerCase() === address(8) ? refusal(address(7), '0x21d0ee70') : words(1n)) }) } as unknown as ChainClient;
    expect(await rehearse(refusing, owner, 5n, [address(1)], [{ target: address(8), data: '0x01' }], address(7))).toEqual({ refused: 'hook' });
    expect(await rehearse({ call: async () => { throw new Error('unsupported'); } } as unknown as ChainClient, owner, 5n, [address(1)], [])).toBeNull();
  });
  it('locks a position whose hook refuses, and gives no value to a coin that can’t move', () => {
    const price = () => 1, make = () => position([token(1, 1, null, 0.1), token(2, 2, null, 0)]);
    const locked = make(); applyExit(locked, { refused: 'hook' }); valuePosition(locked, price); expect(locked).toMatchObject({ locked: true, netValueUsd: 3.1 });
    const coin = make(); applyExit(coin, { refused: 'coin' }); valuePosition(coin, price); expect(coin.locked).toBeUndefined(); expect(coin.netValueUsd).toBeNull();
    const same = make(); applyExit(same, { got: [1_100_000n, 1_999_999n] }); expect(same.exit).toEqual({ outcome: 'pays' }); expect(same.tokens[1].balance).toBe(2);
    const less = make(); applyExit(less, { got: [1_000_000n, 1_000_000n] }); valuePosition(less, price); expect(less.exit).toEqual({ outcome: 'differs' }); expect(less.netValueUsd).toBeCloseTo(2);
    const unknown = make(); applyExit(unknown, null); valuePosition(unknown, price); expect(unknown.netValueUsd).toBe(3.1); expect(unknown.notes[0]).toContain('could not be simulated');
  });
  it('leaves a reward without a price out of the sum but keeps it visible', () => {
    const p = position([token(1, 1, null), token(2, 1, null)], { rewards: [{ address: address(3), symbol: 'R', amount: 5, priceUsd: null, valueUsd: null }] });
    valuePosition(p, a => a === address(3) ? null : 2); expect(p.netValueUsd).toBe(4); expect(p.rewards![0].valueUsd).toBeNull();
    valuePosition(p, a => a === address(2) ? null : 2); expect(p.netValueUsd).toBeNull();
  });
});
