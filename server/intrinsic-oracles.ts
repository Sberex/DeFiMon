import { isAddress, type Address } from 'viem';
import type { RateNetworkId } from '../src/types.js';
import { rateNetworkOrder } from '../src/networks.js';
/**
 * What a coin's contract calls the question "how much is one share worth?", with 18 digits in the answer. `shares`: it takes 10^18
 * shares and answers in the coin that was staked. `token`: it takes the coin's address and answers in dollars, as the issuer's own price book does.
 */
export const stakedShareReads = { getPooledAvaxByShares: 'shares', convertToTokens: 'shares', getAssetPrice: 'token',
  getUnderlyingByWrapped: 'shares', convertSPOLtoPOL: 'shares', convertStMaticToMatic: 'shares', getRate: 'rate', exLstToTokenOut: 'router' } as const;
export type StakedShareRead = keyof typeof stakedShareReads;
export interface IntrinsicOracle {
  network: RateNetworkId; kind: 'chainlink' | 'erc4626' | 'boring-accountant' | 'avant-price-storage' | 'staked-share'; address: Address; token: Address;
  accountantLayout?: 'compact'; underlyingOracle?: { address: Address; decimals: number; description: string }; vaultPath?: Address[]; manager?: Address; maxAgeSeconds?: number; description?: string; decimals?: number; underlying?: Address; computed?: boolean;
  tokenGetter?: 'receiptToken' | 'token' | 'ROYCO_TRANCHE'; computedTimestamp?: 'block' | 'none'; history?: 'rounds'; read?: StakedShareRead; label: string; note?: string; evidence?: string;
}
const address = (v: unknown): v is Address => typeof v === 'string' && isAddress(v, { strict: false }) && !/^0x(?:0{40}|e{40})$/i.test(v);
export function parseIntrinsicOracles(value: unknown, addresses: Record<string, string | undefined>, name: string): IntrinsicOracle[] {
  const fail = () => { throw new Error(`Invalid _intrinsicOracles for ${name}. Each source needs a supported network, oracle address, matching token contract, reader kind and label.`); };
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) return fail();
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail();
    const s = item as IntrinsicOracle;
    const keys = new Set(['accountantLayout', 'underlyingOracle', 'vaultPath', 'manager', 'maxAgeSeconds', 'network', 'kind', 'address', 'token', 'description', 'decimals', 'underlying', 'computed', 'tokenGetter', 'computedTimestamp', 'history', 'read', 'label', 'note', 'evidence']);
    if (Object.keys(item).some(k => !keys.has(k)) || !rateNetworkOrder.includes(s.network) || !address(s.address) || !address(s.token) || addresses[s.network]?.toLowerCase() !== s.token.toLowerCase() || !['chainlink', 'erc4626', 'boring-accountant', 'avant-price-storage', 'staked-share'].includes(s.kind) || typeof s.label !== 'string' || !s.label.trim() || s.label.length > 300) return fail();
    if (s.accountantLayout !== undefined && (s.kind !== 'boring-accountant' || s.accountantLayout !== 'compact')) return fail();
    if (s.kind === 'staked-share') {
      if (!s.read || !Object.hasOwn(stakedShareReads, s.read) || s.computed || s.tokenGetter || s.history || s.maxAgeSeconds !== undefined) return fail();
      if (s.decimals !== (s.read === 'getRate' ? 8 : 18)) return fail();
      if (s.read === 'getRate' && s.underlyingOracle) return fail();
      if (['getPooledAvaxByShares', 'getUnderlyingByWrapped', 'convertStMaticToMatic'].includes(s.read) && s.address.toLowerCase() !== s.token.toLowerCase()) return fail();
    } else if (s.read !== undefined) return fail();
    if (s.decimals !== undefined && (!Number.isInteger(s.decimals) || s.decimals < 0 || s.decimals > 36)) return fail();
    if (s.description !== undefined && (typeof s.description !== 'string' || !s.description.trim() || s.description.length > 300)) return fail();
    if (s.history !== undefined && (s.history !== 'rounds' || s.kind !== 'chainlink' || s.computed || s.decimals === undefined || !s.description)) return fail();
    if (s.computed !== undefined && typeof s.computed !== 'boolean') return fail();
    if (s.tokenGetter !== undefined && !['receiptToken', 'token', 'ROYCO_TRANCHE'].includes(s.tokenGetter)) return fail();
    if (s.computed && (s.kind !== 'chainlink' || !s.tokenGetter || !['receiptToken', 'token', 'ROYCO_TRANCHE'].includes(s.tokenGetter) || !s.description || s.decimals === undefined)) return fail();
    if (s.computedTimestamp !== undefined && (!s.computed || !['block', 'none'].includes(s.computedTimestamp))) return fail();
    if (s.kind === 'avant-price-storage') {
      if ((s.network !== 'avalanche' && s.network !== 'ethereum') || !address(s.manager) || !address(s.underlying) || s.decimals !== 18 || !Number.isInteger(s.maxAgeSeconds) || s.maxAgeSeconds! < 86400 || s.maxAgeSeconds! > 10 * 86400 || s.computed || s.tokenGetter || s.computedTimestamp || s.history) return fail();
    } else if (s.kind === 'staked-share' && s.read === 'exLstToTokenOut') {
      if (s.network !== 'hyperevm' || !address(s.manager) || s.underlyingOracle) return fail();
    } else {
      if (s.manager !== undefined) return fail();
      if (s.maxAgeSeconds !== undefined && (s.kind !== 'chainlink' || s.computed || s.history || !s.description || s.decimals === undefined || !Number.isInteger(s.maxAgeSeconds) || s.maxAgeSeconds < 1 || s.maxAgeSeconds > 8 * 86400)) return fail();
    }
    if (s.kind === 'boring-accountant' && (!address(s.underlying) || s.decimals === undefined || s.computed || s.tokenGetter || s.computedTimestamp || s.history)) return fail();
    if (s.underlying !== undefined && !address(s.underlying)) return fail();
    if (s.underlyingOracle !== undefined) {
      const feed = s.underlyingOracle;
      if (s.kind !== 'erc4626' && s.kind !== 'staked-share' || !feed || typeof feed !== 'object' || Object.keys(feed).some(k => !['address', 'decimals', 'description'].includes(k)) || !address(feed.address) || !Number.isInteger(feed.decimals) || feed.decimals < 0 || feed.decimals > 36 || typeof feed.description !== 'string' || !feed.description.trim() || feed.description.length > 300) return fail();
    }
    if (s.vaultPath !== undefined && (s.kind !== 'erc4626' || !Array.isArray(s.vaultPath) || s.vaultPath.length < 1 || s.vaultPath.length > 3 || s.vaultPath.some(v => !address(v)) || new Set([s.address, ...s.vaultPath].map(a => a.toLowerCase())).size !== s.vaultPath.length + 1)) return fail();
    if (s.kind === 'erc4626' && (s.address.toLowerCase() !== s.token.toLowerCase() || !s.underlying || s.computed || s.tokenGetter || s.computedTimestamp || s.history)) return fail();
    if ([s.note, s.evidence].some(v => v !== undefined && (typeof v !== 'string' || v.length > 4000))) return fail();
    const key = `${s.network}:${s.address.toLowerCase()}:${s.kind}`;
    if (seen.has(key)) return fail(); seen.add(key);
    return { ...s };
  });
}
