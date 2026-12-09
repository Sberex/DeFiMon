import { expect, it } from 'vitest';
import { pendleIdentityIndex, qualifiesLiquidity } from '../scripts/discover-protocol-missing-collateral';
import { emptyPendleRegistry } from '../server/pendle-registry';

it('requires observed finite USD liquidity strictly above $1000 and never assumes a stablecoin peg', () => {
  expect(qualifiesLiquidity(1000, 1)).toBe(false);
  expect(qualifiesLiquidity(1000.01, 1)).toBe(true);
  expect(qualifiesLiquidity(1100, .8)).toBe(false);
  expect(qualifiesLiquidity(1, 1500)).toBe(true);
  expect(qualifiesLiquidity(1e308, 1e308)).toBe(false);
  for (const price of [null, undefined, 0, -1, NaN, Infinity, '1']) expect(qualifiesLiquidity(2000, price)).toBe(false);
  for (const amount of [null, undefined, -1, NaN, Infinity, '2000']) expect(qualifiesLiquidity(amount, 1)).toBe(false);
});
it('excludes exact chain-qualified Pendle PT/YT/SY/LP, accounting, underlying, redemption and yield-token identities', () => {
  const address = (i: number) => `0x${i.toString(16).padStart(40, '0')}` as `0x${string}`;
  const token = (i: number, chainId = 1) => ({ address: address(i), chainId, symbol: `T${i}`, decimals: 18 });
  const registry = emptyPendleRegistry();
  registry.markets.push({ chainId: 1, address: address(1), pt: token(2), yt: token(3), sy: token(4), accountingAsset: token(5, 8453), underlyingAsset: token(6), redemptionAssets: [address(7)], yieldToken: address(8), expiry: '2027-01-14T00:00:00.000Z' });
  registry.bridgedTokens = [{ address: address(10), chainId: 56, symbol: 'bridged PT', decimals: 18, kind: 'PT', canonicalChainId: 1, canonicalAddress: address(2), bridge: { kind: 'layerzero-oft', localEndpointId: 30102, canonicalEndpointId: 30101, canonicalAdapter: address(11), verifiedLocalBlock: '200', verifiedCanonicalBlock: '300' } }];
  const identities = pendleIdentityIndex(registry);
  expect(identities.has(`56:${address(10)}`)).toBe(true);
  expect(identities.has(`1:${address(10)}`)).toBe(false);
  for (const i of [1, 2, 3, 4, 6, 7, 8]) expect(identities.has(`1:${address(i)}`)).toBe(true);
  expect(identities.has(`8453:${address(5)}`)).toBe(true);
  expect(identities.has(`1:${address(5)}`)).toBe(false);
  expect(identities.has(`8453:${address(2)}`)).toBe(false);
  expect(identities.has(`1:${address(9)}`)).toBe(false);
});
it('refuses corrupt or volatile Pendle registry data instead of treating an unreadable registry as empty', () => {
  expect(() => pendleIdentityIndex({ ...emptyPendleRegistry(), prices: [] })).toThrow();
  expect(() => pendleIdentityIndex(null)).toThrow();
});
