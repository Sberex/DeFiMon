import { parsePriceOracles, type PriceOracle } from './price-oracle-config.js';
import { readFileSync } from 'node:fs';
import { isAddress } from 'viem';
import { parseIntrinsicOracles, type IntrinsicOracle } from './intrinsic-oracles.js';
import type { HistoryPlace } from '../src/networks.js';
import type { NetworkId, TokenCategory } from '../src/types.js';
export type TokenAddresses = Partial<Record<NetworkId, string>> & Record<string, string | undefined>;
const fiatPegs = [
  'ARS', 'AUD', 'BRL', 'CAD', 'CHF', 'CLP', 'CNH', 'COP', 'EUR', 'GBP', 'GHS', 'IDR', 'JPY', 'KES', 'KGS', 'KRW', 'MXN', 'MYR', 'NGN', 'PEN', 'RUB', 'SGD', 'TRY', 'XOF', 'ZAR'
] as const;
const pegLabels = [
  'BTC', 'Savings BTC', 'ETH', 'Savings ETH', 'GOLD', ...fiatPegs,
  'ADA', 'ALEO', 'ASTR', 'AVAX', 'BCH', 'BNB', 'DAG', 'DOGE', 'DOT', 'ETC', 'FIL', 'FIRO', 'FLOW', 'FTM', 'HYPE', 'LTC', 'LUNC', 'MON', 'NEAR', 'ONT', 'POL', 'SILVER', 'SOL', 'SOMI', 'TAO', 'TRX', 'XPL', 'XRP', 'ZEC',
  'Savings AVAX', 'Savings BNB', 'Savings HYPE', 'Savings LINK', 'Savings MON', 'Savings POL', 'Savings SOL'
] as const;
export type TokenPeg = typeof pegLabels[number];
export const isFiatPeg = (peg: TokenPeg) => (fiatPegs as readonly string[]).includes(peg);
export interface RegistryToken { category: TokenCategory; addresses: TokenAddresses; intrinsicOracles?: IntrinsicOracle[]; priceOracles?: PriceOracle[]; safetyScore?: string; peg?: TokenPeg; follows?: string }
export type TokenRegistry = Record<string, RegistryToken>;
const categories = new Set<TokenCategory>(['Other', 'Stablecoin', 'Savings stablecoin']);
/** A reference asset does not set a price or guarantee redemption. Savings shares can grow against the reference. */
const pegs = new Set<TokenPeg>(pegLabels);
/** `_follows`: the coin whose price a wrapped or staked form follows, where `_peg` does not say it (WHYPE and kHYPE follow HYPE). Used for "What your wallet really bets on" (src/bets.ts) and, for the coins of `riskLevels.alsoPegged` in config/config.json, for the risk bands of a loan (server/risk.ts). `_issuer`: who stands behind the coin. `_backing`: what stands behind it. `_crashFallPercent`: how far a stable coin fell in crypto's worst month (Nov-Dec 2026). Used only for "What could you lose?" (src/losses.ts). */
const backings = new Set(['cash', 'treasuries', 'fund', 'credit', 'crypto-loans', 'hedged-trades', 'defi', 'reserve', 'commodity', 'algorithmic']);
export const evmChains: Record<string, { chainId: number; name: string }> = JSON.parse(readFileSync(new URL('../config/evm-chains.json', import.meta.url), 'utf8'));
/** Network names must be explicit EVM registry keys. Categories never act as contract matches. */
export function parseTokenRegistry(value: unknown): TokenRegistry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('token-matches.json must contain an object of token groups.');
  const result: TokenRegistry = Object.create(null), seen = new Set<string>();
  for (const [name, group] of Object.entries(value)) {
    if (!name.trim() || name.length > 160 || !group || typeof group !== 'object' || Array.isArray(group)) throw new Error('Each token match needs a name and network addresses.');
    const category = '_category' in group ? group._category : 'Other';
    if (typeof category !== 'string' || !categories.has(category as TokenCategory)) throw new Error(`Invalid _category for ${name}. Use Stablecoin, Savings stablecoin or Other.`);
    const safetyScore = 'Safety Score' in group ? group['Safety Score'] : undefined;
    if (safetyScore !== undefined && (typeof safetyScore !== 'string' || !/^https:\/\/pharos\.watch\/stablecoin\/[a-z0-9]+(?:-[a-z0-9]+)*\/$/.test(safetyScore))) throw new Error(`Invalid Safety Score for ${name}. Use a canonical Pharos stablecoin page URL.`);
    const peg = '_peg' in group ? group._peg : undefined;
    if (peg !== undefined && (typeof peg !== 'string' || !pegs.has(peg as TokenPeg))) throw new Error(`Invalid _peg for ${name}. Expected one of ${pegLabels.join(', ')}.`);
    const issuer = '_issuer' in group ? group._issuer : undefined, backing = '_backing' in group ? group._backing : undefined;
    if (issuer !== undefined && (typeof issuer !== 'string' || !issuer.trim() || issuer.length > 60)) throw new Error(`Invalid _issuer for ${name}. Use the name of the company or protocol behind the coin.`);
    if (backing !== undefined && (typeof backing !== 'string' || !backings.has(backing))) throw new Error(`Invalid _backing for ${name}. Use ${[...backings].join(', ')}.`);
    if ('_crashFallPercent' in group && !(typeof group._crashFallPercent === 'number' && group._crashFallPercent > 0 && group._crashFallPercent <= 100)) throw new Error(`Invalid _crashFallPercent for ${name}. Use a percentage above 0.`);
    if ('_follows' in group && !(typeof group._follows === 'string' && /^[A-Z][A-Z0-9]{0,11}$/.test(group._follows))) throw new Error(`Invalid _follows for ${name}. Use the name of the coin whose price it follows, such as HYPE.`);
    const addresses: TokenAddresses = Object.create(null);
    for (const [network, address] of Object.entries(group)) {
      if (network === '_category' || network === '_peg' || network === '_issuer' || network === '_backing' || network === '_follows' || network === '_crashFallPercent' || network === '_intrinsicOracles' || network === '_priceOracles' || network === 'Safety Score') continue;
      if (!Object.hasOwn(evmChains, network) || typeof address !== 'string' || !isAddress(address, { strict: false }) || /^0x0{40}$/i.test(address) || /^0x[eE]{40}$/.test(address)) throw new Error(`Invalid EVM network or contract address in token-matches.json for ${name}.`);
      const key = `${network}:${address.toLowerCase()}`;
      if (seen.has(key)) throw new Error(`Duplicate network/address in token-matches.json for ${name}. Each contract must belong to only one token group.`);
      seen.add(key); addresses[network] = address.toLowerCase();
    }
    if (!Object.keys(addresses).length) throw new Error(`Token ${name} needs at least one EVM contract address.`);
    const intrinsicOracles = '_intrinsicOracles' in group ? parseIntrinsicOracles(group._intrinsicOracles, addresses, name) : undefined;
    const priceOracles = '_priceOracles' in group ? parsePriceOracles(group._priceOracles, name) : undefined;
    result[name] = { category: category as TokenCategory, addresses, ...(intrinsicOracles ? { intrinsicOracles } : {}), ...(priceOracles ? { priceOracles } : {}), ...(safetyScore ? { safetyScore } : {}), ...(peg ? { peg: peg as TokenPeg } : {}), ...('_follows' in group ? { follows: group._follows as string } : {}) };
  }
  return result;
}
/** Coins that grow against the coin behind them: savings stablecoins, and any other coin with a source for its growth, such as staked ETH, HYPE and AVAX. */
export const isSavingsAsset = (token?: RegistryToken) =>
  token?.category === 'Savings stablecoin' || token?.category === 'Other' && !!token.intrinsicOracles?.length;
export const configuredTokenRegistry = parseTokenRegistry(JSON.parse(readFileSync(new URL('../config/token-matches.json', import.meta.url), 'utf8')));
const savingsByContract = new Map<string, string>();
export const configuredSavingsGroup = (network: NetworkId, address: string) =>
  savingsByContract.get(`${network}:${address.toLowerCase()}`);
const byNetwork = new Map<string, { address: `0x${string}`; symbol: string; category: TokenCategory }[]>();
for (const [group, token] of Object.entries(configuredTokenRegistry)) {
  for (const [network, address] of Object.entries(token.addresses)) {
    if (!address) continue;
    if (isSavingsAsset(token)) savingsByContract.set(`${network}:${address.toLowerCase()}`, group);
    const rows = byNetwork.get(network) ?? [];
    rows.push({ address: address as `0x${string}`, symbol: group.split('#')[0], category: token.category });
    byNetwork.set(network, rows);
  }
}
export const configuredWalletTokens = (network: NetworkId) => byNetwork.get(network) ?? [];
const categoryByContract = new Map(Object.values(configuredTokenRegistry).flatMap(token => Object.entries(token.addresses).map(([network, address]) => [`${network}:${address}`, token.category] as const)));
export const configuredTokenCategory = (network: HistoryPlace, address: string) => categoryByContract.get(`${network}:${address.toLowerCase()}`);
