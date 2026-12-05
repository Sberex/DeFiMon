import { isAddress, type Address } from 'viem';
import type { NetworkId } from '../src/types.js';
import { networks } from './networks.js';
import type { PendleMarket } from './pendle.js';

const BASE = 'https://api-v2.pendle.finance/core';
type Ref = { address: Address; chainId: number };
/** Compact v2 IDs are chain-qualified. Never strip a mismatching chain prefix. */
function reference(value: unknown): Ref {
  if (typeof value !== 'string') throw Error('Invalid Pendle v2 token reference');
  const match = /^([1-9]\d*)-(0x[\da-f]{40})$/i.exec(value);
  if (!match || !Number.isSafeInteger(Number(match[1])) || !isAddress(match[2], { strict: false })) throw Error('Invalid Pendle v2 token reference');
  return { chainId: Number(match[1]), address: match[2].toLowerCase() as Address };
}

/** Alternate discovery source; it supplies identities, never cached wallet balances. */
export async function loadPendleV2Catalog(network: NetworkId, page: (url: string) => Promise<Response>): Promise<PendleMarket[]> {
  const chainId = networks[network].id, rows: any[] = [], seen = new Set<string>();
  let total = -1, skip = 0;
  while (skip < 4000) {
    const data = await (await page(`${BASE}/v2/markets/all?chainId=${chainId}&limit=100&skip=${skip}`)).json();
    if (!Number.isInteger(data.total) || data.total < 0 || data.total > 4000 || !Array.isArray(data.results) || data.results.length > 100 || (data.skip !== undefined && data.skip !== skip)) throw Error('Invalid Pendle v2 catalog');
    if (total === -1) total = data.total;
    if (data.total !== total || skip + data.results.length > total || (!data.results.length && skip < total)) throw Error('Incomplete Pendle v2 catalog');
    for (const m of data.results) {
      if (m.chainId !== chainId || !isAddress(m.address ?? '', { strict: false }) || /^0x0{40}$/i.test(m.address) || seen.has(m.address.toLowerCase()) || !Number.isFinite(Date.parse(m.expiry))) throw Error('Unverified Pendle v2 market identity');
      seen.add(m.address.toLowerCase()); rows.push(m);
    }
    skip += data.results.length;
    if (skip === total) break;
  }
  if (rows.length !== total) throw Error('Incomplete Pendle v2 catalog');
  if (!rows.length) return [];
  const refs = rows.flatMap(m => ['pt', 'yt', 'sy', 'accountingAsset', 'underlyingAsset'].flatMap(key => {
    if (key === 'underlyingAsset' && !m[key]) return [];
    const ref = reference(m[key]);
    if (['pt', 'yt', 'sy'].includes(key) && (ref.chainId !== chainId || /^0x0{40}$/i.test(ref.address))) throw Error('Unverified Pendle v2 token chain');
    return [ref];
  }));
  const assets = new Map<string, any>();
  for (const assetChain of new Set(refs.map(ref => ref.chainId))) {
    // The expanded chain asset endpoint includes underlying/accounting assets,
    // which the compact cross-chain assets/all catalog omits.
    const data = await (await page(`${BASE}/v1/${assetChain}/assets/all`)).json();
    if (!Array.isArray(data) || data.length > 10000) throw Error('Invalid Pendle asset catalog');
    for (const asset of data) {
      if (asset.chainId !== assetChain || !isAddress(asset.address ?? '', { strict: false }) || typeof asset.symbol !== 'string' || asset.symbol.length > 160 || !Number.isInteger(asset.decimals) || asset.decimals < 0 || asset.decimals > 36) throw Error('Unverified Pendle asset identity');
      const key = `${assetChain}-${asset.address.toLowerCase()}`;
      if (assets.has(key)) throw Error('Duplicate Pendle asset identity');
      // Preserve upstream price timestamps; never assign request time as freshness.
      assets.set(key, { ...asset, address: asset.address.toLowerCase() });
    }
  }
  const token = (value: unknown) => { const ref = reference(value), asset = assets.get(`${ref.chainId}-${ref.address}`); if (!asset) throw Error(`Missing Pendle asset metadata: ${ref.chainId}-${ref.address}`); return asset; };
  return rows.map(m => ({ address: m.address.toLowerCase(), chainId, pt: token(m.pt), yt: token(m.yt), sy: token(m.sy), accountingAsset: token(m.accountingAsset), underlyingAsset: m.underlyingAsset ? token(m.underlyingAsset) : undefined, expiry: m.expiry }));
}
