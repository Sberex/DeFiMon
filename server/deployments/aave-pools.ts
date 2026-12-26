import { getAddress, type Address } from 'viem';
import type { NetworkId } from '../../src/types.js';
import { networks } from '../networks.js';
import { AAVE_HORIZON } from './aave-horizon.js';
import { HYPERLEND } from './hyperlend.js';
import { SPARK_LEND } from './spark.js';

/** `protocol`: the reader that holds the position. `market`: the lender's name in a market search. */
export interface AavePool {
  provider: Address; pool: Address; network: NetworkId; id: string; name: string; label?: string; protocol: string; market: string;
  /** Spark runs an older version of the code: other efficiency modes, no own count of the free coins and of losses. */
  legacyEMode?: boolean;
}
/** Every pool that runs Aave v3's code, beside Aave's main market of each network (`aaveProvider` in networks.ts). One more copy is one more line here. */
export const aavePools: readonly AavePool[] = [
  { ...AAVE_HORIZON, network: 'ethereum', protocol: 'aave-v3', market: 'Aave Horizon' },
  { ...SPARK_LEND, network: 'ethereum', id: 'spark', name: 'SparkLend', protocol: 'spark', market: 'Spark', legacyEMode: true },
  { ...HYPERLEND, network: 'hyperevm', protocol: 'hyperlend', market: 'HyperLend' },
];
const low = (a: string) => a.toLowerCase();
const find = (network: NetworkId, match: (p: AavePool) => boolean) => aavePools.find(p => p.network === network && match(p));
/** By the lender's name in a market search. Without one it is Aave's own main market. */
export const aavePoolNamed = (network: NetworkId, market: string) => find(network, p => p.market === market);
export const aavePoolAt = (network: NetworkId, pool: string) => find(network, p => low(p.pool) === low(pool));
export interface AavePlace { protocol: string; provider: Address; copy?: AavePool; account?: Address }
/**
 * Where a position with Aave v3's code is held. `copy` stays empty for Aave's own main market. `account` owes the loan when that
 * is not the wallet itself (HyperLoop). Null when the position is not in such a pool.
 */
export function aavePoolOf(network: NetworkId, positionId: string): AavePlace | null {
  const [, name, account] = /^(.+?)-(?:main|loop-(0x[\da-f]{40}))$/.exec(low(positionId)) ?? [];
  if (!name) return null;
  if (name === 'aave' || name === 'aave-v3') return account ? null : { protocol: 'aave-v3', provider: networks[network].aaveProvider };
  const copy = find(network, p => p.id === name);
  return copy ? { protocol: copy.protocol, provider: copy.provider, copy, ...(account ? { account: getAddress(account) } : {}) } : null;
}
