import { expect, it, vi } from 'vitest';
import type { ChainClient } from '../server/rpc';
import { readWallet } from '../server/wallet';
import { networks } from '../server/networks';
import { configuredTokenRegistry } from '../server/token-registry';
const wallet = '0x1111111111111111111111111111111111111111';
const usdc = '0x2222222222222222222222222222222222222222';
const eul = '0x3333333333333333333333333333333333333333';
const receipt = '0x4444444444444444444444444444444444444444';
const catalog = [{ address: usdc, symbol: 'USDC' }, { address: eul, symbol: 'EUL' }, { address: receipt, symbol: 'aUSDC' }] as const;
const savings = configuredTokenRegistry.sUSDai.addresses.ethereum! as `0x${string}`;
function fixture(options: { noPrice?: boolean; failBalance?: boolean; failReceiptCheck?: boolean; failNative?: boolean } = {}) {
  const blocks: bigint[] = [];
  const client = {
    getBalance: async ({ blockNumber }: any) => { blocks.push(blockNumber); if (options.failNative) throw new Error('private-rpc'); return 2n * 10n ** 18n; },
    multicall: async ({ contracts, blockNumber }: any) => { blocks.push(blockNumber); return contracts.map((c: any) => options.failBalance ? { status: 'failure', error: new Error('private-key') } : { status: 'success', result: c.address.toLowerCase() === usdc ? 5000000n : 3n * 10n ** 18n }); },
    readContract: async ({ functionName, address, blockNumber }: any) => {
      blocks.push(blockNumber);
      if (functionName === 'getPoolDataProvider') return usdc;
      if (functionName === 'getPool') return usdc;
      if (functionName === 'getAllATokens') { if (options.failReceiptCheck) throw new Error('secret'); return [{ tokenAddress: receipt, symbol: 'aUSDC' }]; }
      if (functionName === 'getAllFTokens') return [];
      if (functionName === 'symbol') return address.toLowerCase() === usdc ? 'USDC' : address.toLowerCase() === receipt ? 'aUSDC' : 'EUL';
      if (functionName === 'isMoolahVault') return false;
      if (functionName === 'decimals') return address.toLowerCase() === usdc ? 6 : 18;
      throw new Error(functionName);
    },
  } as unknown as ChainClient;
  const prices = vi.fn(async (..._args: any[]) => options.noPrice ? new Map<string, number>() : new Map([[networks.ethereum.wrappedNative.toLowerCase(), 3000], [networks.plasma.wrappedNative.toLowerCase(), 0.5], [usdc, 0.98], [eul, 2]]));
  return { client, prices, blocks };
}
it('reads native and token balances at one block, handles decimals, excludes receipt shares, and sums only wallet values', async () => {
  const f = fixture();
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices);
  expect(result.tokens.find(t => t.symbol === 'ETH')).toMatchObject({ balance: 2, valueUsd: 6000 });
  expect(result.tokens.find(t => t.symbol === 'USDC')).toMatchObject({ balance: 5, valueUsd: 4.9 });
  expect(result.tokens.find(t => t.symbol === 'aUSDC')).toMatchObject({ valueUsd: null, excludedReason: expect.stringContaining('receipt') });
  expect(result.pricedValueUsd).toBeCloseTo(6010.9);
  expect(f.blocks.every(b => b === 123n)).toBe(true);
  expect(f.prices.mock.calls[0][3].some((t: any) => t.address === receipt)).toBe(false);
});
it('uses Plasma native XPL with its own price and deduplicates added tokens per network', async () => {
  const f = fixture();
  const result = await readWallet(f.client, wallet, 123n, 'plasma', [], [usdc, eul, usdc], [...catalog], f.prices);
  expect(result.tokens.find(t => t.symbol === 'XPL')).toMatchObject({ balance: 2, priceUsd: 0.5, valueUsd: 1 });
  expect(result.tokens.filter(t => t.address.toLowerCase() === usdc)).toHaveLength(1);
  expect(result.pricedValueUsd).toBeCloseTo(11.9);
});
it('leaves unavailable prices unknown, without assuming USDC is worth $1', async () => {
  const f = fixture({ noPrice: true });
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices);
  expect(result.status).toBe('partial'); expect(result.pricedValueUsd).toBeNull();
  expect(result.tokens.find(t => t.symbol === 'USDC')).toMatchObject({ balance: 5, priceUsd: null, valueUsd: null });
});
it('keeps a native balance when token reads fail, with unknown additional holdings and no raw provider details', async () => {
  const f = fixture({ failBalance: true });
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices);
  expect(result.status).toBe('partial'); expect(result.pricedValueUsd).toBe(6000);
  expect(result.unpricedCount).toBe(3); expect(JSON.stringify(result)).not.toContain('private');
});
it('retries only failed balances with smaller batches at the same block and clears recovered income warnings', async () => {
  const f = fixture(), original = f.client.multicall;
  const calls: any[] = [];
  f.client.multicall = (async (args: any) => {
    calls.push(args);
    const rows = await original(args);
    return calls.length === 1 ? rows.map((r: any, i: number) => i === 1 ? { status: 'failure', error: Error('private-rpc') } : r) : rows;
  }) as typeof original;
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [{ address: usdc, symbol: 'USDC' }, { address: savings, symbol: 'sUSDai' }], f.prices);
  expect(calls.map(c => [c.contracts.length, c.batchSize, c.blockNumber])).toEqual([[2, 8192, 123n], [1, 2048, 123n]]);
  expect(calls[1].contracts[0].address).toBe(savings);
  expect(result.interestDiscoveryComplete).toBe(true);
  expect(result.interestDiscoveryIssues).toBeUndefined();
  expect(result.tokens.some(t => t.address === savings && t.balance === 3)).toBe(true);
});
it('recovers a thrown balance batch and transient receipt and held-token metadata failures', async () => {
  const f = fixture(), multicall = f.client.multicall, read = f.client.readContract;
  let batches = 0; const seen = new Set<string>();
  f.client.multicall = (async (args: any) => { if (++batches === 1) throw Error('private-rpc'); expect(args.batchSize).toBe(2048); return multicall(args); }) as typeof multicall;
  f.client.readContract = (async (args: any) => {
    const key = args.functionName;
    if (['getAllATokens', 'getAllFTokens', 'getPool', 'symbol', 'decimals'].includes(key) && !seen.has(key)) { seen.add(key); throw Error('transient'); }
    return read(args);
  }) as typeof read;
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [{ address: savings, symbol: 'sUSDai' }], f.prices);
  expect(batches).toBe(2); expect(result.interestDiscoveryComplete).toBe(true); expect(result.interestDiscoveryIssues).toBeUndefined();
  expect(result.tokens.find(t => t.address === savings)?.excludedReason).toBeUndefined();
  expect(f.blocks.every(b => b === 123n)).toBe(true);
});
it('retains unresolved balance and receipt failures with precise safe diagnostics after bounded retries', async () => {
  const f = fixture({ failBalance: true }), multi = vi.fn(f.client.multicall); f.client.multicall = multi as typeof f.client.multicall;
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [{ address: savings, symbol: 'sUSDai' }], f.prices);
  expect(multi).toHaveBeenCalledTimes(2); expect(result.interestDiscoveryComplete).toBe(false);
  expect(result.interestDiscoveryIssues).toEqual([`sUSDai (${savings}): balance read failed after retry.`]);
  expect(JSON.stringify(result)).not.toContain('private');
  const g = fixture({ failReceiptCheck: true });
  const receiptFailure = await readWallet(g.client, wallet, 123n, 'ethereum', [], [], [{ address: savings, symbol: 'sUSDai' }], g.prices);
  expect(receiptFailure.interestDiscoveryComplete).toBe(false);
  expect(receiptFailure.interestDiscoveryIssues).toEqual(['Receipt classification failed after retry: Aave receipt-token list.']);
  expect(receiptFailure.tokens.find(t => t.address === savings)?.valueUsd).toBeNull();
});
it('does not mark wallet income incomplete for a failed savings receipt already counted in lending', async () => {
  const f = fixture({ failBalance: true });
  const protocol = { id: 'morpho', name: 'Morpho', status: 'ok', coverage: '', positions: [{ id: 'morpho-vault-test', receiptTokens: [savings] }] } as any;
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [protocol], [], [{ address: savings, symbol: 'sUSDai' }], f.prices);
  expect(result.status).toBe('partial');
  expect(result.interestDiscoveryComplete).toBe(true);
  expect(result.interestDiscoveryIssues).toBeUndefined();
});
it('excludes ERC20 values when receipt classification fails instead of risking double-counted deposits', async () => {
  const f = fixture({ failReceiptCheck: true });
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices);
  expect(result.status).toBe('partial'); expect(result.pricedValueUsd).toBe(6000);
  expect(result.tokens.find(t => t.symbol === 'USDC')?.excludedReason).toContain('receipt-token check');
});
it('excludes a held Morpho vault already represented by its protocol position', async () => {
  const f = fixture();
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [{ id: 'morpho', name: 'Morpho', status: 'ok', coverage: 'test', positions: [{ id: `morpho-vault-${eul}` } as any] }], [], [...catalog], f.prices);
  expect(result.tokens.find(t => t.address.toLowerCase() === eul)?.excludedReason).toContain('receipt');
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('does not count an added Aave debt-accounting token as a positive wallet asset', async () => {
  const f = fixture();
  const client = { ...f.client, readContract: async (args: any) => args.functionName === 'POOL' && args.address.toLowerCase() === eul ? usdc : f.client.readContract(args) } as unknown as ChainClient;
  const result = await readWallet(client, wallet, 123n, 'ethereum', [], [eul], [...catalog], f.prices);
  expect(result.tokens.find(t => t.address.toLowerCase() === eul)?.excludedReason).toContain('debt accounting');
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('keeps Arbitrum native ETH and excludes Arbitrum Compound receipt shares from wallet totals', async () => {
  const f = fixture();
  const prices = async () => new Map([[networks.arbitrum.wrappedNative.toLowerCase(), 3000], [usdc, 0.98], [eul, 2]]);
  const comet = networks.arbitrum.compoundMarkets[0].address;
  const result = await readWallet(f.client, wallet, 42161n, 'arbitrum', [], [], [...catalog, { address: comet, symbol: 'cUSDC' }], prices);
  expect(result.chain).toBe('Arbitrum');
  expect(result.tokens.find(t => t.address === 'native')).toMatchObject({ symbol: 'ETH', balance: 2, valueUsd: 6000 });
  expect(result.tokens.find(t => t.address.toLowerCase() === comet.toLowerCase())?.excludedReason).toContain('receipt');
  expect(result.pricedValueUsd).toBeCloseTo(6010.9);
});
it('excludes registered Euler receipt balances even when its position reader is unavailable', async () => {
  const f = fixture(); const original = f.client.readContract;
  f.client.readContract = (async (args: any) => args.functionName === 'isProxy' ? args.args[0].toLowerCase() === eul : original(args)) as typeof original;
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [{ id: 'euler', name: 'Euler', coverage: '', status: 'error', positions: [] }], [], [...catalog], f.prices);
  expect(result.tokens.find(t => t.address === eul)).toMatchObject({ valueUsd: null, excludedReason: expect.stringContaining('Euler') });
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('excludes Spark debt accounting and savings shares even when the Spark position reader failed', async () => {
  const { SPARK_LEND, sparkVaults } = await import('../server/deployments/spark');
  const f = fixture();
  const client = { ...f.client, readContract: async (args: any) => args.functionName === 'POOL' && args.address.toLowerCase() === eul ? SPARK_LEND.pool : f.client.readContract(args) } as unknown as ChainClient;
  const vault = sparkVaults.ethereum[0].address;
  const result = await readWallet(client, wallet, 123n, 'ethereum', [{ id: 'spark', name: 'Spark', coverage: '', status: 'error', positions: [] }], [], [...catalog, { address: vault, symbol: 'spETH' }], f.prices);
  expect(result.tokens.find(t => t.address.toLowerCase() === eul)?.excludedReason).toContain('Spark');
  expect(result.tokens.find(t => t.address.toLowerCase() === vault.toLowerCase())?.excludedReason).toContain('receipt');
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('excludes legacy Lista Earn shares even if the Lista reader is unavailable and the factory has no registration', async () => {
  const f = fixture(), legacy = '0x9651ae50a5763c6f9b883f9d50e8116281cfcab2';
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [legacy], [...catalog], f.prices);
  expect(result.tokens.find(t => t.address.toLowerCase() === legacy)).toMatchObject({ excludedReason: expect.stringContaining('receipt'), valueUsd: null });
  expect(result.pricedValueUsd).toBeCloseTo(6010.9);
});
it('excludes a factory-registered Lista vault when protocol discovery failed', async () => {
  const f = fixture(), original = f.client.readContract;
  f.client.readContract = (async (args: any) => args.functionName === 'isMoolahVault' ? args.args[0] === eul : original(args)) as typeof original;
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices);
  expect(result.tokens.find(t => t.address === eul)).toMatchObject({ excludedReason: expect.stringContaining('Lista Earn receipt'), valueUsd: null });
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('excludes Horizon receipt and debt accounting tokens from Ethereum wallet totals', async () => {
  const { AAVE_HORIZON } = await import('../server/deployments/aave-horizon');
  const f = fixture();
  const client = { ...f.client, readContract: async (args: any) => args.functionName === 'POOL' && args.address.toLowerCase() === eul ? AAVE_HORIZON.pool : f.client.readContract(args) } as unknown as ChainClient;
  const result = await readWallet(client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices);
  expect(result.tokens.find(t => t.address === eul)).toMatchObject({ valueUsd: null, excludedReason: expect.stringContaining('accounting token') });
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('excludes a verified Uniswap LP token already valued as underlying liquidity', async () => {
  const f = fixture();
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], [...catalog], f.prices, [eul]);
  expect(result.tokens.find(t => t.address === eul)).toMatchObject({ valueUsd: null, excludedReason: expect.stringContaining('receipt') });
  expect(result.pricedValueUsd).toBeCloseTo(6004.9);
});

it('excludes canonical Sky savings receipts from wallet value even if their protocol read failed', async () => {
  const { SKY_SAVINGS } = await import('../server/deployments/sky');
  const f = fixture();
  const result = await readWallet(f.client, wallet, 123n, 'ethereum', [], [], SKY_SAVINGS.map(v => ({ address:v.address, symbol:v.label })), f.prices);
  for (const vault of SKY_SAVINGS) expect(result.tokens.find(t => t.address.toLowerCase() === vault.address.toLowerCase())?.excludedReason).toBeTruthy();
  expect(result.pricedValueUsd).toBe(6000); // Only native ETH, with no duplicate savings-share value.
});
