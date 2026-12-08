import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { matchedProviderListings, mergeCandidateDeployments } from '../scripts/expand-token-candidate-chains';
import { configuredTokenRegistry, evmChains } from '../server/token-registry';
const a = '0x1111111111111111111111111111111111111111', b = '0x2222222222222222222222222222222222222222', c = '0x3333333333333333333333333333333333333333';
const row = (address = b, group = 'TOKEN', provider = 'CoinGecko') => ({ group, network: 'base', address, provider, assetId: 'source-id', sourceUrl: 'https://example.org/token' });
it('requires the exact Ethereum contract for both provider identities, independently of ticker and other-chain addresses', () => {
  const cg = [{ id: 'right', symbol: 'OTHER', platforms: { ethereum: a.toUpperCase().replace('0X', '0x') } }, { id: 'wrong', symbol: 'TOKEN', platforms: { ethereum: b, base: a } }];
  const cmc = [{ id: 1, platforms: [{ contractChainId: 1, contractAddress: a }] }, { id: 2, platforms: [{ contractChainId: 8453, contractAddress: a }] }];
  expect(matchedProviderListings(a, cg, cmc)).toMatchObject({ cg: [{ id: 'right' }], cmc: [{ id: 1 }] });
});
it('deduplicates corroborating providers and preserves the category, Ethereum identity and intrinsic source', () => {
  const original = { TOKEN: { ethereum: a, _category: 'Savings stablecoin', _intrinsicOracles: [{ address: c }] } };
  const r = mergeCandidateDeployments(original, [row(), row(b.toUpperCase().replace('0X', '0x'), 'TOKEN', 'CoinMarketCap')]);
  expect(r.additions).toHaveLength(1); expect(r.additions[0].sources).toHaveLength(2); expect(r.config.TOKEN).toEqual({ ...original.TOKEN, base: b }); expect(original.TOKEN).not.toHaveProperty('base');
  expect(mergeCandidateDeployments(r.config, [row()]).additions).toHaveLength(0);
});
it('skips provider disagreements and preserves existing contracts instead of overwriting them', () => {
  const conflict = mergeCandidateDeployments({ TOKEN: { ethereum: a } }, [row(b), row(c, 'TOKEN', 'CoinMarketCap')]);
  expect(conflict.additions).toHaveLength(0); expect(conflict.config.TOKEN).not.toHaveProperty('base'); expect(conflict.conflicts).toHaveLength(1);
  const existing = mergeCandidateDeployments({ TOKEN: { ethereum: a, base: c } }, [row(b)]); expect(existing.config.TOKEN.base).toBe(c); expect(existing.additions).toHaveLength(0);
});
it('never assigns an occupied chain/contract to a second token group', () => {
  const r = mergeCandidateDeployments({ TOKEN: { ethereum: a }, OTHER: { base: b } }, [row(b)]);
  expect(r.additions).toHaveLength(0); expect(r.conflicts[0]).toMatchObject({ existingGroup: 'OTHER' });
  expect(() => mergeCandidateDeployments({ ONE: { base: b }, TWO: { base: b } }, [])).toThrow();
});
it('retains every candidate identity and rate source while recording only supported EVM mainnet metadata', () => {
  const audit = JSON.parse(readFileSync(new URL('../analysis/token-candidates-crosschain.json', import.meta.url), 'utf8'));
  const manifest = JSON.parse(readFileSync(new URL('../analysis/token-candidate-rate-sources.json', import.meta.url), 'utf8'));
  expect(audit.summary.assetsChecked).toBe(52); expect(audit.coverage).toHaveLength(52);
  for (const asset of audit.coverage) expect(configuredTokenRegistry[asset.group].addresses.ethereum).toBe(asset.ethereumAddress);
  for (const asset of manifest.assets) if (asset.sources.length) {
    const token = Object.values(configuredTokenRegistry).find(t => t.addresses.ethereum === asset.address)!;
    expect(token.intrinsicOracles).toEqual(asset.sources);
  }
  const seen = new Set();
  for (const addition of audit.additions) {
    expect(configuredTokenRegistry[addition.group].addresses[addition.network]).toBe(addition.address);
    expect(evmChains[addition.network]).toBeDefined(); expect(evmChains[addition.network].name).not.toMatch(/testnet|devnet|sepolia/i);
    const key = `${addition.network}:${addition.address}`; expect(seen.has(key)).toBe(false); seen.add(key);
    expect(addition.sources.length).toBeGreaterThan(0);
  }
  expect(audit.excluded.some((x: any) => /Robinhood Chain Testnet/.test(x.platform))).toBe(true);
});
