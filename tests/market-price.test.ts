import { expect, it, vi } from 'vitest';
import { healthAtMarket, marketHealthText } from '../src/market-health';
import { loanSales, readExit, type ExitReading } from '../src/exits';
import { createMarketPrices, type MarketPrice } from '../server/market-prices';
import { applyProtocolUsdPrices, applyWalletUsdPrices, sameAsLenders } from '../server/usd-valuation';
import type { Asset, Portfolio, Position, ProtocolResult, WalletBalances } from '../src/types';

const FUND = '0x1000000000000000000000000000000000000001', USDC = '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', NOW = Date.UTC(2026, 11, 26, 7);
const asset = (symbol: string, address: string, more: Partial<Asset>): Asset => ({ symbol, address, supplied: 0, borrowed: 0, priceUsd: 1, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null, ...more });
/** 100 coins that the lender counts at $1.10 with a limit of 90%, against $90: health factor 1.1. */
const loan = (more: Partial<Position> = {}): Position => ({ id: 'a', label: 'FUND / USDC', suppliedUsd: 110, debtUsd: 90, healthFactor: 1.1, risk: 'watch', notes: [], assets: [asset('FUND', FUND, { supplied: 100, priceUsd: 1.1, collateral: true, liquidationThreshold: 0.9 }), asset('USDC', USDC, { borrowed: 90 })], ...more });
const protocol = (id: string, ...positions: Position[]) => ({ id, name: id, status: 'ok', coverage: '', chain: 'Ethereum', positions }) as ProtocolResult;
const at = (prices: Record<string, number>) => (address: string) => prices[address.toLowerCase()];
const market = (prices: Record<string, number>) => async () => new Map(Object.entries(prices).map(([address, priceUsd]): [string, MarketPrice] => [address, { priceUsd, source: { kind: 'market', network: 'ethereum', address, description: 'DefiLlama', blockNumber: null, updatedAt: null, status: 'ok' } }]));

it('works out the health factor at the market’s price beside the lender’s', () => {
  expect(healthAtMarket(loan(), at({ [FUND]: 0.99, [USDC]: 1 }))!.healthFactor).toBeCloseTo(0.99);
  // A loan in a market with a price of its own: the lender's ratio decides, whatever dollar prices stand beside it.
  const isolated = loan({ liquidationQuote: { current: 1.1, threshold: 1, unit: 'USDC per FUND' } }); isolated.assets[0]!.priceUsd = 0.95;
  expect(healthAtMarket(isolated, at({ [FUND]: 0.95, [USDC]: 1 }))!.healthFactor).toBeCloseTo(0.95);
  // Not known: a missing price, a limit that was not read, and a lender whose own figure this formula does not give.
  expect(healthAtMarket(loan(), at({ [FUND]: 0.99 }))).toBeNull(); expect(healthAtMarket(loan({ healthFactor: 1.3 }), at({ [FUND]: 0.99, [USDC]: 1 }))).toBeNull();
  const unread = loan(); unread.assets[0]!.liquidationThreshold = null; expect(healthAtMarket(unread, at({ [FUND]: 0.99, [USDC]: 1 }))).toBeNull();
});

it('says where the lender’s price is above the market’s, and not where the lender is the more careful one', () => {
  const text = (healthFactor: number, there: number) => marketHealthText({ healthFactor, marketHealth: { healthFactor: there } });
  expect(text(1.0241, 0.9835)).toBe('At the market’s price this loan is over its limit already: health factor 0.9835. The lender’s own price for the collateral is 4.1% higher, so nobody closes it yet.');
  expect(text(1.5, 1.4)).toBe('The lender’s own price for the collateral is 7.1% higher than the market’s. At the market’s price the health factor is 1.4000.');
  expect(text(0.98, 1.02)).toContain('The lender can close this loan'); expect(text(1.5, 1.499)).toBeNull(); expect(text(1.02, 1.09)).toBeNull(); expect(marketHealthText({ healthFactor: 1.5 })).toBeNull();
});

it('gives a coin one price at every lender and in the wallet, and keeps the lender’s own beside it', async () => {
  const other = loan({ id: 'b' }); other.assets[0]!.priceUsd = 1.12; const own = [protocol('one', loan()), protocol('two', other)], none = async () => new Map();
  const priced = await applyProtocolUsdPrices(own, 'ethereum', undefined, none, market({ [FUND]: 1.05, [USDC]: 1 }));
  expect(priced.map(p => p.positions[0]!.assets[0]!.priceUsd)).toEqual([1.05, 1.05]); expect(priced.map(p => p.positions[0]!.assets[0]!.protocolPriceUsd)).toEqual([1.1, 1.12]);
  expect(priced[0]!.positions[0]).toMatchObject({ healthFactor: 1.1, risk: 'watch', debtUsd: 90 }); expect(priced[0]!.positions[0]!.suppliedUsd).toBeCloseTo(105); expect(priced[0]!.positions[0]!.marketHealth!.healthFactor).toBeCloseTo(1.05);
  // Without a market price the lender that has the most of the coin gives it for all. One lender alone keeps its price.
  other.assets[0]!.supplied = 500; const alike = await applyProtocolUsdPrices(own, 'ethereum', undefined, none, none);
  expect(alike.map(p => p.positions[0]!.assets[0]!.priceUsd)).toEqual([1.12, 1.12]); expect(alike[0]!.positions[0]!.assets[0]!.usdPriceSource).toMatchObject({ kind: 'lender', description: 'two' }); expect(alike[0]!.positions[0]!.marketHealth).toBeUndefined();
  expect((await applyProtocolUsdPrices([own[0]!], 'ethereum', undefined, none, async () => { throw Error('down'); }))[0]!.positions[0]!.assets[0]!.priceUsd).toBe(1.1);
  // A price source that DeFiMon has for the coin comes first.
  const source = { kind: 'chainlink' as const, network: 'ethereum' as const, address: FUND, description: 'FUND / USD', blockNumber: '1', updatedAt: null, status: 'ok' as const };
  expect((await applyProtocolUsdPrices(own, 'ethereum', undefined, async () => new Map([[FUND, { priceUsd: 1.08, source }]]), market({ [FUND]: 1.05, [USDC]: 1 })))[0]!.positions[0]).toMatchObject({ suppliedUsd: 108, marketHealth: { healthFactor: expect.closeTo(1.05) } });
  const wallet: WalletBalances = { chain: 'Ethereum', status: 'ok', coverage: '', pricedValueUsd: 11, unpricedCount: 0, tokens: [{ symbol: 'FUND', address: FUND, balance: 10, priceUsd: 1.1, valueUsd: 11 }] };
  expect((await applyWalletUsdPrices(wallet, 'ethereum', undefined, sameAsLenders(priced, none))).tokens[0]).toMatchObject({ priceUsd: 1.05, valueUsd: 10.5 });
});

it('asks for the prices of coins once a minute, and leaves out old or uncertain ones', async () => {
  let now = NOW; const coin = (n: number) => `0x${String(n).padStart(40, '0')}`, seconds = NOW / 1000;
  const answers: Record<string, object> = { [`ethereum:${coin(1)}`]: { price: 1.05, timestamp: seconds - 60, confidence: 0.99 }, [`ethereum:${coin(2)}`]: { price: 2, timestamp: seconds - 90_000, confidence: 0.99 }, [`ethereum:${coin(3)}`]: { price: 3, timestamp: seconds, confidence: 0.2 } };
  const fetcher = vi.fn(async (_url: string) => Response.json({ coins: answers })), read = createMarketPrices(fetcher as unknown as typeof fetch, () => now);
  expect([...await read('ethereum', [coin(1), coin(2), coin(3), 'nothing'])].map(([a, p]) => [a, p.priceUsd])).toEqual([[coin(1), 1.05]]);
  await read('ethereum', [coin(1)]); expect(fetcher).toHaveBeenCalledTimes(1); now += 61_000; await read('ethereum', [coin(1)]); expect(fetcher).toHaveBeenCalledTimes(2);
  // The network's own coin is asked for under its wrapped form.
  await read('hyperevm', ['native']); expect(fetcher.mock.calls.at(-1)![0]).toContain('hyperliquid:0x5555555555555555555555555555555555555555');
});

it('tells which loans a sale of all their collateral would not pay back', () => {
  const portfolio = { address: '0x5ca1ab1e0000000000000000000000000000beef', chain: 'Ethereum', wallets: [], updatedAt: '', blockNumber: '1', protocols: [protocol('morpho', loan({ id: 'a', debtUsd: 60_000, assets: [asset('FUND', FUND, { supplied: 90_000, collateral: true }), asset('USDC', USDC, { borrowed: 60_000 })] }), loan({ id: 'b', debtUsd: 2_000, assets: [asset('FUND', FUND, { supplied: 10_000, collateral: true }), asset('USDC', USDC, { borrowed: 2_000 })] }))] } as unknown as Portfolio;
  const test = (sale: ExitReading['sale'], redemption: ExitReading['redemption'] = { state: 'unknown', amount: null }) => loanSales(portfolio, [readExit({ network: 'ethereum', token: FUND, symbol: 'FUND', amount: 100_000, inVault: false, usd: 100_000, holders: [] }, { network: 'ethereum', token: FUND, checkedAt: '', redemption, sale })]).map(l => [l.id.split(':').pop(), l.owed, l.brings]);
  // Both loans hold the same coin, so each gets its part of one sale of all of it.
  expect(test({ state: 'quoted', usd: 30_000 })).toEqual([['a', 60_000, 27_000], ['b', 2_000, 3_000]]);
  expect(test({ state: 'none', usd: null })).toEqual([['a', 60_000, 0], ['b', 2_000, 0]]);
  expect(test({ state: 'unknown', usd: null }).map(l => l[2])).toEqual([null, null]);
  // An issuer that pays all of it back today is as good as a buyer.
  expect(test({ state: 'quoted', usd: 30_000 }, { state: 'open', amount: 100_000 }).find(l => l[0] === 'a')).toEqual(['a', 60_000, 90_000]);
});
