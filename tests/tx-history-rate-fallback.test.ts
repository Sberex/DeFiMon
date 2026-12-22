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

describe('market level of a savings token', () => {
  it('is not moved by a thin pool price in the closing hour', async () => {
    // As seen for USD3 on 22 Dec 2026: every fourth sample is a pool price 2% under the redemption value, the closing one too.
    const USD3 = '0x056b269eb1f75477a8666ae8c7fe01b64dd55ecc', from = Date.UTC(2026, 5, 1) / 1000, to = Date.UTC(2026, 5, 21) / 1000, rate = (t: number) => 1.19 + 0.0002 * (t - from) / DAY;
    const reads = () => ({ convertToAssets: async (_a: string, _s: bigint, b: number) => BigInt(Math.round(rate(b) * 1e6)), latestAnswer: async () => null, stEthPerToken: async () => null, token: async (a: string) => ({ address: a, symbol: 'T', decimals: 6 }) }) as unknown as ChainReads;
    const fetcher = (async (url: string) => {
      const u = new URL(url), step = { '1h': 3600, '4h': 14_400, '1d': DAY }[u.searchParams.get('period')!]!, first = Number(u.searchParams.get('start')), span = Number(u.searchParams.get('span'));
      const prices = Array.from({ length: span }, (_, i) => first + i * step).filter(t => t <= to).map(t => ({ timestamp: t, price: rate(t) * ((to - t) / 3600 % 4 === 0 ? 0.98 : 1) }));
      return Response.json({ coins: Object.fromEntries(decodeURIComponent(u.pathname.split('/chart/')[1]!).split(',').map(k => [k, { prices }])) });
    }) as unknown as typeof fetch;
    const book = await loadPrices([['ethereum', USD3]], from, to, { wrappedNative: () => '0x', readsFor: reads, blockAt: async (_n, t) => t, fetcher });
    expect(book.price('ethereum', USD3, from)).toBeCloseTo(1.19, 3); expect(book.price('ethereum', USD3, to)).toBeCloseTo(rate(to), 3);
  });
});

describe('vault shares without a market price', () => {
  const VAULT = `0x${'a1'.repeat(20)}`, QUOTED = `0x${'b2'.repeat(20)}`, EURC = '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c', from = Date.UTC(2026, 5, 1) / 1000, to = Date.UTC(2026, 7, 1) / 1000, day = (n: number) => from + n * DAY;
  // The wallet is the vault's only depositor: each time it leaves, one unit stays behind and the value per share doubles.
  const value = (b: number) => b < day(20) ? 2 : 4, units = (a: string) => a === EURC ? 6 : 18;
  const reads = () => ({ erc4626Asset: async (a: string) => a === EURC ? null : EURC, shareAssets: async (a: string, _r: string, s: bigint, b: number | 'latest') => s * BigInt(a === VAULT ? value(b === 'latest' ? to : b) : 1) / 10n ** 12n,
    convertToAssets: async () => null, latestAnswer: async () => null, stEthPerToken: async () => null, token: async (a: string) => ({ address: a, symbol: 'T', decimals: units(a) }) }) as unknown as ChainReads;
  const fetcher = (async (url: string) => {
    const u = new URL(url), step = { '1h': 3600, '4h': 14_400, '1d': DAY }[u.searchParams.get('period')!]!, first = Number(u.searchParams.get('start')), span = Number(u.searchParams.get('span'));
    // EURC is always quoted; the second share only from day 50.
    const coins = decodeURIComponent(u.pathname.split('/chart/')[1]!).split(',').filter(k => !k.endsWith(VAULT)).map(k => [k, { prices: Array.from({ length: span }, (_, i) => first + i * step).filter(t => t <= to && (k.endsWith(EURC) || t > day(50))).map(t => ({ timestamp: t, price: 1.15 })) }]);
    return Response.json({ coins: Object.fromEntries(coins) });
  }) as unknown as typeof fetch;
  const load = (exchanged: Map<string, Map<string, { t: number; p: number }[]>>) => loadPrices([['ethereum', VAULT], ['ethereum', QUOTED], ['ethereum', EURC]], from, to, { wrappedNative: () => '0x', readsFor: reads, blockAt: async (_n, t) => t, fetcher, exchanged });
  it('are worth what the wallet itself paid and got, also when the value per share doubled in between', async () => {
    const book = await load(new Map([[`ethereum:${VAULT}`, new Map([[EURC, [{ t: day(3), p: 2 }, { t: day(8), p: 2.001 }, { t: day(24), p: 4 }, { t: day(26), p: 4.002 }]]])]]));
    expect(book.price('ethereum', VAULT, day(3))).toBeCloseTo(2 * 1.15, 6); expect(book.price('ethereum', VAULT, day(24))).toBeCloseTo(4 * 1.15, 6); expect(book.price('ethereum', VAULT, day(26))).toBeCloseTo(4.002 * 1.15, 6);
  });
  it('are read from the contract when a market price began only after the wallet used them', async () => {
    const book = await load(new Map([[`ethereum:${QUOTED}`, new Map([[EURC, [{ t: day(3), p: 1 }]]])]]));
    expect(book.price('ethereum', QUOTED, day(3))).toBeCloseTo(1.15, 6);
  });
  it('stay unpriced when the wallet never exchanged them: an airdropped coin cannot name its own price', async () => { expect((await load(new Map())).price('ethereum', VAULT, day(10))).toBeNull(); });
});
