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
/** What Merkl paid a wallet on a whole day in UTC, such as 2026-12-24. Points are not dollars, so they come as 0. */
export async function readPaid(day: string, wallet: string, chainIds: number[], fetcher: typeof fetch = fetch): Promise<{ id: string; name: string; usd: number }[]> {
  const response = await fetcher(`https://api.merkl.xyz/v4/users/${wallet}/rewards/earned/opportunities?day=${day}&chainIds=${chainIds.join(',')}`, { signal: AbortSignal.timeout(settings.merkl.timeoutSeconds * 1000), cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' } });
  if (!response.ok) throw new Error(`Merkl answered ${response.status}`);
  const rows = (await response.json() as Obj)?.opportunities; if (!Array.isArray(rows)) throw new Error('Merkl answer');
  return (rows as Obj[]).map(r => ({ id: String(r?.opportunity?.id), name: text(r?.opportunity?.name, 200), usd: Number(r?.amountUSD) || 0 }));
}
export const dayBefore = (now: number) => new Date(now - 86_400_000).toISOString().slice(0, 10);
export async function readOwnList(wallet: Address, fetcher: typeof fetch = fetch): Promise<Pick<MerklRewards, 'aprStatus' | 'aprMessage' | 'opportunities'>> {
  try {
    const response = await fetcher(`https://api.merkl.xyz/v4/users/${getAddress(wallet)}/rewards/active-opportunities`, { signal: AbortSignal.timeout(settings.merkl.timeoutSeconds * 1000), cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' } });
    if (!response.ok) throw new Error('Merkl did not answer');
    const body = await response.text(); if (body.length > 3_000_000) throw new Error('Merkl answer too large');
    const { opportunities, complete } = parseOwnList(JSON.parse(body));
    // The list keeps closed positions while their programme runs. What was really paid tells them from open ones.
    if (opportunities.length) try {
      const paid = new Map((await readPaid(dayBefore(Date.now()), getAddress(wallet), [...new Set(opportunities.map(o => o.chainId))], fetcher)).map(p => [p.id, p.usd]));
      for (const o of opportunities) o.paidUsd = paid.get(o.id) ?? 0;
    } catch { /* Without this answer nobody can tell, so every reward without a position is named. */ }
    return { aprStatus: complete ? 'ok' : 'partial', opportunities, ...(complete ? {} : { aprMessage: 'Some rewards on Merkl’s own list for this wallet could not be read.' }) };
  } catch { return { aprStatus: 'error', opportunities: [], aprMessage: 'Merkl’s own list for this wallet could not be read. Rewards that only certain wallets get are left out of the rates.' }; }
}
