import { encodeAbiParameters, encodeEventTopics, parseAbiItem, type AbiEvent } from 'viem';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChainReads } from '../server/tx-history/chain-reads.js';
import { smartVaultAt } from '../server/tx-history/fluid-smart.js';
import { interpretTransaction } from '../server/tx-history/interpret.js';
import { FLUID_VAULT_FACTORY } from '../server/tx-history/labels.js';
import { holdingKey, type ChainTx, type Location, type RawLog } from '../server/tx-history/types.js';
// Apps open a Fluid loan through a helper contract: it mints the position NFT, fills it, and hands it to the wallet.
const W = '0x5ca1ab1e0000000000000000000000000000beef', OTHER = '0x5ca1ab1e0000000000000000000000000000cafe', HELPER = '0x1a1ea23c00000000000000000000000000000001', ZERO = '0x0000000000000000000000000000000000000000';
const VAULT = '0x2f3780e21cae11bea9b8b9ec06ed4a1ef7eb8ca0', LIQUIDITY = '0x52aa899454998be5b000ad077a46bbe360f4e497', SUSDE = '0x9d39a5de30e57443bff2a8307a4256c8797a3497', GHO = '0x40d16fc0246ad3160ccc09b8d0d3a2cd28ae6c2f', POOL = '0xde632c3a00000000000000000000000000000001', UNIT = 10n ** 18n;
const log = (address: string, signature: string, args: Record<string, unknown>): RawLog => {
  const item = parseAbiItem(signature as never) as AbiEvent, plain = item.inputs.filter(i => !i.indexed);
  return { address, topics: encodeEventTopics({ abi: [item], eventName: item.name, args } as never) as string[], data: encodeAbiParameters(plain, plain.map(i => args[i.name!]) as never), logIndex: '0x0', transactionHash: '0x1', blockNumber: '0x1' };
};
const nft = (from: string, to: string, id = 77n) => log(FLUID_VAULT_FACTORY, 'event Transfer(address indexed from, address indexed to, uint256 indexed id)', { from, to, id });
const coins = (token: string, from: string, to: string, value: number) => log(token, 'event Transfer(address indexed from, address indexed to, uint256 value)', { from, to, value: BigInt(value) * UNIT });
const liquidity = (token: string, supply: number, borrow: number, user = VAULT) => log(LIQUIDITY, 'event LogOperate(address indexed user, address indexed token, int256 supplyAmount, int256 borrowAmount, address withdrawTo, address borrowTo, uint256 totalAmounts, uint256 exchangePricesAndConfig)',
  { user, token, supplyAmount: BigInt(supply) * UNIT, borrowAmount: BigInt(borrow) * UNIT, withdrawTo: ZERO, borrowTo: ZERO, totalAmounts: 0n, exchangePricesAndConfig: 0n });
const operate = (user: string, col: number, debt: number, id = 77n) => log(VAULT, 'event LogOperate(address user_, uint256 nftId_, int256 colAmt_, int256 debtAmt_, address to_)', { user_: user, nftId_: id, colAmt_: BigInt(col) * UNIT, debtAmt_: BigInt(debt) * UNIT, to_: user });
const none = async () => null, reads = { token: async (a: string) => ({ address: a, symbol: 'T', decimals: 18 }), aaveUnderlying: none, aavePool: none, cometBase: none, eulerVault: none, eulerDebtVault: none } as unknown as ChainReads;
const book = (logs: RawLog[], locations = new Map<string, Location>(), value = 0n) => interpretTransaction({ network: 'ethereum', hash: '0x1', block: 1, index: 0, timestamp: 1, tx: { hash: '0x1', from: W, to: HELPER, value: `0x${value.toString(16)}`, input: '0x', transactionIndex: '0x0', blockNumber: '0x1', gasPrice: '0x0' },
  receipt: { transactionHash: '0x1', status: '0x1', gasUsed: '0x0', effectiveGasPrice: '0x0', logs, blockNumber: '0x1', transactionIndex: '0x0', from: W, to: HELPER } } as ChainTx, { wallet: W, network: 'ethereum', reads, wrappedNative: '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', isSpam: () => false, locations, rateLinks: new Map() });
const at = (l: string, t: string) => holdingKey('ethereum', l, t);

describe('a Fluid loan opened through a helper contract', () => {
  it('is the wallet’s position from that transaction on, with every change counted once', async () => {
    // The helper opens the loan with a little collateral, then adds the rest and borrows in a second change.
    const e = await book([coins(SUSDE, W, HELPER, 1_000), nft(ZERO, HELPER), liquidity(SUSDE, 10, 0), operate(HELPER, 10, 0), liquidity(SUSDE, 4_990, 0), liquidity(GHO, 0, 4_500), operate(HELPER, 4_990, 4_500), nft(HELPER, W)]);
    expect(e.category).toBe('Position'); expect(e.opened).toEqual(['fluid-nft-77']);
    expect(e.deltas.get(at('fluid-nft-77', SUSDE))).toBeCloseTo(5_000, 6); expect(e.deltas.get(at('fluid-nft-77', GHO))).toBeCloseTo(-4_500, 6); expect(e.deltas.get(at('wallet', SUSDE))).toBe(-1_000);
  });
  it('takes what the wallet paid, ETH sent along included, when the vault holds pool shares', async () => {
    const locations = new Map<string, Location>(), e = await book([coins(SUSDE, W, HELPER, 100), nft(ZERO, HELPER), operate(HELPER, 7, 0), nft(HELPER, W), coins(SUSDE, HELPER, W, 5)], locations, 2n * UNIT);
    expect(locations.get('fluid-nft-77')!.kind).toBe('smart-vault');
    expect(e.deltas.get(at('fluid-nft-77', SUSDE))).toBe(95); expect(e.deltas.get(at('fluid-nft-77', '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2'))).toBe(2);
  });
  it('reads the coins behind a pool share from the pool’s own events, and leaves out the pool’s later trades', async () => {
    const shares = 21n * UNIT / 2n, poolEvent = (amount: bigint) => log(POOL, 'event PoolChange(uint256 shares, uint256 token0, uint256 token1)', { shares: amount, token0: 3n, token1: 9n });
    const op = (col: bigint, debt: bigint, user = HELPER) => log(VAULT, 'event LogOperate(address user_, uint256 nftId_, int256 colAmt_, int256 debtAmt_, address to_)', { user_: user, nftId_: 77n, colAmt_: col, debtAmt_: debt, to_: user });
    const locations = new Map<string, Location>(), opened = await book([nft(ZERO, HELPER), liquidity(SUSDE, 100, 0, POOL), liquidity(GHO, 40, 0, POOL), poolEvent(shares), liquidity(SUSDE, 7, 7, POOL), liquidity(GHO, 0, 90), op(shares, 90n * UNIT), nft(HELPER, W)], locations);
    expect(locations.get('fluid-nft-77')!.kind).toBe('smart-vault'); expect(opened.deltas.get(at('fluid-nft-77', SUSDE))).toBe(100); expect(opened.deltas.get(at('fluid-nft-77', GHO))).toBe(40 - 90);
  });
  it('counts ETH a pool-share position pays straight to the wallet, also when the vault writes its event first', async () => {
    const WETH = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', shares = 126n * UNIT / 100n;
    const paid = log(LIQUIDITY, 'event LogOperate(address indexed user, address indexed token, int256 supplyAmount, int256 borrowAmount, address withdrawTo, address borrowTo, uint256 totalAmounts, uint256 exchangePricesAndConfig)',
      { user: POOL, token: '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', supplyAmount: -2n * UNIT, borrowAmount: 0n, withdrawTo: W, borrowTo: ZERO, totalAmounts: 0n, exchangePricesAndConfig: 0n });
    const e = await book([log(VAULT, 'event LogOperate(address user_, uint256 nftId_, int256 colAmt_, int256 debtAmt_, address to_)', { user_: W, nftId_: 77n, colAmt_: -shares, debtAmt_: 0n, to_: W }), paid, log(POOL, 'event PoolChange(uint256 shares, uint256 token0, uint256 token1)', { shares, token0: 0n, token1: 2n * UNIT })]);
    expect(e.deltas.get(at('fluid-nft-77', WETH))).toBe(-2); expect(e.deltas.get(at('wallet', 'native'))).toBe(2); expect(e.category).toBe('Position');
  });
  it('leaves other people’s positions alone', async () => {
    const e = await book([nft(ZERO, HELPER), liquidity(SUSDE, 10, 0), operate(HELPER, 10, 0), nft(HELPER, OTHER)]);
    expect([...e.deltas.keys()].some(k => k.includes('fluid-nft'))).toBe(false); expect(e.opened).toEqual([]);
  });
});

describe('a Fluid position read at a past block', () => {
  afterEach(() => vi.unstubAllGlobals());
  const answer = (body: object) => vi.stubGlobal('fetch', vi.fn(async (_: unknown, init: { body: string }) => new Response(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(init.body).id, ...body }), { headers: { 'content-type': 'application/json' } })));
  it('is empty before it was opened', async () => { answer({ error: { code: 3, message: 'execution reverted', data: '0x' } }); expect(await smartVaultAt('http://archive', 'ethereum', 77n, 1, W)).toEqual(new Map()); });
  it('is empty while someone else owned it', async () => { answer({ result: `0x${OTHER.slice(2).padStart(64, '0')}` }); expect(await smartVaultAt('http://archive', 'ethereum', 77n, 1, W)).toEqual(new Map()); });
  it('is unknown, not empty, when the provider fails', async () => { answer({ error: { code: -32000, message: 'header not found' } }); expect(await smartVaultAt('http://archive', 'ethereum', 77n, 1, W)).toBeNull(); });
});
