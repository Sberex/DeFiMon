import type { ChainName, ProtocolResult } from './types';
/**
 * A lender's own coin that waits for this wallet: COMP at Compound, CRV at Curve (DeFiMon Manifest rule 99). It counts in net
 * value like any other reward, but only what the lender's contract would really pay out now, which is tried and not assumed.
 */
export interface LenderReward { symbol: string; address: string; /** Coins the lender's contract says it owes. */ owed: number; /** Coins it would pay out now. */ claimable: number; priceUsd: number | null }
export interface LenderRewardRow extends LenderReward { chain: ChainName | undefined; protocol: string; protocolId: string; valueUsd: number | null }
export function lenderRewards(protocols: ProtocolResult[] | undefined) {
  const read = (protocols ?? []).filter(p => p.status === 'ok' || p.status === 'partial');
  const rows = read.flatMap(p => (p.rewards ?? []).map((r): LenderRewardRow => ({ ...r, chain: p.chain, protocol: p.name, protocolId: p.id, valueUsd: r.claimable === 0 ? 0 : r.priceUsd === null ? null : r.claimable * r.priceUsd })));
  // Null: the lender pays rewards, and they could not be read.
  return { rows, valueUsd: rows.reduce((sum, r) => sum + (r.valueUsd ?? 0), 0), hasKnown: rows.some(r => !!r.valueUsd), partial: read.some(p => p.rewards === null) || rows.some(r => r.valueUsd === null) };
}
/** Coins that are owed and can't be claimed now, because the lender's contract doesn't hold enough of them. */
export const notPaidOut = (r: Pick<LenderReward, 'owed' | 'claimable'>) => Math.max(0, r.owed - r.claimable);
