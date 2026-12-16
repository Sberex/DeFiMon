import type { ChainName, Position, ProtocolResult, Risk } from '../../types';
import { orderOverviewMarkets } from '../../overview-order';
import { annualizedNplApr, positionMonthlyInterest } from '../../monthly-interest';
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
}
export function positionRows(protocols: ProtocolResult[], fallback: ChainName): PositionRow[] {
    return orderOverviewMarkets(protocols).active.filter(p => p.status === 'ok' || p.status === 'partial').flatMap(protocol => protocol.positions.map(position => {
        const chain = protocol.chain ?? fallback, monthly = positionMonthlyInterest(position), netUsd = finite(position.suppliedUsd) && finite(position.debtUsd) ? position.suppliedUsd - position.debtUsd : null;
        return { key: `${protocol.id}:${chain}:${position.id}`, protocol, chain, position, suppliedUsd: finite(position.suppliedUsd) ? position.suppliedUsd : null, debtUsd: finite(position.debtUsd) ? position.debtUsd : null, netUsd, monthlyNplUsd: monthly.nplUsd, positionApr: annualizedNplApr(monthly.nplUsd, netUsd), interestPartial: monthly.nplUsd === null, risk: position.risk, healthFactor: !['fluid', 'curve-llamalend'].includes(protocol.id) && finite(position.healthFactor) ? position.healthFactor : null, borrowing: position.assets.some(a => a.borrowed > 0) || (position.debtUsd ?? 0) > 0, searchText: [protocol.name, position.label, position.id, position.marketAddress, chain, ...position.assets.flatMap(a => [a.symbol, a.address])].join(' ').toLowerCase() };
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
