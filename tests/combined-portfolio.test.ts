import { expect, it } from 'vitest';
import { ctokenLenders, ctokenProtocols } from '../server/deployments/ctoken-lenders';
import { getCombinedPortfolio } from '../server/portfolio';
import { example } from '../src/example';
import { networks } from '../server/networks';
import type { NetworkId, Portfolio } from '../src/types';
import type { ExchangeResult } from '../src/exchanges';
import { portfolioTotals } from '../src/portfolio-totals';
import { getAddress } from 'viem';
const wallet = example.address as `0x${string}`;
function snapshot(network: NetworkId): Portfolio {
  return { ...structuredClone(example), chain: networks[network].name, blockNumber: network === 'ethereum' ? '101' : network === 'plasma' ? '202' : '303', updatedAt: network === 'ethereum' ? '2026-11-13T12:00:01Z' : network === 'plasma' ? '2026-11-13T12:00:02Z' : '2026-11-13T12:00:03Z',
    protocols: [...(network === 'ethereum' ? ['re-protocol', 'axis', '3jane'].map(id => ({id,name:id,status:'ok' as const,coverage:'test',positions:[]})) : []), ...(!networks[network].protocolIds.includes('lido-lend') ? [] : [{id:'lido-lend',name:'Lido Lend',status:'ok' as const,coverage:'test',positions:[]}]), ...structuredClone(example.protocols.filter(p => networks[network].protocolIds.includes(p.id))), ...(!networks[network].protocolIds.includes('spark') ? [] : [{ id: 'spark', name: 'Spark', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('hyperlend') ? [] : [{ id: 'hyperlend', name: 'HyperLend', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('midnight') ? [] : [{ id: 'midnight', name: 'Morpho Midnight', status: 'ok' as const, coverage: 'test', positions: [] }]), ...ctokenLenders.filter(l => l.network === network).map(l => ({ id: l.protocol, name: l.name, status: 'ok' as const, coverage: 'test', positions: [] })), ...(!networks[network].protocolIds.includes('cooler') ? [] : [{ id: 'cooler', name: 'Cooler Loans', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('curvance') ? [] : [{ id: 'curvance', name: 'Curvance', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('dolomite') ? [] : [{ id: 'dolomite', name: 'Dolomite', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('sky') ? [] : [{ id: 'sky', name: 'Sky', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('ethena') ? [] : [{ id: 'ethena', name: 'Ethena', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('lista') ? [] : [{ id: 'lista', name: 'Lista DAO', status: 'ok' as const, coverage: 'test', positions: [] }]), ...(!networks[network].protocolIds.includes('curve-llamalend') ? [] : [{id:'curve-llamalend',name:'Curve LlamaLend',status:'ok' as const,coverage:'test',positions:[]}])] };
}
it('groups Ethereum then Plasma for each protocol, retaining each network’s block and independent positions', async () => {
  const calls: string[] = [];
  const result = await getCombinedPortfolio(wallet, async (address, network) => { expect(address).toBe(wallet); calls.push(network); return snapshot(network); });
  expect(calls).toEqual(['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism']);
  expect(result.protocols.map(p => `${p.id}:${p.chain}`)).toEqual(['aave-v3:Ethereum', 'aave-v3:Plasma', 'aave-v3:Arbitrum', 'aave-v3:Base', 'aave-v3:Binance Smart Chain', 'aave-v3:Monad', 'aave-v3:Avalanche', 'aave-v3:Polygon', 'aave-v3:Optimism', 'aave-v4:Ethereum', 'aave-v4:Base', 'aave-v4:Arc', 'aave-v4:Avalanche', 'morpho:Ethereum', 'morpho:Arbitrum', 'morpho:Base', 'morpho:Arc', 'morpho:Monad', 'morpho:Avalanche', 'morpho:HyperEVM', 'morpho:Robinhood Chain', 'morpho:Polygon', 'morpho:Optimism', 'midnight:Ethereum', 'midnight:Arbitrum', 'midnight:Base', 'midnight:Arc', 'midnight:Robinhood Chain', 'compound:Ethereum', 'compound:Arbitrum', 'compound:Base', 'compound:Polygon', 'compound:Optimism', 'fluid:Ethereum', 'fluid:Plasma', 'fluid:Arbitrum', 'fluid:Base', 'fluid:Binance Smart Chain', 'fluid:Polygon', 'euler:Ethereum', 'euler:Plasma', 'euler:Arbitrum', 'euler:Base', 'euler:Binance Smart Chain', 'euler:Monad', 'euler:Avalanche', 'euler:HyperEVM', 'spark:Ethereum', 'spark:Arbitrum', 'spark:Base', 'spark:Avalanche', 'spark:Robinhood Chain', 'spark:Optimism', 'hyperlend:HyperEVM', 'venus:Ethereum', 'venus:Arbitrum', 'venus:Binance Smart Chain', 'benqi:Avalanche', 'compound-v2:Ethereum', 'flux:Ethereum', 'moonwell:Base', 'cooler:Ethereum', 'curvance:Monad', 'dolomite:Ethereum', 'dolomite:Arbitrum', 'lido-lend:Ethereum', 'sky:Ethereum', 'ethena:Ethereum', 're-protocol:Ethereum', 'axis:Ethereum', '3jane:Ethereum', 'lista:Ethereum', 'lista:Binance Smart Chain', 'lista:Robinhood Chain', 'curve-llamalend:Ethereum', 'curve-llamalend:Arbitrum']);
  expect(result.networks?.map(n => [n.chain, n.blockNumber, n.updatedAt])).toEqual([['Ethereum', '101', '2026-11-13T12:00:01Z'], ['Plasma', '202', '2026-11-13T12:00:02Z'], ['Arbitrum', '303', '2026-11-13T12:00:03Z'], ['Base', '303', '2026-11-13T12:00:03Z'], ['Binance Smart Chain', '303', '2026-11-13T12:00:03Z'], ['Arc', '303', '2026-11-13T12:00:03Z'], ['Monad', '303', '2026-11-13T12:00:03Z'], ['Avalanche', '303', '2026-11-13T12:00:03Z'], ['HyperEVM', '303', '2026-11-13T12:00:03Z'], ['Robinhood Chain', '303', '2026-11-13T12:00:03Z'], ['Polygon', '303', '2026-11-13T12:00:03Z'], ['Optimism', '303', '2026-11-13T12:00:03Z']]);
  expect(result.blockNumber).toBeNull();
  expect(result.protocols.filter(p => p.id === 'fluid')).toHaveLength(6);
  expect(result.protocols[0].positions[0].id).toBe(result.protocols[1].positions[0].id); // Identical local IDs must not collapse cross-chain positions.
});
it('retains the other network when either provider fails, without leaking errors or claiming zero balances', async () => {
  for (const failed of ['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism'] as const) {
    const result = await getCombinedPortfolio(wallet, async (_address, network) => {
      if (network === failed) throw new Error('https://provider/private-api-key');
      return snapshot(network);
    });
    expect(result.protocols).toHaveLength(76);
    const chain = networks[failed].name;
    expect(result.networks?.find(n => n.chain === chain)).toMatchObject({ status: 'error', blockNumber: null });
    expect(result.protocols.filter(p => p.chain === chain).every(p => p.status === 'error' && p.message?.includes('unknown'))).toBe(true);
    expect(result.protocols.filter(p => p.chain !== chain).every(p => p.status === 'ok' && (p.positions.length > 0 || ['euler', 'spark', 'hyperlend', 'midnight', 'cooler', 'curvance', 'dolomite', ...ctokenProtocols, 'lido-lend', 'sky', 'ethena', 're-protocol', 'axis', '3jane', 'lista', 'curve-llamalend'].includes(p.id)))).toBe(true);
    expect(JSON.stringify(result)).not.toContain('private-api-key');
  }
});
it('shows all 76 readers as unknown if no network can be read', async () => {
  const result = await getCombinedPortfolio(wallet, async () => { throw new Error('secret'); });
  expect(result.networks?.every(n => n.status === 'error')).toBe(true);
  expect(result.protocols).toHaveLength(76);
  expect(result.protocols.every(p => p.status === 'error' && p.positions.length === 0)).toBe(true);
  expect(JSON.stringify(result)).not.toContain('secret');
});
it('retains partial Fluid estimates without changing their source or health on merging', async () => {
  const result = await getCombinedPortfolio(wallet, async (_address, network) => {
    const data = snapshot(network);
    if (network === 'plasma') {
      const fluid = data.protocols.find(p => p.id === 'fluid')!;
      fluid.status = 'partial'; fluid.message = 'Oracle estimate'; fluid.positions[0].assets[0].priceSource = 'fluid-oracle';
      fluid.positions[0].healthFactor = 1.02; fluid.positions[0].risk = 'high';
    }
    return data;
  });
  const fluid = result.protocols.find(p => p.id === 'fluid' && p.chain === 'Plasma')!;
  expect(fluid.status).toBe('partial'); expect(fluid.positions[0].healthFactor).toBe(1.02);
  expect(fluid.positions[0].assets[0].priceSource).toBe('fluid-oracle');
});

it('preserves separate network wallet values and forwards added token contracts to both readers', async () => {
  const watched = { plasma: ['0x2222222222222222222222222222222222222222'] };
  const result = await getCombinedPortfolio(wallet, async (_address, network, extra) => {
    expect(extra).toEqual(watched);
    const data = snapshot(network);
    data.wallets = [{ chain: networks[network].name, status: 'ok', tokens: [], pricedValueUsd: network === 'plasma' ? 2 : 100, unpricedCount: 0, coverage: 'test' }];
    return data;
  }, watched);
  expect(result.wallets?.map(w => [w.chain, w.pricedValueUsd])).toEqual([['Ethereum', 100], ['Plasma', 2], ['Arbitrum', 100], ['Base', 100], ['Binance Smart Chain', 100], ['Arc', 100], ['Monad', 100], ['Avalanche', 100], ['HyperEVM', 100], ['Robinhood Chain', 100], ['Polygon', 100], ['Optimism', 100]]);
});

it('preserves per-chain liquidity coverage when combining portfolio snapshots', async () => {
  const { unavailableUniswap } = await import('../server/uniswap/reader');
  const result = await getCombinedPortfolio(wallet, async (_address, network) => {
    const data = snapshot(network);
    data.uniswap = unavailableUniswap(network).map(row => ({ ...row, blockNumber: data.blockNumber, status: 'ok' }));
    return data;
  });
  expect(result.uniswap?.filter(r => r.version === 3).map(r => r.chain)).toEqual(['Ethereum', 'Plasma', 'Arbitrum', 'Base', 'Binance Smart Chain', 'Arc', 'Monad', 'Avalanche', 'Robinhood Chain', 'Polygon', 'Optimism']);
  expect(result.uniswap?.every(r => r.status === 'ok')).toBe(true);
});
it('counts a pool share once when the wallet table knows the coin too, and keeps the coin when the share has no value', async () => {
  const gm = '0x70d95587d40a2caf56bd97485ab3eec10bee6336', load = async (_address: string, network: NetworkId): Promise<Portfolio> => ({ ...snapshot(network), protocols: [], wallets: network !== 'arbitrum' ? [] : [{ chain: 'Arbitrum' as const, status: 'ok' as const, coverage: 'test', pricedValueUsd: 150, unpricedCount: 0,
    tokens: [{ address: gm, symbol: 'GM', balance: 50, priceUsd: 2, valueUsd: 100 }, { address: 'native', symbol: 'ETH', balance: 0.01, priceUsd: 5000, valueUsd: 50 }] }] });
  const share = (valueUsd: number | null, chain = 'Arbitrum'): ExchangeResult => ({ exchange: 'gmx', url: '', status: 'ok', updatedAt: '', warnings: [], accounts: [], shares: [{ id: 'gm', name: 'GM ETH/USD', kind: 'pool', url: null, amount: 50, symbol: 'GM', valueUsd, paidUsd: null, resultUsd: null, wayOut: '', freeOn: null, notes: [], coin: 'USDC', token: { chain, address: getAddress(gm) } }] });
  const once = async (e: ExchangeResult) => { const p = await getCombinedPortfolio(wallet, load, {}, undefined, async () => [e]); return { w: p.wallets![0]!, total: portfolioTotals(p, null).netPortfolioValue }; };
  const both = await once(share(100)); expect(both.w).toMatchObject({ pricedValueUsd: 50, unpricedCount: 0 }); expect(both.w.tokens[0]).toMatchObject({ balance: 50, excludedReason: 'Counted under GMX, so it isn’t added here.' }); expect(both.total).toBe(150);
  expect((await once(share(null))).w.pricedValueUsd).toBe(150); expect((await once(share(100, 'Avalanche'))).w.pricedValueUsd).toBe(150);
});
