import type { Asset, NetworkId, Position, Risk } from '../src/types.js';
import { alsoPegged, riskLevelBands, type RiskBands } from '../src/app-config.js';
import { normalizeMarketToken } from './market-tokens.js';
import { isFiatPeg, configuredTokenRegistry, evmChains, type RegistryToken, type TokenRegistry } from './token-registry.js';
/** Standard bands by default; pegged positions pass `riskLevelBands.pegged` (config/config.json `riskLevels`). */
export function riskLevel(debt: number, health: number | null, bands: RiskBands = riskLevelBands.standard): Risk {
  if (debt === 0) return 'no-debt';
  if (health === null || !Number.isFinite(health)) return 'unknown';
  if (health <= 1) return 'liquidatable';
  if (health < bands.highBelow) return 'high';
  if (health < bands.watchBelow) return 'watch';
  return 'lower';
}
const familyOf = (token: RegistryToken | undefined): string | null => {
  if (!token) return null;
  if (token.category === 'Stablecoin' || token.category === 'Savings stablecoin') {
    return token.peg ? (isFiatPeg(token.peg) ? token.peg : null) : 'USD';
  }
  if (token.peg === 'ETH' || token.peg === 'Savings ETH') return 'ETH';
  if (token.peg === 'BTC' || token.peg === 'Savings BTC') return 'BTC';
  return token.follows && alsoPegged.has(token.follows) ? token.follows : null;
};
/** Every contract of a registry, built once: it holds thousands, and a list of saved positions asks for hundreds of positions at a time. */
const contractIndexes = new WeakMap<TokenRegistry, Map<string, RegistryToken>>();
function contractIndex(registry: TokenRegistry): Map<string, RegistryToken> {
  let index = contractIndexes.get(registry);
  if (!index) {
    index = new Map();
    for (const token of Object.values(registry)) for (const [net, address] of Object.entries(token.addresses)) if (address) index.set(`${net}:${address.toLowerCase()}`, token);
    contractIndexes.set(registry, index);
  }
  return index;
}
const networkByChainId = new Map(Object.entries(evmChains).map(([network, chain]) => [chain.chainId, network] as const));
/**
 * A position is pegged when every supply asset (the pledged collateral when any is pledged) and every borrowed asset
 * belong to one peg family, by exact chain + contract in token-matches.json:
 * Stablecoin and Savings stablecoin use their configured currency, defaulting to USD; ETH = `_peg` ETH or Savings ETH; BTC = `_peg` BTC or Savings BTC;
 * BNB, HYPE and AVAX (`riskLevels.alsoPegged`) = `_follows` that coin.
 * A network's own coin (plain ETH in Fluid) counts as its wrapped form, as the lender does.
 * Pendle tokens inherit their registry underlying asset's class. Unconfigured or mixed assets are not pegged.
 */
function positionPegFamily(assets: Asset[], network: NetworkId, registry: TokenRegistry = configuredTokenRegistry): string | null {
  const index = contractIndex(registry);
  const familyOfAsset = (asset: Asset) => {
    const underlying = asset.pendleReference?.underlyingAsset, underlyingNetwork = underlying && networkByChainId.get(underlying.chainId);
    return familyOf(underlying ? (underlyingNetwork ? index.get(`${underlyingNetwork}:${underlying.address.toLowerCase()}`) : undefined) : index.get(`${network}:${normalizeMarketToken(asset.address, network)}`));
  };
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  const pledged = assets.some(a => a.collateral && positive(a.supplied));
  const supplies = assets.filter(a => positive(a.supplied) && (!pledged || a.collateral)), borrows = assets.filter(a => positive(a.borrowed));
  if (!supplies.length || !borrows.length) return null;
  const families = new Set([...supplies, ...borrows].map(familyOfAsset));
  return families.size === 1 ? [...families][0] : null;
}
export function isPeggedPosition(assets: Asset[], network: NetworkId, registry?: TokenRegistry): boolean {
  return positionPegFamily(assets, network, registry) !== null;
}
type Labelled = Pick<Position, 'healthFactor' | 'risk' | 'notes' | 'closableAnyTime'>;
/** The label from the tighter pegged bands, and why. */
export function withPeggedBands<T extends Labelled>(position: T, why: string): T {
  const { highBelow, watchBelow } = riskLevelBands.pegged;
  // A loan that its lender lets anybody close at any time stays liquidatable, whatever its bands say.
  return { ...position, risk: position.closableAnyTime ? position.risk : riskLevel(1, position.healthFactor, riskLevelBands.pegged), riskBands: 'pegged' as const,
    notes: [...position.notes, `${why}, so tighter risk levels apply: health factor 1 or below is liquidatable, below ${highBelow} high risk, below ${watchBelow} watch, otherwise lower risk.`] };
}
/** Re-band a health-factor position with the tighter pegged thresholds. Native-model positions without a health factor keep their label.
 * Loans within BNB, HYPE or AVAX only get their family here. Their bands wait for past prices (server/risk-outlook.ts). */
export function applyPeggedRisk<T extends Labelled & Pick<Position, 'assets' | 'debtLimit'>>(position: T, network: NetworkId, registry?: TokenRegistry): T {
  if (position.risk === 'no-debt' || position.risk === 'unknown' || position.healthFactor === null || !Number.isFinite(position.healthFactor) || position.debtLimit) return position;
  const pegFamily = positionPegFamily(position.assets, network, registry);
  if (!pegFamily) return position;
  return alsoPegged.has(pegFamily) ? { ...position, pegFamily } : withPeggedBands({ ...position, pegFamily }, 'Supplied and borrowed assets are pegged to each other');
}
/** One asset's price moves; every other price and balance is fixed.
 * Includes debt in that same asset, so correlated collateral/debt is not double counted.
 * Null means no positive downward price boundary, no debt, or unknown thresholds.
 */
export function liquidationPrices(assets: Asset[], debtUsd: number, weightedCollateralUsd: number): Asset[] {
  return assets.map(asset => {
    const threshold = asset.liquidationThreshold;
    if (!asset.collateral || threshold === null || asset.priceUsd === null || debtUsd <= 0) return { ...asset, liquidationPriceUsd: null };
    const exposure = asset.supplied * threshold - asset.borrowed;
    const boundary = exposure > 0 ? asset.priceUsd + (debtUsd - weightedCollateralUsd) / exposure : null;
    return { ...asset, liquidationPriceUsd: boundary !== null && boundary > 0 && Number.isFinite(boundary) ? boundary : null };
  });
}
