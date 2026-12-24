import { expect, it } from 'vitest';
import { worthReading } from '../server/market-morpho';
import type { ChainClient } from '../server/rpc';

const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', other = '0x1111111111111111111111111111111111111111';
const client = { readContract: async ({ functionName }: { functionName: string }) => functionName === 'decimals' ? 6 : 'USDC' } as unknown as ChainClient;
const places = [{ item: 'tiny', token: usdc, raw: 999_000_000n }, { item: 'silent' }, { item: 'small', token: usdc, raw: 1_415_000_000n }, { item: 'no price', token: other, raw: 5n }, { item: 'large', token: usdc, raw: 90_000_000_000_000n }];

it('reads the largest places first, skips those under $1,000 and keeps every place whose size or price is not known', async () => {
  const prices = async () => new Map([[usdc.toLowerCase(), 1]]);
  expect(await worthReading(client, 'ethereum', 1n, places, prices)).toEqual(['large', 'small', 'silent', 'no price']);
  expect(await worthReading(client, 'ethereum', 1n, places, async () => new Map())).toEqual(['tiny', 'silent', 'small', 'no price', 'large']);
});
