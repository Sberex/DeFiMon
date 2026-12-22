import { expect, it } from 'vitest';
import { btcPegged, ethPegged, peggedDiscoveryQuery } from '../src/pegged-markets';
const btcAssetChoices = btcPegged.choices, btcMarkets = btcPegged.markets, parseBtcMarketsQuery = btcPegged.parse, btcDiscoveryQuery = peggedDiscoveryQuery;
import { strategyMarket } from './fixtures/strategies';
import type { DiscoveryAsset } from '../src/market-discovery';

const asset = (address: string, name: string) => ({ address, name, category: 'Other' as const });
const WBTC = asset('0x2260fac5e5542a773aa44fbcfedf7c193bc2c599', 'WBTC');
const CBBTC = asset('0xcbb7c0000ab88b473b1f5afd9ef808440eed33bf', 'cbBTC');
const LBTC = asset('0x8236a87084f8b84306f72007f36f2618a5634494', 'LBTC');
const USDC = { address: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', name: 'USDC', category: 'Stablecoin' as const };
const WSBTCD = asset('0x7548cddb59182bc536e79496ee9cc35b6d5627b8', 'wsBTCD');
const pair = (market: string, supplyAsset: DiscoveryAsset, borrowAsset: DiscoveryAsset | null, network: 'ethereum' | 'base' = 'ethereum') =>
  strategyMarket({ market, network, supplyAsset, borrowAsset, label: `${supplyAsset.name} / ${borrowAsset?.name ?? '—'}` });

it('offers only BTC and Savings BTC tagged assets', () => {
  const ids = btcAssetChoices.map((c) => c.id);
  expect(ids).toEqual(expect.arrayContaining(['WBTC', 'cbBTC', 'LBTC', 'tBTC', 'BTCB', 'savBTC', 'yoBTC', 'xSolvBTC', 'eBTC', 'pumpBTC']));
  for (const excluded of ['wsBTCD', 'EBTC', 'USDC', 'BTCUSD', 'WETH']) expect(ids).not.toContain(excluded);
  expect(btcAssetChoices.find((c) => c.id === 'WBTC')?.category).toBe('BTC');
  expect(btcAssetChoices.find((c) => c.id === 'yoBTC')?.category).toBe('Savings BTC');
  expect(btcAssetChoices.every((c) => c.category === 'BTC' || c.category === 'Savings BTC')).toBe(true);
});

it('validates lists of BTC assets and rejects anything else', () => {
  expect(parseBtcMarketsQuery({ supply: ['cbBTC', 'WBTC'], borrow: [] })).toEqual({ supply: ['WBTC', 'cbBTC'], borrow: [] });
  for (const bad of [
    null,
    [],
    { supply: [] },
    { supply: [], borrow: [], extra: 1 },
    { supply: null, borrow: [] },
    { supply: ['USDC'], borrow: [] },
    { supply: [], borrow: ['wsBTCD'] },
    { supply: ['WBTC', 'WBTC'], borrow: [] },
    { supply: [1], borrow: [] },
    { supply: Array(21).fill('WBTC'), borrow: [] },
  ])
    expect(() => parseBtcMarketsQuery(bad)).toThrow('BTC or Savings BTC');
});

it('narrows the discovery run only when one asset is chosen on a side', () => {
  expect(btcDiscoveryQuery({ supply: ['WBTC'], borrow: [] })).toEqual({ supply: 'WBTC', borrow: null });
  expect(btcDiscoveryQuery({ supply: ['WBTC', 'cbBTC'], borrow: ['LBTC'] })).toEqual({ supply: null, borrow: 'LBTC' });
  expect(btcDiscoveryQuery({ supply: [], borrow: [] })).toEqual({ supply: null, borrow: null });
});

it('keeps markets whose supplied and borrowed contracts are among the chosen assets', () => {
  const markets = [
    pair('wbtc-cbbtc', WBTC, CBBTC),
    pair('lbtc-wbtc', LBTC, WBTC),
    pair('wbtc-usdc', WBTC, USDC),
    pair('usdc-wbtc', USDC, WBTC),
    pair('wsbtcd-wbtc', WSBTCD, WBTC),
    pair('wbtc-deposit', WBTC, null),
    // Same contract on the wrong network is not a match (identity is contract + network).
    pair('wbtc-on-base', WBTC, CBBTC, 'base'),
    pair('cbbtc-lbtc-base', CBBTC, asset('0xecac9c5f704e954931349da37f60e39f515c11c1', 'LBTC'), 'base'),
  ];
  const ids = (q: { supply: string[]; borrow: string[] }) => btcMarkets(markets, q).map((m) => m.market);
  expect(ids({ supply: [], borrow: [] })).toEqual(['wbtc-cbbtc', 'lbtc-wbtc', 'cbbtc-lbtc-base']);
  expect(ids({ supply: ['WBTC'], borrow: [] })).toEqual(['wbtc-cbbtc']);
  expect(ids({ supply: [], borrow: ['WBTC'] })).toEqual(['lbtc-wbtc']);
  expect(ids({ supply: ['WBTC', 'LBTC'], borrow: ['cbBTC', 'WBTC'] })).toEqual(['wbtc-cbbtc', 'lbtc-wbtc']);
  expect(ids({ supply: ['cbBTC'], borrow: ['LBTC'] })).toEqual(['cbbtc-lbtc-base']);
  expect(ids({ supply: ['tBTC'], borrow: [] })).toEqual([]);
});

const WETH = asset('0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', 'WETH');
const WSTETH = asset('0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0', 'wstETH');
const WEETH = asset('0xcd5fe23c85820f7b72d0926fc9b05b43e359b7ee', 'weETH');

it('offers only ETH and Savings ETH tagged assets in the ETH search', () => {
  const ids = ethPegged.choices.map((c) => c.id);
  expect(ids).toEqual(expect.arrayContaining(['WETH', 'stETH', 'wstETH', 'weETH', 'rETH', 'cbETH', 'ezETH', 'rsETH', 'frxETH', 'sfrxETH']));
  for (const excluded of ['WBTC', 'USDC', 'ETHFI', 'SWELL', 'exaETH']) expect(ids).not.toContain(excluded);
  expect(ethPegged.choices.find((c) => c.id === 'WETH')?.category).toBe('ETH');
  expect(ethPegged.choices.find((c) => c.id === 'wstETH')?.category).toBe('Savings ETH');
  expect(ethPegged.choices.every((c) => c.category === 'ETH' || c.category === 'Savings ETH')).toBe(true);
  expect(ethPegged.title).toBe('ETH pegged assets markets search');
  expect(ethPegged.endpoint).toBe('/api/eth-markets');
});

it('validates ETH lists and keeps only ETH-to-ETH pairs', () => {
  expect(ethPegged.parse({ supply: ['wstETH', 'WETH'], borrow: [] })).toEqual({ supply: ['WETH', 'wstETH'], borrow: [] });
  for (const bad of [{ supply: ['WBTC'], borrow: [] }, { supply: [], borrow: ['USDC'] }, { supply: ['WETH', 'WETH'], borrow: [] }])
    expect(() => ethPegged.parse(bad)).toThrow('ETH or Savings ETH');
  const markets = [pair('wsteth-weth', WSTETH, WETH), pair('weeth-weth', WEETH, WETH), pair('weth-usdc', WETH, USDC), pair('wbtc-weth', WBTC, WETH), pair('weth-deposit', WETH, null)];
  const ids = (q: { supply: string[]; borrow: string[] }) => ethPegged.markets(markets, q).map((m) => m.market);
  expect(ids({ supply: [], borrow: [] })).toEqual(['wsteth-weth', 'weeth-weth']);
  expect(ids({ supply: ['wstETH'], borrow: ['WETH'] })).toEqual(['wsteth-weth']);
  // The BTC search does not pick up ETH pairs.
  expect(btcMarkets(markets, { supply: [], borrow: [] })).toEqual([]);
});

it('filters several chosen discovery assets by contract, including registry Pendle PTs', async () => {
  const { filterDiscoveryList } = await import('../server/market-discovery');
  const pt = { id: 'pendle-pt:1:0x1111111111111111111111111111111111111111', label: 'PT-TEST', category: 'Pendle PT' as const, network: 'ethereum' as const, chainId: 1, address: '0x1111111111111111111111111111111111111111', symbol: 'PT-TEST', expiry: '2031-01-01T00:00:00.000Z' };
  const ptAsset = { address: pt.address, name: 'PT-TEST', category: 'Other' as const };
  const markets = [pair('pt-usdc', ptAsset, USDC), pair('wbtc-usdc', WBTC, USDC), pair('lbtc-usdc', LBTC, USDC), pair('pt-deposit', ptAsset, null)];
  const ids = (supply: string[], borrow: string[]) => filterDiscoveryList(markets, { supply, borrow }, [pt]).map((m) => m.market);
  expect(ids([pt.id, 'WBTC'], [])).toEqual(['pt-usdc', 'wbtc-usdc', 'pt-deposit']);
  expect(ids([pt.id, 'WBTC'], ['USDC', 'USDT'])).toEqual(['pt-usdc', 'wbtc-usdc']);
  // A single asset per side was already narrowed by the discovery run, so it is not re-filtered.
  expect(ids(['WBTC'], [])).toHaveLength(4);
});
