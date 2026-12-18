import { expect, it, vi } from 'vitest';
import { encodeAbiParameters, encodeEventTopics, encodeFunctionData, encodeFunctionResult, keccak256, parseAbi, parseAbiParameters, toHex, zeroAddress } from 'viem';
import { tradingFeeApr } from '../src/uniswap-fee-apr';
import { calculateUniswapFeeApr, capitalValuationTimestamps, donationShare, pendingV2ProtocolSupply, receivableFeeChange } from '../server/uniswap/fee-apr';
import { FeeHistory, historicalPriceAt, historicalPrices, HistoryUnavailable } from '../server/uniswap/fee-history-data';
import { createFeeAprService, parseFeeAprRequest } from '../server/uniswap/fee-apr-service';
import { uniswapDeployments } from '../server/uniswap/deployments';
import type { ChainClient } from '../server/rpc';
import type { FeeAprRequest } from '../src/uniswap-fee-apr';
const DAY = 86400, Q = 1n << 128n, END = 1000000n, START = END - 216000n;
const wallet = '0x1111111111111111111111111111111111111111', pair = '0x4444444444444444444444444444444444444444';
const a = '0x2222222222222222222222222222222222222222', b = '0x3333333333333333333333333333333333333333';
const d = uniswapDeployments.ethereum!;
const poolId = keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [a,b,3000,60,zeroAddress]));
it('uses deployed-capital exposure for all methodology examples, variable capital and young positions', () => {
  expect(tradingFeeApr(125, 10000 * 30 * DAY)).toBeCloseTo(.1520833333);
  expect(tradingFeeApr(300, 10000 * 30 * DAY)).toBeCloseTo(.365);
  expect(tradingFeeApr(400, 10000 * 30 * DAY)).toBeCloseTo(.4866666667);
  expect(tradingFeeApr(300, 10000 * 15 * DAY)).toBeCloseTo(.73);
  expect(tradingFeeApr(350, (5000 * 10 + 15000 * 20) * DAY)).toBeCloseTo(.365);
  expect(tradingFeeApr(0, 10000 * 30 * DAY)).toBe(0);
  for (const [fees, capital] of [[1, 0], [1, NaN], [-1, 100], [Infinity, 100]]) expect(tradingFeeApr(fees, capital)).toBeNull();
});
it('reconciles earned fees across collections and released principal, and removes donation growth using contract rounding', () => {
  expect(receivableFeeChange([400n, 0n], [150n, 0n], [600n, 0n], [0n, 0n])).toEqual([350n, 0n]);
  expect(receivableFeeChange([10n, 0n], [20n, 0n], [1400n, 0n], [1200n, 0n])).toEqual([210n, 0n]);
  expect(receivableFeeChange([0n, 0n], [500n, 0n], [0n, 0n], [0n, 0n], [150n, 0n])).toEqual([350n, 0n]);
  expect(donationShare(100n, 300n, 600n)).toBe(49n);
  expect(() => donationShare(100n, 601n, 600n)).toThrow();
  expect(pendingV2ProtocolSupply(1000n, 121n, 121n, 10000n)).toBe(29n);
});
it('interpolates historical USD observations without extrapolating or assuming a stablecoin peg', () => {
  const points = [{ timestamp: 100, price: .9 }, { timestamp: 3700, price: 1.1 }];
  expect(historicalPriceAt(points, 1900)).toBeCloseTo(1);
  expect(historicalPriceAt(points, 100)).toBe(.9);
  expect(() => historicalPriceAt(points, 99)).toThrow();
  expect(historicalPriceAt(points, 4000)).toBe(1.1);
  expect(() => historicalPriceAt(points, 7301)).toThrow();
});
it('requires a canonical indexed block and all pairwise topic operators before accepting empty indexed history', async () => {
  const hash = toHex(200n, { size: 32 });
  const request = vi.fn(async () => { throw Error('Native RPC unavailable'); });
  const client = { request, getChainId: async () => 1, getBlock: async () => ({ number: 200n, timestamp: 2000n, hash }) } as unknown as ChainClient;
  const urls: URL[] = [];
  let badAnchor = false, padded = false;
  const mocked = vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
    const u = new URL(String(url)); urls.push(u);
    if (u.pathname.includes('/blocks/')) return new Response(JSON.stringify({ height: 200, hash: badAnchor ? toHex(201n, { size: 32 }) : hash }));
    if (!u.searchParams.has('topic1_2_opr')) return new Response(JSON.stringify({ message: 'Required query parameters missing: topic1_2_opr' }));
    return new Response(JSON.stringify({ status: '1', result: padded ? [{ address: pair, blockNumber: '0xc8', logIndex: '0x0', transactionHash: hash, data: '0x', topics: [toHex(1n, { size: 32 }), toHex(2n, { size: 32 }), toHex(3n, { size: 32 }), null] }] : [] }));
  });
  try {
    const history = new FeeHistory('ethereum', client);
    const topics = [toHex(1n, { size: 32 }), toHex(2n, { size: 32 }), toHex(3n, { size: 32 })];
    expect(await history.logs(pair, topics, 200n, 200n)).toEqual([]);
    expect(urls.at(-1)?.searchParams.get('topic1_2_opr')).toBe('and'); expect(request).not.toHaveBeenCalled();
    padded = true; expect((await history.logs(pair, topics, 200n, 200n))[0].topics).toHaveLength(3);
    badAnchor = true;
    await expect(new FeeHistory('ethereum', client).logs(pair, topics, 200n, 200n)).rejects.toThrow('event discovery');
  } finally { mocked.mockRestore(); }
});
it('validates canonical query shapes, and bounds, deduplicates and redacts background jobs', async () => {
  const query = { network: 'ethereum', version: '3', wallet, pool: pair, id: '1', block: '1000000' };
  const request = parseFeeAprRequest(query)!; expect(request.version).toBe(3);
  expect(parseFeeAprRequest({ ...query, network: 'plasma' })?.version).toBe(3);
  for (const change of [{ id: '-1' }, { network: 'hyperevm' }, { network: 'plasma', version: '2', id: pair }, { pool: 'https://evil.example' }, { block: '0' }, { url: 'https://evil.example' }, { id: (1n << 256n).toString() }]) expect(parseFeeAprRequest({ ...query, ...change })).toBeNull();
  let now = 0, finish!: (v: any) => void;
  const load = vi.fn(() => new Promise<any>(r => { finish = r; })), service = createFeeAprService(load, () => now);
  service.read(request); service.read(request); await Promise.resolve(); expect(load).toHaveBeenCalledTimes(1);
  finish({ apr: .365, note: 'Verified', estimated: true }); await new Promise(r => setTimeout(r, 0));
  expect(service.read(request)).toMatchObject({ status: 'complete', quote: { apr: .365 } });
  now = 600001; service.read(request); await Promise.resolve(); expect(load).toHaveBeenCalledTimes(2);
  finish({ apr: 0, note: 'Verified zero', estimated: true });
  const failed = createFeeAprService(async () => { throw Error('private-rpc-secret'); }); failed.read(request); await new Promise(r => setTimeout(r, 0));
  expect(JSON.stringify(failed.read(request))).not.toContain('private'); expect(failed.read(request).quote?.apr).toBeNull();
});

function event(abi: any, name: string, args: any, address: string, block: bigint, index = 0) {
  const description = abi.find((a: any) => a.type === 'event' && a.name === name);
  return { address, blockNumber: toHex(block), blockHash: toHex(block, { size: 32 }), logIndex: toHex(index), transactionHash: toHex(block, { size: 32 }), removed: false,
    topics: encodeEventTopics({ abi, eventName: name, args }), data: encodeAbiParameters(description.inputs.filter((i: any) => !i.indexed), description.inputs.filter((i: any) => !i.indexed).map((i: any) => args[i.name])) };
}
function fixture(version: 2 | 3 | 4, options: { collect?: boolean; donate?: boolean; feeOn?: boolean; ownerChanged?: boolean; badHook?: boolean; realize?: boolean } = {}) {
  const endTime = Math.floor(Date.now() / 1000), middle = START + (END - START) / 2n;
  const time = (block: bigint) => endTime - Number(END - block) * 12;
  const growth = (block: bigint) => (block - START) * Q / (END - START);
  const transferAbi = parseAbi(['event Transfer(address indexed from,address indexed to,uint256 indexed tokenId)']);
  const managerAbi = parseAbi(['event Collect(uint256 indexed tokenId,address recipient,uint256 amount0,uint256 amount1)']);
  const swapAbi = parseAbi(['event Swap(address indexed sender,uint256 amount0In,uint256 amount1In,uint256 amount0Out,uint256 amount1Out,address indexed to)']);
  const donateAbi = parseAbi(['event Donate(bytes32 indexed id,address indexed sender,uint256 amount0,uint256 amount1)']);
  const modifyAbi = parseAbi(['event ModifyLiquidity(bytes32 indexed id,address indexed sender,int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt)']);
  const store: any[] = [];
  if (options.collect) store.push(event(managerAbi, 'Collect', { tokenId: 1n, recipient: wallet, amount0: 150n, amount1: 0n }, d.v3Manager, middle));
  if (options.ownerChanged) store.push(event(transferAbi, 'Transfer', { from: a, to: wallet, tokenId: 1n }, d.v3Manager, middle));
  if (version === 2) store.push(event(swapAbi, 'Swap', { sender: a, amount0In: 1000000n, amount1In: 0n, amount0Out: 0n, amount1Out: 1n, to: b }, pair, middle));
  if (options.donate) store.push(event(donateAbi, 'Donate', { id: poolId, sender: a, amount0: 100n, amount1: 0n }, d.poolManager, middle));
  if (options.realize) store.push(event(modifyAbi, 'ModifyLiquidity', { id: poolId, sender: d.v4Manager, tickLower: -100, tickUpper: 100, liquidityDelta: 0n, salt: toHex(1n, { size: 32 }) }, d.poolManager, middle));
  const block = async ({ blockNumber }: any) => ({ number: blockNumber, timestamp: BigInt(time(blockNumber)), hash: toHex(blockNumber, { size: 32 }) });
  const read = (c: any, number: bigint): any => {
    const name = c.functionName, g = growth(number), after = number >= middle;
    if (name === 'factory') return d.factory;
    if (name === 'token0') return a; if (name === 'token1') return b; if (name === 'decimals') return 0;
    if (name === 'getPair' || name === 'getPool') return pair;
    if (name === 'balanceOf') return c.address === a || c.address === b ? 50000n : 10n;
    if (name === 'ownerOf') return wallet;
    if (name === 'positions') return [0n, zeroAddress, a, b, 3000, -100, 100, 300n, options.collect && after ? Q / 2n : 0n, 0n, 0n, 0n];
    if (name === 'slot0') return [1n << 96n, 0, 0, 0, 0, 0, true];
    if (name === 'feeGrowthGlobal0X128') return g;
    if (name === 'feeGrowthGlobal1X128') return 0n;
    if (name === 'ticks') return [0n, 0n, 0n, 0n];
    if (name === 'getReserves') return [50000n, 50000n, 0];
    if (name === 'totalSupply') return 100n;
    if (name === 'kLast') return 0n;
    if (name === 'feeTo') return options.feeOn ? a : zeroAddress;
    if (name === 'poolManager') return d.poolManager;
    if (name === 'getPoolAndPositionInfo') return [{ currency0: a, currency1: b, fee: 3000, tickSpacing: 60, hooks: options.badHook ? a : zeroAddress }, (BigInt.asUintN(24, -100n) << 8n) | (100n << 32n)];
    if (name === 'getPositionInfo') return [300n, options.realize && after ? Q / 2n : 0n, 0n];
    if (name === 'getSlot0') return [1n << 96n, 0, 0, 3000];
    if (name === 'getFeeGrowthInside') return [g + (options.donate && after ? 100n * Q / 600n : 0n), 0n];
    if (name === 'getLiquidity') return 600n;
    throw Error(`Unexpected fixture read: ${name}`);
  };
  const traceAbi = parseAbi(['function modifyLiquidity((address currency0,address currency1,uint24 fee,int24 tickSpacing,address hooks) key,(int24 tickLower,int24 tickUpper,int256 liquidityDelta,bytes32 salt) params,bytes hookData) returns(int256 callerDelta,int256 feesAccrued)']);
  const client = { getChainId: async () => 1, getBlock: block, getCode: async () => '0x1234', getTransactionReceipt: async () => ({ status: 'success', blockNumber: middle, blockHash: toHex(middle, { size: 32 }) }),
    request: async () => ({ from: d.v4Manager, to: d.poolManager,
      input: encodeFunctionData({ abi: traceAbi, functionName: 'modifyLiquidity', args: [{ currency0: a, currency1: b, fee: 3000, tickSpacing: 60, hooks: zeroAddress }, { tickLower: -100, tickUpper: 100, liquidityDelta: 0n, salt: toHex(1n, { size: 32 }) }, '0x'] }),
      output: encodeFunctionResult({ abi: traceAbi, functionName: 'modifyLiquidity', result: [10000n << 128n, 150n << 128n] }) }),
    multicall: async ({ contracts, blockNumber }: any) => contracts.map((c: any) => ({ status: 'success', result: read(c, blockNumber) })) } as unknown as ChainClient;
  const history = new FeeHistory('ethereum', client);
  history.atTime = async timestamp => { const n = END - BigInt(Math.ceil((endTime - timestamp) / 12)); const b = await block({ blockNumber: n }); return { ...b, timestamp: Number(b.timestamp) }; };
  history.logs = async (address, topics, from, to) => store.filter(log => log.address.toLowerCase() === address.toLowerCase() && BigInt(log.blockNumber) >= from && BigInt(log.blockNumber) <= to && topics.every((topic, i) => topic === null || (Array.isArray(topic) ? topic.includes(log.topics[i]) : topic === log.topics[i])));
  const request: FeeAprRequest = { network: 'ethereum', wallet, pool: version === 4 ? keccak256(encodeAbiParameters(parseAbiParameters('address,address,uint24,int24,address'), [a,b,3000,60,options.badHook ? a : zeroAddress])) : pair, version, id: version === 2 ? pair : '1', block: String(END) };
  return { history, request, endTime, store, read };
}
function prices() {
  return vi.spyOn(globalThis, 'fetch').mockImplementation(async (url: any) => {
    const u = new URL(String(url)), key = u.pathname.split('/').at(-1)!;
    const start = Number(u.searchParams.get('start')), span = Number(u.searchParams.get('span'));
    return new Response(JSON.stringify({ coins: { [key]: { confidence: .99, decimals: 0, prices: Array.from({ length: span }, (_, i) => ({ timestamp: start + 3600 * i, price: 1 })) } } }));
  });
}
it('reconstructs v2 trading fees from swaps and historical wallet share with historical fee configuration', async () => {
  const mocked = prices(); try {
    const f = fixture(2), q = await calculateUniswapFeeApr(f.request, undefined, f.history);
    expect(q.feesUsd).toBe(300); expect(q.averageCapitalUsd).toBe(10000); expect(q.apr).toBeCloseTo(.365);
    const g = fixture(2, { feeOn: true }), other = await calculateUniswapFeeApr(g.request, undefined, g.history);
    expect(other.feesUsd).toBe(250); expect(other.apr).toBeCloseTo(250 / 10000 * 365 / 30);
  } finally { mocked.mockRestore(); }
});
it('keeps v3 earnings unchanged when previously accrued fees are collected during the window', async () => {
  const mocked = prices(); try {
    const f = fixture(3), g = fixture(3, { collect: true });
    const a = await calculateUniswapFeeApr(f.request, undefined, f.history), b = await calculateUniswapFeeApr(g.request, undefined, g.history);
    expect(a.feesUsd).toBe(300); expect(b.feesUsd).toBe(300); expect(b.apr).toBe(a.apr); expect(a.samples).toBe(61);
  } finally { mocked.mockRestore(); }
});
it('refuses to attribute an acquired NFT’s prior-owner income to the current wallet', async () => {
  const f = fixture(3, { ownerChanged: true });
  await expect(calculateUniswapFeeApr(f.request, undefined, f.history)).rejects.toThrow('changed owner');
});
it('rejects missing collection events even when the NFT liquidity balance is unchanged', async () => {
  const mocked = prices(); try {
    const f = fixture(3, { collect: true }); f.history.logs = async () => [];
    await expect(calculateUniswapFeeApr(f.request, undefined, f.history)).rejects.toThrow('checkpoints changed');
  } finally { mocked.mockRestore(); }
});
it('rejects a reorg at the analysis block after historical reconstruction', async () => {
  const mocked = prices(); try {
    const f = fixture(3), original = f.history.client.getBlock; let calls = 0;
    f.history.client.getBlock = (async (args: any) => { const value = await original(args); if (++calls > 1) return { ...value, hash: toHex(2n, { size: 32 }) }; return value; }) as typeof original;
    await expect(calculateUniswapFeeApr(f.request, undefined, f.history)).rejects.toThrow('analysis block changed');
  } finally { mocked.mockRestore(); }
});
it('loads the complete 30-day hourly price window in chunks within the public endpoint limit', async () => {
  const mock = vi.fn(async (url: any) => {
    const u = new URL(String(url)), span = Number(u.searchParams.get('span')), start = Number(u.searchParams.get('start')), key = u.pathname.split('/').at(-1)!;
    expect(span).toBeLessThanOrEqual(500);
    return new Response(JSON.stringify({ coins: { [key]: { confidence: .99, decimals: 6, prices: Array.from({ length: span }, (_, i) => ({ timestamp: start + i * 3600, price: .99 })) } } }));
  });
  const end = Math.floor(Date.now() / 1000), start = end - 30 * DAY;
  const points = await historicalPrices('ethereum', '0x9999999999999999999999999999999999999999', 6, start, end, mock as any);
  expect(mock).toHaveBeenCalledTimes(2); expect(points.length).toBeGreaterThanOrEqual(720);
  expect(historicalPriceAt(points, start)).toBe(.99); expect(historicalPriceAt(points, end)).toBe(.99);
});

it('removes v4 donations without removing actual trading fees and flags unsupported hooks', async () => {
  const mocked = prices(); try {
    const f = fixture(4), g = fixture(4, { donate: true });
    const a = await calculateUniswapFeeApr(f.request, undefined, f.history), b = await calculateUniswapFeeApr(g.request, undefined, g.history);
    expect(a.feesUsd).toBe(300); expect(b.feesUsd).toBe(300); expect(b.apr).toBe(a.apr);
    const hook = fixture(4, { badHook: true });
    await expect(calculateUniswapFeeApr(hook.request, undefined, hook.history)).rejects.toThrow('hook adapter');
  } finally { mocked.mockRestore(); }
});
it('reconciles trace-verified v4 fee realizations without using principal-bearing caller deltas as income', async () => {
  const mocked = prices(); try {
    const f = fixture(4, { realize: true });
    const q = await calculateUniswapFeeApr(f.request, undefined, f.history);
    expect(q.feesUsd).toBe(300);
    f.history.traceClient.getTransactionReceipt = (async () => ({ status: 'success', blockNumber: END, blockHash: toHex(2n, { size: 32 }) })) as any;
    await expect(calculateUniswapFeeApr(f.request, undefined, f.history)).rejects.toThrow('call-trace-capable');
  } finally { mocked.mockRestore(); }
});

it('uses the configured 12-hour capital grid and retains both boundaries for other periods', () => {
  const end = 30 * DAY;
  const grid = capitalValuationTimestamps(0, end);
  expect(grid).toHaveLength(61);
  expect(grid[1]).toBe(12 * 3600);
  expect(grid.at(-1)).toBe(end);
  const changed = capitalValuationTimestamps(0, end, 17);
  expect(changed[1]).toBe(17 * 3600);
  expect(changed.at(-1)).toBe(end);
  expect(changed.at(-2)).toBeLessThan(end);
});
