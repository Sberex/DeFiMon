import { expect, it } from 'vitest';
import { makeClient, type ChainClient } from '../server/rpc';
import { networks } from '../server/networks';
import { hasNativePendle, networkExplorers, networkNames, networkOrder } from '../src/networks';
import { configuredTokenRegistry } from '../server/token-registry';
import { correspondingTokens } from '../server/market-tokens';
import { vaultDeployments } from '../src/morpho-vault-actions';
import { morphoV2Factories } from '../server/morpho-factories';
import { sparkCoverage, sparkVaults } from '../server/deployments/spark';
import { uniswapDeployments } from '../server/uniswap/deployments';
import { defaultTxHistoryNetworks } from '../server/tx-history/chains';
import { readWallet } from '../server/wallet';

const usdc = '0x0b2c639c533813f4aa9d7837caf62653d097ff85', bridgedUsdc = '0x7f5c764cbc14f9669b88837ca1490cca17c31607';
const weth = networks.optimism.wrappedNative.toLowerCase(), system = '0xdeaddeaddeaddeaddeaddeaddeaddeaddead0000';

it('uses Optimism (10) deployments and explorer', () => {
  expect(networkOrder).toContain('optimism'); expect(networkNames.optimism).toBe('Optimism'); expect(networkExplorers.Optimism).toBe('https://optimistic.etherscan.io');
  expect(makeClient('optimism').chain).toMatchObject({ id: 10, nativeCurrency: { symbol: 'ETH', decimals: 18 } });
  expect(networks.optimism.protocolIds).toEqual(['aave-v3', 'morpho', 'compound', 'spark']);
  expect(networks.optimism.compoundMarkets.map(m => m.label)).toEqual(['USDC market', 'USDT market', 'WETH market']);
  expect(vaultDeployments.optimism?.chainId).toBe(10); expect(morphoV2Factories[10]).toBe(vaultDeployments.optimism?.v2);
  expect(sparkVaults.optimism).toHaveLength(1); expect(sparkCoverage('optimism')).toContain('sUSDC savings vault on Optimism');
  expect(uniswapDeployments.optimism).toBeDefined(); expect(hasNativePendle('optimism')).toBe(false);
  expect(defaultTxHistoryNetworks({} as NodeJS.ProcessEnv)).toContain('optimism');
});
it('keeps coins of the same name apart: USDC and USDC.e, USDT and USDT0, and the broken MAI of Optimism', () => {
  expect(correspondingTokens('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'ethereum', 'optimism')).toEqual([usdc]);
  expect(configuredTokenRegistry['USDC.e#cg-bridged-usd-coin-optimism']).toMatchObject({ category: 'Stablecoin', addresses: { optimism: bridgedUsdc } });
  expect(correspondingTokens('0xdac17f958d2ee523a2206206994597c13d831ec7', 'ethereum', 'optimism')).toEqual(['0x94b008aa00579c1307b0ef2c499ad98a8ce58e58']);
  expect(configuredTokenRegistry.USDT0.addresses).toEqual({ optimism: '0x01bff41798a0bcf287b996046ca68b395dbc1071' });
  expect(configuredTokenRegistry.MIMATIC.addresses.optimism).toBeUndefined(); expect(configuredTokenRegistry['MIMATIC#optimism'].category).toBe('Other');
});
it('counts native ETH once although an old system contract shows it as a coin, and WETH separately', async () => {
  const client = {
    getBalance: async () => 2n * 10n ** 18n,
    multicall: async ({ contracts }: any) => contracts.map((c: any) => ({ status: 'success', result: c.address.toLowerCase() === system ? 2n * 10n ** 18n : c.address.toLowerCase() === weth ? 10n ** 18n : 0n })),
    readContract: async ({ functionName }: any) => { if (functionName === 'decimals') return 18; if (functionName === 'symbol') return 'WETH'; if (functionName === 'getAllATokens' || functionName === 'getAllFTokens') return []; if (functionName.startsWith('getPool')) return networks.optimism.aaveProvider; throw Error('Ordinary ERC20'); },
  } as unknown as ChainClient;
  const result = await readWallet(client, '0x1111111111111111111111111111111111111111', 123n, 'optimism', [], [system], undefined, async () => new Map([[weth, 1500]]));
  expect(result.chain).toBe('Optimism');
  const eth = result.tokens.filter(t => t.symbol === 'ETH' || t.address === 'native' || t.address === system);
  expect(eth).toHaveLength(1); expect(eth[0]).toMatchObject({ balance: 2, valueUsd: 3000 });
  expect(result.tokens.find(t => t.address === weth)).toMatchObject({ balance: 1, valueUsd: 1500 });
  expect(result.pricedValueUsd).toBeCloseTo(4500);
});
