import { encodeAbiParameters, encodeEventTopics, encodeFunctionResult, type AbiEvent, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { peggedTo } from '../src/losses.js';
import { abi as ryskAbi, deposited, settled } from '../server/rysk/abis.js';
import { deployments } from '../server/rysk/deployments.js';
import { SWAP_EVENTS, allowedLoss, checkSwap, findAttack, poolsOf, readTrades, type BlockLog, type SwapCheckContext } from '../server/tx-history/attacks.js';
import type { ChainReads } from '../server/tx-history/chain-reads.js';
import { interpretTransaction } from '../server/tx-history/interpret.js';
import { lossLog } from '../server/tx-history/loss-log.js';
import type { PriceBook } from '../server/tx-history/prices.js';
import { rebuildNetwork, type LedgerRow } from '../server/tx-history/rebuild.js';
import type { Rpc } from '../server/tx-history/rpc.js';
import { optionMoves, vaultCoins } from '../server/tx-history/rysk-options.js';
import { buildStatement } from '../server/tx-history/statement.js';
import { holdingKey, type ChainTx, type InterpretedTx, type Location, type RawLog } from '../server/tx-history/types.js';
// Manifest step 8: money lost to bots, the slippage a swap allowed, and options that end.
const W = '0x5ca1ab1e0000000000000000000000000000beef', BOT = '0x5ca1ab1e0000000000000000000000000000b075', POOL = '0x5ca1ab1e0000000000000000000000000000a001', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7', WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
const DAY = 86_400, SEP = Date.UTC(2026, 8, 1) / 1000, OCT = Date.UTC(2026, 9, 1) / 1000, TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', pad = (a: string) => `0x${a.slice(2).padStart(64, '0')}`, word = (n: bigint) => n.toString(16).padStart(64, '0');
let logIndex = 0;
const log = (event: AbiEvent, args: Record<string, unknown>, address: string, tx = '0x02', index = 2): BlockLog => { const plain = event.inputs.filter(i => !i.indexed); return { address, topics: encodeEventTopics({ abi: [event], eventName: event.name, args } as never) as string[], data: encodeAbiParameters(plain, plain.map(i => args[i.name!]) as never), logIndex: `0x${(++logIndex).toString(16)}`, transactionHash: tx, blockNumber: '0x1', transactionIndex: `0x${index.toString(16)}` }; };
const transfer = (token: string, from: string, to: string, amount: bigint): RawLog => ({ address: token, topics: [TRANSFER, pad(from), pad(to)], data: `0x${word(amount)}`, logIndex: `0x${(++logIndex).toString(16)}`, transactionHash: '0x02', blockNumber: '0x1' });
const [v3, , v4, v2, sync, curve] = SWAP_EVENTS as unknown as AbiEvent[], root = (price: number) => BigInt(Math.round(Math.sqrt(price) * 2 ** 48)) * 2n ** 48n;
/** A trade in a v3 pool of dollars (coin 0) and ETH (coin 1), and the price it leaves behind, in ETH per dollar. */
const trade = (tx: string, index: number, dollars: bigint, eth: bigint, price: number, address = POOL) => log(v3!, { sender: BOT, recipient: BOT, amount0: dollars, amount1: eth, sqrtPriceX96: root(price), liquidity: 1n, tick: 0 }, address, tx, index);
const who = (names: Record<string, string>) => async (hash: string) => names[hash] ?? null;
const sandwich = () => [trade('0x01', 1, 400_000n, -99_000n, 0.245), trade('0x02', 2, 72_000n, -17_600n, 0.2445), trade('0x03', 4, -390_000n, 98_000n, 0.25)];

describe('a bot trading around a swap (rule 26)', () => {
  it('counts what the moved price took, not the pool’s fee or the swap’s own effect', async () => {
    const attack = await findAttack('0x02', readTrades(sandwich()), who({ '0x01': BOT, '0x03': BOT }));
    // The bot pushed the price from 0.25 to 0.245 first: 17,600 should have been 17,600 × 0.25 / 0.245.
    expect(attack).toEqual({ bot: BOT, before: '0x01', after: '0x03', short: [{ paid: 17_600n, amount: 359n }] });
  });
  it('needs the same trader on both sides, close by, and in the right directions', async () => {
    const trades = (logs: BlockLog[]) => findAttack('0x02', readTrades(logs), who({ '0x01': BOT, '0x03': BOT, '0x05': W })), [first, mine, last] = sandwich() as [BlockLog, BlockLog, BlockLog];
    expect(await trades([mine, last])).toBeNull(); expect(await trades([first, mine])).toBeNull();
    expect(await trades([{ ...first, transactionHash: '0x05' }, mine, last])).toBeNull();
    expect(await trades([first, mine, { ...last, transactionIndex: '0x9' }])).toBeNull();
    // Someone who buys on both sides is only trading.
    expect(await trades([first, mine, trade('0x03', 4, 390_000n, -98_000n, 0.24)])).toBeNull();
    // Nobody can say who sent it: no accusation.
    expect(await findAttack('0x02', readTrades(sandwich()), async () => null)).toBeNull();
  });
  it('reads pools that tell only amounts, against the rate the bot got first', async () => {
    const swap = (tx: string, index: number, sold: number, given: bigint, got: bigint) => log(curve!, { buyer: BOT, sold_id: BigInt(sold), tokens_sold: given, bought_id: BigInt(1 - sold), tokens_bought: got }, POOL, tx, index);
    const attack = await findAttack('0x02', readTrades([swap('0x01', 1, 0, 1_000_000n, 999_000n), swap('0x02', 2, 0, 500_000n, 498_000n), swap('0x03', 3, 1, 999_000n, 1_001_000n)]), who({ '0x01': BOT, '0x03': BOT }));
    expect(attack!.short).toEqual([{ paid: 498_000n, amount: 1_500n }]);
  });
  it('takes the price of a v2 pool from its balances, and turns v4 amounts around', () => {
    const logs = [log(sync!, { reserve0: 1_000n, reserve1: 500n }, POOL), log(v2!, { sender: W, amount0In: 100n, amount1In: 0n, amount0Out: 0n, amount1Out: 49n, to: W }, POOL), log(v4!, { id: pad('0x7'), sender: W, amount0: -100n, amount1: 49n, sqrtPriceX96: root(4), liquidity: 1n, tick: 0, fee: 100 }, POOL)];
    expect(readTrades(logs).map(({ pool, a, b, price }) => ({ pool, a, b, price }))).toEqual([{ pool: POOL, a: 100n, b: -49n, price: 0.5 }, { pool: `${POOL}:${pad('0x7')}`, a: 100n, b: -49n, price: 4 }]);
    expect(poolsOf(logs)!.address).toEqual([POOL]); expect(poolsOf([transfer(USDC, W, BOT, 1n)])).toBeNull();
  });
});

describe('what a swap between pegged coins would have accepted', () => {
  const call = (...words: bigint[]) => `0x12345678${words.map(word).join('')}`;
  it('is the lowest amount in the call that is just under what came', () => {
    expect(allowedLoss(call(1_000_000n, 999_000n, 32n), 1_000_000n, 1_000_000n - 100n)).toBeCloseTo(0.0009, 6);
    // A call wrapped in another call does not start on a round place.
    expect(allowedLoss(`0x12345678${word(64n)}abcdef01${word(998_000n)}`, 5n, 1_000_000n)).toBeCloseTo(0.002, 9);
  });
  it('or the most it would have paid; and unknown when no number looks like a limit', () => {
    expect(allowedLoss(call(7n, 1_005_000n), 1_000_000n, 3n)).toBeCloseTo(0.005, 9);
    expect(allowedLoss(call(1_000_000n, 500_000n), 1_000_000n, 999_990n)).toBeNull(); expect(allowedLoss('0x', 1n, 1n)).toBeNull();
  });
  it('tells the amount a router expected from the limit under it', () => {
    // Expected 10,000 and got exactly that; the limit is 0.05% under it. The 1% belongs to an inner call.
    expect(allowedLoss(call(5n, 10_000_000_000n, 9_995_000_000n, 9_900_000_000n), 5n, 10_000_000_000n)).toBeCloseTo(0.0005, 9);
    // The price moved until the limit was almost used up: the result stands just above it, the expected amount just above both.
    expect(allowedLoss(call(5n, 10_000_000_000n, 9_999_900_000n, 9_900_000_000n), 5n, 9_999_900_300n)).toBeCloseTo(0.00001, 9);
    // The amount to receive was fixed, and the most to pay stands 0.1% above.
    expect(allowedLoss(call(9_999_999_990n, 7_007_000_000n), 7_000_000_000n, 10_000_000_000n)).toBeCloseTo(0.001, 9);
    // Nothing else near: it had to be exactly this amount.
    expect(allowedLoss(call(5n, 10_000_000_000n), 5n, 10_000_000_000n)).toBe(0);
  });
  it('knows which coins are meant to be worth the same', () => {
    expect([USDC, USDT].map(t => peggedTo('Ethereum', t))).toEqual(['USD', 'USD']); expect(peggedTo('Ethereum', 'native')).toBe('ETH'); expect(peggedTo('Ethereum', WETH)).toBe('ETH');
    expect(peggedTo('Ethereum', '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c')).toBe('EUR'); expect(peggedTo('Ethereum', BOT)).toBeNull();
  });
});

const tx = (logs: RawLog[], from = W): ChainTx => ({ network: 'ethereum', hash: '0x02', block: 1, index: 2, timestamp: SEP + DAY, tx: { hash: '0x02', from, to: BOT, value: '0x0', input: '0x', transactionIndex: '0x2', blockNumber: '0x1' }, receipt: { transactionHash: '0x02', status: '0x1', gasUsed: '0x0', logs, blockNumber: '0x1', transactionIndex: '0x2', from, to: BOT } });
describe('checking one of the wallet’s swaps', () => {
  const asked: string[] = [], rpc = { call: async (method: string, params: unknown[]) => { asked.push(method); return method === 'eth_getLogs' ? sandwich() : { to: params[0] === '0x02' ? W : BOT }; } } as unknown as Rpc;
  const ctx: SwapCheckContext = { network: 'ethereum', wallet: W, rpc, wrappedNative: WETH, callData: async () => `0x12345678${word(71_900n)}`, units: async (_t, raw) => Number(raw), pegged: () => false }, logs = [transfer(USDC, W, POOL, 72_000n), transfer(WETH, POOL, W, 17_600n), sandwich()[1]!];
  it('names the bot, its two transactions and the coin that was missing', async () => {
    expect(await checkSwap(tx(logs), [{ token: USDC, amount: -72_000 }, { token: WETH, amount: 17_600 }], ctx)).toEqual({ looked: true, attack: { bot: BOT, before: '0x01', after: '0x03', lost: [{ token: WETH, amount: 359 }] } });
  });
  it('asks nothing for a deposit, for somebody else’s transaction, or where no bot can look', async () => {
    asked.length = 0; expect(await checkSwap(tx(logs), [{ token: USDC, amount: -72_000 }], ctx)).toBeNull(); expect(await checkSwap(tx(logs, BOT), [{ token: USDC, amount: -1 }, { token: WETH, amount: 1 }], ctx)).toBeNull();
    expect(await checkSwap(tx(logs), [{ token: USDC, amount: -72_000 }, { token: WETH, amount: 17_600 }], { ...ctx, network: 'arbitrum' })).toEqual({ looked: false }); expect(asked).toEqual([]);
  });
  it('reads the limit only for coins pegged to the same thing', async () => {
    const even = [transfer(USDC, W, POOL, 72_010n), transfer(USDT, POOL, W, 72_000n)], moves = [{ token: USDC, amount: -72_010 }, { token: USDT, amount: 72_000 }];
    expect((await checkSwap(tx(even), moves, { ...ctx, pegged: () => true }))!.allowed).toBeCloseTo(100 / 72_000, 9); expect(await checkSwap(tx(even), moves, ctx)).toEqual({ looked: false });
  });
});

describe('their lines on the statement', () => {
  const key = (l: string, t: string) => holdingKey('ethereum', l, t), locations = new Map<string, Location>([['rysk:1', { id: 'rysk:1', label: 'Money locked behind option 1', protocol: 'Rysk', kind: 'held' }]]);
  const event = (day: number, category: InterpretedTx['category'], deltas: [string, string, number][], extra: Partial<InterpretedTx> = {}): InterpretedTx => ({ network: 'ethereum', hash: `0x${day}`, block: day, index: 0, timestamp: SEP + day * DAY, category, deltas: new Map(deltas.map(([l, t, v]) => [key(l, t), v])), rates: [], opened: [], notes: [], ...extra });
  const month = (events: InterpretedTx[], held: [string, string, number][]) => {
    const prices: PriceBook = { gaps: [], rateSources: {}, price: (_n, t) => t === WETH ? 4_000 : 1, rate: () => null }, r = rebuildNetwork({ network: 'ethereum', events, holdings: new Map(held.map(([l, t, v]) => [key(l, t), v])), anchorTime: OCT, boundaries: [SEP], prices, anchorRates: new Map(), rateLinks: new Map(), locations });
    return { r, ...buildStatement({ months: [{ month: '2026-09', opening: r.snapshots[0]!.valueUsd, closing: r.snapshots.at(-1)!.valueUsd, end: OCT }], results: [r], pairs: [], prices, locations, symbol: (_n, t) => t }) };
  };
  it('parts the bot’s take from the rest of the swap cost', () => {
    const { r, months: [m] } = month([event(3, 'Swap', [['wallet', USDC, -8_020], ['wallet', WETH, 1.98]], { attack: { bot: BOT, before: '0x1', after: '0x3', lost: [{ token: WETH, amount: 0.02 }] } })], [['wallet', WETH, 1.98]]);
    // Paid 8,020 for 7,920: 80 went to the bot, 20 is the cost of the swap.
    expect(m!.lines).toMatchObject({ mev: -80, 'swap-cost': -20 }); expect(m!.totals.realized).toBe(-100); expect(m!.lines['not-classified']).toBeUndefined(); expect(r.ledger[0]!.attack).toEqual({ bot: BOT, before: '0x1', after: '0x3', usd: 80 });
  });
  it('an option: the premium is income, the locked money stays yours, and the buyer’s pay-out is a loss', () => {
    const sold = event(3, 'Position', [['wallet', USDC, -1_993], ['rysk:1', USDC, 2_000]], { option: 'sold' }), open = month([sold], [['rysk:1', USDC, 2_000]]);
    expect(open.months[0]!.lines).toEqual({ 'option-premium': 7 }); expect(open.positions.find(p => p.location === 'rysk:1')).toMatchObject({ protocol: 'Rysk', closing: 2_000, paidIn: 2_000, difference: 0 });
    const ended = month([sold, event(9, 'Position', [['wallet', USDC, 1_600], ['rysk:1', USDC, -2_000]], { option: 'ended' })], [['wallet', USDC, 1_600]]);
    expect(ended.months[0]!.lines).toEqual({ 'option-premium': 7, 'option-settlement': -400 }); expect(ended.months[0]!.totals).toMatchObject({ operatingIncome: 7, realized: -400, netIncome: -393, unseen: 0 });
  });
});

describe('money locked behind options at Rysk', () => {
  const c = deployments.ethereum.contracts;
  const lock = log(deposited, { asset: USDC, owner: W, from: W, vault: 1n, amount: 2_000_000_000n }, c.ControllerLogic), end = log(settled, { owner: W, series: BOT, recipient: W, collateralPayout: 1_600_000_000n, strikePayout: 0n, vault: 1n, kind: 0n }, c.Controller);
  const vault = (balances: bigint[]) => encodeFunctionResult({ abi: ryskAbi, functionName: 'getVaultWithDetails', result: [{ shorts: [], longs: [], collateral: balances.map(() => USDC as Hex), quantities: [], longAmounts: [], balances }, 0n, 0n] });
  it('reads whose vault it is from the events, on its own contracts only', () => {
    expect(optionMoves('ethereum', [lock, end], W)).toEqual([{ vault: '1', kind: 'locked', token: USDC, amount: 2_000_000_000n }, { vault: '1', kind: 'settled' }]);
    expect(optionMoves('ethereum', [lock], BOT)).toEqual([]); expect(optionMoves('ethereum', [{ ...lock, address: BOT }], W)).toEqual([]); expect(optionMoves('base', [lock], W)).toEqual([]);
  });
  it('reads what a vault keeps, and never takes a failed read for an empty vault', () => {
    expect(vaultCoins({ success: true, data: vault([1_500n, 500n]) } as never)).toEqual(new Map([[USDC, 2_000n]])); expect(vaultCoins({ success: false } as never)).toBeNull(); expect(vaultCoins({ success: true, data: '0x' } as never)).toBeNull();
  });
  const reads = { token: async (a: string) => ({ address: a, symbol: a === USDC ? 'USDC' : 'X', decimals: 6 }), eulerVault: async () => null, eulerDebtVault: async () => null, aaveUnderlying: async () => null, cometBase: async () => null, erc4626Asset: async () => null, optionVault: async () => new Map([[USDC, 2_000_000_000n]]) } as unknown as ChainReads;
  const read = (logs: RawLog[]) => interpretTransaction(tx(logs), { wallet: W, network: 'ethereum', reads, wrappedNative: WETH, isSpam: () => false, locations: new Map(), rateLinks: new Map() });
  it('moves the coins into the option when it is sold, and out of it when it ends', async () => {
    const sold = await read([transfer(USDC, W, c.MarginPool, 2_000_000_000n), lock, transfer(USDC, c.mmarket, W, 6_000_000n)]);
    expect(sold).toMatchObject({ category: 'Position', option: 'sold' }); expect(sold.deltas.get(holdingKey('ethereum', 'wallet', USDC))).toBeCloseTo(-1_994, 6); expect(sold.deltas.get(holdingKey('ethereum', 'rysk:1', USDC))).toBe(2_000);
    const ended = await read([transfer(USDC, c.MarginPool, W, 1_600_000_000n), end]); expect(ended.option).toBe('ended'); expect(ended.deltas.get(holdingKey('ethereum', 'rysk:1', USDC))).toBe(-2_000);
  });
});

describe('the loss log', () => {
  const T = Date.UTC(2026, 8, 5) / 1000, row = (hash: string, line: LedgerRow['line'], principalUsd: number, extra: Partial<LedgerRow> = {}): LedgerRow => ({ network: 'ethereum', hash, time: T, category: 'Swap', valueUsd: principalUsd, principalUsd, changes: [], notes: [], line, ...extra });
  it('splits what a bot took from what the swap cost, and never counts it twice', () => {
    const log = lossLog([row('0xa', 'swap-cost', -130, { attack: { bot: '0xb', before: '0x1', after: '0x2', usd: 100 }, gasUsd: 4, looked: true, allowed: 0.001, changes: [{ location: 'wallet', token: '0xc', amount: -50_000, usd: -50_000 }] }), row('0xb', 'swap-cost', 12, { looked: false }), row('0xc', 'money-out', -900)], [], r => r.hash, new Map());
    expect(log.kinds).toEqual([{ month: '2026-09', line: 'gas', losses: 1, lost: -4, gained: 0 }, { month: '2026-09', line: 'mev', losses: 1, lost: -100, gained: 0 }, { month: '2026-09', line: 'swap-cost', losses: 1, lost: -30, gained: 12 }]);
    expect(log.events.map(e => [e.line, e.usd, e.allowedPercent])).toEqual([['mev', -100, 0.1], ['swap-cost', -30, 0.1], ['gas', -4, 0.1]]);
    // A limit of 0.1% on 50,000 could have cost 50. One of the two swaps went through pools that can be read.
    expect(log.swaps).toEqual([{ month: '2026-09', swaps: 2, checked: 1, read: 1, loose: 1, couldLoseUsd: 50 }]);
  });
  it('lists the ten largest of a month and still counts the rest', () => {
    const log = lossLog(Array.from({ length: 14 }, (_, i) => row(`0x${i}`, 'swap-cost', -(i + 1))), [], r => r.hash, new Map());
    expect(log.events).toHaveLength(10); expect(log.events[0]!.usd).toBe(-14); expect(log.kinds[0]).toMatchObject({ losses: 14, lost: -105 });
  });
});
