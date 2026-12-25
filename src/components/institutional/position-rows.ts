import type { ChainName, Position, ProtocolResult, Risk } from '../../types';
import { orderOverviewMarkets } from '../../overview-order';
import { annualizedNplApr, positionMonthlyInterest } from '../../monthly-interest';
import { againstHolding, type PoolPosition, type PoolResult } from '../../pools';
import { isYieldbasis, shareName, wayOut } from '../../yieldbasis';
import { isShares } from '../../shares';
export const riskNames: Record<Risk, string> = { 'no-debt': 'No borrowing', lower: 'Lower risk', watch: 'Watch closely', high: 'High risk', liquidatable: 'Liquidation threshold reached', unknown: 'Risk unavailable' };
export const riskOrder: Record<Risk, number> = { liquidatable: 5, high: 4, watch: 3, unknown: 2, lower: 1, 'no-debt': 0 };
export const usd = (n: number | null) => n === null ? 'Unavailable' : new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 2 }).format(n);
export const percent = (n: number | null) => n === null ? 'Unavailable' : `≈ ${(n * 100).toFixed(2)}%`;
/** Health factor display: four decimals everywhere it is shown. Null stays '—' where callers choose to show it. */
export const healthFactorText = (n: number) => n.toFixed(4);
const finite = (n: number | null): n is number => typeof n === 'number' && Number.isFinite(n);
export interface PositionRow {
    key: string;
    protocol: ProtocolResult;
    chain: ChainName;
    position: Position;
    suppliedUsd: number | null;
    debtUsd: number | null;
    netUsd: number | null;
    monthlyNplUsd: number | null;
    positionApr: number | null;
    interestPartial: boolean;
    risk: Risk;
    healthFactor: number | null;
    borrowing: boolean;
    searchText: string;
    /** A holding that is no loan and no lending deposit: its result stands in the place of the APR, and its state beside the risk. */
    pool?: { position: PoolPosition; resultUsd: number | null; days: number | null; state: string | null };
}
export function positionRows(protocols: ProtocolResult[], fallback: ChainName): PositionRow[] {
    return orderOverviewMarkets(protocols).active.filter(p => p.status === 'ok' || p.status === 'partial').flatMap(protocol => protocol.positions.map(position => {
        const chain = protocol.chain ?? fallback, monthly = positionMonthlyInterest(position), netUsd = finite(position.suppliedUsd) && finite(position.debtUsd) ? position.suppliedUsd - position.debtUsd : null;
        return { key: `${protocol.id}:${chain}:${position.id}`, protocol, chain, position, suppliedUsd: finite(position.suppliedUsd) ? position.suppliedUsd : null, debtUsd: finite(position.debtUsd) ? position.debtUsd : null, netUsd, monthlyNplUsd: monthly.nplUsd, positionApr: annualizedNplApr(monthly.nplUsd, netUsd), interestPartial: monthly.nplUsd === null, risk: position.risk, healthFactor: !['fluid', 'curve-llamalend'].includes(protocol.id) && finite(position.healthFactor) ? position.healthFactor : null, borrowing: position.assets.some(a => a.borrowed > 0) || (position.debtUsd ?? 0) > 0, searchText: [protocol.name, position.label, position.id, position.marketAddress, chain, ...position.assets.flatMap(a => [a.symbol, a.address])].join(' ').toLowerCase() };
    }));
}
/** Yieldbasis in the table of positions. The pool's loan is inside the value and never in Borrowed (Manifest rule 54). */
export function yieldbasisRows(results: PoolResult[] = []): PositionRow[] {
    return results.filter(isYieldbasis).flatMap(r => r.positions.map(p => {
        const protocol: ProtocolResult = { id: r.exchange, name: r.name, status: r.status, coverage: r.coverage, chain: r.chain, positions: [] }, state = wayOut(p)?.state, coin = p.tokens[0], label = shareName(p);
        const assets = coin ? [{ symbol: coin.symbol, address: coin.address, supplied: p.loan ? p.loan.amount ?? 0 : coin.balance, borrowed: 0, priceUsd: coin.priceUsd, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null }] : [];
        return { key: `${r.exchange}:${r.chain}:${p.id}`, protocol, chain: r.chain, position: { id: p.id, label, suppliedUsd: p.netValueUsd, debtUsd: 0, healthFactor: null, risk: 'no-debt' as const, assets, notes: p.notes, marketAddress: p.pool }, suppliedUsd: p.netValueUsd, debtUsd: 0, netUsd: p.netValueUsd, monthlyNplUsd: null, positionApr: null, interestPartial: false, risk: 'no-debt' as const, healthFactor: null, borrowing: false, searchText: [r.name, r.chain, label, p.pool, p.id, ...p.tokens.flatMap(t => [t.symbol, t.address])].join(' ').toLowerCase(),
            pool: { position: p, resultUsd: p.profit ? againstHolding(p.profit, p.merklPaid) : null, days: p.profit?.days ?? null, state: state === 'weakened' ? 'Weakened' : state === 'impaired' ? 'Impaired' : p.locked ? 'Locked' : null } };
    }));
}
/** Shares of option vaults and trading pools in the same table. What such a product owes or bets on is no loan of the owner. */
export function shareRows(results: PoolResult[] = []): PositionRow[] {
    return results.filter(isShares).flatMap(r => r.positions.filter(p => p.share).map(p => {
        const protocol: ProtocolResult = { id: r.exchange, name: r.name, status: r.status, coverage: r.coverage, chain: r.chain, positions: [] }, label = p.name ?? r.name;
        const assets = p.tokens.map(t => ({ symbol: t.symbol, address: t.address, supplied: t.balance, borrowed: 0, priceUsd: t.priceUsd, collateral: false, liquidationThreshold: null, liquidationPriceUsd: null }));
        return { key: `${r.exchange}:${r.chain}:${p.id}`, protocol, chain: r.chain, position: { id: p.id, label, suppliedUsd: p.netValueUsd, debtUsd: 0, healthFactor: null, risk: 'no-debt' as const, assets, notes: p.notes, marketAddress: p.pool }, suppliedUsd: p.netValueUsd, debtUsd: 0, netUsd: p.netValueUsd, monthlyNplUsd: null, positionApr: null, interestPartial: false, risk: 'no-debt' as const, healthFactor: null, borrowing: false, searchText: [r.name, r.chain, label, p.id, ...p.tokens.flatMap(t => [t.symbol, t.address])].join(' ').toLowerCase(),
            pool: { position: p, resultUsd: p.profit?.resultUsd ?? null, days: p.profit?.days ?? null, state: p.share!.options.some(o => o.used) ? 'The promise counts as used' : null } };
    }));
}
const riskWatchLevels: Risk[] = ['liquidatable', 'high', 'watch', 'unknown'];
/** Risk watch order: most severe tier first, then lowest native health factor (rows without one last), then largest debt. */
export function riskWatchRows(rows: PositionRow[]) {
    return rows.filter(r => riskWatchLevels.includes(r.risk)).sort((a, b) => riskOrder[b.risk] - riskOrder[a.risk]
        || (a.healthFactor ?? Infinity) - (b.healthFactor ?? Infinity)
        || (b.debtUsd ?? 0) - (a.debtUsd ?? 0)
        || a.key.localeCompare(b.key));
}
export interface RowFilters {
    networks: string[];
    protocols: string[];
    risks: string[];
    type: string;
    search: string;
}
export const emptyFilters = (): RowFilters => ({ networks: [], protocols: [], risks: [], type: 'all', search: '' });
export function filterRows(rows: PositionRow[], f: RowFilters) { return rows.filter(r => (!f.networks.length || f.networks.includes(r.chain)) && (!f.protocols.length || f.protocols.includes(r.protocol.id)) && (!f.risks.length || f.risks.includes(r.risk)) && (f.type === 'all' || (f.type === 'borrowing' ? r.borrowing : !r.borrowing)) && r.searchText.includes(f.search.trim().toLowerCase())); }
export type SortKey = 'suppliedUsd' | 'debtUsd' | 'netUsd' | 'monthlyNplUsd' | 'positionApr' | 'risk' | 'chain' | 'market';
export function sortRows(rows: PositionRow[], key: SortKey, ascending: boolean) { return [...rows].sort((a, b) => { const value = (r: PositionRow) => key === 'risk' ? riskOrder[r.risk] : key === 'market' ? `${r.protocol.name} ${r.position.label}` : r[key]; const x = value(a), y = value(b); if (x === null)
    return y === null ? a.key.localeCompare(b.key) : 1; if (y === null)
    return -1; const cmp = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y)); return (cmp * (ascending ? 1 : -1)) || a.key.localeCompare(b.key); }); }
