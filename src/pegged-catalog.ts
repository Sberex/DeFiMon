import config from '../config/token-matches.json' with { type: 'json' };
import type { RateNetworkId } from './types';
export type PeggedKind = 'Savings ETH' | 'Savings BTC';
export const peggedKinds: readonly PeggedKind[] = ['Savings ETH', 'Savings BTC'];
export interface PeggedCatalogAsset { id: string; name: string; peg: PeggedKind; networks: string[]; lido: boolean; sources: { network: RateNetworkId; address: string; label: string }[] }
// Ethereum wstETH (lidofinance/docs deployed contracts): its rate comes from Lido's published staking APR.
const WSTETH = '0x7f39c581f595b53c5cb19bd0b3f8da6c935e2ca0';
const labels: Record<string, string> = { bsc: 'Binance Smart Chain', zksync: 'zkSync Era', 'x-layer': 'X Layer', 'manta-pacific': 'Manta Pacific', 'morph-l2': 'Morph L2', tac: 'TAC', hyperevm: 'HyperEVM', robinhood: 'Robinhood Chain' };
export const networkLabel = (key: string) => labels[key] ?? key.split('-').map(part => part[0].toUpperCase() + part.slice(1)).join(' ');
const order = ['ethereum', 'arbitrum', 'base', 'bsc', 'plasma', 'monad', 'avalanche', 'hyperevm', 'robinhood', 'polygon', 'optimism'];
const rank = (key: string) => { const i = order.indexOf(key); return i < 0 ? order.length : i; };
export const peggedCatalogAssets: PeggedCatalogAsset[] = Object.entries(config).flatMap(([id, value]) => {
  const entry = value as Record<string, unknown>, peg = entry._peg as PeggedKind | undefined;
  if (peg !== 'Savings ETH' && peg !== 'Savings BTC') return [];
  const networks = Object.keys(entry).filter(key => !key.startsWith('_') && key !== 'Safety Score').sort((a, b) => rank(a) - rank(b) || networkLabel(a).localeCompare(networkLabel(b)));
  const sources = Array.isArray(entry._intrinsicOracles) ? entry._intrinsicOracles.map((s: { network: RateNetworkId; address: string; label: string }) => ({ network: s.network, address: s.address, label: s.label })) : [];
  return [{ id, name: id.split('#')[0], peg, networks, lido: String(entry.ethereum ?? '').toLowerCase() === WSTETH, sources }];
}).sort((a, b) => peggedKinds.indexOf(a.peg) - peggedKinds.indexOf(b.peg) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
export const LIDO_SOURCE_LINK = { url: 'https://lido.fi/', label: 'Lido stETH/wstETH staking APR' };
