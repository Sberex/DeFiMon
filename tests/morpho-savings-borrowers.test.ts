import { expect, it } from 'vitest';
import { borrowingPositionCount, walletPositionSummary } from '../scripts/analyse-morpho-savings-borrowers';
import { snapshot } from './fixtures/cookbook';
function portfolio(count: number) {
  const p = snapshot(.2, '2026-12-08T12:00:00.000Z', '0x1111111111111111111111111111111111111111');
  p.protocols[0].positions = Array.from({ length: count }, (_, i) => ({ ...structuredClone(p.protocols[0].positions[0]), id: `position-${i}` }));
  return p;
}
it('requires more than two debt-bearing positions, excluding deposit-only listings and multiple debt rows in one position', () => {
  const p = portfolio(3);
  expect(borrowingPositionCount(p)).toBe(3);
  p.protocols[0].positions[0].assets.forEach(a => { a.borrowed = 0; });
  expect(borrowingPositionCount(p)).toBe(2);
  p.protocols[0].positions[1].assets.push(structuredClone(p.protocols[0].positions[1].assets.find(a => a.borrowed > 0)!));
  expect(borrowingPositionCount(p)).toBe(2);
  p.protocols[0].status = 'error'; expect(borrowingPositionCount(p)).toBe(0);
});
it('deduplicates repeated and shared Spark/Morpho holdings but counts different-chain debt positions', () => {
  const p = portfolio(1); p.protocols[0].positions[0].id = 'morpho-market-unique';
  p.protocols = [p.protocols[0], { ...structuredClone(p.protocols[0]), id: 'spark' }, { ...structuredClone(p.protocols[0]), chain: 'Base' }];
  expect(borrowingPositionCount(p)).toBe(2);
  p.protocols.push(structuredClone(p.protocols[0])); expect(borrowingPositionCount(p)).toBe(2);
});
it('uses Wallet Overview NPL/net-value APR and a strict greater-than-14-percent threshold', () => {
  const high = portfolio(1); expect(walletPositionSummary(high)[0].qualifies).toBe(true);
  const exact = snapshot(.14, '2026-12-08T12:00:00.000Z', high.address);
  expect(walletPositionSummary(exact)[0].qualifies).toBe(false);
  const missing = portfolio(1); missing.protocols[0].positions[0].assets[0].priceUsd = null;
  expect(walletPositionSummary(missing)[0].apr).toBeNull(); expect(walletPositionSummary(missing)[0].qualifies).toBe(false);
});

it('excludes high-APR borrower-scan positions with unknown or at-most-one health', () => {
  const p = portfolio(1);
  for (const healthFactor of [null, 1, .9]) {
    p.protocols[0].positions[0].healthFactor = healthFactor;
    expect(walletPositionSummary(p)[0].qualifies).toBe(false);
  }
  p.protocols[0].positions[0].healthFactor = 1.01;
  expect(walletPositionSummary(p)[0].qualifies).toBe(true);
});
