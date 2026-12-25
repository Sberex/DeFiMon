import { exchangeIds, exchangeNames, type ExchangeId, type ExchangeName } from './exchanges';
import type { ChainName, NetworkId } from './types';
export const networkOrder: NetworkId[] = ['ethereum', 'plasma', 'arbitrum', 'base', 'bsc', 'arc', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism'];
export const networkNames: Record<NetworkId, ChainName> = { ethereum: 'Ethereum', plasma: 'Plasma', arbitrum: 'Arbitrum', base: 'Base', bsc: 'Binance Smart Chain', arc: 'Arc', monad: 'Monad', avalanche: 'Avalanche', hyperevm: 'HyperEVM', robinhood: 'Robinhood Chain', polygon: 'Polygon', optimism: 'Optimism' };
/** Networks whose own coin is ETH. */
export const ethNetworks: ReadonlySet<ChainName> = new Set<ChainName>(['Ethereum', 'Arbitrum', 'Base', 'Robinhood Chain', 'Optimism']);
/** The address that lenders such as Fluid use for a network's own coin, in lower case. It has no contract, so it is not in config/token-matches.json. */
export const OWN_COIN = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
export const combinedNetworkName = 'Ethereum + Plasma + Arbitrum + Base + Binance Smart Chain + Arc + Monad + Avalanche + HyperEVM + Robinhood Chain + Polygon + Optimism' as const;
/** A place History keeps apart: a network, or an exchange with accounts of its own. */
export type HistoryPlace = NetworkId | 'hyperliquid' | ExchangeId;
export type PlaceName = ChainName | 'Hyperliquid' | ExchangeName;
export const historyPlaces: HistoryPlace[] = [...networkOrder, 'hyperliquid', ...exchangeIds];
export const placeNames: Record<HistoryPlace, PlaceName> = { ...networkNames, hyperliquid: 'Hyperliquid', ...exchangeNames };
export const isExchangeId = (value: unknown): value is ExchangeId => exchangeIds.includes(value as ExchangeId);
/** Pages for a place's transactions (`/tx/…`) and addresses (`/address/…`). */
export const placeExplorer = (place: HistoryPlace) => place === 'hyperliquid' ? 'https://app.hyperliquid.xyz/explorer' : isNetworkId(place) ? networkExplorers[networkNames[place]] ?? null : null;
export const isNetworkId = (value: unknown): value is NetworkId => networkOrder.includes(value as NetworkId);

export const portfolioNetwork = (chain: string) => networkOrder.find(network => networkNames[network] === chain) ?? 'ethereum';

export const networkExplorers: Record<ChainName, string> = { Ethereum: 'https://etherscan.io', Plasma: 'https://plasmascan.to', Arbitrum: 'https://arbiscan.io', Base: 'https://basescan.org', 'Binance Smart Chain': 'https://bscscan.com', Arc: 'https://explorer.arc.io', Monad: 'https://monadscan.com', Avalanche: 'https://snowtrace.io', HyperEVM: 'https://hyperevmscan.io', 'Robinhood Chain': 'https://robinhoodchain.blockscout.com', Polygon: 'https://polygonscan.com', Optimism: 'https://optimistic.etherscan.io' };

// Portfolio and intrinsic-rate discovery currently use the same chain roster.
export const rateNetworkNames = networkNames;
export const rateNetworkExplorers = networkExplorers;
export const rateNetworkOrder = networkOrder;

// Avalanche has bridged Pendle claims, but no verified native V2 market/PY factories. Pendle has no Polygon deployment
// (api-v2.pendle.finance/core/v1/chains, checked 2026-12-23).
export const hasNativePendle = (network: NetworkId) => network !== 'arc' && network !== 'avalanche' && network !== 'polygon' && network !== 'optimism';
