import { expect, it } from 'vitest';
import { configuredTokenRegistry, parseTokenRegistry } from '../server/token-registry';
import { createSavingsRateService, savingsGroup } from '../server/savings-rates';
import { applyWalletInterest } from '../server/wallet-interest';
import type { ChainClient } from '../server/rpc';
import { networkOrder } from '../src/networks';

it('resolves Savings BTC deployments by network and contract without changing their category', () => {
  const assets = Object.entries(configuredTokenRegistry).filter(([, t]) => t.peg === 'Savings BTC');
  expect(assets.length).toBeGreaterThanOrEqual(10);
  for (const [name, t] of assets) {
    expect(t.category).toBe('Other');
    expect(t.intrinsicOracles?.length).toBeGreaterThan(0);
    for (const n of networkOrder) if (t.addresses[n]) expect(savingsGroup(n, t.addresses[n]!)).toBe(name);
  }
  expect(savingsGroup('ethereum', configuredTokenRegistry.avBTC.addresses.ethereum!)).toBeUndefined();
});

it('applies the canonical rate to a bridged savings BTC balance', async () => {
  const address = configuredTokenRegistry.savBTC.addresses.ethereum!;
  const wallet = await applyWalletInterest({ chain: 'Ethereum', status: 'ok', tokens: [
    { address, category: 'Other', symbol: 'savBTC', balance: 1, priceUsd: 50000, valueUsd: 50000 },
  ], pricedValueUsd: 50000, unpricedCount: 0, coverage: '' }, 'ethereum', [], async () => ({
    apr: 0.03, estimated: true, note: '', source: { chain: 'Avalanche', oracle: '' },
  }));
  expect(wallet.tokens[0]).toMatchObject({ interestBearing: true, intrinsicSupplyRate: { apr: 0.03 } });
});

const end = 3000000n, now = 1800000000n;
const time = (n: bigint) => now - (end - n) * 12n;
function quote(group: string, issue = '') {
  const source = configuredTokenRegistry[group].intrinsicOracles![0];
  const client = {
    getChainId: async () => 1,
    getBlockNumber: async () => end,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: time(blockNumber) }),
    readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => {
      const old = blockNumber < end, rate = old ? 100000000n : 101000000n;
      const stamp = time(blockNumber) - (old && issue === 'stale' ? 9n * 86400n : group === 'mHyperBTC' ? 6n * 86400n : 0n);
      return ({
        vault: old && issue === 'vault' ? source.underlying : source.token,
        base: old && issue === 'base' ? source.token : source.underlying,
        decimals: source.decimals, description: source.description, getRateSafe: rate,
        accountantState: [source.address, 0n, 0n, 0n, rate, 0n, 0n, stamp, old && issue === 'paused'],
        latestRoundData: [1n, rate, stamp, stamp, 1n],
      } as Record<string, unknown>)[functionName];
    },
  } as unknown as ChainClient;
  return createSavingsRateService({ clientFor: () => client }).quote(group, { network: 'ethereum' });
}
it('checks the eBTC accountant and both observations before annualizing', async () => {
  expect((await quote('eBTC')).apr).toBeCloseTo(0.01 * 365 / 30);
  for (const issue of ['vault', 'base', 'paused', 'stale']) expect((await quote('eBTC', issue)).apr).toBeNull();
});
it('allows weekly Midas NAV updates with a bounded freshness limit', async () => {
  expect((await quote('mHyperBTC')).apr).toBeCloseTo(0.01 * 365 / 30);
  expect((await quote('mHyperBTC', 'stale')).apr).toBeNull();
  const source = configuredTokenRegistry.mHyperBTC.intrinsicOracles![0];
  expect(() => parseTokenRegistry({ X: { _category: 'Other', ethereum: source.token,
    _intrinsicOracles: [{ ...source, maxAgeSeconds: 9 * 86400 }] } })).toThrow();
});

it('reads LBTC through the Chainlink LBTC / BTC exchange-rate feed on Base, not the market-price feed', async () => {
  const lbtc = configuredTokenRegistry.LBTC;
  expect(lbtc.peg).toBe('Savings BTC');
  const source = lbtc.intrinsicOracles![0];
  expect(source).toMatchObject({ network: 'base', kind: 'chainlink', address: '0xBf4892f41c753c5E1b03e8a7B425bd2679a6C224', description: 'LBTC / BTC Exchange Rate', decimals: 18 });
  expect(lbtc.addresses.base).toBe(source.token);
  for (const n of networkOrder) if (lbtc.addresses[n]) expect(savingsGroup(n, lbtc.addresses[n]!)).toBe('LBTC');
  const endBlock = 70000000n, endTime = 1800000000n;
  const at = (n: bigint) => endTime - (endBlock - n) / 5n;
  const client = {
    getChainId: async () => 8453,
    getBlockNumber: async () => endBlock,
    getBlock: async ({ blockNumber }: { blockNumber: bigint }) => ({ timestamp: at(blockNumber) }),
    readContract: async ({ functionName, blockNumber }: { functionName: string; blockNumber: bigint }) => {
      const rate = blockNumber < endBlock ? 1005538964559288861n : 1007283123997536094n;
      return ({ decimals: 18, description: 'LBTC / BTC Exchange Rate', latestRoundData: [1n, rate, at(blockNumber) - 3600n, at(blockNumber) - 3600n, 1n] } as Record<string, unknown>)[functionName];
    },
  } as unknown as ChainClient;
  const rate = await createSavingsRateService({ clientFor: () => client }).quote('LBTC', { network: 'ethereum' });
  expect(rate.source).toMatchObject({ chain: 'Base', kind: 'chainlink', windowDays: 30 });
  expect(rate.apr).toBeCloseTo((1.007283123997536094 / 1.005538964559288861 - 1) * 365 / 30, 6);
});

it('gives every Savings ETH group except documented exceptions a configured 30-day rate source', () => {
  const assets = Object.entries(configuredTokenRegistry).filter(([, t]) => t.peg === 'Savings ETH');
  const withoutSource = assets.filter(([, t]) => !t.intrinsicOracles?.length).map(([name]) => name).sort();
  // wstETH keeps Lido's staking APR; the rest have no supported-network exchange-rate source.
  expect(withoutSource).toEqual(['MRE7ETH', 'bsdETH', 'cmETH', 'mETH', 'tETH', 'wBETH', 'wrsETH', 'wstETH', 'swETH', 'uniETH', 'CDCETH', 'liquidETH', 'earnETH', 'ETH+'].sort());
  for (const [name, t] of assets) {
    expect(t.category).toBe('Other');
    if (!t.intrinsicOracles?.length) continue;
    const source = t.intrinsicOracles[0];
    expect(t.addresses[source.network]).toBe(source.token.toLowerCase());
    for (const n of networkOrder) if (t.addresses[n]) expect(savingsGroup(n, t.addresses[n]!)).toBe(name);
  }
  expect(configuredTokenRegistry.osETH.addresses.arbitrum).toBe('0xf7d4e7273e5015c96728a6b02f31c505ee184603');
  expect(configuredTokenRegistry.avETHx.intrinsicOracles?.[0]).toMatchObject({ network: 'ethereum', kind: 'avant-price-storage' });
  expect(savingsGroup('ethereum', configuredTokenRegistry.wstETH.addresses.ethereum!)).toBeUndefined();
});
