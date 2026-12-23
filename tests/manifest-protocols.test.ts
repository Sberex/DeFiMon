import { readdirSync, readFileSync } from 'node:fs';
import { encodeAbiParameters, encodeEventTopics, parseAbiItem, toFunctionSelector, type AbiEvent } from 'viem';
import { describe, expect, it } from 'vitest';
import { describedLenders, describedLoanRate } from '../src/loan-rate-descriptions.js';
import { protocolRisk } from '../src/protocol-risks.js';
import { describeHolding, descriptionProblems, POSITIONS, protocolDescriptions, rewardClaim } from '../server/protocol-descriptions.js';
import type { ChainReads } from '../server/tx-history/chain-reads.js';
import { heldInstrument } from '../server/tx-history/held.js';
import { interpretTransaction } from '../server/tx-history/interpret.js';
import { MONAD_STAKING } from '../server/tx-history/monad-staking.js';
import type { MeasuredAmount } from '../server/tx-history/onchain.js';
import type { PriceBook } from '../server/tx-history/prices.js';
import { rebuildNetwork } from '../server/tx-history/rebuild.js';
import { holdingKey, type ChainTx, type InterpretedTx, type Location, type RawLog } from '../server/tx-history/types.js';
import type { NetworkId } from '../src/types.js';
/**
 * The same tests for every protocol DeFiMon replays (DeFiMon Manifest, plan step 2). Each one is given the protocol's
 * own events for a payment in and a payment out; the rest is the same: a deposit, a part taken out, all of it taken
 * out with 50 of interest, a failed transaction, a coin without a price, and a contract that changed its events.
 */
const W = '0x5ca1ab1e0000000000000000000000000000beef', ZERO = '0x0000000000000000000000000000000000000000', COIN = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', OTHER = '0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', NATIVE = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', ID = `0x${'7'.repeat(64)}`;
const DAY = 86_400, SEP = Date.UTC(2026, 8, 1) / 1000, OCT = Date.UTC(2026, 9, 1) / 1000, UNIT = 10n ** 18n;
const log = (address: string, signature: string, args: Record<string, unknown>): RawLog => {
  const item = parseAbiItem(signature as never) as AbiEvent;
  return { address, topics: encodeEventTopics({ abi: [item], eventName: item.name, args } as never) as string[], data: encodeAbiParameters(item.inputs.filter(i => !i.indexed), item.inputs.filter(i => !i.indexed).map(i => args[i.name!]) as never), logIndex: '0x0', transactionHash: '0x', blockNumber: '0x1' };
};
const move = (token: string, from: string, to: string, value: bigint) => log(token, 'event Transfer(address indexed from, address indexed to, uint256 value)', { from, to, value });
interface Case { protocol: string; network: NetworkId; location: string; token?: string; coin?: 'native'; at: string; events(direction: 'in' | 'out', amount: bigint): RawLog[]; reads?: Partial<ChainReads> }
const aave3 = (pool: string): Case['events'] => (d, amount) => [d === 'in' ? log(pool, 'event Supply(address indexed reserve, address user, address indexed onBehalfOf, uint256 amount, uint16 indexed referralCode)', { reserve: COIN, user: W, onBehalfOf: W, amount, referralCode: 0 })
  : log(pool, 'event Withdraw(address indexed reserve, address indexed user, address indexed to, uint256 amount)', { reserve: COIN, user: W, to: W, amount })];
const morpho = (core: string): Case['events'] => (d, assets) => [d === 'in' ? log(core, 'event Supply(bytes32 indexed id, address indexed caller, address indexed onBehalf, uint256 assets, uint256 shares)', { id: ID, caller: W, onBehalf: W, assets, shares: assets })
  : log(core, 'event Withdraw(bytes32 indexed id, address caller, address indexed onBehalf, address indexed receiver, uint256 assets, uint256 shares)', { id: ID, caller: W, onBehalf: W, receiver: W, assets, shares: assets })];
const market = { morphoMarket: async () => ({ loan: COIN, collateral: OTHER }) } as Partial<ChainReads>;
const core = (protocol: string, network: NetworkId = 'ethereum') => protocolDescriptions.find(d => d.protocol === protocol)!.instruments.find(i => i.core)!.core![network]![0]!;
const AAVE = '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2', SPOKE = '0x94e7a5dcbe816e498b89ab752661904e2f56c485', COMET = '0xc3d688b66703497daa19211eedff47f25384cdc3', MORPHO = '0xbbbbbbbbbb9cc5e90e3b3af64bdaf62c37eeffcb', EVAULT = '0x797dd80692c3b2dadabce8e30c07fde5307d48a9', FLUID = '0x025c1494b7d15aa931e011f6740e0b46b2136cb9', LIQUIDITY = '0x52aa899454998be5b000ad077a46bbe360f4e497';
const held = protocolDescriptions.flatMap(d => d.instruments.filter(i => i.heldIn).flatMap(i => Object.entries(i.heldIn!).map(([network, contracts]): Case => {
  const at = contracts[0]!, token = i.holds![network as NetworkId]![0]!; return { protocol: d.protocol, network: network as NetworkId, location: `held:${at}`, token, at, events: () => [] };
})));
const cases: Case[] = [
  { protocol: 'aave-v3', network: 'ethereum', location: `aave3:${AAVE}`, at: AAVE, events: aave3(AAVE) },
  { protocol: 'spark', network: 'ethereum', location: `aave3:${core('spark')}`, at: core('spark'), events: aave3(core('spark')) },
  { protocol: 'aave-v4', network: 'ethereum', location: `aave4:${SPOKE}`, at: SPOKE, reads: { aaveV4Reserve: async () => ({ underlying: COIN, decimals: 18, hub: ZERO, assetId: 1 }) } as Partial<ChainReads>,
    events: (d, x) => [d === 'in' ? log(SPOKE, 'event Supply(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 suppliedShares, uint256 suppliedAmount)', { reserveId: 3n, caller: W, user: W, suppliedShares: x, suppliedAmount: x })
      : log(SPOKE, 'event Withdraw(uint256 indexed reserveId, address indexed caller, address indexed user, uint256 withdrawnShares, uint256 withdrawnAmount)', { reserveId: 3n, caller: W, user: W, withdrawnShares: x, withdrawnAmount: x })] },
  { protocol: 'compound-v3', network: 'ethereum', location: `comet:${COMET}`, at: COMET, reads: { cometBase: async (a: string) => a === COMET ? COIN : null },
    events: (d, amount) => [d === 'in' ? log(COMET, 'event Supply(address indexed from, address indexed dst, uint256 amount)', { from: W, dst: W, amount }) : log(COMET, 'event Withdraw(address indexed src, address indexed to, uint256 amount)', { src: W, to: W, amount })] },
  { protocol: 'morpho', network: 'ethereum', location: `morpho:${MORPHO}:${ID}`, at: MORPHO, reads: market, events: morpho(MORPHO) },
  { protocol: 'lido-lend', network: 'ethereum', location: `morpho:${core('lido-lend')}:${ID}`, at: core('lido-lend'), reads: market, events: morpho(core('lido-lend')) },
  { protocol: 'lista', network: 'bsc', location: `morpho:${core('lista', 'bsc')}:${ID}`, at: core('lista', 'bsc'), reads: market, events: morpho(core('lista', 'bsc')) },
  { protocol: 'euler', network: 'ethereum', location: `euler:${W}`, at: EVAULT, reads: { eulerVault: async (a: string) => a === EVAULT ? { asset: COIN, fee: 0.1 } : null },
    events: (d, assets) => [d === 'in' ? log(EVAULT, 'event Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)', { sender: W, owner: W, assets, shares: assets }) : log(EVAULT, 'event Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)', { sender: W, receiver: W, owner: W, assets, shares: assets })] },
  { protocol: 'fluid', network: 'ethereum', location: 'fluid-nft-77', at: LIQUIDITY,
    events: (d, x) => [log(LIQUIDITY, 'event LogOperate(address indexed user, address indexed token, int256 supplyAmount, int256 borrowAmount, address withdrawTo, address borrowTo, uint256 totalAmounts, uint256 exchangePricesAndConfig)', { user: FLUID, token: COIN, supplyAmount: d === 'in' ? x : -x, borrowAmount: 0n, withdrawTo: W, borrowTo: ZERO, totalAmounts: 0n, exchangePricesAndConfig: 0n }),
      log(FLUID, 'event LogOperate(address user_, uint256 nftId_, int256 colAmt_, int256 debtAmt_, address to_)', { user_: W, nftId_: 77n, colAmt_: d === 'in' ? x : -x, debtAmt_: 0n, to_: W })] },
  { protocol: 'monad-staking', network: 'monad', location: 'monad-stake:9', token: NATIVE, coin: 'native', at: MONAD_STAKING,
    events: (d, amount) => [d === 'in' ? log(MONAD_STAKING, 'event Delegate(uint64 indexed validatorId, address indexed delegator, uint256 amount, uint64 activationEpoch)', { validatorId: 9n, delegator: W, amount, activationEpoch: 1n })
      : log(MONAD_STAKING, 'event Withdraw(uint64 indexed validatorId, address indexed delegator, uint8 withdrawId, uint256 amount, uint64 withdrawEpoch)', { validatorId: 9n, delegator: W, withdrawId: 0, amount, withdrawEpoch: 1n })] },
  ...held,
];
const flat = (price: number | null = 1): PriceBook => ({ gaps: [], rateSources: {}, price: () => price, rate: () => null });
for (const c of cases) describe(`${c.protocol} · ${c.location.slice(0, 24)}`, () => {
  const token = c.token ?? COIN, wallet = c.coin ?? token, locations = new Map<string, Location>(), none = async () => null;
  const reads = { token: async (a: string) => ({ address: a, symbol: 'COIN', decimals: 18 }), aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none, ...c.reads } as unknown as ChainReads;
  const book = async (day: number, direction: 'in' | 'out', amount: number, options: { failed?: boolean; unknownEvent?: boolean } = {}): Promise<InterpretedTx> => {
    const raw = BigInt(amount) * UNIT, transfers = c.coin ? [] : [direction === 'in' ? move(token, W, c.at, raw) : move(token, c.at, W, raw)];
    const events = options.unknownEvent ? c.events(direction, raw).map(l => ({ ...l, topics: [`0x${'9'.repeat(64)}`, ...l.topics.slice(1)] })) : c.events(direction, raw), hash = `0x${day}`;
    const item: ChainTx = { network: c.network, hash, block: day, index: 0, timestamp: SEP + day * DAY, tx: { hash, from: W, to: c.at, value: c.coin && direction === 'in' ? `0x${raw.toString(16)}` : '0x0', input: '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x0' },
      receipt: { transactionHash: hash, status: options.failed ? '0x0' : '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs: options.failed ? [] : [...transfers, ...events], blockNumber: '0x1', transactionIndex: '0x0', from: W, to: c.at } };
    return interpretTransaction(item, { wallet: W, network: c.network, reads, wrappedNative: NATIVE, isSpam: () => false, locations, rateLinks: new Map() });
  };
  const rebuild = (events: InterpretedTx[], walletNow: number, options: { price?: number | null; inPosition?: number; start?: Map<string, Map<string, MeasuredAmount>> } = {}) => rebuildNetwork({ network: c.network, events, holdings: new Map([[holdingKey(c.network, 'wallet', wallet), walletNow], ...(options.inPosition ? [[holdingKey(c.network, c.location, token), options.inPosition] as const] : [])]),
    anchorTime: OCT, boundaries: [SEP], prices: flat(options.price === undefined ? 1 : options.price), anchorRates: new Map(), rateLinks: new Map(), locations, measuredAt: new Map([[SEP, options.start ?? new Map([[c.location, new Map([[token, { amount: 0, accrues: true }]])]])]]) });
  const key = holdingKey(c.network, c.location, token), rest = (r: ReturnType<typeof rebuild>) => { const m = r.months['2026-09']!; return r.snapshots.at(-1)!.valueUsd - r.snapshots[0]!.valueUsd - m.moneyInOut - m.market - m.interestEarned - m.interestPaid - m.savingsYield - m.rewards - m.swaps - m.gas - m.smartVault; };

  it('deposit: the money moves into the position and net value stays the same', async () => {
    const e = await book(3, 'in', 10_000);
    expect(e.category).toBe('Position'); expect(e.deltas.get(key)).toBeCloseTo(10_000, 6); expect(e.deltas.get(holdingKey(c.network, 'wallet', wallet))).toBeCloseTo(-10_000, 6);
    const r = rebuild([e], 0, { inPosition: 10_000 });
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(10_000, 6); expect(r.months['2026-09']!.moneyInOut).toBeCloseTo(0, 6); expect(rest(r)).toBeCloseTo(0, 6);
  });
  it('part taken out, then all of it with 50 of interest: 50 is income, the rest is the owner’s own money', async () => {
    const events = [await book(3, 'in', 10_000), await book(10, 'out', 4_000), await book(20, 'out', 6_050)], r = rebuild(events, 10_050), m = r.months['2026-09']!;
    expect(events.map(e => e.category)).toEqual(['Position', 'Position', 'Position']);
    expect(m.interestEarned).toBeCloseTo(50, 6); expect(m.interestPaid).toBe(0); expect(m.moneyInOut).toBeCloseTo(0, 6); expect(m.swaps).toBeCloseTo(0, 6);
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(10_000, 6); expect(r.snapshots.at(-1)!.holdings[key]).toBeUndefined(); expect(r.gaps).toEqual([]); expect(rest(r)).toBeCloseTo(0, 6);
  });
  it('a failed transaction moves nothing', async () => {
    const e = await book(3, 'in', 10_000, { failed: true });
    expect(e.category).toBe('Failed'); expect([...e.deltas]).toEqual([]);
  });
  it('a coin without a price is listed as unpriced, never valued at $0 or $1', async () => {
    const r = rebuild([await book(3, 'in', 10_000)], 0, { price: null, inPosition: 10_000 });
    expect(r.unpricedTokens).toContain(token); expect(r.snapshots[0]!.valueUsd).toBe(0); expect(r.months['2026-09']!.interestEarned).toBe(0); expect(r.gaps.every(g => g.usd === null)).toBe(true);
  });
  it('a contract that changed its events cannot create income', async () => {
    // The upgraded contract's events are unknown, so the withdrawal looks like money from someone else. The balance read at the month start shows the position; no interest is made up.
    const e = await book(10, 'out', 6_000, { unknownEvent: true }), start = new Map([[c.location, new Map([[token, { amount: 6_000, accrues: true }]])], ...(c.coin ? [['wallet', new Map([['native', { amount: 0, accrues: false }]])] as const] : [])]), r = rebuild([e], 6_000, { start }), m = r.months['2026-09']!;
    expect(m.interestEarned).toBeCloseTo(0, 6); expect(m.interestPaid).toBeCloseTo(0, 6); expect(m.rewards).toBeCloseTo(0, 6);
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(6_000, 6);
  });
  it('is described: what it is, and which protocol it belongs to', () => {
    const d = describeHolding({ network: c.network, location: c.location, token, amount: 1 })!;
    expect(d.protocol).toBe(c.protocol); expect(d.instrument.block).toBe('deposit');
    if (!c.location.startsWith('held:') && !c.location.startsWith('monad')) expect(describeHolding({ network: c.network, location: c.location, token, amount: -1 })).toMatchObject({ protocol: c.protocol, instrument: { block: 'debt' } });
  });
});

describe('curve-lending · a crvUSD loan', () => {
  const CTRL = '0x100daa78fc509db39ef7d04de0c1abd299f4c6ce', AMM = '0x37417b2238aa52d0dd2d6252d989e728e8f706e4', CRVUSD = '0xf939e0a03fb07f59a73314e73794be0e57ac1b4e', id = `curve-loan:${CTRL}`, u = (v: number) => BigInt(v) * UNIT;
  const state = (collateral: number, debt: number) => log(CTRL, 'event UserState(address indexed user, uint256 collateral, uint256 debt, int256 n1, int256 n2, uint256 liquidation_discount)', { user: W, collateral: u(collateral), debt: u(debt), n1: 1n, n2: 4n, liquidation_discount: 0n });
  const rate = log(AMM, 'event SetRate(uint256 rate, uint256 rate_mul, uint256 time)', { rate: 1_585_489_599n, rate_mul: UNIT, time: 1n }); // 5% a year
  const borrow = (c: number, d: number) => log(CTRL, 'event Borrow(address indexed user, uint256 collateral_increase, uint256 loan_increase)', { user: W, collateral_increase: u(c), loan_increase: u(d) });
  const repay = (c: number, d: number) => log(CTRL, 'event Repay(address indexed user, uint256 collateral_decrease, uint256 loan_decrease)', { user: W, collateral_decrease: u(c), loan_decrease: u(d) });
  const locations = new Map<string, Location>(), none = async () => null;
  const reads = { token: async (a: string) => ({ address: a, symbol: a === CRVUSD ? 'crvUSD' : 'wstETH', decimals: 18 }), curveLoan: async (a: string) => a === CTRL ? { collateral: OTHER, borrowed: CRVUSD } : null, aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none } as unknown as ChainReads;
  const book = (day: number, logs: RawLog[], from = W) => interpretTransaction({ network: 'ethereum', hash: `0x${day}`, block: day, index: 0, timestamp: SEP + day * DAY, tx: { hash: `0x${day}`, from, to: CTRL, value: '0x0', input: '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x0' },
    receipt: { transactionHash: `0x${day}`, status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs, blockNumber: '0x1', transactionIndex: '0x0', from, to: CTRL } }, { wallet: W, network: 'ethereum', reads, wrappedNative: NATIVE, isSpam: () => false, locations, rateLinks: new Map() });
  const collateral = holdingKey('ethereum', id, OTHER), debt = holdingKey('ethereum', id, CRVUSD), wallet = (t: string) => holdingKey('ethereum', 'wallet', t);
  const rebuild = (events: InterpretedTx[], holdings: [string, number][], start: [number, number]) => rebuildNetwork({ network: 'ethereum', events, holdings: new Map(holdings), anchorTime: OCT, boundaries: [SEP], prices: flat(), anchorRates: new Map(), rateLinks: new Map(), locations,
    measuredAt: new Map([[SEP, new Map([[id, new Map([[OTHER, { amount: start[0], accrues: false }], [CRVUSD, { amount: start[1], accrues: true }]])]])]]) });
  it('pledging and borrowing is a position, not a swap', async () => {
    const e = await book(3, [rate, move(OTHER, W, AMM, u(20)), move(CRVUSD, CTRL, W, u(10)), state(20, 10), borrow(20, 10)]);
    expect(e.category).toBe('Position'); expect(e.deltas.get(collateral)).toBe(20); expect(e.deltas.get(debt)).toBe(-10); expect(e.deltas.get(wallet(CRVUSD))).toBe(10);
    expect(e.rates.find(r => r.location === id)!.apr).toBeCloseTo(0.05, 6);
    expect(describeHolding({ network: 'ethereum', location: id, token: OTHER, amount: 20 })).toMatchObject({ protocol: 'curve-lending', instrument: { block: 'pool-share' } });
    expect(describeHolding({ network: 'ethereum', location: id, token: CRVUSD, amount: -10 })).toMatchObject({ protocol: 'curve-lending', instrument: { block: 'debt' } });
  });
  it('paying it back costs the interest and nothing else', async () => {
    const events = [await book(3, [move(OTHER, W, AMM, u(20_000)), move(CRVUSD, CTRL, W, u(10_000)), state(20_000, 10_000), borrow(20_000, 10_000)]), await book(25, [rate, move(OTHER, AMM, W, u(20_000)), move(CRVUSD, W, CTRL, u(10_030)), state(0, 0), repay(20_000, 10_030)])];
    const r = rebuild(events, [[wallet(OTHER), 20_000]], [0, 0]), m = r.months['2026-09']!;
    expect(m.interestPaid).toBeCloseTo(-30, 6); expect(m.moneyInOut).toBeCloseTo(0, 6); expect(m.swaps).toBeCloseTo(0, 6); expect(r.gaps).toEqual([]);
  });
  it('collateral traded in its band is a pool result, not interest and not a gap', async () => {
    // 1,000 of the collateral was sold for 990 crvUSD in the band after 1 September, before the wallet's next transaction.
    const e = await book(20, [move(CRVUSD, W, CTRL, u(100)), state(19_000, 9_900), repay(0, 100)]), r = rebuild([e], [[collateral, 19_000], [debt, 990 - 9_900]], [20_000, -10_000]), m = r.months['2026-09']!;
    expect(m.smartVault).toBeCloseTo(-10, 6); expect(m.interestPaid).toBe(0); expect(r.gaps).toEqual([]);
  });
  it('ignores a loan someone else’s transaction claims for the wallet', async () => { expect([...(await book(4, [state(5, 5), borrow(5, 5)], OTHER)).deltas.keys()].filter(k => k.includes('curve-loan'))).toEqual([]); });
});

describe('merkl · a reward paid as a deposit receipt', () => {
  it('is reward income, although it arrives inside Aave', async () => {
    const MERKL = '0x3ef3d8ba38ebe18db133cec108f4d14ce00dd9ae', RECEIPT = '0x4f5923fc5fd4a93352581b38b7cd26943012decf', none = async () => null;
    const reads = { token: async (a: string) => ({ address: a, symbol: 'T', decimals: 18 }), aaveUnderlying: async (a: string) => a === RECEIPT ? COIN : null, aavePool: async () => AAVE, cometBase: none, eulerVault: none, eulerDebtVault: none } as unknown as ChainReads;
    const logs = [move(RECEIPT, MERKL, W, 200n * UNIT), log(MERKL, 'event Claimed(address indexed user, address indexed token, uint256 amount)', { user: W, token: RECEIPT, amount: 200n * UNIT })];
    const e = await interpretTransaction({ network: 'ethereum', hash: '0x1', block: 1, index: 0, timestamp: SEP, tx: { hash: '0x1', from: W, to: MERKL, value: '0x0', input: '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x1' },
      receipt: { transactionHash: '0x1', status: '0x1', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', logs, blockNumber: '0x1', transactionIndex: '0x0', from: W, to: MERKL } }, { wallet: W, network: 'ethereum', reads, wrappedNative: NATIVE, isSpam: () => false, locations: new Map(), rateLinks: new Map() });
    expect(e.category).toBe('Reward'); expect(e.deltas.get(holdingKey('ethereum', `aave3:${AAVE}`, COIN))).toBeCloseTo(200, 6);
  });
});

describe('every protocol is described', () => {
  it('every description is valid and its evidence is a link', () => { for (const d of protocolDescriptions) expect([d.protocol, ...descriptionProblems(d)]).toEqual([d.protocol]); });
  it('covers every kind of position History creates', () => {
    const described = new Set(protocolDescriptions.flatMap(d => d.instruments.map(i => i.position))), made = ['interpret.ts', 'anchor.ts'].flatMap(f => [...readFileSync(new URL(`../server/tx-history/${f}`, import.meta.url), 'utf8').matchAll(/`((?:aave3|aave4|comet|morpho|euler|fluid-nft|univ|held|redeem|monad-stake|[a-z][a-z0-9-]+)):?\$\{/g)].map(m => m[1]!));
    expect(POSITIONS.filter(p => !described.has(p))).toEqual([]);
    for (const family of ['aave3', 'aave4', 'comet', 'morpho', 'euler', 'held', 'redeem', 'monad-stake', 'curve-loan', 'fraxlend-loan', 'aave1']) expect(made).toContain(family);
  });
  it('covers every protocol Wallet overview reads', () => {
    const ids = new Set(protocolDescriptions.flatMap(d => d.overview ?? [])), used = new Set<string>();
    for (const f of readdirSync(new URL('../server/adapters/', import.meta.url))) for (const m of readFileSync(new URL(`../server/adapters/${f}`, import.meta.url), 'utf8').matchAll(/\bid: ?'([a-z0-9-]+)', ?\n? *name: ?'/g)) used.add(m[1]!);
    expect(used.size).toBeGreaterThan(6); expect([...used].filter(id => !ids.has(id))).toEqual([]);
    expect(['re-protocol', 'axis', '3jane'].filter(id => !ids.has(id))).toEqual([]);
  });
  it('knows the wallet coins: cash, savings coins, vault shares, Pendle tokens', () => {
    const block = (token: string, extra: object = {}) => describeHolding({ network: 'ethereum', location: 'wallet', token, amount: 1, ...extra })?.instrument;
    expect(block(COIN)).toMatchObject({ block: 'cash' });
    expect(block('0x9d39a5de30e57443bff2a8307a4256c8797a3497')).toMatchObject({ block: 'deposit' });
    expect(block(OTHER, { category: 'Savings stablecoin' })).toMatchObject({ id: 'savings-coin', block: 'deposit' });
    expect(block(OTHER, { hasRate: true })).toMatchObject({ id: 'share', block: 'deposit' });
    expect(block(OTHER, { symbol: 'PT-reUSD-20MAY2027', hasRate: true })).toMatchObject({ block: 'fixed-claim' });
    expect(block(OTHER, { symbol: 'YT-USD3-17DEC2026' })).toMatchObject({ block: 'bought-yield' });
    expect(block(OTHER, { symbol: 'PLP-sUSD3-17DEC2026' })).toMatchObject({ block: 'pool-share' });
    expect(describeHolding({ network: 'ethereum', location: 'fluid-nft-9', token: COIN, amount: 1, kind: 'smart-vault' })?.instrument).toMatchObject({ block: 'pool-share' });
    expect(describeHolding({ network: 'ethereum', location: 'something-new:0x1', token: COIN, amount: 1 })).toBeNull();
  });
  it('reads a stake that is split over several values', () => {
    // Ethena's lock returns the amount locked, the amount cooling down and a date: the wallet owns the first two.
    const lock = protocolDescriptions.find(d => d.protocol === 'ethena')!.instruments.find(i => i.heldIn)!, h = heldInstrument('ethereum', lock.heldIn!.ethereum![0]!)!;
    const word = (v: number) => v.toString(16).padStart(64, '0');
    expect(h.balance!.args(W, COIN)).toEqual([W, COIN]); expect(h.balance!.amount(`0x${word(700)}${word(30)}${word(1_800_000_000)}`)).toBe(730n);
  });
});
describe('collecting rewards', () => {
  const claims = protocolDescriptions.flatMap(d => (d.claims ?? []).map(c => ({ protocol: d.protocol, network: (Object.keys(c.paidBy ?? { ethereum: 1 })[0]) as NetworkId, call: c.call.startsWith('0x') ? c.call : toFunctionSelector(`function ${c.call}`), to: Object.values(c.paidBy ?? {})[0]?.[0] ?? '0x1100000000000000000000000000000000000011', anyone: !c.paidBy })));
  const run = async (network: NetworkId, to: string, input: string, logs: RawLog[]) => interpretTransaction({ network, hash: '0x1', block: 1, index: 0, timestamp: SEP, tx: { hash: '0x1', from: W, to, value: '0x0', input, transactionIndex: '0x0' }, receipt: { status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs } } as unknown as ChainTx,
    { wallet: W, network, reads: { token: async (a: string) => ({ address: a, symbol: 'COIN', decimals: 18 }), aaveUnderlying: async () => null, aavePool: async () => null, cometBase: async () => null, eulerVault: async () => null, eulerDebtVault: async () => null } as unknown as ChainReads, wrappedNative: NATIVE, isSpam: () => false, locations: new Map(), rateLinks: new Map() });
  it.each(claims)('$protocol: what its claim function pays is a reward', async ({ protocol, network, call, to, anyone }) => {
    expect(rewardClaim(network, to, `${call}00`)?.protocol).toBe(protocol); expect((await run(network, to, `${call}00`, [move(COIN, to, W, 5n * UNIT)])).category).toBe('Reward');
    // The same function of an unknown contract proves nothing, unless only this protocol has such a function; and nothing is a reward when the wallet pays too.
    expect(!!rewardClaim(network, OTHER, `${call}00`)).toBe(anyone); expect((await run(network, to, `${call}00`, [move(COIN, to, W, 5n * UNIT), move(OTHER, W, to, UNIT)])).category).toBe('Swap');
  });
  it('money coming out of another network’s portal is a move between networks, not a trade', async () => {
    const portal = '0x36cb65c1967a0fb0eee11569c51c2f2aa1ca6f6d'; expect((await run('ethereum', portal, '0x8c3152e9', [move(COIN, portal, W, 5n * UNIT), log(portal, 'event WithdrawalFinalized(bytes32 indexed withdrawalHash, bool success)', { withdrawalHash: ID, success: true })])).category).toBe('Bridge');
  });
  it('refuses a claim without a function or without proof', () => {
    const with_ = (claims: unknown) => descriptionProblems({ protocol: 'x', name: 'X', version: 1, risk: protocolDescriptions[0]!.risk, instruments: [], claims });
    expect(with_([{ call: 'claim()', evidence: 'https://example.com' }])).toEqual([]); expect(with_([{ call: 'claim', evidence: 'https://example.com' }])).toHaveLength(1);
    expect(with_([{ call: '0x8132b321', evidence: 'https://example.com' }])).toHaveLength(1); expect(with_([{ call: 'claim()', evidence: 'me' }])).toHaveLength(1); expect(with_([])).toEqual(['instruments are missing']);
  });
});
describe('the loan rates', () => {
  const morpho = protocolDescriptions.find(d => d.protocol === 'morpho')!, [moving, none] = morpho.loanRates!, problems = (loanRates: unknown) => descriptionProblems({ ...morpho, loanRates }).join();
  it('every lender says how its loan rate is set, with links and a date', () => {
    expect(problems(undefined)).toMatch(/loanRates/); expect(problems([])).toMatch(/loanRates/); expect(problems([moving, none])).toBe('');
    expect(problems([{ ...moving, family: 'magic' }])).toMatch(/unknown family/); expect(problems([{ ...moving, how: 'Up' }])).toMatch(/how the rate is set/); expect(problems([{ ...moving, use: '' }])).toMatch(/share borrowed/);
    expect(problems([{ ...moving, checked: 'today' }])).toMatch(/must be a date/); expect(problems([{ ...moving, evidence: [] }])).toMatch(/link/); expect(problems([moving, moving])).toMatch(/repeated/);
  });
  it('numbers in a file belong to the contracts they were checked on', () => {
    expect(problems([{ ...moving, contracts: undefined }, none])).toMatch(/need the contracts/); expect(problems([{ ...moving, parameters: { ...moving!.parameters, target: 1.2 } }, none])).toMatch(/contradict/);
    expect(problems([{ ...moving, parameters: { ...moving!.parameters, speed: 1 } }, none])).toMatch(/unknown parameter speed/); expect(problems([{ ...moving, contracts: { ethereum: ['0xABC'] } }, none])).toMatch(/lower-case addresses/);
  });
  it('the page knows every lender that DeFiMon suggests, by the names of its markets', () => {
    expect([...describedLenders].sort()).toEqual(protocolDescriptions.filter(d => d.loanRates?.some(r => r.suggested !== false)).map(d => d.name).sort());
    for (const [protocol, model] of [['Aave v3', 'lines'], ['Aave Horizon', 'lines'], ['Aave v4', 'lines'], ['Compound', 'lines'], ['Fluid', 'lines'], ['Euler', 'steep'], ['Morpho', 'moving'], ['Spark', 'lines'], ['Spark', 'moving'], ['Lido Lend', 'moving'], ['Lista DAO', 'fixed'], ['Curve LlamaLend', 'steep']] as const) expect([protocol, describedLoanRate(protocol, model)?.how.length]).toEqual([protocol, expect.any(Number)]);
    expect(describedLoanRate('Aave v3', 'moving')).toBeNull(); expect(describedLoanRate('Some new lender', 'lines')).toBeNull();
  });
});
describe('the three risk facts', () => {
  const morpho = protocolDescriptions.find(d => d.protocol === 'morpho')!, problems = (risk: object | undefined) => descriptionProblems({ ...morpho, risk }).join();
  it('every protocol says who stands behind the money, whose price decides, and how to get out', () => {
    expect(problems(undefined)).toMatch(/risk is missing/);
    expect(problems({ ...morpho.risk, behind: '' })).toMatch(/who stands behind/); expect(problems({ ...morpho.risk, wayOut: 'Sell it' })).toMatch(/how the money gets out/);
    expect(problems({ ...morpho.risk, loanPrice: null })).toMatch(/with loans must say whose price/); expect(problems({ ...morpho.risk, checked: 'yesterday' })).toMatch(/must be a date/);
    expect(problems({ ...morpho.risk, evidence: [] })).toMatch(/list links/); expect(problems({ ...morpho.risk, note: 'x' })).toMatch(/unknown field note/);
  });
  it('are found by every name the app shows', () => {
    for (const name of ['Aave v3', 'SparkLend', 'Compound', 'Curve LlamaLend', 'Re', 'Re Protocol', '3Jane', 'Lista DAO', 'Euler', 'Sky']) expect([name, protocolRisk(name)?.wayOut.length]).toEqual([name, expect.any(Number)]);
    expect(protocolRisk('Some new protocol')).toBeNull();
  });
});
