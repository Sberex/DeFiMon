import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, multicall3Abi, parseAbi, zeroAddress, type Address, type Hex } from 'viem';
import { example } from '../src/example';
import { positionHealth } from '../src/health';
import { afterFall, pieces } from '../src/losses';
import { netPositionSummary } from '../src/net-position';
import { againstHolding, type PooledLoan, type PoolPosition, type PoolResult } from '../src/pools';
import { portfolioTotals } from '../src/portfolio-totals';
import type { Portfolio } from '../src/types';
import { exitGap, exitGapShare, gapWarning, leftAfter, shareName, wayOut } from '../src/yieldbasis';
import { crossings } from '../src/limits';
import { yieldbasisRows } from '../src/components/institutional/position-rows';
import { poolContract } from '../server/protocol-descriptions';
import { unavailableLiquidity } from '../server/liquidity/reader';
import { earnedPerShare, loanResult, readMarkets, readYieldbasis, unavailableYieldbasis, type Market } from '../server/liquidity/yieldbasis';
import { curveOf, fallsOf, poolWorth, type PoolState } from '../server/liquidity/yieldbasis-curve';
import type { ChainClient } from '../server/rpc';

const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, E18 = 10n ** 18n, NOW = 1_000_000n, THEN = 900_000n;
const part = (name: string) => poolContract('yieldbasis', 'market', name, 'ethereum') as Address;
const CBBTC = '0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf' as Address, STABLE = '0xf939e0a03fb07f59a73314e73794be0e57ac1b4e' as Address, ODD = at(0x99), YB = part('yb');
const WALLET = at(0xaaaa), VAULT = at(0xbbbb), SAVINGS = at(0xcccc), CLIFF = at(0xdddd);
/** Markets 0 and 1 have the same coin, so 0 is closed. Market 2 takes a coin that DeFiMon knows nothing about. */
const market = (i: number) => ({ pool: at(0x100 + i), share: at(0x200 + i), gauge: at(0x300 + i) });
const abi = parseAbi([
  'function market_count() view returns(uint256)', 'function markets(uint256) view returns(address,address,address,address,address,address,address)', 'function symbol() view returns(string)', 'function decimals() view returns(uint8)', 'function STABLECOIN() view returns(address)', 'function balanceOf(address) view returns(uint256)', 'function totalSupply() view returns(uint256)',
  'function preview_emergency_withdraw(uint256) view returns(uint256,int256)', 'function preview_withdraw(uint256) view returns(uint256)', 'function pricePerShare() view returns(uint256)', 'function is_killed() view returns(bool)', 'function previewRedeem(uint256) view returns(uint256)', 'function convertToAssets(uint256) view returns(uint256)', 'function preview_claim(address,address) view returns(uint256)', 'function reward_count() view returns(uint256)', 'function reward_tokens(uint256) view returns(address)',
  'function integral_inv_supply() view returns(uint256,uint256)', 'function integral_inv_supply_4_token(address) view returns(uint256)', 'function reward_rate_integral(address) view returns(uint256,uint256)', 'function preview_emissions(address,uint256) view returns(uint256)', 'function price_scale() view returns(uint256)', 'function get_virtual_price() view returns(uint256)', 'function lp_xcp_profit() view returns(uint256)', 'function latestAnswer() view returns(int256)', 'function A() view returns(uint256)', 'function gamma() view returns(uint256)', 'function D() view returns(uint256)', 'function balances(uint256) view returns(uint256)',
  'function user_to_vault(address) view returns(address)', 'function crvusd_vault() view returns(address)', 'function required_crvusd() view returns(uint256)', 'function locked(address) view returns(int256,uint256)', 'function last_claimed_for(address) view returns(uint256)', 'function recipient_to_cliff(address) view returns(address)', 'function lockedOf(address) view returns(uint256)', 'function recipient() view returns(address)', 'function unlock_time() view returns(uint256)', 'function preview_claim(address,uint256,bool) returns(address[],uint256[])',
]);
type Answer = bigint | string | boolean | number | readonly unknown[] | null;
type Say = (target: string, fn: string, args: readonly unknown[], block: bigint) => Answer | undefined;
/** Everything that a plain wallet with nothing would get. `say` answers first; null is a refusal. */
const plain: Say = (t, fn, args, block) => {
  const i = [0, 1, 2].find(i => Object.values(market(i)).includes(t as Address));
  if (fn === 'market_count') return 3n; if (fn === 'markets') { const m = market(Number(args[0])); return [Number(args[0]) === 2 ? ODD : CBBTC, m.pool, zeroAddress, m.share, zeroAddress, zeroAddress, m.gauge]; }
  if (fn === 'symbol') return t === ODD ? 'ODD' : 'cbBTC'; if (fn === 'decimals') return 8; if (fn === 'STABLECOIN') return STABLE;
  if (fn === 'latestAnswer') return t === part('btcPrice') ? (block === NOW ? 100_000n : 80_000n) * 10n ** 8n : t === part('ethPrice') ? 2000n * 10n ** 8n : 10n ** 8n;
  if (fn === 'user_to_vault' || fn === 'recipient_to_cliff') return zeroAddress; if (fn === 'locked') return [0n, 0n]; if (fn === 'reward_count') return 1n; if (fn === 'is_killed') return false;
  // One share: 2 coins and a loan of 100,000 now, 1.6 coins and a loan of 40,000 before. The book has 1.02 and 1.
  if (fn === 'preview_emergency_withdraw') { const s = args[0] as bigint; return block === NOW ? [2n * s / 10n ** 10n, -100_000n * s] : [16n * s / 10n ** 11n, -40_000n * s]; }
  if (fn === 'pricePerShare') return block === NOW ? 102n * E18 / 100n : E18;
  // A small withdrawal pays 0.98 coins for a share, one of more than 5 shares is refused.
  if (fn === 'preview_withdraw') return (args[0] as bigint) > 5n * E18 ? null : 98n * (args[0] as bigint) / 10n ** 12n;
  if (fn === 'price_scale') return 150_000n * E18; if (fn === 'get_virtual_price') return 105n * E18 / 100n; if (fn === 'lp_xcp_profit') return i === 0 ? null : 1048n * E18 / 1000n;
  if (fn === 'previewRedeem') return (args[0] as bigint) * (block === NOW ? 80n : 100n) / 100n;
  // 2 YB for each staked share between the two days.
  if (fn === 'integral_inv_supply') return [0n, block]; if (fn === 'integral_inv_supply_4_token') return 0n; if (fn === 'reward_rate_integral') return [(block === NOW ? 3n : 1n) * 10n ** 36n, block]; if (fn === 'totalSupply') return 100n * E18; if (fn === 'preview_emissions') return 0n;
  if (['balanceOf', 'preview_claim', 'last_claimed_for', 'lockedOf'].includes(fn)) return fn === 'preview_claim' && args.length === 3 ? [[], []] : 0n;
  return null;
};
const DAY = 86_400;
const client = (say: Say) => ({
  getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber === NOW ? 1_800_000_000n : BigInt(1_800_000_000 - 30 * DAY) }),
  call: async ({ data, blockNumber }: { data: Hex; blockNumber: bigint }) => {
    const calls = decodeFunctionData({ abi: multicall3Abi, data }).args![0] as readonly { target: Address; callData: Hex }[];
    const rows = calls.map(c => { const { functionName, args = [] } = decodeFunctionData({ abi, data: c.callData }), t = c.target.toLowerCase(), first = say(t, functionName, args, blockNumber), v = first === undefined ? plain(t, functionName, args, blockNumber) : first; return v === null || v === undefined ? { success: false, returnData: '0x' as Hex } : { success: true, returnData: encodeFunctionResult({ abi: abi.filter(x => x.name === functionName && x.inputs.length === args.length), functionName, result: v } as never) as Hex }; });
    return { data: encodeAbiParameters(multicall3Abi[0].outputs, [rows]) };
  },
}) as unknown as ChainClient;
const read = async (say: Say, options: { prices?: Record<string, number>; days?: number[] } = {}) => {
  const c = client(say), prices = new Map(Object.entries({ [CBBTC]: 100_000, [STABLE]: 1, [YB]: 0.1, ...options.prices }));
  const [r] = await readYieldbasis(c, WALLET, NOW, 'ethereum', { markets: readMarkets, prices: (async () => prices) as never, past: async (_n, _b, days) => (options.days ?? [30]).includes(days) ? { client: c, number: THEN, timestamp: 1_800_000_000 - days * DAY } : null });
  return r!;
};
const has = (who: Address, amounts: Record<string, bigint>): Say => (t, fn, args) => fn === 'balanceOf' && String(args[0]).toLowerCase() === who && amounts[t] !== undefined ? amounts[t] : undefined;
const either = (...all: Say[]): Say => (...x) => { for (const f of all) { const v = f(...x); if (v !== undefined) return v; } return undefined; };

describe('a share', () => {
  it('is worth its coins less its part of the loan, whatever its size', async () => {
    const r = await read(has(WALLET, { [market(1).share]: 10n * E18 })), p = r.positions[0]!;
    expect([r.status, r.positions.length, p.name, p.id]).toEqual(['ok', 1, 'cbBTC market 1', market(1).share]);
    expect(p.tokens.map(t => [t.symbol, t.balance])).toEqual([['cbBTC', 20], ['crvUSD', -1_000_000]]); expect(p.netValueUsd).toBeCloseTo(1_000_000, 6);
    // Ten shares are refused in one coin. The value stays known.
    expect(p.loan).toMatchObject({ coin: 'cbBTC', amount: 10, strength: 2, paysUsd: null, middle: 0.5 }); expect(p.loan!.bookUsd).toBeCloseTo(1_020_000, 6); expect(p.loan!.smallCost).toBeCloseTo(0.02, 6); expect(p.loan!.reserve).toBeCloseTo(0.002, 9);
    expect(r.receiptTokens).toEqual([market(1).share]);
  });
  it('compares the last 30 days with keeping the coin', async () => {
    const p = (await read(has(WALLET, { [market(1).share]: 10n * E18 }))).positions[0]!, x = p.profit!;
    // 16 coins less 400,000 at 80,000 were 11 coins; now it is 10.
    expect(x.resultUsd).toBeCloseTo(-100_000, 4); expect(x.feesUsd).toBeCloseTo(20_000, 4); expect(x.impermanentLossUsd).toBeCloseTo(-120_000, 4); expect(x.feesUsd! + x.impermanentLossUsd!).toBeCloseTo(x.resultUsd, 6);
    expect(x).toMatchObject({ days: 30, startBlock: String(THEN), endBlock: String(NOW) }); expect(x.rewardsUsd).toBeUndefined();
  });
  it('counts a staked share at what it redeems to on each day, with its YB', async () => {
    const waits: Say = (t, fn, args) => fn === 'preview_claim' && t === market(1).gauge && args.length === 2 ? 50n * E18 : undefined, p = (await read(either(has(WALLET, { [market(1).gauge]: 5n * E18 }), waits))).positions[0]!;
    // 5 staked shares are 4 shares now and were 5: 4 coins against 5.5.
    expect(shareName(p)).toBe('cbBTC market 1, staked'); expect(p.netValueUsd).toBeCloseTo(400_005, 6); expect(p.rewards).toMatchObject([{ symbol: 'YB', amount: 50, valueUsd: 5 }]);
    expect(p.profit!.resultUsd).toBeCloseTo(-150_000, 4); expect(p.profit!.feesUsd).toBeCloseTo(-92_000, 4); expect(p.profit!.rewardsUsd).toBeCloseTo(1, 9); expect(againstHolding(p.profit!)).toBeCloseTo(-149_999, 4);
  });
  it('names a closed market, a stopped one, and a market without a known reserve', async () => {
    const r = await read(either(has(WALLET, { [market(0).share]: E18 }), (t, fn) => fn === 'is_killed' ? true : undefined)), l = r.positions[0]!.loan!;
    expect(l).toMatchObject({ closed: true, stopped: true, reserve: null }); expect(wayOut(r.positions[0]!)!.state).toBe('impaired');
    expect((await read(has(WALLET, { [market(1).share]: E18 }))).positions[0]!.loan!.closed).toBeUndefined();
  });
  it('keeps the other markets when one does not answer', async () => {
    const r = await read(either((t, fn) => t === market(1).share && fn === 'preview_emergency_withdraw' ? null : undefined, has(WALLET, { [market(0).share]: E18, [market(1).share]: E18 })));
    expect(r.status).toBe('partial'); expect(r.positions.map(p => p.netValueUsd === null ? null : Math.round(p.netValueUsd))).toEqual([100_000, null]);
    const lost = await read(either((t, fn) => t === market(1).share && fn === 'balanceOf' ? null : undefined, has(WALLET, { [market(0).share]: E18 }))); expect([lost.status, lost.positions.length]).toEqual(['partial', 1]); expect(lost.message).toContain('unknown');
  });
  it('says why there is no result', async () => {
    const odd = (await read(has(WALLET, { [market(2).share]: E18 }), { prices: { [ODD]: 100_000 } })).positions[0]!; expect(odd.netValueUsd).toBeCloseTo(100_000, 6); expect(odd.profit).toBeUndefined(); expect(odd.profitNote).toContain('no price source for the earlier day');
    const week = (await read(has(WALLET, { [market(1).share]: E18 }), { days: [7] })).positions[0]!; expect(week.profit!.days).toBe(7);
    expect((await read(has(WALLET, { [market(1).share]: E18 }), { days: [] })).positions[0]!.profitNote).toContain('30 days ago');
  });
  it('finds nothing for a wallet without Yieldbasis, and says when nobody could look', async () => {
    expect(await read(() => undefined)).toMatchObject({ status: 'ok', positions: [], receiptTokens: [] });
    expect(unavailableYieldbasis('ethereum')).toMatchObject([{ exchange: 'yieldbasis', status: 'error' }]); expect(unavailableYieldbasis('base')).toEqual([]); expect(await readYieldbasis(client(() => undefined), WALLET, NOW, 'base')).toEqual([]);
    // It has a reader of its own, so the pool reader never lists it a second time.
    expect(unavailableLiquidity('ethereum').map(r => r.exchange)).not.toContain('yieldbasis');
  });
});
describe('other holdings', () => {
  it('reads the Hybrid Vault like the wallet, and its crvUSD beside it', async () => {
    const vault: Say = (t, fn) => fn === 'user_to_vault' ? VAULT : t === VAULT ? fn === 'crvusd_vault' ? SAVINGS : fn === 'required_crvusd' ? 400n * E18 : undefined : t === SAVINGS && fn === 'convertToAssets' ? 1100n * E18 : undefined;
    const r = await read(either(vault, has(VAULT, { [market(1).share]: E18, [SAVINGS]: 1000n * E18 }), has(WALLET, { [market(1).share]: E18 })));
    expect(r.positions.map(p => [shareName(p), Math.round(p.netValueUsd!)])).toEqual([['cbBTC market 1', 100_000], ['cbBTC market 1, in the Hybrid Vault', 100_000], ['crvUSD in the Hybrid Vault', 1100]]);
    expect(new Set(r.positions.map(p => p.id)).size).toBe(3); expect(r.positions[2]!.notes[0]).toContain('400 crvUSD of it is locked'); expect(r.positions[2]!.locked).toBeUndefined();
  });
  it('counts locked YB at the price of YB, with fees that are shares', async () => {
    const lock: Say = (t, fn, args) => t === part('votingEscrow') && fn === 'locked' ? [1000n * E18, 1_900_000_000n] : fn === 'preview_claim' && args.length === 3 ? [[market(1).share, market(1).share], [E18 / 2n, E18 / 2n]] : undefined;
    const p = (await read(lock)).positions[0]!; expect([p.name, p.locked]).toEqual(['Locked YB', true]); expect(p.netValueUsd).toBeCloseTo(100 + 100_000, 6); expect(p.rewards).toMatchObject([{ symbol: 'yb-cbBTC (market 1)', amount: 1 }]); expect(p.notes[0]).toBe('Locked until 17 March 2030.');
    const never = (await read(either((t, fn) => t === part('votingEscrow') && fn === 'locked' ? [1000n * E18, 1n << 250n] : undefined))).positions[0]!; expect(never.notes[0]).toContain('without an end');
  });
  it('counts what a vesting plan pays today, and only names the rest', async () => {
    const plan = part('vestingInvestors'), say: Say = (t, fn, args) => t === plan ? fn === 'balanceOf' ? 200n * E18 : fn === 'lockedOf' ? 900n * E18 : undefined : undefined, p = (await read(say)).positions[0]!;
    expect([p.name, p.netValueUsd]).toEqual(['YB from a vesting plan', 20]); expect(p.notes.join(' ')).toContain('900 more YB is not yet earned');
    // Behind a contract that pays nothing before a day, it is the owner's and Locked.
    const later = await read((t, fn, args) => t === plan ? fn === 'recipient_to_cliff' ? CLIFF : fn === 'balanceOf' ? String(args[0]).toLowerCase() === CLIFF ? 300n * E18 : 0n : fn === 'lockedOf' ? 0n : undefined : t.toLowerCase() === CLIFF && fn === 'unlock_time' ? 1_900_000_000n : undefined);
    expect(later.positions).toMatchObject([{ name: 'YB from a vesting plan', locked: true, netValueUsd: 30 }]);
  });
});
describe('the reward counter of a gauge', () => {
  it('moves on from its last change as the contract does', () => {
    const inv = 5n * 10n ** 33n, rate = 7n * 10n ** 36n;
    // 100 seconds with 100 shares, and 1,000 YB since the last payment 200 seconds ago.
    expect(earnedPerShare([inv, 900n], 0n, [rate, 800n], 100n * E18, 1000n * E18, 1000n)).toBe(rate + (inv + 10n ** 36n * 100n / (100n * E18)) * (1000n * E18) / 200n);
    expect(earnedPerShare([inv, 900n], 0n, [rate, 1000n], 100n * E18, 0n, 1000n)).toBe(rate); expect(earnedPerShare([inv, 900n], 0n, [rate, 1000n], 0n, 0n, 1000n)).toBeNull();
  });
  it('gives nothing when a price of the earlier day is missing', () => {
    const m = { peg: 'BTC' } as Market, worth = { shares: 1n, coin: 2, stable: -1, book: 1, earned: null }, now = { worth, reading: { worth: [], price: { BTC: 10, ETH: 1, stable: 1 } } };
    expect(loanResult({ market: m, staked: false, units: 1n }, { worth, reading: { worth: [], price: { BTC: null, ETH: 1, stable: 1 } } }, now, 30, 10, null)).toBeNull();
    // A pool with no loan left needs no price of that day. A staked share whose YB has no price is not free of rewards.
    const free = { ...worth, stable: 0, earned: 0n }, paid = { ...worth, stable: 0, earned: 10n ** 36n }, x = loanResult({ market: m, staked: true, units: E18 }, { worth: free, reading: now.reading }, { worth: paid, reading: now.reading }, 30, 10, null)!; expect([x.resultUsd, x.rewardsUsd]).toEqual([0, null]);
  });
});

/** Four pools at block 26,699,747, with what one share takes out, and the losses in docs/amms/yieldbasis-specification.md. */
const real: { name: string; pool: PoolState; coin: number; stable: number; usd: number; left: [number, number, number]; gone: number }[] = [
  { name: 'cbBTC market 8', pool: { a: 50000, gamma: 11111111111, d: 77165921.94036558, stable: 14796751.278758187, coin: 901.86016296, scale: 73573.19097932907 }, coin: 1.92610677, stable: -56660.83337407164, usd: 48270.41, left: [-26, -53, -82], gone: 30_800 },
  { name: 'WBTC market 7', pool: { a: 50000, gamma: 11111111111, d: 44444095.901702784, stable: 10486026.191388719, coin: 546.92970123, scale: 64765.87718687576 }, coin: 1.80379814, stable: -43826.18114953376, usd: 48270.41, left: [-21, -43, -66], gone: 27_100 },
  { name: 'WETH market 10', pool: { a: 50000, gamma: 11111111111, d: 30291640.411232874, stable: 15356032.468278356, coin: 9536.6317834496, scale: 1566.1811725990524 }, coin: 1.0489844500387293, stable: 42.10419949529337, usd: 1570.09, left: [-11, -25, -41], gone: 590 },
];
describe('a sudden fall', () => {
  it.each(real)('$name loses what the specification says', ({ pool, coin, stable, usd, left, gone }) => {
    const f = fallsOf(pool, coin, stable, usd / 0.99665)!; [2, 4, 6].forEach((i, n) => expect(Math.abs((f.left[i]! - 1) * 100 - left[n]!)).toBeLessThan(0.5)); expect(Math.abs(usd * (1 - f.gone!) / gone - 1)).toBeLessThan(0.005);
    // Between two steps a straight line is close enough.
    const price = usd / 0.99665, part = coin / pool.coin, owed = part * pool.stable - stable, exact = (fall: number) => (part * poolWorth(pool, curveOf(pool)!, price * (1 - fall)) - owed) / (coin * price + stable);
    for (const fall of [0.075, 0.125, 0.275, 0.33]) expect(Math.abs(leftAfter(f.left, f.gone, fall) - exact(fall))).toBeLessThan(0.002);
  });
  it('knows the older pools too, and leaves out a pool it can’t explain', () => {
    const old: PoolState = { a: 90000, gamma: 1e15, d: 20127751.163664315, stable: 2683801.5977522815, coin: 234.85473395, scale: 79177.05186051388 };
    expect(curveOf(old)).not.toBeNull(); const f = fallsOf(old, 2.21706879, -75561.4947078268, 48270.41 / 0.99665)!; expect(f.gone).toBeCloseTo(0.284, 2); expect(f.left[2]).toBeCloseTo(0.658, 2);
    expect(curveOf({ ...old, d: old.d * 1.1 })).toBeNull(); expect(fallsOf({ ...old, d: 0 }, 1, 0, 1)).toBeNull();
  });
  it('reads between the steps', () => {
    const falls = [1, 0.8, 0.6, 0.3, 0, 0]; expect(leftAfter(falls, 0.19, 0)).toBe(1); expect(leftAfter(falls, 0.19, 0.05)).toBeCloseTo(0.8, 9); expect(leftAfter(falls, 0.19, 0.075)).toBeCloseTo(0.7, 9); expect(leftAfter(falls, 0.19, 0.17)).toBeCloseTo(0.15, 9); expect(leftAfter(falls, 0.19, 0.19)).toBe(0); expect(leftAfter([1, 0.9], null, 0.99)).toBe(0);
  });
});

const loan: PooledLoan = { market: 8, coin: 'cbBTC', amount: 10, bookUsd: 1_300_000, strength: 2.5, paysUsd: 900_000, smallCost: 0.03, middle: 0.5, reserve: 0.0005, falls: Array.from({ length: 20 }, (_, i) => Math.max(0, 1 - i * 0.13)), gone: 0.385 };
const share = (over: Partial<PoolPosition> = {}, l: Partial<PooledLoan> = {}): PoolPosition => ({ id: market(1).share, pool: market(1).pool, name: 'cbBTC market 8', liquidity: '1', liquidityUsd: 1_000_000, feesUsd: 0, netValueUsd: 1_000_000, feeTier: null, inRange: null, url: 'https://yieldbasis.com/', notes: [], loan: { ...loan, ...l }, tokens: [{ address: CBBTC, symbol: 'cbBTC', decimals: 8, balance: 25, fees: 0, priceUsd: 100_000, valueUsd: 2_500_000, feesUsd: 0 }, { address: STABLE, symbol: 'crvUSD', decimals: 18, balance: -1_500_000, fees: 0, priceUsd: 1, valueUsd: -1_500_000, feesUsd: 0 }], ...over });
const portfolio = (p: PoolPosition): Portfolio => ({ ...example, chain: 'Ethereum', protocols: [], wallets: [], uniswap: [], liquidity: [{ network: 'ethereum', chain: 'Ethereum', exchange: 'yieldbasis', name: 'Yieldbasis', status: 'ok', blockNumber: '1', positions: [p], coverage: '', receiptTokens: [] } satisfies PoolResult] });
describe('in the views of a wallet', () => {
  it('is in Net value and never in Borrowed or a health factor', () => {
    const t = portfolioTotals(portfolio(share()), null), piece = pieces(portfolio(share()))[0]!; expect([t.netPortfolioValue, t.borrowed]).toEqual([1_000_000, 0]); expect([piece.debt, piece.healthFactor, piece.own, piece.label]).toEqual([0, null, 1_000_000, 'cbBTC market 8']);
    expect(yieldbasisRows(portfolio(share()).liquidity)).toMatchObject([{ debtUsd: 0, netUsd: 1_000_000, borrowing: false, pool: { state: 'Weakened', resultUsd: null } }]);
  });
  it('loses along its own curve when prices fall', () => {
    const piece = pieces(portfolio(share()))[0]!; expect(afterFall(piece, c => c.moves === 'BTC' ? 0.1 : 0)).toMatchObject({ forcedSale: false }); expect(afterFall(piece, c => c.moves === 'BTC' ? 0.1 : 0).loss).toBeCloseTo(260_000, 3); expect(afterFall(piece, c => c.moves === 'BTC' ? 0.5 : 0).loss).toBeCloseTo(1_000_000, 3);
    // Without the curve the coins of today give the least that is lost.
    expect(afterFall(pieces(portfolio(share({}, { falls: undefined })))[0]!, c => c.moves === 'BTC' ? 0.1 : 0).loss).toBeCloseTo(250_000, 3);
  });
  it('is weakened when even a small withdrawal costs over 1%', () => {
    expect(wayOut(share())).toMatchObject({ state: 'weakened', refused: false }); expect(wayOut(share({}, { smallCost: 0.005 }))!.state).toBe('healthy'); expect(wayOut(share({}, { smallCost: 0.005, paysUsd: null }))).toMatchObject({ state: 'weakened', refused: true }); expect(wayOut(share({ netValueUsd: null }))!.state).toBe('unknown');
    // Only YB is left: nothing has to be withdrawn from the pool.
    expect(wayOut(share({ liquidityUsd: 0 }, { paysUsd: null, smallCost: null }))!.state).toBe('healthy');
    expect(positionHealth(pieces(portfolio(share())), [])[0]).toMatchObject({ state: 'weakened', reasons: ['Even a small withdrawal pays 3.0% less than its value'] });
  });
  it('shows the gap between what Yieldbasis shows and what is paid out', () => { expect(exitGap(share())).toBe(300_000); expect(exitGapShare(share())).toBeCloseTo(0.2308, 4); expect(exitGap(share({}, { bookUsd: null }))).toBeNull(); });
  it('warns when the gap is over its limit, and before it opens', () => {
    expect(gapWarning(share())).toMatchObject({ id: 'gap' }); const near = { bookUsd: 1_050_000 }; expect(gapWarning(share({}, near))).toMatchObject({ id: 'middle' }); expect(gapWarning(share({}, { ...near, middle: -0.02 }))).toMatchObject({ id: 'reserve' });
    expect(gapWarning(share({}, { ...near, middle: -0.02, reserve: 0.002 }))).toBeNull(); expect(gapWarning(share({}, { ...near, middle: 0.02, reserve: null }))).toBeNull(); expect(gapWarning(share({ loan: undefined }))).toBeNull();
    const told = crossings(portfolio(share()), 1_000_000, null).map(c => c.text); expect(told).toContain('cbBTC market 8 (Yieldbasis, Ethereum): your share pays out 23.1% less than Yieldbasis shows. The limit is 10%.'); expect(told).toContain('cbBTC market 8 (Yieldbasis, Ethereum): Even a small withdrawal pays 3.0% less than its value.');
  });
  it('puts the whole coin and the loan in Net position', () => {
    const rows = netPositionSummary(portfolio(share())).rows; expect(rows.find(r => r.symbol === 'cbBTC')).toMatchObject({ suppliedUsd: 2_500_000, locations: ['Yieldbasis · cbBTC market 8'] }); expect(rows.find(r => r.symbol === 'crvUSD')).toMatchObject({ borrowedUsd: 1_500_000 });
  });
});
