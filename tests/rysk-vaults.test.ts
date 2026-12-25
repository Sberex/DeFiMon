import { describe, expect, it } from 'vitest';
import type { Address } from 'viem';
import { example } from '../src/example';
import { afterFall, pieces, totalFall } from '../src/losses';
import { portfolioTotals } from '../src/portfolio-totals';
import { networkNetValues } from '../src/network-net-values';
import { plainName } from '../src/simple-view';
import { shareRows } from '../src/components/institutional/position-rows';
import { afterCoinFall, isShares, roomOfPuts } from '../src/shares';
import type { Portfolio } from '../src/types';
import { describeHolding } from '../server/protocol-descriptions';
import { unavailableLiquidity } from '../server/liquidity/reader';
import { oneAbi, outcome, readRyskVaults, twoAbi, unavailableRyskVaults, vaultAbi, vaultsOn } from '../server/shares/rysk';
import { unavailableShares } from '../server/shares/reader';
import { either, fakeChain, type Say } from './fixtures/chain';

const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, E18 = 10n ** 18n, NOW = 1_000_000n, THEN = 900_000n, TIME = 1_798_188_000, DAY = 86_400, WALLET = at(0xaaaa);
const HYPE = '0x5555555555555555555555555555555555555555', USDC = '0xb88339cb7199b77e23db6e890353e22632ba630f', KHYPE = '0xfd739d4e423301ce9385c1fb8850539d657c296d', OPTION = at(0x77), PROTOCOL = at(0x71), ACCOUNTING = at(0x72), REGISTRY = at(0x73), CONTROLLER = at(0x74), BOOK = at(0x75), ORACLE = at(0x76);
const VAULT = vaultsOn('hyperevm').find(v => v.name === 'Accumulator HYPE')!.address, PUTS = vaultsOn('hyperevm').find(v => v.name === 'Hyperion HiHYPE/USDC PUT')!.address, abi = [...vaultAbi, ...twoAbi, ...oneAbi], EXPIRY = 1_798_790_400n;
/** The Accumulator as it was on 25 December 2026, block 54828203. 30 days earlier nothing was there. */
const vault: Say = (t, fn, args, block) => {
  const now = block === NOW;
  if (fn === 'protocol') return PROTOCOL; if (fn === 'accounting') return ACCOUNTING; if (fn === 'optionRegistry') return REGISTRY; if (fn === 'gammaController') return CONTROLLER; if (fn === 'addressbook') return BOOK; if (fn === 'getOracle') return ORACLE;
  if (fn === 'symbol') return t === HYPE ? 'WHYPE' : t === USDC ? 'USDC' : 'kHYPE'; if (fn === 'decimals') return t === USDC || t === PUTS ? 6 : 18;
  if (fn === 'getOtokenDetails') return [USDC, HYPE, USDC, 55n * 10n ** 8n, EXPIRY, true]; if (fn === 'getExpiryPrice') return [0n, false];
  if (t === VAULT) {
    if (fn === 'epoch') return now ? 5n : 3n; if (fn === 'primaryAsset') return HYPE; if (fn === 'secondaryAsset') return USDC; if (fn === 'totalSupply') return now ? 6_014_775215151224855615n : 4_194_951115594983613536n;
    if (fn === 'getAvailableBalance' || fn === 'collateralAllocated') return 0n; if (fn === 'getAvailableSecondary') return now ? 5_477_934345n : 0n; if (fn === 'secondaryCollateralAllocated') return now ? 398_750_000000n : 276_815_000000n;
    if (fn === 'epochPriceSetTimestamp') return Number(args[0]) === 1 ? 1_796_053_195n : 1_797_594_441n; if (fn === 'epochWithdrawalPricePrimary') return 0n; if (fn === 'epochWithdrawalPriceSecondary') return 66_337962n;
  }
  if (fn === 'getAccountVaultCounter') return 2n; if (fn === 'getVaultWithDetails') return Number(args[1]) === 2 ? [{ shorts: [OPTION], longs: [], collateral: [USDC], quantities: [now ? 7250n * 10n ** 8n : 503_300000000n], longAmounts: [], balances: [now ? 398_750_000000n : 276_815_000000n] }, 0n, 0n] : [{ shorts: [], longs: [], collateral: [], quantities: [], longAmounts: [], balances: [] }, 0n, 0n];
  if (t === PUTS && fn === 'epoch') return 5n;
  if (fn === 'balanceOf' || fn === 'getRedeemableShares') return 0n; if (fn === 'withdrawalReceipts') return [0n, 0n]; if (fn === 'depositReceipts') return t === VAULT ? [0n, 0n, 0n] : [0n, 0n]; if (fn === 'canCompleteWithdraw') return [0n, 0n];
  return undefined;
};
// Vaults of the list that are not asked about answer that nothing is there.
const others: Say = (t, fn) => fn === 'epoch' ? 1n : undefined;
const read = async (say: Say, prices: Record<string, number> = {}, days = [14]) => {
  const c = fakeChain(abi, either(say, vault, others), b => b === NOW ? TIME : TIME - 14 * DAY), map = new Map(Object.entries({ [HYPE]: 70.06, [USDC]: 1, ...prices }));
  const [r] = await readRyskVaults(c, WALLET, NOW, 'hyperevm', { prices: (async () => map) as never, past: async (_n, _b, d) => days.includes(d) ? { client: c, number: THEN, timestamp: TIME - 14 * DAY } : null, pastPrices: async () => a => a === HYPE ? 63.95 : 1 }); return { r: r!, c };
};
const deposit = (epoch: bigint, usdc: bigint): Say => (t, fn) => t === VAULT && fn === 'depositReceipts' ? [epoch, 0n, usdc] : undefined, holds = (fn: string, value: bigint | readonly bigint[], where: string = VAULT): Say => (t, f) => f === fn && t === where ? value : undefined;
const portfolio = (liquidity: Portfolio['liquidity']) => ({ ...example, protocols: [], wallets: [], uniswap: [], liquidity }) as Portfolio;

describe('a share of Accumulator', () => {
  it('is worth its part of the free and the locked dollars while the coin costs more than the agreed price', async () => {
    const { r } = await read(either(deposit(1n, 100_000_000000n), holds('getRedeemableShares', 1558_057102792817400000n, ACCOUNTING))), p = r.positions[0]!, s = p.share!;
    expect([r.status, r.positions.length, r.receiptTokens]).toEqual(['ok', 1, []]); expect(s.perShareUsd).toBeCloseTo(67.2058, 4); expect(p.netValueUsd).toBeCloseTo(104_710.51, 2); expect(s.places).toEqual([{ where: 'collect', shares: expect.closeTo(1558.0571, 4) }]);
    expect(s.official).toEqual({ usd: 66.337962, at: 1_797_594_441 }); expect(s.options).toMatchObject([{ put: true, symbol: 'HYPE', strike: 55, used: false }]); expect(s.options[0]!.quantity).toBeCloseTo(1878.03, 2);
    // The receipt says what was paid in, so the result counts from the day the shares were made.
    expect(s.paid).toMatchObject({ usd: 100_000, at: 1_796_053_195 }); expect(p.profit!.resultUsd).toBeCloseTo(4710.51, 2); expect(p.profit!.startBlock).toBe('');
    expect(roomOfPuts(s.options)!.fall).toBeCloseTo(0.215, 3); expect(afterCoinFall(s, 0.5)! / p.netValueUsd! - 1).toBeCloseTo(-0.36, 2); expect(afterCoinFall(s, 0.2)).toBeCloseTo(p.netValueUsd!, 6);
  });
  it('is worth the coins that the vault must buy once the coin costs less', async () => {
    const { r } = await read(holds('balanceOf', 100n * E18), { [HYPE]: 35.03 }), p = r.positions[0]!, by = Object.fromEntries(p.tokens.map(t => [t.symbol, t.balance]));
    expect(by.WHYPE).toBeCloseTo(120.54, 2); expect(by.USDC).toBeCloseTo(91.07, 2); expect(p.netValueUsd! / 100).toBeCloseTo(43.13, 2); expect(p.share!.options[0]!.used).toBe(true); expect(r.receiptTokens).toEqual([VAULT]);
    // Those coins fall with their price from here on: the promise is not counted a second time.
    const [piece] = pieces(portfolio([r])); expect(piece!.puts).toBeUndefined(); expect(afterFall(piece!, c => c.moves === 'stable' ? 0 : 0.5).loss).toBeCloseTo(120.54 * 35.03 / 2, 0);
  });
  it('counts the three places of shares and the two queues once each', async () => {
    const { r } = await read(either(deposit(5n, 60_640_454985n), holds('balanceOf', 590n * E18), holds('withdrawalReceipts', [4n, 16n * E18]))), p = r.positions[0]!;
    expect(p.share).toMatchObject({ shares: 606, places: [{ where: 'wallet', shares: 590 }, { where: 'leaving', shares: 16 }], queued: [{ symbol: 'USDC', amount: 60_640.454985 }], ready: [] }); expect(p.netValueUsd).toBeCloseTo(606 * 67.20582563 + 60_640.454985, 2); expect(p.share!.paid).toBeUndefined();
    // One share now against one share 14 days ago: 276,815 dollars for 4,194.95 shares then.
    expect(p.profit).toMatchObject({ days: 14, startBlock: String(THEN) }); expect(p.profit!.resultUsd).toBeCloseTo(606 * (67.20582563 - 276_815 / 4194.951115594), 2);
    const paid = await read(either(holds('withdrawalReceipts', [3n, 32n * E18]), holds('canCompleteWithdraw', [0n, 2_209_130898n], ACCOUNTING))); expect(paid.r.positions[0]).toMatchObject({ netValueUsd: 2209.130898, share: { shares: 0, places: [], ready: [{ amount: 2209.130898 }], options: [] }, profitNote: 'The deposit still waits for the next round.' });
  });
  it('is unknown, not zero, when the options do not explain the locked money or a price is missing', async () => {
    const half: Say = (t, fn, args) => fn === 'getVaultWithDetails' && Number(args[1]) === 2 ? [{ shorts: [OPTION], longs: [], collateral: [USDC], quantities: [3000n * 10n ** 8n], longAmounts: [], balances: [165_000_000000n] }, 0n, 0n] : undefined;
    const { r } = await read(either(half, holds('balanceOf', 100n * E18))); expect([r.status, r.positions[0]!.netValueUsd]).toEqual(['partial', null]); expect(r.message).toContain('options of a vault could not be read');
    const silent = await read(either(holds('balanceOf', 100n * E18)), { [HYPE]: undefined as never }); expect(silent.r.positions[0]!.netValueUsd).toBeNull(); expect(silent.r.message).toContain('no price now');
    const deaf = await read((t, fn) => t === VAULT && fn === 'balanceOf' ? null : undefined); expect(deaf.r).toMatchObject({ status: 'partial', positions: [] });
  });
  it('asks only one round of questions about a wallet that has nothing', async () => { const { r, c } = await read(() => undefined); expect(r).toMatchObject({ status: 'ok', positions: [] }); expect(c.asked.every(q => /^(balanceOf|depositReceipts|withdrawalReceipts|epoch)@/.test(q))).toBe(true); });
});

describe('an option that ends', () => {
  const coin = (address: string, symbol: string) => ({ address: address as Address, symbol, decimals: 18 }), usd = coin(USDC, 'USDC'), hype = coin(HYPE, 'WHYPE'), k = coin(KHYPE, 'kHYPE'), price = (map: Record<string, number>) => (a: string) => map[a] ?? null;
  const base = { underlying: hype, strikeAsset: usd, expiry: 1, fixed: null }, state = (free: { coin: typeof usd; amount: number }[], option: object) => ({ supply: 10, free: free.map(f => ({ ...f, allocated: 0 })), options: [{ ...base, ...option }] }) as never;
  const coins = (x: ReturnType<typeof outcome>) => Object.fromEntries([...x!.coins.values()].map(c => [c.coin.symbol, Number(c.amount.toFixed(6))]));
  it('follows the price of the last day once it is known, and counts the coin at today’s price', () => { const s = state([{ coin: usd, amount: 5 }, { coin: hype, amount: 0 }], { collateral: USDC, put: true, quantity: 2, locked: 110, strike: 55, fixed: 50 }); expect(coins(outcome(s, price({ [USDC]: 1, [HYPE]: 60 })))).toEqual({ USDC: 5, WHYPE: 2 }); });
  it('gives the coin away at the agreed price when a call is used', () => { const s = state([{ coin: hype, amount: 1 }, { coin: usd, amount: 0 }], { collateral: HYPE, put: false, quantity: 10, locked: 10, strike: 80 }); expect(coins(outcome(s, price({ [USDC]: 1, [HYPE]: 70 })))).toEqual({ WHYPE: 11, USDC: 0 }); expect(coins(outcome(s, price({ [USDC]: 1, [HYPE]: 100 })))).toEqual({ WHYPE: 1, USDC: 800 }); });
  it('pays the difference out of another coin behind the option', () => { const s = state([{ coin: k, amount: 0 }], { collateral: KHYPE, put: false, quantity: 10, locked: 10, strike: 80 }); expect(coins(outcome(s, price({ [USDC]: 1, [HYPE]: 100, [KHYPE]: 102 })))).toEqual({ kHYPE: Number((10 - 200 / 102).toFixed(6)) }); });
});

describe('a vault with one coin (Rysk Premium)', () => {
  it('leaves waiting deposits out of the shares', async () => {
    const say: Say = (t, fn) => t !== PUTS ? undefined : fn === 'collateralAsset' ? USDC : fn === 'totalSupply' ? 1000_000000n : fn === 'getBalance' ? 700_000000n : fn === 'pendingDeposits' ? 100_000000n : fn === 'collateralAllocated' ? 550_000000n : fn === 'balanceOf' ? 100_000000n : fn === 'epochWithdrawalPrice' ? 1_100000n : fn === 'epochPriceSetTimestamp' ? 1_797_594_441n : undefined;
    const round: Say = (t, fn, args) => fn === 'getVaultWithDetails' && Number(args[1]) === 2 ? [{ shorts: [OPTION], longs: [], collateral: [USDC], quantities: [10n * 10n ** 8n], longAmounts: [], balances: [550_000000n] }, 0n, 0n] : fn === 'canCompleteWithdraw' ? 0n : undefined;
    const { r } = await read(either(say, round)), p = r.positions[0]!; expect(p.name).toBe('Hyperion HiHYPE/USDC PUT'); expect(p.share!.perShareUsd).toBeCloseTo(1.15, 9); expect(p.netValueUsd).toBeCloseTo(115, 6); expect(p.share!.official!.usd).toBeCloseTo(1.1, 9);
  });
});

describe('in every total', () => {
  it('counts once, on its network, with the sold put in possible losses and nothing borrowed', async () => {
    const { r } = await read(holds('balanceOf', 1000n * E18)), data = portfolio([r]), worth = 67_205.83;
    expect(portfolioTotals(data, null).netPortfolioValue).toBeCloseTo(worth, 1); expect(networkNetValues(data).find(x => x.chain === 'HyperEVM')!.netValueUsd).toBeCloseTo(worth, 1);
    const all = pieces(data), [piece] = all; expect(piece).toMatchObject({ protocol: 'Rysk', label: 'Accumulator HYPE', debt: 0, puts: [{ strike: 55, coin: { coin: 'WHYPE' } }] }); expect(plainName(piece!)).toBe('Share of a vault that promised to buy HYPE at $55');
    const fall = (x: number) => totalFall(all, c => c.moves === 'stable' ? 0 : x).loss; expect(fall(0.2)).toBeCloseTo(0, 6); expect(fall(0.5) / worth).toBeCloseTo(0.36, 2); expect(fall(1) / worth).toBeCloseTo(0.986, 3);
    expect(shareRows(data.liquidity)).toMatchObject([{ debtUsd: 0, borrowing: false, chain: 'HyperEVM', pool: { state: null, days: 14 } }]);
  });
  it('has a reader and a place of its own', () => {
    expect(isShares({ exchange: 'rysk' })).toBe(true); expect(unavailableLiquidity('hyperevm').some(r => r.exchange === 'rysk')).toBe(false); expect(unavailableShares('hyperevm')).toEqual(unavailableRyskVaults('hyperevm')); expect(unavailableShares('base')).toEqual([]);
    expect(describeHolding({ network: 'hyperevm', location: `rysk-share:${VAULT}`, token: 'usd', amount: 1 })).toMatchObject({ protocol: 'rysk', instrument: { block: 'option' } });
  });
});
