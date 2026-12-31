import type { Asset, NetworkId, Position, Risk } from '../src/types.js';
import { alsoPegged, coinGroups, riskLevelBands, type RiskBands } from '../src/app-config.js';
import { usualBands, type LoanGroup } from '../src/risk-outlook.js';
import { normalizeMarketToken } from './market-tokens.js';
import { isFiatPeg, configuredTokenRegistry, evmChains, type RegistryToken, type TokenPeg, type TokenRegistry } from './token-registry.js';
/** Standard bands by default; other kinds of loans pass their own (config/config.json `riskLevels`). */
export function riskLevel(debt: number, health: number | null, bands: RiskBands = riskLevelBands.standard): Risk {
  if (debt === 0) return 'no-debt';
  if (health === null || !Number.isFinite(health)) return 'unknown';
  if (health <= 1) return 'liquidatable';
  if (health < bands.highBelow) return 'high';
  if (health < bands.watchBelow) return 'watch';
  return 'lower';
}
/** The price a coin follows: a currency, or a coin such as BTC. `other` for a known coin with a price of its own, null for a coin that is not in the list. */
const coinOf = (token: RegistryToken | undefined): string | null => {
  if (!token) return null;
  if (token.category === 'Stablecoin' || token.category === 'Savings stablecoin') {
    return token.peg ? (isFiatPeg(token.peg) ? token.peg : null) : 'USD';
  }
  return token.peg?.replace(/^Savings /, '') ?? token.follows ?? 'other';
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
 * What the coins of a loan follow: every supply asset (the pledged collateral when any is pledged) and every borrowed asset,
 * by exact chain + contract in token-matches.json. Stablecoin and Savings stablecoin use their configured currency, defaulting to USD;
 * other coins their `_peg` (Savings BTC = BTC) or `_follows`. A network's own coin (plain ETH in Fluid) counts as its wrapped form, as the lender does.
 * Pendle tokens inherit their registry underlying asset's class. Null without both sides, or with a coin that is not in the list.
 */
function followed(assets: Asset[], network: NetworkId, registry: TokenRegistry = configuredTokenRegistry): { supplied: string[]; borrowed: string[] } | null {
  const index = contractIndex(registry);
  const coinOfAsset = (asset: Asset) => {
    const underlying = asset.pendleReference?.underlyingAsset, underlyingNetwork = underlying && networkByChainId.get(underlying.chainId);
    return coinOf(underlying ? (underlyingNetwork ? index.get(`${underlyingNetwork}:${underlying.address.toLowerCase()}`) : undefined) : index.get(`${network}:${normalizeMarketToken(asset.address, network)}`));
  };
  const positive = (n: number) => Number.isFinite(n) && n > 0;
  const pledged = assets.some(a => a.collateral && positive(a.supplied));
  const supplies = assets.filter(a => positive(a.supplied) && (!pledged || a.collateral)), borrows = assets.filter(a => positive(a.borrowed));
  if (!supplies.length || !borrows.length) return null;
  const [supplied, borrowed] = [supplies, borrows].map(side => side.map(coinOfAsset)) as [(string | null)[], (string | null)[]];
  return [...supplied, ...borrowed].includes(null) ? null : { supplied: supplied as string[], borrowed: borrowed as string[] };
}
/** Always pegged; the coins of `riskLevels.alsoPegged` too, once their past prices are known. */
const PEGGED = new Set(['USD', 'ETH', 'BTC']), isCurrency = (coin: string) => coin === 'USD' || isFiatPeg(coin as TokenPeg);
function positionPegFamily(assets: Asset[], network: NetworkId, registry?: TokenRegistry): string | null {
  const coins = followed(assets, network, registry), [family, ...others] = new Set(coins ? [...coins.supplied, ...coins.borrowed] : []);
  return family && !others.length && (PEGGED.has(family) || isCurrency(family) || alsoPegged.has(family)) ? family : null;
}
const inGroup = (...groups: (keyof typeof coinGroups)[]) => (coin: string) => groups.some(group => coinGroups[group].includes(coin));
/** The kind of a loan whose coins do not all follow the same price. The coin that moves most decides. Null: the standard limits. */
export function loanGroup(assets: Asset[], network: NetworkId, registry?: TokenRegistry): LoanGroup | null {
  const sides = followed(assets, network, registry); if (!sides) return null;
  const coins = [...new Set([...sides.supplied, ...sides.borrowed])], gold = inGroup('gold'), large = inGroup('bitcoin', 'ether');
  const moving = coins.filter(coin => !isCurrency(coin) && !gold(coin)), steady = moving.length < coins.length;
  if (!moving.length) return coins.some(gold) ? coins.some(isCurrency) ? 'gold' : null : 'currencies';
  if (moving.every(large)) return steady || moving.length === 1 ? moving.some(inGroup('ether')) ? 'ether' : 'bitcoin' : 'bitcoinEther';
  return !steady && (sides.supplied.every(large) || sides.borrowed.every(large)) ? 'coinPairs' : null;
}
export function isPeggedPosition(assets: Asset[], network: NetworkId, registry?: TokenRegistry): boolean {
  return positionPegFamily(assets, network, registry) !== null;
}
type Labelled = Pick<Position, 'healthFactor' | 'risk' | 'notes' | 'closableAnyTime' | 'pegFamily'>;
const reasons: Record<Exclude<LoanGroup, 'pegged'>, string> = { currencies: 'Supplied and borrowed assets follow different currencies', gold: 'This loan is between gold and a currency', bitcoin: 'This loan depends on the price of Bitcoin', ether: 'This loan depends on the price of ETH or BNB',
  bitcoinEther: 'This loan is between BTC, ETH or BNB, which often move together', coinPairs: 'This loan is between two coins that often move together' };
/** The label from the limits of this kind of loan, and why. */
function withBands<T extends Labelled>(position: T, riskBands: LoanGroup, why: string): T {
  const bands = usualBands({ riskBands, pegFamily: position.pegFamily }), { highBelow, watchBelow } = bands;
  // A loan that its lender lets anybody close at any time stays liquidatable, whatever its bands say.
  return { ...position, risk: position.closableAnyTime ? position.risk : riskLevel(1, position.healthFactor, bands), riskBands,
    notes: [...position.notes, `${why}, so ${riskBands === 'pegged' ? 'tighter' : 'its own'} risk levels apply: health factor 1 or below is liquidatable, below ${highBelow} high risk, below ${watchBelow} watch, otherwise lower risk.`] };
}
export const withPeggedBands = <T extends Labelled>(position: T, why: string): T => withBands(position, 'pegged', why);
/** Re-band a health-factor position with the limits of its kind of loan. Native-model positions without a health factor keep their label.
 * Loans within a coin of `riskLevels.alsoPegged` only get their family here. Their bands wait for past prices (server/risk-outlook.ts). */
export function applyPeggedRisk<T extends Labelled & Pick<Position, 'assets' | 'debtLimit' | 'riskBands' | 'riskOutlook'>>(position: T, network: NetworkId, registry?: TokenRegistry): T {
  // Done before. A second time would drop what past prices said about the label.
  if (position.riskBands || position.riskOutlook) return position;
  if (position.risk === 'no-debt' || position.risk === 'unknown' || position.healthFactor === null || !Number.isFinite(position.healthFactor) || position.debtLimit) return position;
  const pegFamily = positionPegFamily(position.assets, network, registry);
  if (!pegFamily) { const group = loanGroup(position.assets, network, registry); return group ? withBands(position, group, reasons[group as Exclude<LoanGroup, 'pegged'>]) : position; }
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
