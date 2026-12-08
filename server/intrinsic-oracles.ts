import { isAddress, type Address } from 'viem';
import type { RateNetworkId } from '../src/types.js';
import { rateNetworkOrder } from '../src/networks.js';
export interface IntrinsicOracle {
  network: RateNetworkId; kind: 'chainlink' | 'erc4626' | 'avant-price-storage'; address: Address; token: Address;
  manager?: Address; maxAgeSeconds?: number; description?: string; decimals?: number; underlying?: Address; computed?: boolean;
  tokenGetter?: 'receiptToken' | 'token'; computedTimestamp?: 'block' | 'none'; history?: 'rounds'; label: string; note?: string; evidence?: string;
}
const address = (v: unknown): v is Address => typeof v === 'string' && isAddress(v, { strict: false }) && !/^0x(?:0{40}|e{40})$/i.test(v);
export function parseIntrinsicOracles(value: unknown, addresses: Record<string, string | undefined>, name: string): IntrinsicOracle[] {
  const fail = () => { throw new Error(`Invalid _intrinsicOracles for ${name}. Each source needs a supported network, oracle address, matching token contract, reader kind and label.`); };
  if (!Array.isArray(value) || value.length === 0 || value.length > 8) return fail();
  const seen = new Set<string>();
  return value.map(item => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return fail();
    const s = item as IntrinsicOracle;
    const keys = new Set(['manager', 'maxAgeSeconds', 'network', 'kind', 'address', 'token', 'description', 'decimals', 'underlying', 'computed', 'tokenGetter', 'computedTimestamp', 'history', 'label', 'note', 'evidence']);
    if (Object.keys(item).some(k => !keys.has(k)) || !rateNetworkOrder.includes(s.network) || !address(s.address) || !address(s.token) || addresses[s.network]?.toLowerCase() !== s.token.toLowerCase() || !['chainlink', 'erc4626', 'avant-price-storage'].includes(s.kind) || typeof s.label !== 'string' || !s.label.trim() || s.label.length > 300) return fail();
    if (s.decimals !== undefined && (!Number.isInteger(s.decimals) || s.decimals < 0 || s.decimals > 36)) return fail();
    if (s.description !== undefined && (typeof s.description !== 'string' || !s.description.trim() || s.description.length > 300)) return fail();
    if (s.history !== undefined && (s.history !== 'rounds' || s.kind !== 'chainlink' || s.computed || s.decimals === undefined || !s.description)) return fail();
    if (s.computed !== undefined && typeof s.computed !== 'boolean') return fail();
    if (s.tokenGetter !== undefined && !['receiptToken', 'token'].includes(s.tokenGetter)) return fail();
    if (s.computed && (s.kind !== 'chainlink' || !s.tokenGetter || !['receiptToken', 'token'].includes(s.tokenGetter) || !s.description || s.decimals === undefined)) return fail();
    if (s.computedTimestamp !== undefined && (!s.computed || !['block', 'none'].includes(s.computedTimestamp))) return fail();
    if (s.kind === 'avant-price-storage') {
      if (s.network !== 'avalanche' || !address(s.manager) || !address(s.underlying) || s.decimals !== 18 || !Number.isInteger(s.maxAgeSeconds) || s.maxAgeSeconds! < 86400 || s.maxAgeSeconds! > 10 * 86400 || s.computed || s.tokenGetter || s.computedTimestamp || s.history) return fail();
    } else if (s.manager !== undefined || s.maxAgeSeconds !== undefined) return fail();
    if (s.underlying !== undefined && !address(s.underlying)) return fail();
    if (s.kind === 'erc4626' && (s.address.toLowerCase() !== s.token.toLowerCase() || !s.underlying || s.computed || s.tokenGetter || s.computedTimestamp || s.history)) return fail();
    if ([s.note, s.evidence].some(v => v !== undefined && (typeof v !== 'string' || v.length > 4000))) return fail();
    const key = `${s.network}:${s.address.toLowerCase()}:${s.kind}`;
    if (seen.has(key)) return fail(); seen.add(key);
    return { ...s };
  });
}
