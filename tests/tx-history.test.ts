import { rebuildWalletHistory } from '../server/tx-history/engine';
import { networkNames } from '../src/networks';
import type { MerklRewards, NetworkId, Portfolio } from '../src/types';
import { networkOrder } from '../src/networks';
import { describe, expect, it } from 'vitest';
import { driveScanStore, parseScanState, planScan } from '../server/tx-history/scan-state';
import { alchemyUrl, alchemyWalletTransactions } from '../server/tx-history/alchemy';
import { defaultTxHistoryNetworks, txHistoryChain } from '../server/tx-history/chains';
import type { Rpc } from '../server/tx-history/rpc';
import { encodeAbiParameters, encodeEventTopics, pad } from 'viem';
import { historyAbi } from '../server/tx-history/abi.js';
import { matchBridges } from '../server/tx-history/bridges.js';
import type { ChainReads } from '../server/tx-history/chain-reads.js';
import { defaultFrom, monthStarts, recategorize } from '../server/tx-history/engine.js';
import { blockscoutNativeMoves } from '../server/tx-history/blockscout.js';
import { interpretTransaction } from '../server/tx-history/interpret.js';
import { anchorFromPortfolio } from '../server/tx-history/anchor.js';
import { describe as describeTx } from '../server/tx-history/tx-detail.js';
import { keccak256, toHex } from 'viem';
import type { PriceBook } from '../server/tx-history/prices.js';
import { rebuildNetwork, type LedgerRow } from '../server/tx-history/rebuild.js';
import { holdingKey, type ChainTx, type InterpretedTx, type Location } from '../server/tx-history/types.js';
const W = '0x5ca1ab1e0000000000000000000000000000beef', POOL = '0x87870bca3f3fd6335c3f4ce8392d69350b4fa4e2';
const USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', WSTETH = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0';
const reads = { token: async (a: string) => ({ address: a, symbol: a === USDC ? 'USDC' : 'TKN', decimals: a === USDC ? 6 : 18 }), aaveUnderlying: async () => null, aavePool: async () => null, cometBase: async () => null, eulerVault: async () => null, eulerDebtVault: async () => null } as unknown as ChainReads;
function log(eventName: string, args: Record<string, unknown>, address: string, data: { types: { type: string }[]; values: unknown[] }) {
  const topics = encodeEventTopics({ abi: historyAbi, eventName: eventName as never, args: args as never });
  return { address, topics: topics as string[], data: encodeAbiParameters(data.types as never, data.values as never), logIndex: '0x0', transactionHash: '0xaa', blockNumber: '0x1' };
}
const tx = (logs: ChainTx['receipt']['logs'], from = W): ChainTx => ({ network: 'ethereum', hash: '0xaa', block: 1, index: 0, timestamp: 1_790_000_000, tx: { hash: '0xaa', from, to: W, value: '0x0', input: '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x0' }, receipt: { transactionHash: '0xaa', status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs, blockNumber: '0x1', transactionIndex: '0x0', from, to: W } });
const ctx = () => ({ wallet: W, network: 'ethereum' as const, reads, wrappedNative: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', isSpam: () => false, locations: new Map<string, Location>(), rateLinks: new Map<string, string>() });
describe('transaction history engine', () => {
  it('starts three months back on the 1st and lists month starts', () => {
    const anchor = Date.UTC(2026, 11, 16, 18) / 1000;
    expect(new Date(defaultFrom(anchor) * 1000).toISOString()).toBe('2026-09-01T00:00:00.000Z');
    expect(monthStarts(defaultFrom(anchor), anchor).map(t => new Date(t * 1000).toISOString().slice(0, 10))).toEqual(['2026-09-01', '2026-10-01', '2026-11-01', '2026-12-01']);
  });
  it('reads an Aave v3 borrow: debt in the pool, USDC in the wallet, and the rates in the log', async () => {
    const borrow = log('Borrow', { reserve: USDC, onBehalfOf: W, referralCode: 0 } as never, POOL, { types: [{ type: 'address' }, { type: 'uint256' }, { type: 'uint8' }, { type: 'uint256' }], values: [W, 1_000_000_000n, 2, 0n] });
    borrow.topics[0] = '0xb3d084820fb1a9decffb176436bd02558d15fac9b0ddfed8c465bc7359d7dce0';
    const rates = log('ReserveDataUpdated', { reserve: USDC } as never, POOL, { types: Array(5).fill({ type: 'uint256' }), values: [3n * 10n ** 25n, 0n, 5n * 10n ** 25n, 0n, 0n] });
    const transfer = log('Transfer', { from: '0x98c23e9d8f34fefb1b7bd6a91b7ff122f4e16f5c', to: W } as never, USDC, { types: [{ type: 'uint256' }], values: [1_000_000_000n] });
    const e = await interpretTransaction(tx([rates, borrow, transfer]), ctx());
    expect(e.category).toBe('Position');
    expect(e.deltas.get(holdingKey('ethereum', `aave3:${POOL}`, USDC))).toBe(-1000);
    expect(e.deltas.get(holdingKey('ethereum', 'wallet', USDC))).toBe(1000);
    expect(e.rates).toContainEqual({ location: `aave3:${POOL}`, token: USDC, side: 'borrow', apr: 0.05 });
  });
  it('keeps an ERC-7540 redemption request as a pending position, not a swap', async () => {
    const SUSDAI = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9';
    const request = log('RedeemRequest', { controller: W, owner: W, requestId: 1n } as never, SUSDAI, { types: [{ type: 'address' }, { type: 'uint256' }], values: [W, 26_358n * 10n ** 18n] });
    const burn = log('Transfer', { from: W, to: '0x0000000000000000000000000000000000000000' } as never, SUSDAI, { types: [{ type: 'uint256' }], values: [26_358n * 10n ** 18n] });
    const e = await interpretTransaction(tx([burn, request]), ctx());
    expect(e.category).toBe('Position');
    expect(e.deltas.get(holdingKey('ethereum', `redeem:${SUSDAI}`, SUSDAI))).toBe(26_358);
    expect(e.deltas.get(holdingKey('ethereum', 'wallet', SUSDAI))).toBe(-26_358);
  });
  it('books Euler v2 deposits, loans and share moves on the wallet\'s EVC sub-accounts as its own positions, not transfers', async () => {
    // 30 Jul 2026 on Plasma: 19,000 sUSDai deposited into esUSDai-1 for sub-account 1, a USDT0 loan, then shares moved back.
    const SUSDAI = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9', USDT0 = '0xb8ce59fc3717ada4c02eadf9682a9e934f625ebb';
    const ES = '0x767d33217e7d2670695ffe2a104548b780f4f5d8', EU = '0x141a6f77ca186861bfb323b07012e80ef4e09041', DEBT = '0xed9dd687ed00000000000000000000000000f032';
    const SUB = '0x5ca1ab1e0000000000000000000000000000beee', ZERO = '0x0000000000000000000000000000000000000000', E18 = 10n ** 18n;
    const r = { ...reads, token: async (a: string) => ({ address: a, symbol: 'TKN', decimals: a === USDT0 ? 6 : 18 }),
      eulerVault: async (a: string) => a === ES ? { asset: SUSDAI, fee: 0.1 } : a === EU ? { asset: USDT0, fee: 0.1 } : null,
      eulerDebtVault: async (a: string) => a === DEBT ? EU : null, convertToAssets: async (_v: string, shares: bigint) => shares * 101n / 100n } as unknown as ChainReads;
    const c = () => ({ ...ctx(), network: 'plasma' as const, reads: r });
    // Event names shared with other protocols: set the Euler / ERC-4626 topic0 and indexed accounts by hand.
    const raw = (sig: string, indexed: string[], address: string, values: bigint[]) => ({ address, topics: [keccak256(toHex(sig)), ...indexed.map(a => pad(a as `0x${string}`))], data: encodeAbiParameters(values.map(() => ({ type: 'uint256' })), values), logIndex: '0x0', transactionHash: '0xaa', blockNumber: '0x1' });
    const one = { types: [{ type: 'uint256' }], values: [19_000n * E18] };
    const deposit = await interpretTransaction(tx([
      log('Transfer', { from: W, to: ES } as never, SUSDAI, one), log('Transfer', { from: ZERO, to: SUB } as never, ES, one),
      raw('Deposit(address,address,uint256,uint256)', [W, SUB], ES, [19_000n * E18, 19_000n * E18]),
      log('VaultStatus', {} as never, ES, { types: Array(7).fill({ type: 'uint256' }), values: [0n, 75n, 0n, 25n, 0n, 2n * 10n ** 18n, 0n] }),
    ]), c());
    expect(deposit.category).toBe('Position');
    expect(deposit.deltas.get(holdingKey('plasma', 'wallet', SUSDAI))).toBeCloseTo(-19_000);
    expect(deposit.deltas.get(holdingKey('plasma', `euler:${SUB}`, SUSDAI))).toBeCloseTo(19_000);
    const apr = 2e-9 * 31_536_000;
    expect(deposit.rates).toEqual(expect.arrayContaining([{ location: `euler:${ES}`, token: '*', side: 'borrow', apr }]));
    expect(deposit.rates.find(x => x.side === 'supply')!.apr).toBeCloseTo(apr * 0.75 * 0.9);
    const loan = await interpretTransaction(tx([
      raw('Borrow(address,uint256)', [SUB], EU, [9_251_840_000n]),
      log('Transfer', { from: ZERO, to: SUB } as never, DEBT, { types: [{ type: 'uint256' }], values: [9_251_840_000n] }),
      log('Transfer', { from: EU, to: W } as never, USDT0, { types: [{ type: 'uint256' }], values: [9_251_840_000n] }),
    ]), c());
    expect(loan.category).toBe('Position');
    expect(loan.deltas.get(holdingKey('plasma', `euler:${SUB}`, USDT0))).toBeCloseTo(-9_251.84);
    expect(loan.deltas.get(holdingKey('plasma', 'wallet', USDT0))).toBeCloseTo(9_251.84);
    const move = await interpretTransaction(tx([log('Transfer', { from: SUB, to: W } as never, ES, { types: [{ type: 'uint256' }], values: [11_000n * E18] })]), c());
    expect(move.category).toBe('Position');
    expect(move.deltas.get(holdingKey('plasma', `euler:${SUB}`, SUSDAI))).toBeCloseTo(-11_110);
    expect(move.deltas.get(holdingKey('plasma', `euler:${W}`, SUSDAI))).toBeCloseTo(11_110);
    expect(move.deltas.has(holdingKey('plasma', 'wallet', ES))).toBe(false);
  });
  it('moves Uniswap v4 liquidity into the NFT position, and leaves a swap through a pool alone', async () => {
    const PM = '0x000000000004444c5dc75cb358380d2e3de08a90', POSM = '0xbd216513d74c8cf14cf4747e6aaa6420ff64ee9e', USDT = '0xdac17f958d2ee523a2206206994597c13d831ec7';
    const modify = { address: PM, topics: ['0xf208f4912782fd25c7f114ca3723a2d5dd6f3bcc3ac8db5af63baa85f711d5ec', pad('0x01'), pad(POSM as `0x${string}`)], data: encodeAbiParameters([{ type: 'int24' }, { type: 'int24' }, { type: 'int256' }, { type: 'bytes32' }], [10, 11, -5n, pad('0x81c2f', { size: 32 })]), logIndex: '0x0', transactionHash: '0xaa', blockNumber: '0x1' };
    const usdc = log('Transfer', { from: PM, to: W } as never, USDC, { types: [{ type: 'uint256' }], values: [405_095_000_000n] });
    const usdt = log('Transfer', { from: PM, to: W } as never, USDT, { types: [{ type: 'uint256' }], values: [5_000_000n] });
    const c = { ...ctx(), reads: { ...reads, token: async (a: string) => ({ address: a, symbol: 'X', decimals: 6 }) } as unknown as ChainReads };
    const e = await interpretTransaction(tx([modify, usdc, usdt]), c);
    expect(e.category).toBe('Position');
    expect(e.deltas.get(holdingKey('ethereum', 'univ4:531503', USDC))).toBe(-405_095);
    expect(e.deltas.get(holdingKey('ethereum', 'univ4:531503', USDT))).toBe(-5);
    expect(c.locations.get('univ4:531503')?.kind).toBe('lp');
    const swap = { ...modify, topics: ['0x40e9cecb9f5f1f1c5b9c97dec2917b7ee92e57ba5563708daca94dd84ad7112f', pad('0x01'), pad(W as `0x${string}`)] };
    const s2 = await interpretTransaction(tx([modify, swap, usdc]), { ...c, locations: new Map() });
    expect([...s2.deltas.keys()].some(k => k.includes('univ4:'))).toBe(false);
  });
  it('reads Uniswap v3 liquidity by tokenId and books a reward claim as Reward', async () => {
    const NPM = '0xc36442b4a4522e871399cd717abdd847ab11fe88', POOL3 = '0x34cfc4f67b5c2a8d8e6c4f1f1d6e3e1b1d8a0a11', STUSDS = '0x99cd4ec3f88a45940936f469e4bb72a2a701eeb9';
    const decrease = { address: NPM, topics: ['0x26f6a048ee9138f2c0ce266f322cb99228e8d619ae2bff30c67f8dcf9d2377b4', pad('0x158748')], data: encodeAbiParameters([{ type: 'uint128' }, { type: 'uint256' }, { type: 'uint256' }], [1n, 1n, 1n]), logIndex: '0x0', transactionHash: '0xaa', blockNumber: '0x1' };
    const got = log('Transfer', { from: POOL3, to: W } as never, STUSDS, { types: [{ type: 'uint256' }], values: [51_385n * 10n ** 18n] });
    const e = await interpretTransaction(tx([decrease, got]), ctx());
    expect(e.category).toBe('Position');
    expect(e.deltas.get(holdingKey("ethereum", `univ3:${0x158748}`, STUSDS))).toBeCloseTo(-51_385, 6);
    const SPK = '0xc20059e0317de91738d13af027dfc4a50781b066', DIST = '0xe9eae48ed66c63fd4d12e315bc7d31aacd89a909';
    const claimed = { address: DIST, topics: [keccak256(toHex('Claimed(uint256,address,address,uint256)')), pad('0x04'), pad(W as `0x${string}`), pad(SPK as `0x${string}`)], data: encodeAbiParameters([{ type: 'uint256' }], [10n ** 18n]), logIndex: '0x1', transactionHash: '0xaa', blockNumber: '0x1' };
    const paid = log('Transfer', { from: DIST, to: W } as never, SPK, { types: [{ type: 'uint256' }], values: [10n ** 18n] });
    expect((await interpretTransaction(tx([paid, claimed]), ctx())).category).toBe('Reward');
  });
  it('describes a transaction in one sentence without the gas', () => {
    expect(describeTx('Swap', [{ label: 'Wallet', symbol: 'USD3', amount: -352_689, wallet: true }, { label: 'Wallet', symbol: 'YT-USD3', amount: 208_491, wallet: true }, { label: 'Morpho USD3', symbol: 'USDC', amount: -1000, wallet: false }], ['Note.']))
      .toBe('Swap; paid 352,689 USD3; received 208,491 YT-USD3; Morpho USD3: −1,000 USDC. Note.');
  });
  it('anchors SparkLend, Lista and Curve vault positions where the replay books them', async () => {
    const SPARK = '0xc13e21b648a5ee794902342038ff3adab66be987', ID = `0x${'7'.repeat(64)}`, VAULT = '0x4a7999c55d3a93daf72ea112985e57c2e3b9e95d';
    const position = (id: string, marketAddress: string | undefined, supplied: number, borrowed: number) => ({ id, label: id, marketAddress, suppliedUsd: supplied, debtUsd: borrowed, assets: [{ address: USDC, symbol: 'USDC', supplied, borrowed, priceUsd: 1, collateral: true, supplyRate: { apr: 0.04 } }] });
    const portfolio = { address: W, wallets: [], uniswap: [], protocols: [
      { id: 'spark', name: 'Spark', chain: 'Ethereum', positions: [position('spark-main', SPARK, 1_000, 400)] },
      { id: 'lista', name: 'Lista DAO', chain: 'Ethereum', positions: [position(`lista-market-${ID}`, undefined, 500, 0)] },
      { id: 'curve-llamalend', name: 'Curve', chain: 'Ethereum', positions: [position(`curve-vault-0x${'c'.repeat(40)}`, VAULT, 300, 0)] },
    ] } as never;
    const a = await anchorFromPortfolio(portfolio, ['ethereum'], () => ({ ...reads, token: async (x: string) => ({ address: x, symbol: 'X', decimals: 6 }), convertToShares: async (_: string, assets: bigint) => assets / 2n }) as unknown as ChainReads);
    expect(a.notRebuilt).toEqual([]);
    expect(a.holdings.get(holdingKey('ethereum', `aave3:${SPARK}`, USDC))).toBe(600);
    expect(a.locations.get(`aave3:${SPARK}`)).toMatchObject({ protocol: 'Spark', kind: 'lending' });
    expect(a.holdings.get(holdingKey('ethereum', `morpho:0xf820fb4680712cd7263a0d3d024d5b5aea82fd70:${ID}`, USDC))).toBe(500);
    expect(a.holdings.get(holdingKey('ethereum', 'wallet', VAULT))).toBe(150);
  });
  it('leaves a deposit that its borrowers cannot pay back out by name, and books all shares of a vault that lost money', async () => {
    const ID = `0x${'8'.repeat(64)}`, VAULT = '0x4a7999c55d3a93daf72ea112985e57c2e3b9e95d', asset = { address: USDC, symbol: 'USDC', borrowed: 0, priceUsd: 1, collateral: false, supplyRate: { apr: 0 } };
    const portfolio = { address: W, wallets: [], uniswap: [], protocols: [{ id: 'morpho', name: 'Morpho', chain: 'Ethereum', positions: [
      { id: `morpho-market-${ID}`, label: 'Failed market', suppliedUsd: 20, debtUsd: 0, covered: { part: 0.02, claim: 1_000, symbol: 'USDC', paperApr: 8 }, assets: [{ ...asset, supplied: 20, uncovered: 980 }] },
      { id: `morpho-vault-${VAULT}`, label: 'Vault', marketAddress: VAULT, receiptTokens: [VAULT], suppliedUsd: 75, debtUsd: 0, covered: { part: 0.75, claim: 100, symbol: 'USDC', paperApr: 0.05, vault: { failed: 0.25, unknown: 0 } }, assets: [{ ...asset, supplied: 75, uncovered: 25 }] },
    ] }] } as never;
    const a = await anchorFromPortfolio(portfolio, ['ethereum'], () => ({ ...reads, token: async (x: string) => ({ address: x, symbol: 'X', decimals: 6 }), convertToShares: async (_: string, assets: bigint) => assets / 2n }) as unknown as ChainReads);
    expect(a.notRebuilt).toEqual([{ network: 'ethereum', id: `morpho-market-${ID}`, label: 'Failed market', netUsd: 20 }]);
    // 100 coins on paper are 50 shares, whatever they are worth today.
    expect([...a.holdings]).toEqual([[holdingKey('ethereum', 'wallet', VAULT), 50]]);
  });
  it('anchors Uniswap v4 liquidity with its fees, and does not flag a position the wallet holds as a token', async () => {
    const STUSDS = '0x99cd4ec3f88a45940936f469e4bb72a2a701eeb9';
    const portfolio = {
      protocols: [{ id: 'sky', name: 'Sky', chain: 'Ethereum', positions: [{ id: `sky-${STUSDS}`, label: 'Sky Staking USDS · stUSDS', marketAddress: STUSDS, suppliedUsd: 347_000, debtUsd: 0, assets: [{ address: '0xdc035d45d973e3ec169d2276ddab16f1e407384f', symbol: 'USDS', supplied: 347_000, borrowed: 0 }] }] }],
      wallets: [{ chain: 'Ethereum', tokens: [{ address: STUSDS, symbol: 'stUSDS', balance: 312_550 }] }],
      uniswap: [{ network: 'ethereum', version: 4, positions: [{ tokenId: '531511', tokens: [{ address: STUSDS, symbol: 'stUSDS', balance: 0, fees: 0.0165 }, { address: USDC, symbol: 'USDC', balance: 9.8, fees: 0.1055 }] }] }],
    } as never;
    const a = await anchorFromPortfolio(portfolio, ['ethereum'], () => reads);
    expect(a.notRebuilt).toEqual([]);
    expect(a.holdings.get(holdingKey('ethereum', 'univ4:531511', USDC))).toBeCloseTo(9.9055, 6);
    expect(a.holdings.get(holdingKey('ethereum', 'univ4:531511', STUSDS))).toBeCloseTo(0.0165, 6);
    expect(a.locations.get('univ4:531511')?.kind).toBe('lp');
  });
  it('rebuilds backward: interest from the logged rate, yield from the exchange rate, and the month adds up', () => {
    const t0 = Date.UTC(2026, 8, 1) / 1000, anchor = Date.UTC(2026, 9, 1) / 1000, tBorrow = Date.UTC(2026, 8, 10) / 1000;
    const prices: PriceBook = { gaps: [], rateSources: {}, price: (_n, token, t) => token === WSTETH ? 3000 * (1 + 0.03 * (t - t0) / 31_536_000) : 1, rate: (_n, token, t) => token === WSTETH ? 1 + 0.03 * (t - t0) / 31_536_000 : null };
    const loc = `aave3:${POOL}`;
    const holdings = new Map([[holdingKey('ethereum', loc, WSTETH), 10], [holdingKey('ethereum', loc, USDC), -10_000], [holdingKey('ethereum', 'wallet', USDC), 10_000]]);
    const borrow: InterpretedTx = { network: 'ethereum', hash: '0xbb', block: 10, index: 0, timestamp: tBorrow, category: 'Position', deltas: new Map([[holdingKey('ethereum', loc, USDC), -10_000], [holdingKey('ethereum', 'wallet', USDC), 10_000]]), rates: [{ location: loc, token: USDC, side: 'borrow', apr: 0.05 }], opened: [], notes: [] };
    const r = rebuildNetwork({ network: 'ethereum', events: [borrow], holdings, anchorTime: anchor, boundaries: [t0], prices, anchorRates: new Map(), rateLinks: new Map(), locations: new Map() });
    const sep = r.months['2026-09']!, start = r.snapshots[0]!.valueUsd, end = r.snapshots[1]!.valueUsd;
    expect(sep.interestPaid).toBeLessThan(0);
    expect(sep.savingsYield).toBeGreaterThan(70); // 10 wstETH × $3000 × 3% × 30/365 ≈ $74
    expect(Math.abs(sep.market)).toBeLessThan(1);
    const residual = end - start - sep.moneyInOut - sep.market - (sep.interestEarned + sep.interestPaid + sep.savingsYield + sep.rewards + sep.swaps + sep.gas);
    expect(Math.abs(residual)).toBeLessThan(1);
  });
  it('replaces a smart vault with its on-chain read at the month start and books the difference as its earnings', () => {
    const t0 = Date.UTC(2026, 10, 1) / 1000, anchor = Date.UTC(2026, 11, 1) / 1000, GHO = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f', loc = 'fluid-nft-3004';
    const prices: PriceBook = { gaps: [], rateSources: {}, price: () => 1, rate: () => null };
    // Today: 54,000 supplied, 40,000 borrowed (net 14,000). On 1 Nov the chain says net 13,700, so the vault earned 300.
    const holdings = new Map([[holdingKey('plasma', loc, USDC), 54_000], [holdingKey('plasma', loc, GHO), -40_000]]);
    const smartAt = new Map([[t0, new Map([[loc, new Map([[USDC, 53_500], [GHO, -39_800]])]])]]);
    const r = rebuildNetwork({ network: 'plasma', events: [], holdings, anchorTime: anchor, boundaries: [t0], prices, anchorRates: new Map(), rateLinks: new Map(), locations: new Map([[loc, { id: loc, label: '#3004', protocol: 'Fluid', kind: 'smart-vault' }]]), smartAt });
    expect(r.months['2026-11']!.smartVault).toBeCloseTo(300, 6);
    expect(r.snapshots[0]!.valueUsd).toBeCloseTo(13_700, 6);
  });
  it('books plain ETH payments as money in or out, and a token sent for ETH paid back inside the transaction as a swap', async () => {
    const OTHER = '0xc066ac5d385419b1a8c43a0e146fa439837a8b8c', base = tx([], OTHER);
    const paidIn = await interpretTransaction({ ...base, tx: { ...base.tx, to: W, value: '0x2b827b200e92c' } }, ctx());
    expect(paidIn.category).toBe('Transfer in');
    expect(paidIn.deltas.get(holdingKey('ethereum', 'wallet', 'native'))).toBeCloseTo(0.000765, 6);
    const own = tx([]);
    expect((await interpretTransaction({ ...own, tx: { ...own.tx, to: OTHER, value: '0xde0b6b3a7640000' } }, ctx())).category).toBe('Transfer out');
    // MetaMask Swap: 33 USDC out, ETH paid back by a Uniswap v4 native pool (no log) → found from the balance → swap.
    expect(recategorize('Transfer out', 0.0215)).toBe('Swap');
    expect(recategorize('Gas only', 0.5)).toBe('Transfer in');
    expect(recategorize('Position', 0.5)).toBe('Position');
  });
  it('lists logless native-coin transactions from Blockscout', async () => {
    const fetcher = (async (url: string) => new Response(JSON.stringify(url.includes('txlistinternal')
      ? { status: '2', message: 'Some internal transactions within this block range have not yet been processed', result: [{ transactionHash: '0xAB', from: '0x74de', to: W, value: '21540065048383905', isError: '0' }, { transactionHash: '0xcd', from: W, to: '0x1', value: '0', isError: '0' }] }
      : { status: '1', message: 'OK', result: [{ hash: '0xEF', from: '0xc066', to: W, value: '765430583060780' }] }))) as typeof fetch;
    expect(await blockscoutNativeMoves(fetcher, W, 1, 2)).toEqual({ hashes: ['0xef'], internal: ['0xab'] });
  });
  it('counts Merkl rewards not claimed yet in Net value and as rewards earned while they built up', async () => {
    const portfolio = { address: W, protocols: [], wallets: [] } as never;
    const rewards = { address: W, updatedAt: '', status: 'ok', networks: [{ chain: 'Ethereum', status: 'ok', unclaimedUsd: 25.45, pendingUsd: 3.79, rewards: [{ address: '0x6052', symbol: 'USDe', decimals: 18, unclaimed: 25.45, pending: 3.79, unclaimedRaw: '', pendingRaw: '', priceUsd: 1, unclaimedUsd: 25.45, pendingUsd: 3.79 }] }] } as never;
    const a = await anchorFromPortfolio(portfolio, ['ethereum'], () => reads, rewards);
    expect(a.holdings.get(holdingKey('ethereum', 'merkl', 'usd'))).toBeCloseTo(29.24, 6);
    const t0 = Date.UTC(2026, 11, 1) / 1000, anchor = Date.UTC(2026, 11, 18) / 1000, USDE = '0x4c9edd5852cd905f086c759e8383e09bff1e68b3', loc = 'aave4:0xba1b';
    const prices: PriceBook = { gaps: [], rateSources: {}, price: () => 1, rate: () => null };
    // 88,000 USDe supplied with a 5.2% campaign: $12.5 a day, so $29.24 unclaimed took about 2.3 days to build up.
    const holdings = new Map([[holdingKey('ethereum', loc, USDE), 88_000], [holdingKey('ethereum', 'merkl', 'usd'), 29.24]]);
    const r = rebuildNetwork({ network: 'ethereum', events: [], holdings, anchorTime: anchor, boundaries: [t0], prices, anchorRates: new Map(), rateLinks: new Map(), locations: new Map(), rewardsApr: new Map([[`ethereum|${loc}`, 5.2]]) });
    const dec = r.months['2026-12']!;
    expect(dec.rewards).toBeCloseTo(29.24, 6);
    expect(r.snapshots[0]!.holdings[holdingKey('ethereum', 'merkl', 'usd')] ?? 0).toBeCloseTo(0, 6);
    expect(r.snapshots[1]!.valueUsd - r.snapshots[0]!.valueUsd).toBeCloseTo(29.24, 6);
  });
  it('pairs bridge legs by LayerZero guid, then by value and time', () => {
    const row = (network: 'ethereum' | 'plasma', time: number, valueUsd: number, bridgeGuid?: string): LedgerRow => ({ network, hash: `0x${time}`, time, category: 'Bridge', valueUsd, changes: [{ location: 'wallet', token: '0xt', amount: valueUsd }], notes: [], ...(bridgeGuid ? { bridgeGuid } : {}) });
    const rows = [row('ethereum', 100, -68_037, '0xg'), row('plasma', 900, 68_014, '0xg'), row('ethereum', 5000, -1000), row('plasma', 5300, 995), row('plasma', 9000, 574)];
    const { pairs, unmatched } = matchBridges(rows, () => 'USDT');
    expect(pairs.map(p => p.how)).toEqual(['guid', 'amount+time']);
    expect(unmatched.map(r => r.valueUsd)).toEqual([574]);
    const collision = matchBridges([row('ethereum', 10, -100), row('ethereum', 20, -100, 'a'),
      row('plasma', 30, 100, 'a')], () => 'USDT');
    expect(collision.pairs.map(p => p.how)).toEqual(['guid']);
    expect(matchBridges([row('ethereum', 10, -100, 'a'), row('plasma', 20, 100, 'b')], () => 'USDT').pairs).toHaveLength(0);
  });
});

describe('Incremental scans', () => {
  const wallet = '0x5ca1ab1e0000000000000000000000000000beef';
  const log = (block: number) => ({ address: '0xa', topics: [], data: '0x', logIndex: '0x0', transactionHash: `0x${block.toString(16)}`, blockNumber: `0x${block.toString(16)}` });
  const saved = { version: 1 as const, wallet, network: 'ethereum' as const, fromBlock: 100, toBlock: 200, scannedAt: '', logs: [log(100), log(150), log(200)] };
  it('reuses saved logs and scans only blocks after the saved finalized block', () => {
    const plan = planScan(saved, wallet, 120, 260);
    expect(plan.startAt).toBe(201);
    expect(plan.gaps).toEqual([[201, 260]]);
    expect(plan.kept.map(l => parseInt(l.blockNumber, 16))).toEqual([150, 200]);
  });
  it('scans only the older blocks when the history reaches one month further back', () => {
    const plan = planScan(saved, wallet, 50, 260);
    expect(plan.gaps).toEqual([[50, 99], [201, 260]]);
    expect(plan.kept.map(l => parseInt(l.blockNumber, 16))).toEqual([100, 150, 200]);
  });
  it('scans everything again when the saved scan belongs to another wallet or ended before the start', () => {
    expect(planScan(saved, wallet, 300, 400)).toMatchObject({ reuse: null, gaps: [[300, 400]], kept: [] });
    expect(planScan(saved, '0x0000000000000000000000000000000000000001', 120, 260).reuse).toBeNull();
  });
  it('keeps the newest copy and rejects other files', async () => {
    expect(parseScanState({ version: 2 })).toBeNull();
    const files = new Map<string, string>();
    const drive = { find: async (n: string) => files.has(n) ? { id: n } : null, download: async (id: string) => files.get(id)!, update: async (id: string, b: string) => { files.set(id, b); }, upload: async (n: string, b: string) => { files.set(n, b); } };
    const store = driveScanStore(drive, wallet);
    await store.write('ethereum', saved);
    expect((await store.read('ethereum'))?.toBlock).toBe(200);
    expect(files.has(`${wallet}-scan-ethereum.json`)).toBe(true);
  });
});

describe('Alchemy endpoints', () => {
  it('builds every network address from the one Base URL, and turns Base on only with a key', () => {
    const env = { BASE_ALCHEMY_URL: 'https://base-mainnet.g.alchemy.com/v2/abcDEF123456' } as NodeJS.ProcessEnv;
    expect(alchemyUrl('arbitrum', env)).toBe('https://arb-mainnet.g.alchemy.com/v2/abcDEF123456');
    expect(alchemyUrl('hyperevm', env)).toBe('https://hyperliquid-mainnet.g.alchemy.com/v2/abcDEF123456'); expect(alchemyUrl('arc', env)).toBe('https://arc-mainnet.g.alchemy.com/v2/abcDEF123456');
    expect(txHistoryChain('arbitrum', env).logsRpc).toContain('arb-mainnet.g.alchemy.com');
    expect(txHistoryChain('ethereum', env).logsRpc).toBe('https://rpc.mevblocker.io');
    expect(txHistoryChain('ethereum', env).archiveRpc).toContain('eth-mainnet.g.alchemy.com');
    // Robinhood Chain is shown by its current value only: past prices of its stock tokens are not reliable yet.
    expect(defaultTxHistoryNetworks(env)).toEqual(networkOrder.filter(n => n !== 'robinhood'));
    expect(defaultTxHistoryNetworks({} as NodeJS.ProcessEnv)).not.toContain('base');
  });
  it('lists wallet transactions in both directions across pages', async () => {
    const calls: unknown[] = [];
    const rpc = { url: '', call: async (_m: string, p: unknown[]) => { calls.push(p[0]); const q = p[0] as { fromAddress?: string; pageKey?: string }; if (q.fromAddress && !q.pageKey) return { transfers: [{ hash: '0xB', blockNum: '0x20' }], pageKey: 'n' }; if (q.fromAddress) return { transfers: [{ hash: '0xa', blockNum: '0x10' }] }; return { transfers: [{ hash: '0xb', blockNum: '0x20' }] }; } } as unknown as Rpc;
    const logs = await alchemyWalletTransactions(rpc, 'base', W, 1, 100);
    expect(logs.map(l => l.transactionHash)).toEqual(['0xa', '0xb']);
    expect(calls).toHaveLength(3);
  });
});

describe('borrower liquidation events', () => {
  it('combines Compound debt relief and collateral seizure', async () => {
    const c = ctx();
    c.reads = { ...reads, cometBase: async () => USDC } as ChainReads;
    const types = [{ type:'uint256' }, { type:'uint256' }];
    const result = await interpretTransaction(tx([
      log('AbsorbDebt', { absorber:POOL, borrower:W }, POOL, { types, values:[100000000n, 0n] }),
      log('AbsorbCollateral', { absorber:POOL, borrower:W, asset:WSTETH }, POOL, { types, values:[10n**18n, 0n] }),
    ], POOL), c);
    expect(result.notes).toContain('Liquidation');
    expect(result.deltas.get(holdingKey('ethereum', `comet:${POOL}`, USDC))).toBe(100);
    expect(result.deltas.get(holdingKey('ethereum', `comet:${POOL}`, WSTETH))).toBe(-1);
  });
  it('uses restored assets and removed collateral on Aave v4, excluding share counts', async () => {
    const c = ctx();
    c.reads = { ...reads, aaveV4Reserve: async (_: string,id: bigint) =>
      ({ underlying:id===1n ? WSTETH : USDC, decimals:id===1n ? 18 : 6 }) } as unknown as ChainReads;
    const event = log('Transfer', { from:W, to:POOL }, POOL, { types:[{type:'uint256'}], values:[0n] });
    event.topics = [keccak256(toHex('LiquidationCall(uint256,uint256,address,address,bool,uint256,uint256,(int256,int256,uint256),uint256,uint256,uint256)')), pad('0x01'), pad('0x02'), pad(W)];
    event.data = encodeAbiParameters([{type:'address'}, {type:'bool'}, ...Array(8).fill({type:'uint256'})],
      [POOL,false,100000000n,1n,0n,0n,0n,10n**18n,2n,3n]);
    const result = await interpretTransaction(tx([event], POOL), c);
    expect(result.notes).toContain('Liquidation');
    expect(result.deltas.get(holdingKey('ethereum', `aave4:${POOL}`, USDC))).toBe(100);
    expect(result.deltas.get(holdingKey('ethereum', `aave4:${POOL}`, WSTETH))).toBe(-1);
  });
});

it('counts Arc native USDC and its ERC20 transfer log only once', async () => {
  const token = '0x3600000000000000000000000000000000000000';
  const t = tx([log('Transfer',{from:W,to:POOL},token,{types:[{type:'uint256'}],values:[1000000n]})]);
  t.tx.value = '0xde0b6b3a7640000';
  t.tx.to = POOL;
  const result = await interpretTransaction({...t,network:'arc'}, {...ctx(),network:'arc',wrappedNative:token});
  expect(result.deltas.get(holdingKey('arc','wallet','native'))).toBe(-1);
  expect(result.deltas.has(holdingKey('arc','wallet',token))).toBe(false);
});

it('rebuilds all supported chains and reconciles pending and unclaimed rewards once', async () => {
  const updatedAt = '2026-12-16T21:34:35.123Z';
  const portfolio = { address: W, updatedAt, protocols: [],
    networks: networkOrder.map(n => ({chain:networkNames[n],status:'ok'})),
    wallets: networkOrder.map(n => ({chain:networkNames[n],status:'ok',tokens:[],pricedValueUsd:0,unpricedCount:0})),
  } as unknown as Portfolio;
  const rewards = {address:W,updatedAt,status:'ok',networks:[{chain:'Avalanche',status:'ok',
    rewards:[{address:USDC,unclaimedUsd:5,pendingUsd:3,breakdowns:[]}]}]} as unknown as MerklRewards;
  const fetcher: typeof fetch = async (_, init) => {
    const method = JSON.parse(String(init?.body ?? '{}')).method;
    const result = method === 'eth_blockNumber' ? '0x10' :
      method === 'eth_getBlockByNumber' ? {timestamp:'0x1'} :
      method === 'alchemy_getAssetTransfers' ? {transfers:[]} : [];
    return Response.json({result});
  };
  const { report } = await rebuildWalletHistory({address:W,portfolio,rewards,networks:[...networkOrder],
    anchorTime:Math.floor(Date.parse(updatedAt)/1000),from:Date.UTC(2026,11,1)/1000,fetcher});
  expect(report.networks).toEqual(networkOrder);
  expect(report.closing).toMatchObject({valuedAt:updatedAt,overviewUsd:8,differenceUsd:0,closingOnly:[]});
  expect(report.months.at(-1)?.netValueEnd).toBe(8);
});

it('never replaces a saved report with one that lost a network, as when the data limit is used up', async () => {
  const updatedAt = '2026-12-16T21:34:35.123Z', networks: NetworkId[] = ['ethereum', 'plasma'];
  const portfolio = { address: W, updatedAt, protocols: [], networks: networks.map(n => ({chain:networkNames[n],status:'ok'})),
    wallets: networks.map(n => ({chain:networkNames[n],status:'ok',tokens:[],pricedValueUsd:0,unpricedCount:0})) } as unknown as Portfolio;
  const answer = (method: string) => method === 'eth_blockNumber' ? '0x10' : method === 'eth_getBlockByNumber' ? {timestamp:'0x1'} : method === 'alchemy_getAssetTransfers' ? {transfers:[]} : [];
  // Ethereum refuses every request; Plasma answers.
  const { logsRpc, archiveRpc } = txHistoryChain('ethereum');
  const fetcher: typeof fetch = async (url, init) => [logsRpc, archiveRpc].includes(String(url)) ? Response.json({error:{code:-32000,message:'execution reverted'}})
    : Response.json({result: answer(JSON.parse(String(init?.body ?? '{}')).method)});
  const rebuild = (networksSaved?: NetworkId[]) => rebuildWalletHistory({address:W,portfolio,networks,networksSaved,anchorTime:Math.floor(Date.parse(updatedAt)/1000),from:Date.UTC(2026,11,1)/1000,fetcher});
  // The first History of a wallet, or one that never had Ethereum, is saved with a note.
  for (const saved of [undefined, ['plasma'] as NetworkId[]]) {
    const { report } = await rebuild(saved);
    expect(report.networks).toEqual(['plasma']); expect(report.coverage.notes.join(' ')).toContain('Ethereum: transaction replay unavailable');
  }
  await expect(rebuild(['ethereum', 'plasma'])).rejects.toThrow('Ethereum could not be read. Previous report retained.');
});

it('pairs Oku Plasma LP funding and collection by NFT without external flows or phantom opening inventory', async () => {
  const manager = '0x743e03cceb4af2efa3cc76838f6e8b50b63f184c', nft = pad('0x539a');
  const context = {...ctx(), network:'plasma' as const};
  const start = Date.UTC(2026,7,1)/1000;
  const events = await Promise.all([true,false].map(async deposit => {
    const amount = deposit ? 1000000000n : 1001000000n;
    const transfer = log('Transfer',deposit ? {from:W,to:POOL} : {from:POOL,to:W},USDC,{types:[{type:'uint256'}],values:[amount]});
    const position = {...transfer,address:manager,topics:[keccak256(toHex(deposit ? 'IncreaseLiquidity(uint256,uint128,uint256,uint256)' : 'Collect(uint256,address,uint256,uint256)')),nft],
      data:encodeAbiParameters([{type:'uint256'},{type:'uint256'},{type:'uint256'}],[1n,0n,amount])};
    const mint = {...position,topics:[transfer.topics[0],pad('0x00'),pad(W),nft],data:'0x'};
    const t = tx(deposit ? [transfer,mint,position] : [transfer,position]);
    return interpretTransaction({...t,network:'plasma',block:deposit ? 1 : 2,timestamp:start+(deposit ? 100 : 200)},context);
  }));
  expect(events.map(e => e.category)).toEqual(['Position','Position']);
  expect(events[0].opened).toEqual(['univ3:21402']);
  const prices: PriceBook = {gaps:[],rateSources:{},price:()=>1,rate:()=>null};
  const r = rebuildNetwork({network:'plasma',events,holdings:new Map([[holdingKey('plasma','wallet',USDC),1001]]),
    anchorTime:start+300,boundaries:[start],prices,anchorRates:new Map(),rateLinks:new Map(),locations:context.locations});
  expect(r.months['2026-08']).toMatchObject({moneyInOut:0,unresolved:0,interestEarned:0,swaps:1});
  expect(r.snapshots[0].holdings).toEqual({[holdingKey('plasma','wallet',USDC)]:1000});
});

it('assigns unequal Oku multicall deposits to their own NFTs', async () => {
  const manager = '0x743e03cceb4af2efa3cc76838f6e8b50b63f184c';
  const logs = [10n, 30n].flatMap((amount,i) => {
    const raw = amount * 1_000_000n;
    const transfer = log('Transfer',{from:W,to:POOL},USDC,{types:[{type:'uint256'}],values:[raw]});
    return [transfer,{...transfer,address:manager,
      topics:[keccak256(toHex('IncreaseLiquidity(uint256,uint128,uint256,uint256)')),pad(toHex(i+1))],
      data:encodeAbiParameters([{type:'uint128'},{type:'uint256'},{type:'uint256'}],[1n,0n,raw])}];
  });
  const e = await interpretTransaction({...tx(logs),network:'plasma'}, {...ctx(),network:'plasma'});
  expect(e.deltas.get(holdingKey('plasma','univ3:1',USDC))).toBe(10);
  expect(e.deltas.get(holdingKey('plasma','univ3:2',USDC))).toBe(30);
  expect(e.deltas.get(holdingKey('plasma','wallet',USDC))).toBe(-40);
});
