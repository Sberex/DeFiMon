import parameters from '../../config/config.json' with { type: 'json' };
import { decodeEventLog, encodeEventTopics, parseAbi, type Hex } from 'viem';
import type { NetworkId } from '../../src/types.js';
import type { Rpc } from './rpc.js';
import type { ChainTx, InterpretedTx, RawLog } from './types.js';
/**
 * Sandwich attacks on the wallet's swaps (DeFiMon Manifest rule 26): a bot trades in the same pool right before and right
 * after the swap, so the wallet buys at a price the bot has just moved. Only events are read: the pools of the wallet's
 * own transaction, and what else happened in them in the same block.
 */
export const SWAP_EVENTS = parseAbi([
  // Uniswap v3 and its copies, PancakeSwap v3, Uniswap v4: the event carries the price after the trade.
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick)',
  'event Swap(address indexed sender, address indexed recipient, int256 amount0, int256 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint128 protocolFeesToken0, uint128 protocolFeesToken1)',
  'event Swap(bytes32 indexed id, address indexed sender, int128 amount0, int128 amount1, uint160 sqrtPriceX96, uint128 liquidity, int24 tick, uint24 fee)',
  // Uniswap v2 and its copies: `Sync` tells the pool's balances after the trade.
  'event Swap(address indexed sender, uint256 amount0In, uint256 amount1In, uint256 amount0Out, uint256 amount1Out, address indexed to)',
  'event Sync(uint112 reserve0, uint112 reserve1)',
  // Curve, Fluid and Balancer: amounts only.
  'event TokenExchange(address indexed buyer, int128 sold_id, uint256 tokens_sold, int128 bought_id, uint256 tokens_bought)',
  'event Swap(bool swap0to1, uint256 amountIn, uint256 amountOut, address to)',
  'event Swap(bytes32 indexed poolId, address indexed tokenIn, address indexed tokenOut, uint256 amountIn, uint256 amountOut)',
]);
const TOPICS = new Set(SWAP_EVENTS.map(e => encodeEventTopics({ abi: [e] })[0]!.toLowerCase()));
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';
/** Networks where bots can see a transaction before it is in a block. The others keep their waiting transactions to themselves. */
export const ATTACKED_NETWORKS: NetworkId[] = ['ethereum', 'bsc', 'avalanche'];
/** How many transactions away in the block a bot's trade still counts as right before or right after. */
export const NEAR: number = parameters.manifest.attackDistance;
/** A log as `eth_getLogs` returns it. */
export interface BlockLog extends RawLog { transactionIndex: string }
/** One trade in a pool. `a` and `b` are what the pool received (+) or paid (−) of its two coins; `price` is b for one a after it, where the pool says so. */
export interface Trade { pool: string; hash: string; index: number; a: bigint; b: bigint; price: number | null }
export function readTrades(logs: BlockLog[]): Trade[] {
  const out: Trade[] = [], balances = new Map<string, number>(), root = (x: bigint) => (Number(x) / 2 ** 96) ** 2;
  for (const l of [...logs].sort((x, y) => Number(x.logIndex) - Number(y.logIndex))) {
    if (!TOPICS.has(l.topics[0]?.toLowerCase() ?? '')) continue;
    let e; try { e = decodeEventLog({ abi: SWAP_EVENTS, topics: l.topics as [Hex, ...Hex[]], data: l.data as Hex }); } catch { continue; }
    const x = e.args as unknown as Record<string, bigint> & { id?: string; poolId?: string; tokenIn?: string; tokenOut?: string; swap0to1?: boolean }, address = l.address.toLowerCase();
    if (e.eventName === 'Sync') { if (x.reserve0) balances.set(address, Number(x.reserve1) / Number(x.reserve0)); continue; }
    const add = (a: bigint, b: bigint, price: number | null = null, part = '') => { if (a && b && a > 0n !== b > 0n) out.push({ pool: address + part, hash: l.transactionHash.toLowerCase(), index: Number(l.transactionIndex), a, b, price }); };
    if (e.eventName === 'TokenExchange') { const up = x.sold_id! < x.bought_id!; add(up ? x.tokens_sold! : -x.tokens_bought!, up ? -x.tokens_bought! : x.tokens_sold!, null, `:${up ? `${x.sold_id}-${x.bought_id}` : `${x.bought_id}-${x.sold_id}`}`); }
    else if (x.amount0In !== undefined) add(x.amount0In - x.amount0Out!, x.amount1In! - x.amount1Out!, balances.get(address) ?? null);
    else if (x.id !== undefined) add(-x.amount0!, -x.amount1!, root(x.sqrtPriceX96!), `:${x.id}`);
    else if (x.sqrtPriceX96 !== undefined) add(x.amount0!, x.amount1!, root(x.sqrtPriceX96));
    else { const up = x.poolId === undefined ? x.swap0to1! : x.tokenIn!.toLowerCase() < x.tokenOut!.toLowerCase(); add(up ? x.amountIn! : -x.amountOut!, up ? -x.amountOut! : x.amountIn!, null, x.poolId === undefined ? '' : `:${x.poolId}:${[x.tokenIn, x.tokenOut].map(t => t!.toLowerCase()).sort().join('-')}`); }
  }
  return out;
}
/** What to ask of the block: the pools the transaction traded in. Null when it traded in none that can be read. */
export function poolsOf(logs: RawLog[]): { address: string[]; topics: [string[]] } | null {
  const address = [...new Set(logs.filter(l => TOPICS.has(l.topics[0]?.toLowerCase() ?? '')).map(l => l.address.toLowerCase()))];
  return address.length ? { address, topics: [[...TOPICS]] } : null;
}
export interface Attack { /** The bot's contract, or its own address. */ bot: string; before: string; after: string; /** What the swap brought too little of: raw amounts of the coins the wallet's trade paid out. */ short: { paid: bigint; amount: bigint }[] }
/**
 * The attack on transaction `hash`, or null. `actor` names who is behind another transaction in the block. The loss is the
 * part of the price the bot had moved: from the price the pool went back to after the bot was done, where the pool tells
 * its price; else against the rate the bot itself got first, which can only understate it.
 */
export async function findAttack(hash: string, trades: Trade[], actor: (hash: string) => Promise<string | null>): Promise<Attack | null> {
  let found: Omit<Attack, 'short'> | null = null; const short: Attack['short'] = [];
  for (const [at, mine] of trades.entries()) {
    if (mine.hash !== hash) continue;
    const near = (t: Trade) => t.pool === mine.pool && t.hash !== hash && Math.abs(t.index - mine.index) <= NEAR, way = mine.a > 0n;
    const first = trades.slice(0, at).filter(t => near(t) && t.a > 0n === way), last = trades.slice(at + 1).filter(t => near(t) && t.a > 0n !== way);
    if (!first.length || !last.length) continue;
    const names = new Map(await Promise.all([...new Set([...first, ...last].map(t => t.hash))].map(async h => [h, await actor(h)] as const)));
    const back = last.find(t => names.get(t.hash) && first.some(f => names.get(f.hash) === names.get(t.hash))); if (!back) continue;
    const bot = names.get(back.hash)!, front = first.find(f => names.get(f.hash) === bot)!, moved = trades.slice(0, at).filter(t => t.pool === mine.pool).at(-1)!.price, normal = last.filter(t => names.get(t.hash) === bot).at(-1)!.price;
    const [given, paid] = way ? [mine.a, -mine.b] : [mine.b, -mine.a], rate = (t: Trade) => way ? Number(-t.b) / Number(t.a) : Number(-t.a) / Number(t.b);
    const lost = moved && normal ? Number(paid) * (way ? normal / moved - 1 : moved / normal - 1) : Number(given) * rate(front) - Number(paid);
    if (!(lost > 0) || lost > Number(paid)) continue;
    found ??= { bot, before: front.hash, after: back.hash }; short.push({ paid, amount: BigInt(Math.round(lost)) });
  }
  return found && { ...found, short };
}
/** Two amounts this close are the same amount: interest or rounding moved the last digits. */
const SAME = 1e-6;
/** A limit people set is a round one: 0.001%, 0.05%, 1%. */
const round = (share: number) => { const steps = share * 1e5; return steps > 0.9 && Math.abs(steps - Math.round(steps)) < 0.02; };
/**
 * How much worse a swap could have ended without failing, as a share of the amount: read from the numbers in its input,
 * whatever the router. The least it accepts stands just below what came in, or the most it pays just above what went out.
 * Routers also write down the amount they expect. When a number equals the result, it is that one or the limit itself, and
 * the numbers around it tell which.
 */
export function allowedLoss(input: string, paid: bigint, got: bigint): number | null {
  const data = input.replace(/^0x/, '').toLowerCase(), numbers = new Set<bigint>(), gap = (x: bigint, y: bigint) => Number(x - y) / Number(y);
  for (let i = 8; i + 64 <= data.length; i += 2) if (data.startsWith('000000000000000000000000', i)) { const x = BigInt(`0x${data.slice(i, i + 64)}`); if (x && (Math.abs(gap(x, got)) <= 0.021 || Math.abs(gap(x, paid)) <= 0.021)) numbers.add(x); }
  const list = [...numbers], same = (x: bigint, y: bigint) => Math.abs(gap(x, y)) <= SAME;
  const least = list.filter(x => x <= got && gap(x, got) >= -0.021 && (same(x, got) || !same(x, paid))).sort((a, b) => a > b ? -1 : 1);
  const most = list.filter(x => x > paid && gap(x, paid) <= 0.021 && !same(x, paid) && !same(x, got)).sort((a, b) => a < b ? -1 : 1)[0];
  const first = least[0], pays = most === undefined ? null : gap(most, paid); if (first === undefined) return pays;
  if (!same(first, got)) return -gap(first, got);
  // The amount it expected stands just above a limit that was used up; a limit stands a round share below an expected amount.
  const expected = list.filter(x => x > got && gap(x, got) <= 2e-5).map(x => -gap(first, x)).find(round); if (expected !== undefined) return expected;
  const under = least.map(x => -gap(x, first)).find(round); if (under !== undefined) return under;
  return pays !== null && (round(pays) || !list.some(x => same(x, paid))) ? pays : -gap(first, got) || 0;
}

export interface SwapCheckContext {
  network: NetworkId; wallet: string; rpc: Rpc; wrappedNative: string;
  callData: (hash: string) => Promise<string | null>; units: (token: string, raw: bigint) => Promise<number>;
  /** Both coins should be worth the same, whatever the market does (two dollar coins, two forms of ETH). */ pegged: (a: string, b: string) => boolean;
}
export interface SwapCheck { /** The pools of the swap could be looked at. */ looked: boolean; attack?: NonNullable<InterpretedTx['attack']>; allowed?: number }
const raws = (logs: RawLog[], token: string) => logs.filter(l => l.address === token && l.topics[0] === TRANSFER && l.topics.length === 3 && l.data.length === 66).map(l => BigInt(l.data));
/** Everything there is to find out about the swap in one of the wallet's own transactions. Null when nothing was swapped. */
export async function checkSwap(t: ChainTx, deltas: { token: string; amount: number }[], ctx: SwapCheckContext): Promise<SwapCheck | null> {
  const given = deltas.filter(d => d.amount < 0), received = deltas.filter(d => d.amount > 0); if (t.tx.from !== ctx.wallet || t.receipt.status !== '0x1' || !given.length || !received.length) return null;
  const logs = t.receipt.logs, query = ATTACKED_NETWORKS.includes(ctx.network) ? poolsOf(logs) : null, out: SwapCheck = { looked: !!query };
  if (query) {
    const block = `0x${t.block.toString(16)}`, found = await ctx.rpc.call<BlockLog[]>('eth_getLogs', [{ fromBlock: block, toBlock: block, ...query }]);
    const attack = await findAttack(t.hash, readTrades(found), async hash => { const x = await ctx.rpc.call<{ to: string | null } | null>('eth_getTransactionByHash', [hash]); return x?.to?.toLowerCase() ?? null; });
    // The pool's event has no coin in it: the transfer of the same amount says which one it paid out.
    if (attack) out.attack = { bot: attack.bot, before: attack.before, after: attack.after, lost: await Promise.all(attack.short.map(async s => { const token = logs.find(l => l.topics[0] === TRANSFER && l.data.length === 66 && BigInt(l.data) === s.paid)?.address ?? ctx.wrappedNative; return { token, amount: await ctx.units(token, s.amount) }; })) };
  }
  // An attacked swap ended at its limit, so the numbers no longer show what it allowed.
  if (!out.attack && given.length === 1 && received.length === 1 && ctx.pegged(given[0]!.token, received[0]!.token)) {
    // The raw amount of the transfer behind each side (a loan's balance also grows by its interest in the same transaction).
    const raw = async (d: { token: string; amount: number }) => { let best: bigint | null = null, off = 0.0002; for (const x of raws(logs, d.token)) { const gap = Math.abs(await ctx.units(d.token, x) / Math.abs(d.amount) - 1); if (gap < off) { off = gap; best = x; } } return best; };
    const [paid, got] = await Promise.all([raw(given[0]!), raw(received[0]!)]), input = paid && got ? await ctx.callData(t.hash) : null, allowed = input ? allowedLoss(input, paid!, got!) : null;
    if (allowed !== null) out.allowed = allowed;
  }
  return out;
}
