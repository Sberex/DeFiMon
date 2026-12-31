import { describe, expect, it } from 'vitest';
import { applyPeggedRisk as banded, isPeggedPosition as isPegged, liquidationPrices, riskLevel } from '../server/risk';
import { riskLevelBands } from '../src/app-config';
import type { Asset, Position } from '../src/types';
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
  const { highBelow, watchBelow } = riskLevelBands.standard;
  expect(riskLevel(100, highBelow - .001)).toBe('high');
  expect(riskLevel(100, highBelow)).toBe('watch');
  expect(riskLevel(100, watchBelow)).toBe('lower');
});
describe('pegged risk levels', async () => {
  const { applyPeggedRisk, isPeggedPosition } = await import('../server/risk');
  const usdc = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', susde = '0x9d39a5de30e57443bff2a8307a4256c8797a3497';
  const wsteth = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', weth = '0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2';
  const cbbtc = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf', wbtc = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599';
  const pegged = riskLevelBands.pegged;
  const pair = (supply: string, borrow: string): Asset[] => [
    { ...eth, symbol: 'S', address: supply, supplied: 100, borrowed: 0 },
    { ...eth, symbol: 'B', address: borrow, supplied: 0, borrowed: 90, collateral: false },
  ];
  const position = (assets: Asset[], healthFactor: number | null) => ({ assets, healthFactor, risk: riskLevel(1, healthFactor), notes: [] as string[] });
  it('uses the standard bands by default', () => {
    expect([1, 1.05, riskLevelBands.standard.highBelow, riskLevelBands.standard.watchBelow].map(h => riskLevel(1, h))).toEqual(['liquidatable', 'high', 'watch', 'lower']);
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
    expect(applyPeggedRisk(position(pair(wsteth, plain), pegged.highBelow), 'ethereum')).toMatchObject({ risk: 'watch', riskBands: 'pegged', pegFamily: 'ETH' });
    expect(applyPeggedRisk(position(pair(wsteth, plain), 1.04), 'ethereum').risk).toBe('lower'); expect(applyPeggedRisk(position(pair(wsteth, plain), pegged.highBelow - .001), 'ethereum').risk).toBe('high');
    expect(isPeggedPosition(pair(wstethOn.arbitrum, plain), 'arbitrum')).toBe(true); expect(isPeggedPosition(pair(wstethOn.base, plain), 'base')).toBe(true);
    expect(isPeggedPosition(pair(plain, usdc), 'ethereum')).toBe(false); expect(isPeggedPosition(pair(wsteth, plain), 'polygon')).toBe(false);
  });
  it('applies the tighter thresholds to pegged positions only', () => {
    const band = (h: number) => applyPeggedRisk(position(pair(susde, usdc), h), 'ethereum').risk;
    expect([1, pegged.highBelow - .001, pegged.highBelow, pegged.watchBelow - .001, pegged.watchBelow, 1.07, 1.5].map(band)).toEqual(['liquidatable', 'high', 'watch', 'watch', 'lower', 'lower', 'lower']);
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
describe('kinds of loans', () => {
  const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48', EURC = '0x1abaea1f7c830bd89acc67ec4af516284b1bc33c', EURCV = '0x5f7827fdeb7c20b443265fc2f40845b715385ff2', XAUT = '0x68749665ff8d2d112fa859aa293f07a622782f38', PAXG = '0x45804880de22913dafe09f4980848ece6ecbaf78', WBTC = '0x2260FAC5E5542a773Aa44fBCfeDf7C193bc2C599', CBBTC = '0xcbB7C0000aB88B473b1f5aFd9ef808440eed33Bf',
    WSTETH = '0x7f39C581F595B53c5cb19bD0b3f8dA6c935E2Ca0', AAVE = '0x7fc66500c84a76ad7e9c93437bfc5ac33e2ddae9', UNI = '0x1f9840a85d5af5bf1d1762f925bdaddc4201f984', UNKNOWN = '0x0000000000000000000000000000000000000001';
  const loan = (supplied: string[], borrowed: string[], healthFactor = 1.07): Pick<Position, 'healthFactor' | 'risk' | 'notes' | 'assets' | 'riskBands' | 'pegFamily' | 'closableAnyTime'> => ({ healthFactor, risk: riskLevel(1, healthFactor), notes: [] as string[], assets: [
    ...supplied.map(address => ({ ...eth, address, supplied: 1 })), ...borrowed.map(address => ({ ...eth, address, supplied: 0, borrowed: 1, collateral: false }))] });
  const kind = (supplied: string[], borrowed: string[]) => { const p = banded(loan(supplied, borrowed), 'ethereum'); return p.riskBands ?? 'standard'; };
  it('go by what the coins of both sides follow', () => {
    expect(kind([EURC], [USDC])).toBe('currencies'); expect(kind([USDC], [EURC])).toBe('currencies'); expect(kind([EURCV], [EURC])).toBe('pegged');
    expect(kind([XAUT], [USDC])).toBe('gold'); expect(kind([USDC], [XAUT])).toBe('gold');
    expect(kind([WBTC], [USDC])).toBe('bitcoin'); expect(kind([WBTC], [EURC])).toBe('bitcoin'); expect(kind([WBTC], [XAUT])).toBe('bitcoin'); expect(kind([WBTC], [CBBTC])).toBe('pegged');
    expect(kind([WSTETH], [USDC])).toBe('ether'); expect(kind([WBTC], [WSTETH])).toBe('bitcoinEther'); expect(kind([AAVE], [WSTETH])).toBe('coinPairs'); expect(kind([WBTC], [AAVE])).toBe('coinPairs');
  });
  it('take the coin that moves most, and the standard limits where nothing was measured', () => {
    expect(kind([WBTC, WSTETH], [USDC])).toBe('ether'); expect(kind([WBTC, USDC], [WSTETH])).toBe('ether'); expect(kind([WBTC, AAVE], [USDC])).toBe('standard');
    expect(kind([AAVE], [USDC])).toBe('standard'); expect(kind([AAVE], [UNI])).toBe('standard'); expect(kind([UNKNOWN], [WSTETH])).toBe('standard'); expect(kind([WBTC, UNKNOWN], [USDC])).toBe('standard');
  });
  it('label the loan by the limits of its kind and say so', () => {
    const { gold } = riskLevelBands, at = (healthFactor: number) => banded(loan([XAUT], [USDC], healthFactor), 'ethereum');
    expect([1, gold.highBelow - .001, gold.highBelow, gold.watchBelow].map(h => at(h).risk)).toEqual(['liquidatable', 'high', 'watch', 'lower']);
    expect(at(1.07).notes).toEqual([expect.stringContaining(`between gold and a currency, so its own risk levels apply: health factor 1 or below is liquidatable, below ${gold.highBelow} high risk`)]);
    expect(banded({ ...loan([XAUT], [USDC], 1.5), risk: 'liquidatable' as const, closableAnyTime: true as const }, 'ethereum').risk).toBe('liquidatable');
  });
  it('keep two gold coins waiting for past prices', () => { const p = banded(loan([PAXG], [XAUT]), 'ethereum'); expect(p).toMatchObject({ pegFamily: 'GOLD' }); expect(p.riskBands).toBeUndefined(); expect(isPegged([...p.assets], 'ethereum')).toBe(true); });
});
