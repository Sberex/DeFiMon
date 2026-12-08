import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { mergeCandidates, type Candidate } from '../scripts/import-token-candidates';
import { parseTokenRegistry } from '../server/token-registry';
const a = '0x1111111111111111111111111111111111111111', b = '0x2222222222222222222222222222222222222222';
const candidate = (address = a, symbol = 'TOKEN'): Candidate => ({ address, symbol, name: 'Candidate', chainId: 1, decimals: 18, _category: 'Savings stablecoin', markets: [] });
it('skips an existing exact Ethereum address while preserving its category and deployments', () => {
  const original = { EXISTING: { _category: 'Other', ethereum: a, base: b } };
  const r = mergeCandidates(original, [candidate(a.toUpperCase().replace('0X', '0x'))]);
  expect(r.config).toEqual(original); expect(r.records[0]).toMatchObject({ status: 'alreadyConfigured', group: 'EXISTING', category: 'Other', requestedCategory: 'Savings stablecoin' });
});
it('keeps different contracts with the same ticker separate and imports idempotently', () => {
  const first = mergeCandidates({}, [candidate(a, 'wsBTCD'), candidate(b, 'wsBTCD'), candidate(a, 'alias')]);
  expect(Object.keys(first.config)).toHaveLength(2); expect(first.config.wsBTCD.ethereum).toBe(a);
  expect(first.config['wsBTCD#ethereum-22222222'].ethereum).toBe(b);
  const second = mergeCandidates(first.config, [candidate(a, 'wsBTCD'), candidate(b, 'wsBTCD')]);
  expect(second.config).toEqual(first.config); expect(second.records.every(r => r.status === 'alreadyConfigured')).toBe(true);
});
it('does not infer a bridge relationship solely from the ticker', () => {
  const r = mergeCandidates({ TOKEN: { base: a, _category: 'Other' } }, [candidate(a)]);
  expect(r.config.TOKEN).toEqual({ base: a, _category: 'Other' });
  expect(r.config['TOKEN#ethereum-11111111']).toMatchObject({ ethereum: a });
});
it('rejects duplicate pre-existing contracts and invalid candidates', () => {
  expect(() => mergeCandidates({ ONE: { ethereum: a }, TWO: { ethereum: a } }, [])).toThrow();
  for (const invalid of [{ ...candidate(), chainId: 10 }, { ...candidate(), address: 'bad' }, { ...candidate(), _category: 'guess' }]) expect(() => mergeCandidates({}, [invalid])).toThrow();
});
it('has one configured group for each candidate address, including the pre-existing savETH', () => {
  const { assets } = JSON.parse(readFileSync(new URL('../analysis/token-candidates.json', import.meta.url), 'utf8'));
  const config = JSON.parse(readFileSync(new URL('../config/token-matches.json', import.meta.url), 'utf8'));
  parseTokenRegistry(config);
  expect(assets).toHaveLength(53);
  for (const asset of assets) expect(Object.values(config).filter((group: any) => group.ethereum?.toLowerCase() === asset.address.toLowerCase())).toHaveLength(1);
  expect(config.savETH.avalanche).toBe('0x260c0c715a279f239cf44e2f73e964ab550738f3');
});
