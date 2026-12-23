import { describe, expect, it } from 'vitest';
import { liquidationPrices, riskLevel } from '../server/risk';
import type { Asset } from '../src/types';
const eth: Asset = { symbol: 'ETH', address: '0x1', supplied: 10, borrowed: 0, priceUsd: 3000, collateral: true, liquidationThreshold: .85, liquidationPriceUsd: null };
describe('liquidation estimates', () => {
  it('finds the collateral price where weighted collateral equals debt', () => {
    const price = liquidationPrices([eth], 15000, 25500)[0].liquidationPriceUsd!;
    expect(price).toBeCloseTo(1764.705882);
    expect(price * 10 * .85).toBeCloseTo(15000);
  });
  it('holds other collateral prices fixed', () => {
    const assets = [eth, { ...eth, symbol: 'WBTC', supplied: 1, priceUsd: 60000, liquidationThreshold: .8 }];
    expect(liquidationPrices(assets, 60000, 73500)[0].liquidationPriceUsd).toBeCloseTo(3000 - 13500 / 8.5);
  });
  it('accounts for debt in the collateral asset', () => {
    const asset = { ...eth, borrowed: 2 };
    // 8.5P = 2P + 10,000; assumes remaining debt is stable.
    expect(liquidationPrices([asset], 16000, 25500)[0].liquidationPriceUsd).toBeCloseTo(10000 / 6.5);
  });
  it('does not invent downward prices for fully offset collateral or nonpositive boundaries', () => {
    expect(liquidationPrices([{ ...eth, borrowed: 9 }], 27000, 25500)[0].liquidationPriceUsd).toBeNull();
    expect(liquidationPrices([eth], 1000, 50000)[0].liquidationPriceUsd).toBeNull();
  });
  it('withholds prices for no debt, unused collateral, and unverified thresholds', () => {
    expect(liquidationPrices([eth], 0, 25500)[0].liquidationPriceUsd).toBeNull();
    expect(liquidationPrices([{ ...eth, collateral: false }], 15000, 25500)[0].liquidationPriceUsd).toBeNull();
    expect(liquidationPrices([{ ...eth, liquidationThreshold: null }], 15000, 25500)[0].liquidationPriceUsd).toBeNull();
  });
  it('shows threshold prices above spot for already unhealthy positions', () => {
    expect(liquidationPrices([eth], 30000, 25500)[0].liquidationPriceUsd).toBeGreaterThan(3000);
  });
});
it('distinguishes no borrowing, unknown risk, and liquidation boundaries', () => {
  expect(riskLevel(0, null)).toBe('no-debt');
  expect(riskLevel(100, null)).toBe('unknown');
  expect(riskLevel(100, 1)).toBe('liquidatable');
  expect(riskLevel(100, 1.05)).toBe('high');
  expect(riskLevel(100, 1.2)).toBe('watch');
  expect(riskLevel(100, 2)).toBe('lower');
});
describe('pegged risk levels', async () => {
  const { applyPeggedRisk, isPeggedPosition } = await import('../server/risk');
  const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', susde = '0x9d39a5de30e57443bff2a8307a4256c8797a3497';
  const wsteth = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
  const cbbtc = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', wbtc = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599';
  const pair = (supply: string, borrow: string): Asset[] => [
    { ...eth, symbol: 'S', address: supply, supplied: 100, borrowed: 0 },
    { ...eth, symbol: 'B', address: borrow, supplied: 0, borrowed: 90, collateral: false },
  ];
  const position = (assets: Asset[], healthFactor: number | null) => ({ assets, healthFactor, risk: riskLevel(1, healthFactor), notes: [] as string[] });
  it('uses the standard bands by default', () => {
    expect([1, 1.05, 1.2, 1.3].map(h => riskLevel(1, h))).toEqual(['liquidatable', 'high', 'watch', 'lower']);
  });
  it('recognises stablecoin, savings stablecoin, ETH and BTC pegged pairs by contract', () => {
    expect(isPeggedPosition(pair(susde, usdc), 'ethereum')).toBe(true);
    expect(isPeggedPosition(pair(usdc, usdc), 'ethereum')).toBe(true);
    expect(isPeggedPosition(pair(wsteth, weth), 'ethereum')).toBe(true);
    expect(isPeggedPosition(pair(cbbtc, wbtc), 'ethereum')).toBe(true);
    expect(isPeggedPosition(pair(wsteth, usdc), 'ethereum')).toBe(false);
    expect(isPeggedPosition(pair(cbbtc, weth), 'ethereum')).toBe(false);
    expect(isPeggedPosition(pair('0x0000000000000000000000000000000000000001', usdc), 'ethereum')).toBe(false);
    // Identity is chain + contract: the Ethereum address on another chain is not configured there.
    expect(isPeggedPosition(pair(susde, usdc), 'monad')).toBe(false);
  });
  it('counts plain ETH as ETH, and only where the network’s own coin is ETH', () => {
    const plain = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', wstethOn = { arbitrum: '0x5979D7b546E38E414F7E9822514be443A4800529', base: '0xc1CBa3fCea344f92D9239c08C0568f6F2F0ee452' };
    // A Fluid loan of wstETH against ETH.
    expect(applyPeggedRisk(position(pair(wsteth, plain), 1.0228), 'ethereum')).toMatchObject({ risk: 'watch', riskBands: 'pegged', pegFamily: 'ETH' });
    expect(applyPeggedRisk(position(pair(wsteth, plain), 1.04), 'ethereum').risk).toBe('lower'); expect(applyPeggedRisk(position(pair(wsteth, plain), 1.005), 'ethereum').risk).toBe('high');
    expect(isPeggedPosition(pair(wstethOn.arbitrum, plain), 'arbitrum')).toBe(true); expect(isPeggedPosition(pair(wstethOn.base, plain), 'base')).toBe(true);
    expect(isPeggedPosition(pair(plain, usdc), 'ethereum')).toBe(false); expect(isPeggedPosition(pair(wsteth, plain), 'polygon')).toBe(false);
  });
  it('applies the tighter thresholds to pegged positions only', () => {
    const band = (h: number) => applyPeggedRisk(position(pair(susde, usdc), h), 'ethereum').risk;
    expect([1, 1.005, 1.01, 1.029, 1.03, 1.069, 1.07, 1.5].map(band)).toEqual(['liquidatable', 'high', 'watch', 'watch', 'lower', 'lower', 'lower', 'lower']);
    expect(applyPeggedRisk(position(pair(susde, usdc), 1.05), 'ethereum')).toMatchObject({ riskBands: 'pegged' });
    expect(applyPeggedRisk(position(pair(wsteth, usdc), 1.05), 'ethereum').risk).toBe('high');
  });
  it('keeps no-debt, unknown and native-model positions unchanged', () => {
    expect(applyPeggedRisk({ ...position(pair(susde, usdc), null), risk: 'unknown' }, 'ethereum').risk).toBe('unknown');
    expect(applyPeggedRisk({ ...position(pair(susde, usdc), 2), risk: 'no-debt' }, 'ethereum').risk).toBe('no-debt');
  });
  it('uses the pledged collateral as the supply side', () => {
    const assets = [...pair(susde, usdc), { ...eth, address: weth, supplied: 1, collateral: false }];
    expect(isPeggedPosition(assets, 'ethereum')).toBe(true);
  });
  it('goes through the token list once, however many positions are asked', () => {
    let reads = 0;
    const registry = { USDC: { category: 'Stablecoin' as const, get addresses() { reads++; return { ethereum: usdc }; } } };
    for (let i = 0; i < 300; i++) expect(isPeggedPosition(pair(usdc, usdc), 'ethereum', registry)).toBe(true);
    expect(reads).toBe(1);
  });
});
