import { expect, it } from 'vitest';
import { configuredTokenRegistry, parseTokenRegistry } from '../server/token-registry';
import { createSavingsRateService, savingsGroup } from '../server/savings-rates';
import { readAvantPriceStorage } from '../server/avant-rates';
import { savingsCatalogAssets, savingsRateLink } from '../src/savings-catalog';
import { networkOrder } from '../src/networks';
import type { ChainClient } from '../server/rpc';
const END = 3000000n, OLD = END - 1296000n, NOW = 2000000000n;
const sav = configuredTokenRegistry.savUSD.intrinsicOracles![0];
const source = configuredTokenRegistry.avUSDx.intrinsicOracles![0];
function fixture(options: { bad?: string; oldOnly?: boolean; loss?: boolean } = {}) {
  const reads: { address: string; functionName: string; blockNumber: bigint }[] = [];
  const client = {
    getChainId: async () => 43114,
    getBlockNumber: async () => END,
    getBlock: async ({ blockNumber }: any) => ({ timestamp: NOW - (END - blockNumber) * 2n }),
    readContract: async (call: any) => {
      const { functionName: f, address, blockNumber: b, args } = call; reads.push(call);
      const bad = options.bad && (!options.oldOnly || b === OLD) ? options.bad : '';
      if (f === bad) throw Error('private-provider-secret');
      if (f === 'asset') return sav.underlying;
      if (f === 'convertToAssets') { expect(address).toBe(sav.token); expect(args).toEqual([10n ** 18n]); return b === OLD ? 10n ** 18n : 102n * 10n ** 16n; }
      if (f === 'ISSUE_TOKEN_ADDRESS') return bad === 'wrongToken' ? sav.token : source.token;
      if (f === 'PRICE_STORAGE') return bad === 'wrongStorage' ? sav.address : source.address;
      if (f === 'PRECISION') return bad === 'wrongPrecision' ? 10n ** 8n : 10n ** 18n;
      if (f === 'allowedTokens') { expect(args).toEqual([source.underlying]); return bad !== 'wrongUnderlying'; }
      if (f === 'decimals') return bad === 'wrongDecimals' ? 6 : 18;
      if (f === 'lastPrice') {
        expect(address).toBe(source.address);
        const timestamp = NOW - (END - b) * 2n;
        return [bad === 'zero' ? 0n : b === OLD ? 10n ** 18n : (options.loss ? 99n : 102n) * 10n ** 16n, bad === 'future' ? timestamp + 1n : bad === 'undated' ? 0n : timestamp - BigInt(bad === 'stale' ? 9 : 4) * 86400n];
      }
      throw Error('Unexpected read');
    },
  } as unknown as ChainClient;
  return { client, reads };
}
it('registers the nine Avant tokens in the requested categories, with canonical and bridged addresses kept separate', () => {
  expect(configuredTokenRegistry.avUSD.category).toBe('Stablecoin');
  expect(configuredTokenRegistry.avUSD.safetyScore).toBe('https://pharos.watch/stablecoin/avusd-avant/');
  for (const token of ['savUSD', 'avUSDx']) expect(configuredTokenRegistry[token].category).toBe('Savings stablecoin');
  for (const token of ['avBTC', 'savBTC', 'avBTCx', 'avETH', 'savETH', 'avETHx']) expect(configuredTokenRegistry[token].category).toBe('Other');
  expect(sav.token).toBe('0x06d47f3fb376649c3a9dafe069b3d6e35572219e');
  expect(sav.token).not.toBe(configuredTokenRegistry.savUSD.addresses.ethereum);
  expect(savingsGroup('base', '0xa6EF20FE18CD529cA15A8a53A29D1832B1F848ff')).toBe('savUSD');
  expect(savingsGroup('ethereum', '0xF424a63E4aC41b1faC5074Ccc24c7E5048fcA25D')).toBe('avUSDx');
  expect(savingsGroup('ethereum', configuredTokenRegistry.savETH.addresses.ethereum!)).toBe('savETH');
  expect(savingsGroup('ethereum', configuredTokenRegistry.avETH.addresses.ethereum!)).toBeUndefined();
  expect(networkOrder).toContain('avalanche');
});
it('calculates bridged savUSD APR from the canonical Avalanche vault, not from bridged token supply', async () => {
  const f = fixture();
  const q = await createSavingsRateService({ clientFor: network => { expect(network).toBe('avalanche'); return f.client; } }).quote('savUSD', { network: 'base' });
  expect(q.apr).toBeCloseTo(.02 * 365 / 30);
  expect(q.source).toMatchObject({ chain: 'Avalanche', oracle: sav.address, startBlockNumber: String(OLD), blockNumber: String(END), startRate: 1, endRate: 1.02 });
  expect(f.reads.every(r => r.address === sav.address || r.address === sav.underlying)).toBe(true);
});
it('uses weekly avUSDx price storage with verified token, collateral, manager and precision at both blocks', async () => {
  const f = fixture();
  const q = await createSavingsRateService({ clientFor: () => f.client }).quote('avUSDx', { network: 'ethereum' });
  expect(q.apr).toBeCloseTo(.02 * 365 / 30);
  expect(q.source).toMatchObject({ chain: 'Avalanche', kind: 'avant-price-storage', oracle: source.address, startRate: 1, endRate: 1.02, windowDays: 30 });
  for (const name of ['ISSUE_TOKEN_ADDRESS', 'PRICE_STORAGE', 'PRECISION', 'allowedTokens', 'lastPrice']) expect(f.reads.filter(r => r.functionName === name).map(r => r.blockNumber).sort()).toEqual([OLD, END]);
  const loss = await createSavingsRateService({ clientFor: () => fixture({ loss: true }).client }).quote('avUSDx', { network: 'ethereum' });
  expect(loss.apr).toBeCloseTo(-.01 * 365 / 30);
});
it.each(['wrongToken', 'wrongStorage', 'wrongPrecision', 'wrongUnderlying', 'wrongDecimals', 'zero', 'future', 'undated', 'stale', 'lastPrice'])('rejects %s at the historical boundary instead of guessing yield', async bad => {
  const f = fixture({ bad, oldOnly: true });
  const q = await createSavingsRateService({ clientFor: () => f.client }).quote('avUSDx', { network: 'ethereum' });
  expect(q.apr).toBeNull(); expect(q.note).not.toContain('private-provider-secret');
});
it('validates Avant source fields and prevents their use as unchecked generic Chainlink metadata', () => {
  const group = { _category: 'Savings stablecoin', avalanche: source.token, _intrinsicOracles: [source] };
  expect(() => parseTokenRegistry({ TOKEN: group })).not.toThrow();
  for (const change of [{ manager: undefined }, { underlying: undefined }, { maxAgeSeconds: 0 }, { maxAgeSeconds: 11 * 86400 }, { decimals: 8 }, { computed: true }, { kind: 'chainlink' }]) {
    expect(() => parseTokenRegistry({ TOKEN: { ...group, _intrinsicOracles: [{ ...source, ...change }] } })).toThrow();
  }
  const f = fixture();
  return expect(readAvantPriceStorage(f.client, { ...source, network: 'base' }, { number: END, timestamp: NOW })).rejects.toThrow();
});
it('links both savings sources to Avalanche explorers before any quote is loaded', () => {
  for (const id of ['savUSD', 'avUSDx']) expect(savingsRateLink(savingsCatalogAssets.find(a => a.id === id)!)?.url).toMatch(/^https:\/\/snowtrace.io\/address\/0x/);
});
it('reads savETH from its own vault, because the exchange-rate feed on Arbitrum answers the other way round', () => {
  const [first] = configuredTokenRegistry.savETH.intrinsicOracles!, { addresses } = configuredTokenRegistry.savETH;
  expect(first).toMatchObject({ network: 'ethereum', kind: 'erc4626', address: addresses.ethereum, token: addresses.ethereum, underlying: configuredTokenRegistry.avETH.addresses.ethereum });
  expect(configuredTokenRegistry.savETH.intrinsicOracles!.some(s => s.address.toLowerCase() === '0x0903de580fc5c33ef2543a866fea5efcef2de6df')).toBe(false);
});
