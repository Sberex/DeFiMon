import { afterEach, expect, it, vi } from 'vitest';
import tokenMatches from '../config/token-matches.json' with { type: 'json' };
import config from '../config/config.json' with { type: 'json' };
import { snapshot } from './fixtures/cookbook';
import type { Portfolio } from '../src/types';

const ethereum = (group: string) => (tokenMatches as Record<string, Record<string, unknown>>)[group].ethereum as string;
const USDC = ethereum('USDC'), WSTETH = ethereum('wstETH'), WEETH = ethereum('weETH'), WETH = ethereum('WETH');
const SAVBTC = ethereum('savBTC'), WBTC = ethereum('WBTC'), CBBTC = ethereum('cbBTC');
const OTHER = '0x2222222222222222222222222222222222222222';

/** One Ethereum loan with the requested collateral/debt contracts and an exact position APR. */
function position(apr: number, supply: string[], borrow: string[]): Portfolio {
  const base = snapshot(apr);
  const [collateral, debt] = base.protocols[0].positions[0].assets;
  base.protocols[0].positions[0].assets = [
    ...supply.map((address, i) => ({ ...collateral, address, symbol: `S${i}`, supplied: 1000 / supply.length })),
    ...borrow.map((address, i) => ({ ...debt, address, symbol: `B${i}`, borrowed: 500 / borrow.length })),
  ];
  return base;
}
async function withConfig(cookbook: Record<string, number>) {
  vi.resetModules();
  vi.doMock('../config/config.json', () => ({ default: { cookbook, uniswap: { capitalValuationPeriodHours: 12 }, testCases: { minimumPositions: 3 } } }));
  return import('../src/cookbook');
}
afterEach(() => { vi.doUnmock('../config/config.json'); vi.resetModules(); });

it('reads the two pegged minimums from config.json', () => {
  expect(config.cookbook).toEqual({ minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 });
});

it('admits Savings ETH supply with ETH-pegged borrow above 5%, Savings BTC with BTC-pegged borrow above 4%', async () => {
  const c = await withConfig({ minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 });
  const count = (p: Portfolio) => c.cookbookPositions(c.updateCookbook(c.emptyCookbook(), p)).length;
  // Savings ETH / ETH
  expect(c.cookbookAprRule(position(.06, [WSTETH], [WETH]).protocols[0].positions[0], 'Ethereum')).toEqual({ rule: 'savings-eth', minimumApr: .05 });
  expect(count(position(.05, [WSTETH], [WETH]))).toBe(0);
  expect(count(position(.051, [WSTETH], [WETH]))).toBe(1);
  expect(count(position(.06, [WSTETH, WEETH], [WETH]))).toBe(1);
  expect(count(position(.06, [WEETH], [WSTETH]))).toBe(1); // borrowing a Savings ETH token is still ETH-pegged
  // Savings BTC / BTC
  expect(count(position(.04, [SAVBTC], [WBTC]))).toBe(0);
  expect(count(position(.041, [SAVBTC], [WBTC, CBBTC]))).toBe(1);
  // Stablecoin supply keeps 14%
  expect(c.cookbookAprRule(position(.2, [USDC], [WETH]).protocols[0].positions[0], 'Ethereum').rule).toBe('stablecoin');
  expect(count(position(.14, [USDC], [WETH]))).toBe(0);
  expect(count(position(.15, [USDC], [WETH]))).toBe(1);
  // Mixed or mismatched pairs do not get the lower pegged minimum
  for (const p of [position(.1, [WSTETH], [USDC]), position(.1, [WSTETH], [WBTC]), position(.1, [SAVBTC], [WETH]), position(.1, [WSTETH, WETH], [WETH]), position(.1, [OTHER], [WETH])]) {
    expect(c.cookbookAprRule(p.protocols[0].positions[0], 'Ethereum')).toEqual({ rule: 'other', minimumApr: .14 });
    expect(count(p)).toBe(0);
  }
  // Identity is chain + contract: the Ethereum wstETH address on another chain is not Savings ETH.
  expect(c.cookbookAprRule(position(.1, [WSTETH], [WETH]).protocols[0].positions[0], 'Plasma').rule).toBe('other');
});

it('counts plain ETH as WETH, so a Fluid loan of wstETH against ETH needs 5%', async () => {
  const c = await withConfig({ minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 });
  const PLAIN = '0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE', rule = (p: Portfolio, chain: 'Ethereum' | 'Polygon' = 'Ethereum') => c.cookbookAprRule(p.protocols[0].positions[0], chain).rule;
  const saved = (p: Portfolio) => c.cookbookPositions(c.updateCookbook(c.emptyCookbook(), p));
  expect(rule(position(.06, [WSTETH], [PLAIN]))).toBe('savings-eth');
  expect(saved(position(.05, [WSTETH], [PLAIN]))).toHaveLength(0); expect(saved(position(.06, [WSTETH], [PLAIN]))).toHaveLength(1);
  // Plain ETH earns nothing by itself, so as collateral it is no savings ETH. On Polygon the own coin is POL.
  expect(rule(position(.06, [WSTETH, PLAIN], [PLAIN]))).toBe('other'); expect(rule(position(.06, [PLAIN], [WETH]))).toBe('other'); expect(rule(position(.06, [WSTETH], [PLAIN]), 'Polygon')).toBe('other');
  // Loans against ETH and against WETH stand in one group.
  const both = c.cookbookPositionGroups([...saved(position(.06, [WSTETH], [PLAIN])), ...saved(position(.07, [WSTETH], [WETH]))]);
  expect(both).toHaveLength(1); expect(both[0].entries).toHaveLength(2);
});

it('knows every network whose own coin is ETH', async () => {
  const { networks } = await import('../server/networks'), { ethNetworks } = await import('../src/networks');
  expect([...ethNetworks].sort()).toEqual(Object.values(networks).filter(n => n.nativeSymbol === 'ETH').map(n => n.name).sort());
});

it('lets Pendle tokens inherit the peg of their registry underlying asset', async () => {
  const c = await withConfig({ minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 });
  const PT = '0x4444444444444444444444444444444444444444';
  const withUnderlying = (p: Portfolio, underlying: string | null, chainId = 1) => {
    const asset = p.protocols[0].positions[0].assets[0];
    asset.address = PT; asset.symbol = 'PT-test';
    if (underlying) asset.pendleReference = { kind: 'PT', chainId: 1, ptAddress: PT, ytAddress: OTHER, syAddress: OTHER, marketAddresses: [], expiry: '2027-01-01T00:00:00.000Z', relatedPairs: [], underlyingAsset: { chainId, address: underlying.toLowerCase(), symbol: 'U' } };
    return p;
  };
  const count = (p: Portfolio) => c.cookbookPositions(c.updateCookbook(c.emptyCookbook(), p)).length;
  const rule = (p: Portfolio) => c.cookbookAprRule(p.protocols[0].positions[0], 'Ethereum').rule;
  expect(rule(withUnderlying(position(.06, [OTHER], [WETH]), WSTETH))).toBe('savings-eth');
  expect(count(withUnderlying(position(.06, [OTHER], [WETH]), WSTETH))).toBe(1);
  expect(count(withUnderlying(position(.05, [OTHER], [WETH]), WSTETH))).toBe(0);
  expect(count(withUnderlying(position(.041, [OTHER], [WBTC]), SAVBTC))).toBe(1);
  expect(rule(withUnderlying(position(.2, [OTHER], [WETH]), USDC))).toBe('stablecoin');
  // A PT whose underlying is plain ETH-pegged (not Savings ETH) or unknown keeps 14%.
  expect(rule(withUnderlying(position(.1, [OTHER], [WETH]), WETH))).toBe('other');
  expect(rule(withUnderlying(position(.1, [OTHER], [WETH]), null))).toBe('other');
  // The underlying's own chain decides identity: an unsupported chain id does not match Ethereum config.
  expect(rule(withUnderlying(position(.1, [OTHER], [WETH]), WSTETH, 999999))).toBe('other');
});

it('applies changed pegged minimums from config to new and stored snapshots', async () => {
  const before = await withConfig({ minimumAprPercent: 14, savingsEthMinimumAprPercent: 5, savingsBtcMinimumAprPercent: 4 });
  const saved = before.updateCookbook(before.emptyCookbook(), position(.06, [WSTETH], [WETH]));
  expect(before.cookbookPositions(saved)).toHaveLength(1);
  const raised = await withConfig({ minimumAprPercent: 14, savingsEthMinimumAprPercent: 7, savingsBtcMinimumAprPercent: 4 });
  expect(raised.cookbookPositions(raised.parseCookbook(saved))).toEqual([]);
  expect(raised.cookbookPositions(raised.updateCookbook(raised.emptyCookbook(), position(.041, [SAVBTC], [WBTC])))).toHaveLength(1);
});
