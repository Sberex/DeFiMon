import { expect, it } from 'vitest';
import { parts } from '../server/market-archive/markets.js';
it('uses registry scopes, excluding Midnight', () => {
  const p = parts('loans');
  expect(p).toEqual(expect.arrayContaining(['avalanche/morpho', 'ethereum/lido-lend', 'monad/curvance', 'arbitrum/dolomite']));
  expect(p.some((k) => k.includes('midnight'))).toBe(false);
  expect(new Set(p).size).toBe(p.length);
});
