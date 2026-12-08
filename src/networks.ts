import type { ChainName, NetworkId } from './types';
export const networkOrder: NetworkId[] = ['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad'];
export const networkNames: Record<NetworkId, ChainName> = { ethereum: 'Ethereum', plasma: 'Plasma', arbitrum: 'Arbitrum', base: 'Base', bsc: 'Binance Smart Chain', arc: 'Arc', monad: 'Monad' };
export const combinedNetworkName = 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad' as const;
export const isNetworkId = (value: unknown): value is NetworkId => networkOrder.includes(value as NetworkId);

export const portfolioNetwork = (chain: string) => networkOrder.find(network => networkNames[network] === chain) ?? 'ethereum';

export const networkExplorers: Record<ChainName, string> = { Ethereum: 'https://etherscan.io', Plasma: 'https://plasmascan.to', Arbitrum: 'https://arbiscan.io', Base: 'https://basescan.org', 'Binance Smart Chain': 'https://bscscan.com', Arc: 'https://explorer.arc.io', Monad: 'https://monadscan.com' };

// Rate-source chains need not be enabled for portfolio discovery.
export const rateNetworkNames = { ...networkNames, avalanche: 'Avalanche' } as const;
export const rateNetworkExplorers = { ...networkExplorers, Avalanche: 'https://snowtrace.io' };
export const rateNetworkOrder = [...networkOrder, 'avalanche'] as const;
