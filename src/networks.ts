import type { ChainName, NetworkId } from './types';
export const networkOrder: NetworkId[] = ['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood'];
export const networkNames: Record<NetworkId, ChainName> = { ethereum: 'Ethereum', plasma: 'Plasma', arbitrum: 'Arbitrum', base: 'Base', bsc: 'Binance Smart Chain', arc: 'Arc', monad: 'Monad', avalanche: 'Avalanche', hyperevm: 'HyperEVM', robinhood: 'Robinhood Chain' };
export const combinedNetworkName = 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain' as const;
/** A place History keeps apart: a network, or Hyperliquid's own exchange, which is not one. */
export type HistoryPlace = NetworkId | 'hyperliquid';
export const historyPlaces: HistoryPlace[] = [...networkOrder, 'hyperliquid'];
export const placeNames: Record<HistoryPlace, ChainName | 'Hyperliquid'> = { ...networkNames, hyperliquid: 'Hyperliquid' };
/** Pages for a place's transactions (`/tx/…`) and addresses (`/address/…`). */
export const placeExplorer = (place: HistoryPlace) => place === 'hyperliquid' ? 'https://app.hyperliquid.xyz/explorer' : networkExplorers[networkNames[place]] ?? null;
export const isNetworkId = (value: unknown): value is NetworkId => networkOrder.includes(value as NetworkId);

export const portfolioNetwork = (chain: string) => networkOrder.find(network => networkNames[network] === chain) ?? 'ethereum';

export const networkExplorers: Record<ChainName, string> = { Ethereum: 'https://etherscan.io', Plasma: 'https://plasmascan.to', Arbitrum: 'https://arbiscan.io', Base: 'https://basescan.org', 'Binance Smart Chain': 'https://bscscan.com', Arc: 'https://explorer.arc.io', Monad: 'https://monadscan.com', Avalanche: 'https://snowtrace.io', HyperEVM: 'https://hyperevmscan.io', 'Robinhood Chain': 'https://robinhoodchain.blockscout.com' };

// Portfolio and intrinsic-rate discovery currently use the same chain roster.
export const rateNetworkNames = networkNames;
export const rateNetworkExplorers = networkExplorers;
export const rateNetworkOrder = networkOrder;

// Avalanche has bridged Pendle claims, but no verified native V2 market/PY factories.
export const hasNativePendle = (network: NetworkId) => network !== 'arc' && network !== 'avalanche';
