import { describe, expect, it } from 'vitest';
import { marketAlertsSupported } from '../src/alert-support';
const H64 = `0x${'a'.repeat(64)}`, H40 = `0x${'b'.repeat(40)}`;
describe('market alert support', () => {
  it('offers liquidity and utilization alerts only where the monitor has a verified reader', () => {
    const yes: [string, string, string][] = [
      ['base', 'morpho', `morpho-market-${H64}`], ['arbitrum', 'morpho', `morpho-vault-${H40}`], ['bsc', 'lista', `lista-market-${H64}`],
      ['ethereum', 'lido-lend', 'lido-lend-market-0xe4af8961b4e5a779b85d8c461be1007e4b78a7933976e0a5f23121682020de29'], ['ethereum', 'lido-lend', 'lido-lend-vault-0xd8765fa896be3d30a49b9a7d95453e34e2c7a056'],
      ['ethereum', 'spark', 'spark-main'], ['base', 'spark', `morpho-vault-${H40}`], ['plasma', 'aave-v3', 'aave-main'], ['ethereum', 'aave-v3', 'aave-horizon-main'],
      ['avalanche', 'aave-v4', `aave-v4-${H40}`], ['arbitrum', 'curve-llamalend', `curve-loan-${H40}`], ['base', 'compound', H40], ['monad', 'euler', `euler-${H40}-${H40}`],
      ['bsc', 'fluid', 'fluid-nft-12'], ['ethereum', 'fluid', `fluid-lending-${H40}`],
    ];
    const no: [string, string, string][] = [
      ['ethereum', 'sky', `sky-${H40}`], ['ethereum', 'ethena', `ethena-0-${H40}`], ['ethereum', 're-protocol', `re-protocol-${H40}-reUSD`], ['ethereum', 'axis', `axis-${H40}-x`], ['ethereum', '3jane', `3jane-${H40}-x`],
      ['base', 'spark', `spark-vault-${H40}`], ['ethereum', 'lido-lend', `lido-lend-market-${H64}`], ['base', 'aave-v3', 'aave-horizon-main'], ['plasma', 'lista', `lista-market-${H64}`],
    ];
    for (const [n, p, id] of yes) expect(marketAlertsSupported(n, p, id), `${n} ${p} ${id}`).toBe(true);
    for (const [n, p, id] of no) expect(marketAlertsSupported(n, p, id), `${n} ${p} ${id}`).toBe(false);
  });
});
