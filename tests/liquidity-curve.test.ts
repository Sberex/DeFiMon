import { describe, expect, it } from 'vitest';
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi, toFunctionSelector, type Address, type Hex } from 'viem';
import published from '../analysis/pool-catalog.json';
import { minimumPoolUsd } from '../src/app-config';
import { poolProfit } from '../src/pools';
import { encodeScan, scanBalances } from '../server/liquidity/balance-scan';
import { parsePoolCatalog, type CatalogShare, type PoolCatalog } from '../server/liquidity/catalog';
import { createPast } from '../server/liquidity/past';
import { readLiquidity, shareModel, unavailableLiquidity } from '../server/liquidity/reader';
import { cvxPerCrv } from '../server/liquidity/stakes';
import { protocolDescriptions } from '../server/protocol-descriptions';
import { supportsUniswap } from '../server/uniswap/deployments';
import { networkOrder } from '../src/networks';
import type { ChainClient } from '../server/rpc';
const at = (n: number) => `0x${n.toString(16).padStart(40, '0')}` as Address, E18 = 10n ** 18n, WALLET = at(0xaaaa);
const word = (...values: bigint[]) => encodeAbiParameters(values.map(() => ({ type: 'uint256' as const })), values), id = (signature: string) => toFunctionSelector(`function ${signature}`);
const coins: Record<string, [string, number]> = { [at(1)]: ['USDC', 6], [at(2)]: ['crvUSD', 18], [at(3)]: ['3CRV', 18], [at(4)]: ['DAI', 18], [at(5)]: ['CRV', 18] };
const plain: CatalogShare = { exchange: 'curve', name: 'Curve', kind: 'curve', pool: at(10), coins: [at(1), at(2)], fee: 100, stakes: [['convex', at(20)]] };
const catalogOf = (...shares: CatalogShare[]): PoolCatalog => parsePoolCatalog({ version: 1, updatedAt: '2026-12-24T00:00:00Z', minimumPoolUsd, networks: { ethereum: { coins, shares } } });

describe('the list of pools', () => {
  it('is published with the threshold of config/config.json and only known networks and coins', () => {
    const list = parsePoolCatalog(published); expect(list.minimumPoolUsd).toBe(minimumPoolUsd); expect(minimumPoolUsd).toBeGreaterThan(0);
    for (const network of Object.keys(list.networks)) expect(networkOrder).toContain(network);
    expect(list.networks.ethereum!.shares.filter(s => s.exchange === 'curve').length).toBeGreaterThan(100);
    for (const { shares } of Object.values(list.networks)) expect(new Set(shares.map(s => s.lp ?? s.pool)).size).toBe(shares.length); expect(() => catalogOf(plain, plain)).toThrow();
  });
  it('refuses a list with an unknown coin, place or network shape', () => {
    const bad = (s: object) => () => catalogOf({ ...plain, ...s } as CatalogShare);
    expect(bad({ coins: [at(99)] })).toThrow('Invalid pool catalog'); expect(bad({ stakes: [['bank', at(20)]] })).toThrow(); expect(bad({ lp: 'x' })).toThrow();
    expect(bad({ base: { pool: at(11), lp: at(3), coins: [at(4)] } })).toThrow(); expect(() => parsePoolCatalog(null)).toThrow();
  });
  it('covers the exchanges that config/protocols describes, and Uniswap is described where it is read', () => {
    const uniswap = protocolDescriptions.find(d => d.protocol === 'uniswap')!.pools!;
    for (const p of uniswap) expect([p.id, ...p.networks].sort()).toEqual([p.id, ...networkOrder.filter(n => supportsUniswap(n, Number(p.id.slice(1))))].sort());
    expect(unavailableLiquidity('ethereum').map(r => [r.exchange, r.status])).toContainEqual(['curve', 'error']); expect(unavailableLiquidity('arc').map(r => r.name)).toEqual(['Aero Slipstream', 'Aero Basic']);
  });
});

describe('Curve', () => {
  const model = (share: CatalogShare, units = 10n * E18) => shareModel('ethereum', { coins }, share, units, share.pool, null);
  it('gives every owner their share of all balances, whatever the virtual price says', () => {
    const r = model(plain).parse([11n * E18 / 10n, 100n * E18, [E18, 2n * E18], 300_000_000n, 700n * E18])!;
    expect(r).toMatchObject({ amounts: [30, 70], index: 1.1e18, rates: [1e18, 2e18], share: 0.1 });
  });
  it('opens the pool token of another pool into its coins', () => {
    const share: CatalogShare = { ...plain, coins: [at(2), at(3)], base: { pool: at(11), lp: at(3), coins: [at(4), at(1)] } }, m = model(share);
    expect(m.position.tokens.map(t => t.symbol)).toEqual(['crvUSD', 'DAI', 'USDC']); expect(m.position.name).toBe('crvUSD / 3CRV');
    // A tenth of 200 3CRV is 20 of 1,000 3CRV: 2% of 5,000 DAI and 6,000 USDC.
    const row = [E18, 100n * E18, null, 500n * E18, 200n * E18, 1000n * E18, null, 5000n * E18, 6_000_000_000n];
    expect(m.parse(row)!.amounts).toEqual([50, 100, 120]);
    for (const missing of [0, 5, 8]) expect(m.parse(row.map((v, i) => i === missing ? null : v))).toBeNull();
  });
  it('gives no trading fees where lending interest comes in the same counter, and says so', () => {
    const m = model({ ...plain, mixed: true }), r = m.parse([E18, 100n * E18, null, 1n, 1n])!; expect(r.index).toBeUndefined(); expect(m.position.notes.join()).toContain('lending interest');
  });
  it('does not call it a fee when the pool grew less than its coins', () => {
    const p = poolProfit({ then: { amounts: [100, 100], index: 1, rates: [1, 1] }, now: { amounts: [100, 100], index: 1.001, rates: [1, 1.01] }, prices: [1, 1], days: 30 })!;
    expect(p).toMatchObject({ feesUsd: null, impermanentLossUsd: null, resultUsd: 0 }); expect(p.coinYieldUsd).toBeCloseTo(1);
  });
  it('adds CVX to CRV as Convex prints it', () => { expect(cvxPerCrv(0n)).toBe(1); expect(cvxPerCrv(99_000_000n * E18)).toBeCloseTo(0.01); expect(cvxPerCrv(100_000_000n * E18)).toBe(0); });
});

const mc = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[])']);
/** One network. `state(target, data, block)` answers a read, null refuses it. `scan: false` makes the small balance program fail. */
function chain(state: (target: string, data: Hex, block: bigint) => Hex | null, options: { scan?: boolean; down?: boolean } = {}) {
  let requests = 0;
  const client = {
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ number: blockNumber, timestamp: blockNumber }),
    call: async ({ to, data, blockNumber }: { to?: string; data: Hex; blockNumber: bigint }) => {
      requests++; if (options.down) throw new Error('503');
      if (!to) {
        if (options.scan === false) throw new Error('CreateContractSizeLimit');
        const targets = data.slice(encodeScan(WALLET, []).length).match(/.{40}/g) ?? [], ask = `0x70a08231${WALLET.slice(2).padStart(64, '0')}` as Hex;
        return { data: `0x${targets.map(t => (state(`0x${t}`, ask, blockNumber) ?? `0x${'f'.repeat(64)}`).slice(2)).join('')}` as Hex };
      }
      const { args } = decodeFunctionData({ abi: mc, data });
      return { data: encodeFunctionResult({ abi: mc, functionName: 'aggregate3', result: args![0].map(c => { const r = state(c.target.toLowerCase(), c.callData, blockNumber); return { success: r !== null, returnData: r ?? '0x' }; }) }) };
    },
  } as unknown as ChainClient;
  return { client, count: () => requests, past: createPast({ clientFor: (_n, fallback) => fallback ? null : client }) };
}
describe('balances in many contracts', () => {
  const targets = Array.from({ length: 1500 }, (_, i) => at(1000 + i)), state = (t: string) => t === at(1007) ? word(5n) : t === at(2200) ? word(7n) : t === at(1001) ? null : word(0n);
  it('asks at most 700 in one request, because the answer has a size limit', async () => {
    const c = chain(state), found = await scanBalances(c.client, WALLET, targets, 1n);
    expect(c.count()).toBe(3); expect(found[7]).toBe(5n); expect(found[1200]).toBe(7n); expect(found[0]).toBe(0n); expect(found[1]).toBeNull();
  });
  it('uses the ordinary way where a network refuses the program, and fails when nobody answers', async () => {
    expect((await scanBalances(chain(state, { scan: false }).client, WALLET, targets.slice(0, 10), 1n))[7]).toBe(5n);
    await expect(scanBalances(chain(state, { down: true }).client, WALLET, targets.slice(0, 10), 1n)).rejects.toThrow();
  });
});

describe('a wallet with Curve pools', () => {
  const NOW = 10_000_000n, CVX = '0x4e3fbd56cd56c3e72c1403e103b45db9da5b9d2b', CRV = '0xd533a949740bb3306d119cc777fa900ba034cd52';
  const text = (s: string) => encodeAbiParameters([{ type: 'string' }], [s]);
  /** 100 of 1,000 LP tokens in Convex, in a pool of `total` USDC and `total` crvUSD. */
  const state = (total: bigint) => (target: string, data: Hex, block: bigint): Hex | null => {
    const call = data.slice(0, 10), old = block < NOW;
    if (target === at(20)) return call === id('balanceOf(address)') ? word(100n * E18) : call === id('earned(address)') ? word(3n * E18) : call === id('rewardPerToken()') ? word(old ? E18 : 2n * E18) : call === id('extraRewardsLength()') ? word(0n) : null;
    if (target === at(10)) return call === id('get_virtual_price()') ? word(old ? E18 : 1_001n * E18 / 1000n) : call === id('totalSupply()') ? word(1000n * E18) : call === id('balances(uint256)') ? data.endsWith('0') ? word((old ? total : total * 1001n / 1000n) * 1_000_000n) : word((old ? total : total * 1001n / 1000n) * E18) : call === id('balanceOf(address)') ? word(0n) : null;
    if (target === CVX || target === CRV) return call === id('totalSupply()') ? word(100_000_000n * E18) : call === id('symbol()') ? text(target === CRV ? 'CRV' : 'CVX') : call === id('decimals()') ? word(18n) : null;
    return null;
  };
  const prices = (map: Record<string, number>) => async () => new Map(Object.entries(map)), all = { [at(1)]: 1, [at(2)]: 1, [CRV]: 0.5 };
  const read = (c: ReturnType<typeof chain>, map: Record<string, number> = all, list: PoolCatalog | null = catalogOf(plain)) => readLiquidity(c.client, WALLET, NOW, 'ethereum', { catalog: async () => list, prices: prices(map) as never, past: c.past }).then(r => r.find(x => x.exchange === 'curve')!);
  it('counts coins and waiting rewards once, with the result of 30 days and the place of the stake', async () => {
    const r = await read(chain(state(100_000n))), p = r.positions[0];
    expect(r).toMatchObject({ status: 'ok', exchange: 'curve', receiptTokens: [] }); expect(r.positions).toHaveLength(1);
    expect(p).toMatchObject({ stakedIn: 'Convex', feesInside: true }); expect(p.netValueUsd).toBeCloseTo(20_020 + 1.5); expect(p.rewards).toHaveLength(1);
    expect(p.profit).toMatchObject({ days: 30 }); expect(p.profit!.resultUsd).toBeCloseTo(20); expect(p.profit!.feesUsd).toBeCloseTo(20.01, 1); expect(p.profit!.rewardsUsd).toBeCloseTo(50);
  });
  it('leaves out a pool under the threshold and says so', async () => {
    const r = await read(chain(state(BigInt(minimumPoolUsd) / 2n - 100n))); expect(r.positions).toEqual([]); expect(r.message).toContain('$10,000'); expect(r.status).toBe('ok');
    expect((await read(chain(state(BigInt(minimumPoolUsd) / 2n + 100n)))).positions).toHaveLength(1);
  });
  it('never shows zero for what is not known', async () => {
    const coin = await read(chain(state(100_000n)), { [at(1)]: 1, [CRV]: 0.5 }); expect(coin.status).toBe('partial'); expect(coin.positions[0].netValueUsd).toBeNull(); expect(coin.positions[0].profitNote).toContain('no price');
    const reward = await read(chain(state(100_000n)), { [at(1)]: 1, [at(2)]: 1 }); expect(reward.status).toBe('partial'); expect(reward.positions[0].netValueUsd).toBeCloseTo(20_020); expect(reward.positions[0].rewards![0].valueUsd).toBeNull(); expect(reward.positions[0].profit!.rewardsUsd).toBeNull();
    const broken = await read(chain((t, d, b) => t === at(10) && d.startsWith(id('totalSupply()')) ? null : state(100_000n)(t, d, b))); expect(broken.status).toBe('error'); expect(broken.positions[0].netValueUsd).toBeNull();
    expect((await read(chain(state(1n), { down: true }))).status).toBe('error'); expect(await read(chain(state(1n)), all, null)).toMatchObject({ status: 'error', message: expect.stringContaining('list of pools') });
  });
});
