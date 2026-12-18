import { describe, expect, it } from 'vitest';
import { loadPrices, rateFallbacksFor } from '../server/tx-history/prices.js';
import type { ChainReads } from '../server/tx-history/chain-reads.js';
import type { NetworkId } from '../src/types.js';

const SUSDAI = '0x0b2b2b2076d95dda7817e785989fe353fe955ef9', FEED = '0x0fbe44b96320ebd455ff9cce0781fa9a83ddee7a';
const DAY = 86_400, start = Date.UTC(2026, 4, 1) / 1000, end = Date.UTC(2026, 6, 1) / 1000, feedFrom = Date.UTC(2026, 5, 18) / 1000;
// Vault rate grows 7%/yr from 1.08; the feed reads 0.01% lower than the vault (it lags slightly) and exists only from 18 Jun.
const vault = (t: number) => 1.08 * (1 + 0.07 * (t - start) / (365 * DAY));

describe('exchange rate before its Chainlink feed existed', () => {
  it('uses the configured Arbitrum sUSDai vault as the earlier source', () => {
    expect(rateFallbacksFor('plasma', SUSDAI).map(s => [s.network, s.kind, s.address])).toEqual([['arbitrum', 'erc4626', SUSDAI]]);
  });
  it('fills the days before the feed from the Arbitrum vault, joined without a jump', async () => {
    const reads = (n: NetworkId) => ({
      latestAnswer: async (a: string, b: number) => a === FEED && b >= feedFrom ? BigInt(Math.round(vault(b) * 0.9999 * 1e18)) : null,
      convertToAssets: async (a: string, _s: bigint, b: number) => n === 'arbitrum' && a === SUSDAI ? BigInt(Math.round(vault(b) * 1e18)) : null,
      stEthPerToken: async () => null,
    }) as unknown as ChainReads;
    const fetcher = (async () => new Response('{"coins":{}}')) as unknown as typeof fetch;
    const book = await loadPrices([['plasma', SUSDAI]], start, end, { wrappedNative: () => '0x', readsFor: reads, blockAt: async (_n, t) => t, fetcher });
    const may = book.rate('plasma', SUSDAI, Date.UTC(2026, 5, 1) / 1000)! / book.rate('plasma', SUSDAI, start)! - 1;
    expect(may * 365 / 31 * 100).toBeCloseTo(6.6, 0); // ≈ 7%/yr, not 0
    const before = book.rate('plasma', SUSDAI, feedFrom - DAY)!, at = book.rate('plasma', SUSDAI, feedFrom)!;
    expect(at / before - 1).toBeGreaterThan(0); expect(at / before - 1).toBeLessThan(0.0005);
    expect(book.rateSources[`plasma:${SUSDAI}`]).toMatch(/before 2026-06-18: sUSDai\/USDai vault redemption rate on Arbitrum/);
  });
});
