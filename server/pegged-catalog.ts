import { configuredTokenRegistry, type TokenRegistry } from './token-registry.js';
import { savingsRateService } from './savings-rates.js';
import { LIDO_WSTETH, lidoStakingApr } from './lido-rates.js';
import type { IntrinsicRate, RateNetworkId } from '../src/types.js';
import type { SavingsCatalogRate } from '../src/savings-catalog.js';
export const isPeggedSavingsAsset = (group: string, registry: TokenRegistry = configuredTokenRegistry) => Object.hasOwn(registry, group) && (registry[group].peg === 'Savings ETH' || registry[group].peg === 'Savings BTC');
/** Pegged assets reuse the wallet/lending intrinsic-rate services: configured 30-day sources, and Lido's published APR for wstETH (matched by its Ethereum contract). */
export function createPeggedCatalogReader(load: (group: string, context: { network: RateNetworkId }) => Promise<IntrinsicRate> = savingsRateService.quote, lido: () => Promise<IntrinsicRate> = lidoStakingApr, registry: TokenRegistry = configuredTokenRegistry, now = Date.now) {
  return async (group: string): Promise<SavingsCatalogRate> => {
    if (!isPeggedSavingsAsset(group, registry)) throw Error('Not a configured Savings ETH or Savings BTC asset');
    const token = registry[group], checkedAt = () => new Date(now()).toISOString();
    if (token.addresses.ethereum?.toLowerCase() === LIDO_WSTETH.ethereum) return { group, checkedAt: checkedAt(), quote: await lido() };
    const source = token.intrinsicOracles?.[0];
    if (!source) return { group, checkedAt: checkedAt(), quote: null, reason: 'No verified intrinsic-rate source is configured for this asset.' };
    const quote = await load(group, { network: source.network });
    return { group, checkedAt: checkedAt(), quote };
  };
}
export const readPeggedCatalogRate = createPeggedCatalogReader();
