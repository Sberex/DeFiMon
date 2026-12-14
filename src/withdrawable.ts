import type { NetworkId, Position } from './types';
import { isNetworkId } from './networks';

export interface WithdrawableRequest { address: string; network: NetworkId; protocol: string; positionId: string; tokens: string[] }
export interface WithdrawableAsset {
  token: string;
  /** liquidity: market cash for all suppliers; wallet: this wallet's own limit; not-lent: collateral that is not lent out; unavailable: unknown, never zero. */
  status: 'liquidity' | 'wallet' | 'not-lent' | 'unavailable';
  amount: number | null; note: string;
}
export interface WithdrawableResult { network: NetworkId; protocol: string; positionId: string; checkedAt: string; blockNumber: string | null; assets: WithdrawableAsset[] }

export const WITHDRAWABLE_REQUEST_ERROR = 'Provide a wallet, network, protocol, position and up to 20 supplied token addresses.';
const address = (v: unknown): v is string => typeof v === 'string' && /^0x[\da-fA-F]{40}$/.test(v);
export function parseWithdrawableRequest(body: unknown): WithdrawableRequest {
  const b = body as Record<string, unknown>;
  if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).some(k => !['address', 'network', 'protocol', 'positionId', 'tokens'].includes(k))) throw Error(WITHDRAWABLE_REQUEST_ERROR);
  const { network, protocol, positionId, tokens } = b;
  if (!address(b.address) || /^0x0{40}$/i.test(b.address) || typeof network !== 'string' || !isNetworkId(network) || typeof protocol !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(protocol)
    || typeof positionId !== 'string' || !/^[\w:.-]{1,200}$/.test(positionId) || !Array.isArray(tokens) || !tokens.length || tokens.length > 20 || !tokens.every(address)
    || new Set(tokens.map(t => t.toLowerCase())).size !== tokens.length) throw Error(WITHDRAWABLE_REQUEST_ERROR);
  return { address: b.address, network, protocol, positionId, tokens: tokens.map(t => t.toLowerCase()) };
}

/** Supplied assets that can be withdrawn (anything with a positive supplied balance). */
export const withdrawableTokens = (p: Position) => [...new Set(p.assets.filter(a => Number.isFinite(a.supplied) && a.supplied > 0 && /^0x[\da-fA-F]{40}$/.test(a.address)).map(a => a.address.toLowerCase()))];

export interface WithdrawableRow { token: string; symbol: string; supplied: number; withdrawable: number | null; withdrawableUsd: number | null; suppliedUsd: number | null; limited: boolean; healthFactorLimit: boolean; note: string }
export interface WithdrawableSummary { rows: WithdrawableRow[]; withdrawableUsd: number | null; suppliedUsd: number | null; partial: boolean; limited: boolean; healthFactorLimit: boolean }

/** Withdrawable now = min(your supplied balance, what the market can pay out). Unknown parts stay unknown and mark the total partial. */
export function summarizeWithdrawable(position: Position, result: WithdrawableResult): WithdrawableSummary {
  const hasDebt = position.assets.some(a => a.borrowed > 0);
  const rows = position.assets.filter(a => Number.isFinite(a.supplied) && a.supplied > 0).map((a): WithdrawableRow => {
    const q = result.assets.find(x => x.token.toLowerCase() === a.address.toLowerCase());
    const withdrawable = !q || q.status === 'unavailable' ? null : q.status === 'not-lent' ? a.supplied : q.amount === null || !Number.isFinite(q.amount) || q.amount < 0 ? null : Math.min(a.supplied, q.amount);
    const price = a.priceUsd !== null && Number.isFinite(a.priceUsd) ? a.priceUsd : null;
    return {
      token: a.address.toLowerCase(), symbol: a.symbol, supplied: a.supplied, withdrawable,
      withdrawableUsd: withdrawable === null || price === null ? null : withdrawable * price, suppliedUsd: price === null ? null : a.supplied * price,
      limited: withdrawable !== null && withdrawable < a.supplied * (1 - 1e-6), healthFactorLimit: hasDebt && a.collateral,
      note: q?.note ?? 'Withdrawal liquidity was not reported for this asset.',
    };
  });
  const known = rows.filter(r => r.withdrawableUsd !== null), partial = known.length !== rows.length || !rows.length;
  return {
    rows, partial,
    withdrawableUsd: known.length ? known.reduce((s, r) => s + r.withdrawableUsd!, 0) : null,
    suppliedUsd: rows.every(r => r.suppliedUsd !== null) && rows.length ? rows.reduce((s, r) => s + r.suppliedUsd!, 0) : null,
    limited: rows.some(r => r.limited), healthFactorLimit: rows.some(r => r.healthFactorLimit),
  };
}
