import { getAddress, type Address } from 'viem';
import type { MerklOpportunity, MerklRewards } from '../src/types.js';
import settings from '../config/config.json' with { type: 'json' };
import { networks } from './networks.js';
/**
 * Merkl's own list of what a wallet earns now. It confirms rewards that only certain wallets get, and it shows rewards
 * at places that DeFiMon does not read. The rates come from the shared list (merkl-list.ts), not from here.
 */
const known = new Set(Object.values(networks).map(n => n.id));
type Obj = Record<string, any>;
const text = (v: unknown, most: number) => typeof v === 'string' ? v.slice(0, most) : '';
export function parseOwnList(value: unknown): { opportunities: MerklOpportunity[]; complete: boolean } {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('Invalid Merkl list');
  const opportunities = new Map<string, MerklOpportunity>(); let complete = true;
  for (const row of value as Obj[]) {
    const o: Obj = row?.opportunity;
    if (!o || typeof o.id !== 'string' || !/^[\w-]{1,100}$/.test(o.id) || !Number.isSafeInteger(o.chainId)) { complete = false; continue; }
    // Points and test coins have no value in money. Programmes that ended still have earnings to claim, which are read elsewhere.
    if (!known.has(o.chainId) || o.status !== 'LIVE' || !(Number(o.apr) > 0) || Array.isArray(row.earnedTokens) && row.earnedTokens.length && !row.earnedTokens.some((e: Obj) => e?.token?.type === 'TOKEN' && e.token.isTest !== true)) continue;
    opportunities.set(o.id, { id: o.id, type: text(o.type, 100), chainId: o.chainId, protocol: text(o.protocol?.id, 100).toLowerCase(), action: o.action === 'BORROW' || o.action === 'LEND' ? o.action : 'OTHER', identifier: text(o.identifier, 256), name: text(o.name, 500) || text(o.type, 100), tokens: [], apr: Number(o.apr) / 100, status: 'ready' });
  }
  return { opportunities: [...opportunities.values()], complete };
}
export async function readOwnList(wallet: Address, fetcher: typeof fetch = fetch): Promise<Pick<MerklRewards, 'aprStatus' | 'aprMessage' | 'opportunities'>> {
  try {
    const response = await fetcher(`https://api.merkl.xyz/v4/users/${getAddress(wallet)}/rewards/active-opportunities`, { signal: AbortSignal.timeout(settings.merkl.timeoutSeconds * 1000), cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Merkl did not answer');
    const body = await response.text(); if (body.length > 3_000_000) throw new Error('Merkl answer too large');
    const { opportunities, complete } = parseOwnList(JSON.parse(body));
    return { aprStatus: complete ? 'ok' : 'partial', opportunities, ...(complete ? {} : { aprMessage: 'Some rewards on Merkl’s own list for this wallet could not be read.' }) };
  } catch { return { aprStatus: 'error', opportunities: [], aprMessage: 'Merkl’s own list for this wallet could not be read. Rewards that only certain wallets get are left out of the rates.' }; }
}
