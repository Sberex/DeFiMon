import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeEventTopics, encodeFunctionResult, multicall3Abi, parseAbi, parseAbiItem, toHex, zeroAddress, type AbiEvent, type Address, type Hex } from 'viem';
import type { PoolPosition } from '../src/pools';
import type { Lines } from '../src/manifest';
import { reportProblems } from '../src/manifest-checks';
import { describeHolding, poolContract } from '../server/protocol-descriptions';
import type { ChainClient } from '../server/rpc';
import type { ChainReads } from '../server/tx-history/chain-reads';
import { interpretTransaction } from '../server/tx-history/interpret';
import type { PriceBook } from '../server/tx-history/prices';
import { classifyContract } from '../server/tx-history/protocols';
import { rebuildNetwork } from '../server/tx-history/rebuild';
import { buildReport } from '../server/tx-history/report';
import { holdingKey, splitKey, type ChainTx, type InterpretedTx, type Location, type RawLog } from '../server/tx-history/types';
import { closingRows, openYieldbasis } from '../server/tx-history/yieldbasis';

/** Yieldbasis in History (docs/amms/yieldbasis-specification.md, acceptance tests 8 to 10): a small chain with three markets. */
const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, part = (name: string) => poolContract('yieldbasis', 'market', name, 'ethereum') as Address;
const W = '0x5ca1ab1e0000000000000000000000000000beef' as Address, VAULT = at(0xbbbb), SAVINGS = at(0xcccc), ZAP = at(0xdddd), FRIEND = at(0xeeee);
const CBBTC = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf' as Address, WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2' as Address, STABLE = '0xf939e0a03fb07f59a73314e73794be0e57ac1b4e' as Address, YB = part('yb'), VE = part('votingEscrow');
/** Markets 0 and 1 take cbBTC, market 2 takes WETH. */
const markets = [CBBTC, CBBTC, WETH].map((asset, i) => ({ asset, decimals: asset === CBBTC ? 8 : 18, pool: at(0x100 + i), share: at(0x200 + i), gauge: at(0x300 + i) }));
const abi = parseAbi([
  'function market_count() view returns(uint256)', 'function markets(uint256) view returns(address,address,address,address,address,address,address)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)', 'function STABLECOIN() view returns(address)', 'function balanceOf(address) view returns(uint256)', 'function asset() view returns(address)',
  'function preview_emergency_withdraw(uint256) view returns(uint256,int256)', 'function pricePerShare() view returns(uint256)', 'function previewRedeem(uint256) view returns(uint256)', 'function convertToAssets(uint256) view returns(uint256)', 'function preview_claim(address,address) view returns(uint256)', 'function preview_claim(address,uint256,bool) view returns(address[],uint256[])',
  'function latestAnswer() view returns(int256)', 'function user_to_vault(address) view returns(address)', 'function crvusd_vault() view returns(address)', 'function locked(address) view returns(int256,uint256)', 'function recipient_to_cliff(address) view returns(address)',
]);
const units = (n: number, decimals = 18) => BigInt(Math.round(n * 1e8)) * 10n ** BigInt(decimals) / 10n ** 8n;
/** What the chain says from one block on. Keys: `<token>:<owner>` for balances, `<market>:<owner>` for waiting YB. */
interface World { balance?: Record<string, number>; waiting?: Record<string, number>; perShare?: Partial<Record<number, number>>; fees?: [number, number][]; locked?: number; vault?: boolean; savingsWorth?: number }
const DAY = 86_400, NOV = Date.UTC(2026, 10, 1) / 1000, DEC = Date.UTC(2026, 11, 1) / 1000, END = Date.UTC(2026, 11, 24) / 1000, blockOf = (time: number) => Math.floor((time - NOV) / 12) + 26_000_000;
class Chain {
  steps: { block: number; world: World }[] = [];
  constructor(first: World = {}) { this.steps.push({ block: 0, world: first }); }
  /** From this time on, what is named here is different. */
  from(time: number, change: World) { const last = this.steps.at(-1)!.world; this.steps.push({ block: blockOf(time), world: { ...last, ...change, balance: { ...last.balance, ...change.balance }, waiting: { ...last.waiting, ...change.waiting }, perShare: { ...last.perShare, ...change.perShare } } }); }
  at(block: bigint) { return this.steps.filter(s => s.block <= Number(block)).at(-1)!.world; }
  asked = 0;
  answer(t: string, fn: string, args: readonly unknown[], block: bigint): unknown {
    const w = this.at(block), i = markets.findIndex(m => [m.pool, m.share, m.gauge].includes(t as Address)), first = String(args[0]).toLowerCase();
    if (fn === 'market_count') return 3n; if (fn === 'markets') { const m = markets[Number(args[0])]!; return [m.asset, m.pool, zeroAddress, m.share, zeroAddress, zeroAddress, m.gauge]; }
    if (fn === 'symbol') return t === WETH ? 'WETH' : 'cbBTC'; if (fn === 'decimals') return t === WETH ? 18 : 8; if (fn === 'STABLECOIN' || fn === 'asset') return STABLE; if (fn === 'latestAnswer') return 10n ** 8n;
    if (fn === 'user_to_vault') return w.vault === undefined ? zeroAddress : VAULT; if (fn === 'crvusd_vault') return SAVINGS; if (fn === 'recipient_to_cliff') return zeroAddress; if (fn === 'locked') return [units(w.locked ?? 0), 0n];
    if (fn === 'preview_emergency_withdraw') return [units(Number(args[0]) / 1e18 * (w.perShare?.[i] ?? 1), markets[i]!.decimals), 0n]; if (fn === 'pricePerShare') return 10n ** 18n; if (fn === 'previewRedeem') return args[0]; if (fn === 'convertToAssets') return units(Number(args[0]) / 1e18 * (w.savingsWorth ?? 1));
    if (fn === 'preview_claim') return args.length === 3 ? [(w.fees ?? []).map(([m]) => markets[m]!.share), (w.fees ?? []).map(([, n]) => units(n))] : units(w.waiting?.[`${i}:${String(args[1]).toLowerCase()}`] ?? 0);
    if (fn === 'balanceOf') return units(w.balance?.[`${t}:${first}`] ?? 0);
    return null;
  }
  client = { call: async ({ data, blockNumber }: { data: Hex; blockNumber: bigint }) => {
    this.asked++; const calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { target: Address; callData: Hex }[];
    return { data: encodeAbiParameters(multicall3Abi[0].outputs, [calls.map(c => { const { functionName, args = [] } = decodeFunctionData({ abi, data: c.callData }), v = this.answer(c.target.toLowerCase(), functionName, args, blockNumber); return v === null ? { success: false, returnData: '0x' as Hex } : { success: true, returnData: encodeFunctionResult({ abi: abi.filter(x => x.name === functionName && x.inputs.length === args.length), functionName, result: v } as never) }; })]) };
  } } as unknown as ChainClient;
}
const log = (address: string, event: string, args: Record<string, unknown>): RawLog => {
  const item = parseAbiItem(`event ${event}` as never) as AbiEvent, rest = item.inputs.filter(i => !i.indexed);
  return { address, topics: encodeEventTopics({ abi: [item], eventName: item.name, args } as never) as string[], data: encodeAbiParameters(rest, rest.map(i => args[i.name!]) as never), logIndex: '0x0', transactionHash: '0x', blockNumber: '0x1' };
};
const move = (token: string, from: string, to: string, value: bigint) => log(token, 'Transfer(address indexed from, address indexed to, uint256 value)', { from, to, value });
const put = (vault: string, owner: string, assets: bigint, shares: bigint) => log(vault, 'Deposit(address indexed sender, address indexed owner, uint256 assets, uint256 shares)', { sender: owner, owner, assets, shares });
const take = (vault: string, owner: string, receiver: string, assets: bigint, shares: bigint) => log(vault, 'Withdraw(address indexed sender, address indexed receiver, address indexed owner, uint256 assets, uint256 shares)', { sender: owner, receiver, owner, assets, shares });
const coins = (m: number, n: number) => units(n, markets[m]!.decimals);
/** Coins into a market for shares, and out of it. The coins come from `payer`. */
const deposit = (m: number, owner: string, n: number, shares = n, payer: string = owner) => [move(markets[m]!.asset, payer, markets[m]!.share, coins(m, n)), move(markets[m]!.share, zeroAddress, owner, units(shares)), put(markets[m]!.share, owner, coins(m, n), units(shares))];
const withdraw = (m: number, owner: string, n: number, shares = n, receiver: string = owner) => [move(markets[m]!.share, owner, zeroAddress, units(shares)), move(markets[m]!.asset, markets[m]!.share, receiver, coins(m, n)), take(markets[m]!.share, owner, receiver, coins(m, n), units(shares))];
const stake = (m: number, n: number, owner: string = W, payer: string = owner) => [move(markets[m]!.share, payer, markets[m]!.gauge, units(n)), move(markets[m]!.gauge, zeroAddress, owner, units(n)), put(markets[m]!.gauge, owner, units(n), units(n))];
const unstake = (m: number, n: number, receiver: string = W) => [move(markets[m]!.gauge, W, zeroAddress, units(n)), move(markets[m]!.share, markets[m]!.gauge, receiver, units(n)), take(markets[m]!.gauge, W, receiver, units(n), units(n))];
const none = async () => null;
const reads = { token: async (a: string) => ({ address: a, symbol: a === CBBTC ? 'cbBTC' : a === WETH ? 'WETH' : a === YB ? 'YB' : 'crvUSD', decimals: a === CBBTC ? 8 : 18 }), aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none, curveLoan: none, fraxlendPair: none, makerCoin: none, makerRate: none } as unknown as ChainReads;
type Move = { time: number; logs: RawLog[]; from?: string };
const cbbtc = 60_447.04, prices = (more: (token: string, t: number) => number | null = () => null): PriceBook => ({ gaps: [], rateSources: {}, rate: () => null, price: (_n, token, t) => token === 'usd' ? 1 : more(token, t) ?? (token === CBBTC ? cbbtc : token === WETH || token === 'native' ? 2000 : token === YB ? 0.05 : 1) });
async function read(chain: Chain, list: Move[], boundaries: number[]) {
  const block = blockOf(END), book = await openYieldbasis(chain.client, W, block), locations = new Map<string, Location>(), events: InterpretedTx[] = [];
  for (const [i, m] of list.entries()) {
    const hash = `0x${i + 1}`, n = blockOf(m.time);
    const tx: ChainTx = { network: 'ethereum', hash, block: n, index: 0, timestamp: m.time, tx: { hash, from: m.from ?? W, to: ZAP, value: '0x0', input: '0x', transactionIndex: '0x0', blockNumber: toHex(n), gasPrice: '0x0' }, receipt: { transactionHash: hash, status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs: m.logs, blockNumber: toHex(n), transactionIndex: '0x0', from: W, to: ZAP } };
    events.push(await interpretTransaction(tx, { wallet: W, network: 'ethereum', reads, wrappedNative: at(0x1), isSpam: () => false, locations, rateLinks: new Map(), yieldbasis: book }));
  }
  const marks = [...boundaries.map(time => ({ time, block: blockOf(time) - 1 })), { time: END + 1, block }], holdings = new Map<string, number>();
  for (const [location, amounts] of await book.today(block) ?? []) { if (!locations.has(location)) locations.set(location, book.place(location)); for (const [token, amount] of amounts) holdings.set(holdingKey('ethereum', location, token), amount); }
  return { book, events, locations, marks, holdings, readings: await book.readings(events, marks) };
}
/** The wallet's history. `wallet` is what it holds beside Yieldbasis at the end. */
async function history(chain: Chain, list: Move[], options: { boundaries?: number[]; prices?: PriceBook; wallet?: Record<string, number> } = {}) {
  const boundaries = options.boundaries ?? [NOV, DEC], p = options.prices ?? prices(), { book, events, locations, holdings, readings } = await read(chain, list, boundaries);
  for (const [token, amount] of Object.entries(options.wallet ?? {})) holdings.set(holdingKey('ethereum', 'wallet', token), amount);
  const past = book.past(readings, events, holdings, END, (token, t) => p.price('ethereum', token, t));
  const result = rebuildNetwork({ network: 'ethereum', events, holdings, anchorTime: END, boundaries, prices: p, anchorRates: new Map(), rateLinks: new Map(), locations, measuredAt: past.measured, resets: past.resets, growth: past.growth });
  const { report } = buildReport({ address: W, anchorFile: 'fresh wallet check', from: boundaries[0]!, anchorTime: END, boundaries, results: [result], prices: p, pairs: [], unmatched: [], locations, notRebuilt: [], spamRemoved: 0, notes: [], symbol: (_n: string, t: string) => t.slice(0, 6) } as never);
  const lines: Lines = {}; for (const m of report.statement!) for (const [l, v] of Object.entries(m.lines) as [keyof Lines, number][]) lines[l] = (lines[l] ?? 0) + v;
  return { report, result, lines, events, holdings, line: (location: string, line: string) => result.lines.filter(x => x.location === location && x.line === line).reduce((s, x) => s + x.usd, 0) };
}
/** One transaction, as signed changes by place and coin. */
async function changes(chain: Chain, logs: RawLog[], from: string = W) {
  const time = NOV + 10 * DAY, { events: [e], locations } = await read(chain, [{ time, logs, from }], [NOV]);
  return { e: e!, locations, of: Object.fromEntries([...e!.deltas].filter(([, v]) => Math.abs(v) > 1e-9).map(([k, v]) => { const s = splitKey(k); return [`${s.location}|${s.token}`, Number(v.toFixed(6))]; })) };
}
const share = (m: number, owner: string = W) => `${markets[m]!.share}:${owner}`, gauge = (m: number, owner: string = W) => `${markets[m]!.gauge}:${owner}`;

describe('the two owners worked out by hand in the specification', () => {
  // Three deposits of cbBTC on 22 and 23 November, $1,490,886 together. On 24 December the shares were worth 19.7839 cbBTC, $954,976.
  const times = [22, 22.5, 23].map(d => NOV + (d - 1) * DAY), sizes = [17.68317959, 2.50168665, 4.47946715], total = sizes.reduce((s, x) => s + x, 0), later = 954_976 / 19.7839;
  const chain = () => { const c = new Chain(); let sum = 0; sizes.forEach((n, i) => { sum += n; c.from(times[i]!, { balance: { [gauge(1)]: sum } }); }); c.from(times[2]! + DAY, { perShare: { 1: 19.7839 / total } }); return c; };
  const list = sizes.map((n, i): Move => ({ time: times[i]!, logs: [...deposit(1, W, n), ...stake(1, n)] })), falls = prices((token, t) => token === CBBTC ? t <= times[2]! ? cbbtc : later : null);
  it('gives the pool result and the price result of the first owner', async () => {
    // One period from the deposits to the end, as in the specification. The report itself always starts a new period with a month.
    const h = await history(chain(), list, { boundaries: [NOV], prices: falls });
    expect(Math.abs(h.line('yieldbasis:1', 'pool-result') + 235_581)).toBeLessThan(2); expect(Math.abs(h.line('yieldbasis:1', 'price') + 300_329)).toBeLessThan(2);
  });
  it('splits the same total by month, each part at its own day’s price', async () => {
    const h = await history(chain(), list, { prices: falls });
    expect(Math.abs(h.line('yieldbasis:1', 'pool-result') + h.line('yieldbasis:1', 'price') + 535_910)).toBeLessThan(2);
    expect(h.report.positionStatements!.filter(x => x.location === 'yieldbasis:1').map(x => [x.month, x.difference])).toEqual([['2026-11', 0], ['2026-12', 0]]); expect(reportProblems(h.report)).toEqual([]);
  });
  it('follows the second owner through a closed position, a new one and the claims of YB', async () => {
    // 1,000 WETH were taken out as 1,017.35 and put in again. From then on: $2,239,619 in, worth 1,011.71 WETH and $1,588,472 at the end.
    const start = NOV + 2 * DAY, claims = [NOV + 29 * DAY, NOV + 36 * DAY], c = new Chain({ balance: { [gauge(2)]: 1000 }, perShare: { 2: 1.01 }, waiting: { [`2:${W}`]: 500 } }), was = 2239.619, is = 1_588_472 / 1011.71;
    c.from(start, { balance: { [gauge(2)]: 0 }, perShare: { 2: 1.01735 }, waiting: { [`2:${W}`]: 600 } }); c.from(start + 3600, { balance: { [gauge(2)]: 1000 }, perShare: { 2: 1 } });
    c.from(claims[0]!, { waiting: { [`2:${W}`]: 0 } }); c.from(claims[1]!, { waiting: { [`2:${W}`]: 0 }, perShare: { 2: 1.01171 } }); c.from(END - 60, { waiting: { [`2:${W}`]: 47_000 } });
    const pay = (n: number) => [move(YB, markets[2]!.gauge, W, units(n))], eth = prices((token, t) => token === WETH ? t < start + 7200 ? was : is : null);
    const h = await history(c, [{ time: start, logs: [...unstake(2, 1000), ...withdraw(2, W, 1017.35, 1000)] }, { time: start + 3600, logs: [...deposit(2, W, 500), ...deposit(2, W, 500), ...stake(2, 1000)] }, { time: claims[0]!, logs: pay(77_390) }, { time: claims[1]!, logs: pay(19_325) }], { prices: eth, wallet: { [YB]: 96_715, [WETH]: 17.35 } });
    const pool = h.report.positionStatements!.filter(x => x.location === 'yieldbasis:2');
    // Closed: 1,010 at the month start, 1,017.35 taken out. Open since then: 11.71 more, and the fall in price of 1,000.
    expect(h.line('yieldbasis:2', 'pool-result')).toBeCloseTo(7.35 * was + 11.71 * is, 0); expect(11.71 * is).toBeCloseTo(18_386, 0); expect(h.line('yieldbasis:2', 'price')).toBeCloseTo(1000 * (is - was), 0); expect(Math.round(1000 * (is - was) / 10)).toBe(-66_953);
    expect(pool.every(x => x.difference === 0)).toBe(true);
    // YB counts when it can be claimed. What was claimed is not counted again.
    expect(h.lines.rewards).toBeCloseTo((77_390 + 19_325 + 47_000 - 500) * 0.05, 1); expect(h.result.ledger.filter(r => r.category === 'Reward').map(r => Math.round((r.principalUsd ?? 0) * 100))).toEqual([0, 0]);
    expect(h.lines['money-in'] ?? 0).toBe(0); expect(h.lines['not-classified'] ?? 0).toBe(0); expect(reportProblems(h.report)).toEqual([]);
  });
});

describe('what one transaction does to a position', () => {
  it('changes nothing when shares are staked, unstaked or moved into the Hybrid Vault', async () => {
    const c = new Chain({ balance: { [share(1)]: 5, [gauge(1)]: 5 }, vault: true });
    for (const logs of [stake(1, 2), unstake(1, 2), [move(markets[1]!.share, W, VAULT, units(3))], [move(markets[1]!.gauge, W, VAULT, units(3))]]) { const x = await changes(c, logs); expect(x.of).toEqual({}); expect(x.e.category).toBe(logs.length > 1 ? 'Position' : 'Gas only'); }
  });
  it('books a deposit through a helper contract and a withdrawal in one coin', async () => {
    const c = new Chain({ balance: { [gauge(1)]: 10 } });
    const zap = await changes(c, [move(CBBTC, W, ZAP, coins(1, 2)), ...deposit(1, ZAP, 2, 1.9), ...stake(1, 1.9, W, ZAP)]);
    expect(zap.of).toEqual({ [`wallet|${CBBTC}`]: -2, [`yieldbasis:1|${CBBTC}`]: 2 }); expect(zap.e.category).toBe('Position'); expect(zap.locations.get('yieldbasis:1')).toEqual({ id: 'yieldbasis:1', label: 'Yieldbasis cbBTC market 1', protocol: 'Yieldbasis', kind: 'lp' });
    expect((await changes(c, [...unstake(1, 2, ZAP), ...withdraw(1, ZAP, 1.8, 2, W)])).of).toEqual({ [`wallet|${CBBTC}`]: 1.8, [`yieldbasis:1|${CBBTC}`]: -1.8 });
  });
  it('moves coins from a closed market to the new one without a cost', async () => {
    const x = await changes(new Chain({ balance: { [gauge(1)]: 4 } }), [...unstake(0, 4, ZAP), ...withdraw(0, ZAP, 4.1, 4), ...deposit(1, ZAP, 4.1), ...stake(1, 4.1, W, ZAP)]);
    expect(x.of).toEqual({ [`yieldbasis:0|${CBBTC}`]: -4.1, [`yieldbasis:1|${CBBTC}`]: 4.1 }); expect(x.e.category).toBe('Position');
  });
  it('books a balanced withdrawal with the crvUSD that repaid the loan', async () => {
    // No event of its own: 2 cbBTC come out for one share, and 40,000 crvUSD are paid in.
    const { share: lt, pool } = markets[1]!, logs = [move(lt, W, zeroAddress, units(1)), move(STABLE, W, lt, units(40_000)), move(CBBTC, pool, lt, coins(1, 2)), move(STABLE, pool, lt, units(60_000)), move(CBBTC, lt, W, coins(1, 2))];
    const x = await changes(new Chain({ balance: { [share(1)]: 1 } }), logs); expect(x.e.category).toBe('Position');
    expect(x.of).toEqual({ [`wallet|${STABLE}`]: -40_000, [`wallet|${CBBTC}`]: 2, [`yieldbasis:1|${CBBTC}`]: -2, [`yieldbasis:1|${STABLE}`]: 40_000 });
  });
  it('counts shares from somebody else as money in, at what they are worth', async () => {
    const c = new Chain({ balance: { [share(1)]: 3 }, perShare: { 1: 0.8 } });
    const got = await changes(c, [move(markets[1]!.share, FRIEND, W, units(3))], FRIEND); expect(got.of).toEqual({ [`yieldbasis:1|${CBBTC}`]: 2.4 }); expect(got.e).toMatchObject({ category: 'Transfer in', parties: [FRIEND] });
    const sent = await changes(c, [move(markets[1]!.gauge, W, FRIEND, units(1))]); expect(sent.of).toEqual({ [`yieldbasis:1|${CBBTC}`]: -0.8 }); expect(sent.e).toMatchObject({ category: 'Transfer out', parties: [FRIEND] });
    // Unstaked straight to somebody else.
    expect((await changes(c, unstake(1, 1, FRIEND))).e.category).toBe('Transfer out');
  });
  it('keeps the crvUSD of a Hybrid Vault as a deposit', async () => {
    const c = new Chain({ vault: true, balance: { [gauge(1, VAULT)]: 1, [`${SAVINGS}:${VAULT}`]: 50 }, savingsWorth: 1.1 });
    const logs = [move(STABLE, W, VAULT, units(55)), move(STABLE, VAULT, SAVINGS, units(55)), move(SAVINGS, zeroAddress, VAULT, units(50)), put(SAVINGS, VAULT, units(55), units(50)), move(CBBTC, W, VAULT, coins(1, 1)), ...deposit(1, VAULT, 1), ...stake(1, 1, VAULT)];
    expect((await changes(c, logs)).of).toEqual({ [`wallet|${STABLE}`]: -55, [`wallet|${CBBTC}`]: -1, [`yieldbasis-vault:${VAULT}|${STABLE}`]: 55, [`yieldbasis:1|${CBBTC}`]: 1 });
    expect((await changes(c, [move(SAVINGS, VAULT, W, units(10))])).of).toMatchObject({ [`yieldbasis-vault:${VAULT}|${STABLE}`]: -11 });
    // Its YB is claimed for the owner.
    expect((await changes(c, [move(YB, markets[1]!.gauge, VAULT, units(7)), move(YB, VAULT, W, units(7))])).of).toEqual({ [`wallet|${YB}`]: 7, [`yieldbasis-waiting:1|${YB}`]: -7 });
  });
  it('keeps locked YB as the wallet’s own coins', async () => {
    const x = await changes(new Chain({ locked: 100 }), [move(YB, W, VE, units(100))]); expect(x.of).toEqual({ [`wallet|${YB}`]: -100, [`held:${VE}|${YB}`]: 100 });
    expect(describeHolding({ network: 'ethereum', location: `held:${VE}`, token: YB, amount: 100 })?.instrument).toMatchObject({ block: 'deposit', labels: ['locked'] });
  });
});

describe('months between', () => {
  it('counts fees for locked YB once, in dollars, whenever they are claimed', async () => {
    const c = new Chain({ locked: 1000, fees: [[1, 0.001]] }), claim = DEC + 5 * DAY; c.from(claim - 60, { fees: [[1, 0.003], [2, 0.1]] }); c.from(claim, { fees: [], balance: { [share(1)]: 0.003, [share(2)]: 0.1 } }); c.from(END - 60, { fees: [[2, 0.05]] });
    const h = await history(c, [{ time: claim, logs: [move(markets[1]!.share, part('feeDistributor'), W, units(0.003)), move(markets[2]!.share, part('feeDistributor'), W, units(0.1))] }]);
    expect(h.lines.rewards).toBeCloseTo(0.002 * cbbtc + 0.15 * 2000, 0); expect(h.events[0]!.category).toBe('Reward'); expect(h.lines['money-in'] ?? 0).toBe(0); expect(h.lines['not-classified'] ?? 0).toBe(0); expect(reportProblems(h.report)).toEqual([]);
    expect(h.holdings.get(holdingKey('ethereum', 'yieldbasis-waiting:fees', 'usd'))).toBeCloseTo(100, 6);
  });
  it('gives interest on the crvUSD of a Hybrid Vault its own line', async () => {
    const c = new Chain({ vault: true, balance: { [`${SAVINGS}:${VAULT}`]: 1000 } }); c.from(DEC - 60, { savingsWorth: 1.004 }); c.from(END - 60, { savingsWorth: 1.007 });
    const h = await history(c, []); expect(h.lines['deposit-interest']).toBeCloseTo(7, 1); expect(reportProblems(h.report)).toEqual([]);
  });
  it('starts no period where a market did not answer, and still adds up', async () => {
    const c = new Chain({ balance: { [share(1)]: 10 } }), usual = c.answer.bind(c); c.from(NOV + 5 * DAY, { perShare: { 1: 0.99 } }); c.from(DEC + DAY, { perShare: { 1: 0.9 } });
    c.answer = (t, fn, args, block) => fn === 'preview_emergency_withdraw' && Number(block) === blockOf(DEC) - 1 ? null : usual(t, fn, args, block);
    const h = await history(c, []); expect(h.line('yieldbasis:1', 'pool-result')).toBeCloseTo(-cbbtc, 0); expect(h.report.statement!.map(m => m.lines['pool-result'] ?? 0)).toEqual([0, expect.closeTo(-cbbtc, 0)]); expect(reportProblems(h.report)).toEqual([]);
  });
  it('asks nothing about the years before Yieldbasis existed', async () => {
    const c = new Chain({ balance: { [share(1)]: 10 } }), book = await openYieldbasis(c.client, W, blockOf(END)); c.asked = 0;
    const { marks } = await book.readings([], [{ time: 1_600_000_000, block: 10_860_000 }]); expect(c.asked).toBe(0); expect([marks[0]!.state.shares.get(1), marks[0]!.state.worth.get(1), marks[0]!.state.waiting.get(1), marks[0]!.state.locked]).toEqual([0n, 0, 0, 0]);
  });
  it('asks the chain a handful of times, however many markets there are', async () => {
    const c = new Chain({ balance: { [gauge(1)]: 10 } }); await openYieldbasis(c.client, W, 5); c.asked = 0; await history(c, []); expect(c.asked).toBeLessThanOrEqual(20);
  });
});

describe('beside Wallet overview', () => {
  const base = { pool: null, liquidity: '1', feesUsd: 0, feeTier: null, inRange: null, feesInside: true, url: '', notes: [] }, token = (address: string, symbol: string, balance: number) => ({ address, symbol, decimals: 18, balance, fees: 0, priceUsd: null, valueUsd: null, feesUsd: null }), yb = (amount: number) => [{ address: YB, symbol: 'YB', amount, priceUsd: 0.05, valueUsd: amount * 0.05 }];
  const p = (more: object) => ({ ...base, ...more }) as unknown as PoolPosition;
  it('puts the closing column on the rows of the replay', () => {
    const rows = [
      ...closingRows(p({ id: markets[1]!.gauge, name: 'cbBTC market 1', tokens: [token(CBBTC, 'cbBTC', 2)], loan: { market: 1, amount: 1.5 }, liquidityUsd: 90_000, netValueUsd: 90_050, rewards: yb(1000) })),
      ...closingRows(p({ id: VAULT, name: 'crvUSD in the Hybrid Vault', tokens: [token(STABLE, 'crvUSD', 55)], liquidityUsd: 55, netValueUsd: 55 })),
      ...closingRows(p({ id: VE, name: 'Locked YB', tokens: [token(YB, 'YB', 100)], liquidityUsd: 5, netValueUsd: 45, rewards: [{ address: markets[1]!.share, symbol: 'yb-cbBTC', amount: 0.01, priceUsd: 4000, valueUsd: 40 }] })),
      ...closingRows(p({ id: part('vestingTeam'), name: 'YB from a vesting plan', tokens: [token(YB, 'YB', 200)], liquidityUsd: 10, netValueUsd: 10 })),
    ];
    expect(rows.map(r => [r.location, r.symbol, r.amount, r.usd])).toEqual([['yieldbasis:1', 'cbBTC', 1.5, 90_000], ['yieldbasis-waiting:1', 'YB', 1000, 50], [`yieldbasis-vault:${VAULT}`, 'crvUSD', 55, 55], [`held:${VE}`, 'YB', 100, 5], ['yieldbasis-waiting:fees', 'USD', 40, 40], [`yieldbasis-waiting:${part('vestingTeam')}`, 'YB', 200, 10]]);
  });
  it('knows which positions it follows, and names the protocol and the building blocks', async () => {
    const book = await openYieldbasis(new Chain({ vault: true }).client, W, 5);
    expect([markets[1]!.gauge, `${VAULT}:${markets[2]!.share}`, VAULT, VE, part('vestingTeam'), `${VE}:${FRIEND}`, FRIEND].map(book.follows)).toEqual([true, true, true, true, true, false, false]);
    const block = (location: string, coin: string) => { const d = describeHolding({ network: 'ethereum', location, token: coin, amount: 1 }); return [d?.name, d?.instrument.block]; };
    expect([block('yieldbasis:1', CBBTC), block('yieldbasis-waiting:1', YB), block(`yieldbasis-vault:${VAULT}`, STABLE)]).toEqual([['Yieldbasis', 'pool-share'], ['Yieldbasis', 'reward'], ['Yieldbasis', 'deposit']]);
    for (const symbol of ['yb-cbBTC', 'g(yb-WETH)', 'YB']) expect(classifyContract({ contract: true, name: 'LT', symbol }, FRIEND, 'ethereum')).toMatchObject({ protocol: 'Yieldbasis', status: 'rebuilt' });
  });
});
