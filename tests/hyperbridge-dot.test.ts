import { expect, it } from 'vitest';
import { configuredTokenRegistry } from '../server/token-registry.js';
// The bridge was exploited on 13 April 2026. On 23 December 2026 totalSupply() of this contract was 2^256 - 1 on Ethereum
// and 469 quintillion on Base, against 3.9 million on Arbitrum. Polkadot's price gave one wallet $550 million of it.
it('does not price the broken bridged DOT of Ethereum and Base as Polkadot', () => {
  const { addresses } = configuredTokenRegistry.DOT;
  expect(addresses.ethereum).toBeUndefined(); expect(addresses.base).toBeUndefined();
  expect(addresses.arbitrum).toBe('0x8d010bf9c26881788b4e6bf5fd1bdc358c8f90b8');
});
