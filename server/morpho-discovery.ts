import { toMorphoFailure, type MorphoFailure } from './morpho-errors.js';
import type { NetworkId } from '../src/types.js';
import { networks } from './networks.js';
import { morphoAddress, morphoApi, type MorphoApi, type MorphoList } from './morpho-api.js';
import { zeroAddress, type Address, type Hex } from 'viem';
export { MORPHO_API } from './morpho-api.js';
// morpho-org/sdks@56f1ed62827a7aab39d979c0143d1fbf970c37ca, canonical Ethereum and Base core.
export const MORPHO_BLUE = '0xBBBBBbbBBb9cC5e90e3b3Af64bdAF62C37EEFFCb';
export interface MorphoToken { address: Address; symbol: string; decimals: number; priceUsd: number | null }
export interface MorphoMarketRef { id: Hex; loan: MorphoToken; collateral: MorphoToken | null }
export interface MorphoVaultRef { address: Address; name: string; asset: MorphoToken; factory: Address; version: 1 | 2; roles?: ('creator' | 'curator' | 'owner')[] }
export interface MorphoDiscovery { coverage?: string; markets: MorphoMarketRef[]; vaults: MorphoVaultRef[]; warnings: string[]; successfulFamilies: number; holdingsComplete?: boolean; valuationSource?: string; failures?: MorphoFailure[] }
/** Token identity and indicative USD price. A missing price stays unknown. */
export async function morphoToken(api: MorphoApi, chainId: number, address: Address): Promise<MorphoToken> {
  const [info, priceUsd] = await Promise.all([api.token(chainId, address), api.price(chainId, address)]);
  return { address: info.address, symbol: info.symbol, decimals: info.decimals, priceUsd };
}
const incomplete = 'Some Morpho lookup results could not be verified and were excluded. Coverage is incomplete.';
export async function fetchMorphoDiscovery(wallet: Address, fetcher: typeof fetch = fetch, network: NetworkId = 'ethereum'): Promise<MorphoDiscovery> {
  const chainId = networks[network].id;
  if (!networks[network].morphoBlue) throw new Error('Morpho is not supported on this network.');
  const warnings = new Set<string>(), api = morphoApi(fetcher);
  /** Turns position rows into unique references. The adapter reads the balances themselves on chain. */
  async function read<T>(list: MorphoList, key: (row: Record<string, unknown>) => string, parse: (id: string) => Promise<T>): Promise<T[]> {
    if (!list.complete) warnings.add('Morpho lookup stopped before all pages were read. Earlier verified entries are retained; additional positions may be missing.');
    const keys = new Set<string>();
    for (const row of list.rows) {
      try {
        const id = key(row).toLowerCase();
        if (keys.has(id)) warnings.add('Morpho returned duplicate lookup rows. They were counted once; complete discovery could not be confirmed.');
        keys.add(id);
      } catch { warnings.add(incomplete); }
    }
    const parsed = await Promise.all([...keys].map(async id => { try { return await parse(id); } catch { warnings.add(incomplete); return null; } }));
    return parsed.filter((v): v is Awaited<T> & {} => v !== null) as T[];
  }
  const vaults = async (version: 1 | 2) => read(await api.positions(`vaults-v${version}`, wallet, chainId), row => morphoAddress(row.vault_address), async (id): Promise<MorphoVaultRef> => {
    const v = await api.vault(chainId, version, id as Address), factory = morphoAddress(v.factory_address);
    if (typeof v.name !== 'string' && v.name !== null || typeof v.name === 'string' && v.name.length > 256 || factory === zeroAddress) throw new Error('Invalid Morpho vault');
    const address = morphoAddress(v.address);
    return { address, name: v.name || address, version, factory, asset: await morphoToken(api, chainId, morphoAddress((v.asset as { address?: unknown } | null)?.address)) };
  });
  const results = await Promise.allSettled([
    (async () => {
      const list = await api.positions('blue', wallet, chainId);
      const valid = list.rows.flatMap(row => typeof row.market_id === 'string' && /^0x[0-9a-fA-F]{64}$/.test(row.market_id) ? [row.market_id as Hex] : []);
      const markets = await api.markets(chainId, valid);
      return read(list, row => { if (typeof row.market_id !== 'string') throw new Error('Invalid Morpho market'); return row.market_id; }, async (id): Promise<MorphoMarketRef> => {
        const market = markets.get(id);
        if (!market) throw new Error('Unknown Morpho market');
        const [loan, collateral] = await Promise.all([morphoToken(api, chainId, market.loan), market.collateral && morphoToken(api, chainId, market.collateral)]);
        return { id: market.id, loan, collateral };
      });
    })(),
    vaults(1),
    vaults(2),
  ] as const);
  const names = ['market', 'vault V1', 'vault V2'];
  results.forEach((r, i) => { if (r.status === 'rejected') warnings.add(`Morpho ${names[i]} lookup is unavailable. Those positions and balances have not been checked.`); });
  const [markets, v1, v2] = results;
  return { markets: markets.status === 'fulfilled' ? markets.value : [], vaults: [...(v1.status === 'fulfilled' ? v1.value : []), ...(v2.status === 'fulfilled' ? v2.value : [])], warnings: [...warnings], successfulFamilies: results.filter(r => r.status === 'fulfilled').length, failures: results.flatMap((r, i) => r.status === 'rejected' ? [toMorphoFailure(names[i], r.reason)] : []) };
}
