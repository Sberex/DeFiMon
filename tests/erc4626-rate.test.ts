import { expect, it } from 'vitest';
import { readVaultRedemption } from '../server/erc4626-rate';
import { createSavingsRateService } from '../server/savings-rates';
import { parseIntrinsicOracles, type IntrinsicOracle } from '../server/intrinsic-oracles';
import type { ChainClient } from '../server/rpc';
const outer = '0x1111111111111111111111111111111111111111', inner = '0x2222222222222222222222222222222222222222', usd = '0x3333333333333333333333333333333333333333', feed = '0x4444444444444444444444444444444444444444';
const END = 1000000n, OLD = END - 216000n, NOW = 2000000000n;
const source: IntrinsicOracle = { network: 'ethereum', kind: 'erc4626', token: outer, address: outer, underlying: usd, vaultPath: [inner], label: 'Nested vault' };
function fixture(bad = '') {
  return {
    getChainId: async () => 1, getBlockNumber: async () => END,
    getBlock: async ({ blockNumber }: any) => ({ timestamp: NOW - (END - blockNumber) * 12n }),
    readContract: async ({ address, functionName: f, args, blockNumber: b }: any) => {
      const old = b === OLD, time = NOW - (END - b) * 12n;
      if (f === 'asset') return address === outer ? inner : bad === 'asset' && old ? outer : usd;
      if (f === 'decimals') return address === outer ? 18 : address === feed ? 18 : bad === 'unit' && old && address === inner ? 18 : 6;
      if (f === 'convertToAssets') {
        if (address === outer) { expect(args).toEqual([10n ** 18n]); return old ? 1000000n : 1020000n; }
        return args[0] * (old ? 110n : 120n) / 100n;
      }
      if (f === 'description') return 'iUSPC NAV';
      if (f === 'latestRoundData') return [1n, bad === 'zero' ? 0n : (old ? 100n : 104n) * 10n ** 16n, time - 60n, bad === 'future' ? time + 1n : time - (bad === 'stale' ? 4n * 86400n : 60n), 1n];
      throw Error('Unexpected read');
    },
  } as unknown as ChainClient;
}
it('composes outer and inner vault conversions in raw units rather than dropping underlying yield', async () => {
  const registry = { TOKEN: { category: 'Savings stablecoin' as const, addresses: { ethereum: outer }, intrinsicOracles: [source] } };
  const quote = await createSavingsRateService({ registry, clientFor: () => fixture() }).quote('TOKEN', { network: 'ethereum' });
  expect(quote.source.startRate).toBeCloseTo(1.1); expect(quote.source.endRate).toBeCloseTo(1.224);
  expect(quote.apr).toBeCloseTo((1.224 / 1.1 - 1) * 365 / 30);
});
it('multiplies a changing wrapper conversion by the underlying NAV instead of assuming either is 1:1', async () => {
  const nav: IntrinsicOracle = { ...source, vaultPath: undefined, underlying: inner, underlyingOracle: { address: feed, decimals: 18, description: 'iUSPC NAV' } };
  const old = await readVaultRedemption(fixture(), nav, OLD), current = await readVaultRedemption(fixture(), nav, END);
  expect(old.value).toBe(10n ** 18n); expect(current.value).toBe(10608n * 10n ** 14n); expect(current.decimals).toBe(18);
});
it.each(['asset', 'unit'])('rejects changed %s boundaries in nested vault paths', async bad => {
  const registry = { TOKEN: { category: 'Savings stablecoin' as const, addresses: { ethereum: outer }, intrinsicOracles: [source] } };
  const quote = await createSavingsRateService({ registry, clientFor: () => fixture(bad) }).quote('TOKEN', { network: 'ethereum' });
  expect(quote.apr).toBeNull();
});
it.each(['zero', 'future', 'stale'])('rejects %s underlying NAV observations', async bad => {
  await expect(readVaultRedemption(fixture(bad), { ...source, vaultPath: undefined, underlying: inner, underlyingOracle: { address: feed, decimals: 18, description: 'iUSPC NAV' } }, END)).rejects.toThrow();
});
it('validates path cycles, depth and NAV feed metadata in config', () => {
  const addresses = { ethereum: outer };
  expect(parseIntrinsicOracles([source], addresses, 'TOKEN')[0].vaultPath).toEqual([inner]);
  for (const change of [{ vaultPath: [outer] }, { vaultPath: [inner, inner] }, { vaultPath: ['bad'] }, { vaultPath: [] }, { kind: 'chainlink' }, { underlyingOracle: { address: feed, decimals: 37, description: 'NAV' } }]) expect(() => parseIntrinsicOracles([{ ...source, ...change }], addresses, 'TOKEN')).toThrow();
});
