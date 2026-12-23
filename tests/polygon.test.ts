import { expect, it } from 'vitest';
import { makeClient, type ChainClient } from '../server/rpc';
import { networks } from '../server/networks';
import { hasNativePendle, networkExplorers, networkNames, networkOrder } from '../src/networks';
import { configuredTokenRegistry } from '../server/token-registry';
import { correspondingTokens } from '../server/market-tokens';
import { vaultDeployments } from '../src/morpho-vault-actions';
import { morphoV2Factories } from '../server/morpho-factories';
import { uniswapDeployments } from '../server/uniswap/deployments';
import { defaultTxHistoryNetworks } from '../server/tx-history/chains';
import { readWallet } from '../server/wallet';

const usdc = '0x3c499c542cef5e3811e1192ce70d8cc03d5c3359', bridgedUsdc = '0x2791bca1f2de4661ed88a30c99a7a9449aa84174';
const wpol = networks.polygon.wrappedNative.toLowerCase(), system = '0x0000000000000000000000000000000000001010';

it('uses Polygon (137) deployments and explorer', () => {
  expect(networkOrder).toContain('polygon'); expect(networkNames.polygon).toBe('Polygon'); expect(networkExplorers.Polygon).toBe('https://polygonscan.com');
  expect(makeClient('polygon').chain).toMatchObject({ id: 137, nativeCurrency: { symbol: 'POL', decimals: 18 } });
  expect(networks.polygon.protocolIds).toEqual(['aave-v3', 'morpho', 'compound', 'fluid']);
  expect(networks.polygon.compoundMarkets?.map(m => m.label)).toEqual(['USDC.e market', 'USDT0 market']);
  expect(vaultDeployments.polygon?.chainId).toBe(137); expect(morphoV2Factories[137]).toBe(vaultDeployments.polygon?.v2);
  expect(uniswapDeployments.polygon).toBeDefined(); expect(hasNativePendle('polygon')).toBe(false);
  expect(defaultTxHistoryNetworks({} as NodeJS.ProcessEnv)).toContain('polygon');
});
it('keeps USDC and the bridged USDC.e apart', () => {
  expect(correspondingTokens('0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', 'ethereum', 'polygon')).toEqual([usdc]);
  expect(configuredTokenRegistry['USDC.e#cg-bridged-usdc-polygon-pos-bridge']).toMatchObject({ category: 'Stablecoin', addresses: { polygon: bridgedUsdc } });
  expect(Object.values(configuredTokenRegistry.USDC.addresses)).not.toContain(bridgedUsdc);
});
it('counts native POL once although its system contract shows it as a coin, and WPOL separately', async () => {
  const client = {
    getBalance: async () => 100n * 10n ** 18n,
    multicall: async ({ contracts }: any) => contracts.map((c: any) => ({ status: 'success', result: c.address.toLowerCase() === system ? 100n * 10n ** 18n : c.address.toLowerCase() === wpol ? 50n * 10n ** 18n : 0n })),
    readContract: async ({ functionName }: any) => { if (functionName === 'decimals') return 18; if (functionName === 'symbol') return 'WPOL'; if (functionName === 'getAllATokens' || functionName === 'getAllFTokens') return []; if (functionName.startsWith('getPool')) return networks.polygon.aaveProvider; throw Error('Ordinary ERC20'); },
  } as unknown as ChainClient;
  const result = await readWallet(client, '0x1111111111111111111111111111111111111111', 123n, 'polygon', [], [system], undefined, async () => new Map([[wpol, 0.05]]));
  expect(result.chain).toBe('Polygon');
  const pol = result.tokens.filter(t => t.symbol === 'POL' || t.address === 'native' || t.address === system);
  expect(pol).toHaveLength(1); expect(pol[0]).toMatchObject({ balance: 100, valueUsd: 5 });
  expect(result.tokens.find(t => t.address === wpol)).toMatchObject({ balance: 50, valueUsd: 2.5 });
  expect(result.pricedValueUsd).toBeCloseTo(7.5);
});
