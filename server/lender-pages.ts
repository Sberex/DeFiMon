import type { NetworkId } from '../src/types.js';
import { networks } from './networks.js';
/** Aave's own name of its main market on each network. */
const aaveMarket: Partial<Record<NetworkId, string>> = { ethereum: 'proto_mainnet_v3', plasma: 'proto_plasma_v3', arbitrum: 'proto_arbitrum_v3', base: 'proto_base_v3', bsc: 'proto_bnb_v3', monad: 'proto_monad_v3', avalanche: 'proto_avalanche_v3', polygon: 'proto_polygon_v3', optimism: 'proto_optimism_v3' };
export const aavePage = (network: NetworkId) => `https://app.aave.com/?marketName=${aaveMarket[network] ?? ''}`;
/** What Compound's website calls the networks, read from its code on 1 January 2027. */
const compoundNetwork: Partial<Record<NetworkId, string>> = { ethereum: 'mainnet', base: 'basemainnet', arbitrum: 'arb', optimism: 'op', polygon: 'polygon' };
/** The page of one Compound market, such as https://app.compound.xyz/markets/usdc-mainnet. */
export function compoundPage(network: NetworkId, market: string): string {
  const label = networks[network].compoundMarkets.find(m => m.address.toLowerCase() === market.toLowerCase())?.label, name = compoundNetwork[network];
  return label && name ? `https://app.compound.xyz/markets/${label.replace(/ market$/, '').toLowerCase()}-${name}` : 'https://app.compound.xyz/markets';
}
