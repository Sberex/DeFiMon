import { ProtocolLogo } from '../../ProtocolLogo';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { AssetName } from '../../SafetyScore';
import { almostNoOwnMoney, supplyApr, borrowApr } from '../../monthly-interest';
import { positionMonthApr } from '../../month-figure';
import { emptyFilters, filterRows, sortRows, protocolNames, riskNames, usd, percent, healthFactorText, type PositionRow, type RowFilters, type SortKey } from './position-rows';
export const preferenceKey = 'defimon.ui.institutional.v1';
const optionalColumns = ['APR, last 30 days', 'Collateral assets', 'Debt assets', 'Supply APR', 'Borrow APR', 'Intrinsic APR', 'Rewards APR', 'Collateral value', 'Liquidation boundary'] as const;
type OptionalColumn = typeof optionalColumns[number];
const defaultSort = { key: 'netUsd' as SortKey, ascending: false };
export function readPreferences(): {
    view: 'table' | 'protocol';
    columns: OptionalColumn[];
    sort: {
        key: SortKey;
        ascending: boolean;
    };
} {
    try {
        const v = JSON.parse(localStorage.getItem(preferenceKey) ?? 'null');
        return { view: v?.view === 'protocol' ? 'protocol' : 'table', columns: Array.isArray(v?.columns) ? [...new Set<OptionalColumn>(v.columns.filter((x: unknown): x is OptionalColumn => optionalColumns.includes(x as OptionalColumn)))] : [], sort: ['suppliedUsd', 'debtUsd', 'netUsd', 'monthlyNplUsd', 'positionApr', 'risk', 'chain', 'market'].includes(v?.sort?.key) && typeof v?.sort?.ascending === 'boolean' ? v.sort : defaultSort };
    }
    catch {
        return { view: 'table', columns: [], sort: defaultSort };
    }
}
function Facet({ label, values, selected, onChange }: {
    label: string;
    values: [
        string,
        string
    ][];
    selected: string[];
    onChange: (s: string[]) => void;
}) { return <details className="position-facet"><summary>{label}{selected.length ? ` (${selected.length})` : ''}</summary><fieldset><legend className="sr-only">{label}</legend>{values.map(([key, name]) => <label key={key}><input type="checkbox" checked={selected.includes(key)} onChange={e => onChange(e.target.checked ? [...selected, key] : selected.filter(s => s !== key))}/>{name}</label>)}</fieldset></details>; }
function OptionalCell({ row: r, column }: {
    row: PositionRow;
    column: OptionalColumn;
}) {
    const assets = r.position.assets, active = assets.filter(a => column === 'Debt assets' || column === 'Borrow APR' ? a.borrowed > 0 : a.supplied > 0);
    if (column === 'APR, last 30 days') { const apr = r.pool ? null : positionMonthApr(r.position); return <>{apr === null ? 'Not known' : percent(apr)}</>; }
    if (column === 'Rewards APR')
        return <>{assets.some(a => a.merklSupplyRate || a.merklBorrowRate) ? assets.map(a => <Fragment key={a.address}>{a.merklSupplyRate && <small>{a.symbol} supply: {percent(a.merklSupplyRate.apr)}</small>}{a.merklBorrowRate && <small>{a.symbol} borrow rebate: {percent(a.merklBorrowRate.apr)}</small>}</Fragment>) : 'No verified incentives'}</>;
    if (column === 'Collateral value')
        return <>{usd(r.position.collateralValueUsd ?? null)}</>;
    if (column === 'Liquidation boundary')
        return <>{active.map(a => <small key={a.address}>{a.symbol}: {a.liquidationPriceUsd !== null ? usd(a.liquidationPriceUsd) : 'Expand for native boundary'}</small>)}</>;
    return <>{active.length ? active.map(a => <small key={a.address}>{column.endsWith('assets') ? <AssetName symbol={a.symbol} address={a.address} chain={r.chain}/> : <>{a.symbol}: {percent(column === 'Supply APR' ? supplyApr(a.supplyRate, a.intrinsicSupplyRate, a.merklSupplyRate) : column === 'Borrow APR' ? borrowApr(a.borrowRate, a.merklBorrowRate) : column === 'Intrinsic APR' ? a.intrinsicSupplyRate?.apr ?? null : a.merklSupplyRate?.apr ?? null)}</>}</small>) : '—'}</>;
}
export function PositionsTable({ rows, wallet, renderDetail, renderProtocol, coverage }: {
    rows: PositionRow[];
    wallet: string;
    renderDetail: (r: PositionRow) => ReactNode;
    renderProtocol: () => ReactNode;
    coverage: ReactNode;
}) {
    const [filters, setFilters] = useState(emptyFilters), [sort, setSort] = useState<{
        key: SortKey;
        ascending: boolean;
    }>(() => readPreferences().sort), [expanded, setExpanded] = useState<string[]>([]), [page, setPage] = useState(0), [prefs, setPrefs] = useState(readPreferences);
    useEffect(() => { setExpanded([]); setPage(0); }, [wallet]);
    useEffect(() => { try {
        localStorage.setItem(preferenceKey, JSON.stringify({ ...prefs, sort }));
    }
    catch { } }, [prefs, sort]);
    const filtered = useMemo(() => sortRows(filterRows(rows, filters), sort.key, sort.ascending), [rows, filters, sort]), pages = Math.max(1, Math.ceil(filtered.length / 50)), currentPage = Math.min(page, pages - 1), visible = filtered.slice(currentPage * 50, currentPage * 50 + 50), visibleKeys = visible.map(r => r.key).join('|');
    useEffect(() => { setExpanded(keys => keys.filter(k => visible.some(r => r.key === k))); }, [visibleKeys]);
    const update = (f: Partial<RowFilters>) => { setFilters(v => ({ ...v, ...f })); setPage(0); };
    const facets = (key: 'networks' | 'protocols' | 'risks', label: string, values: [
        string,
        string
    ][]) => <Facet label={label} values={values} selected={filters[key]} onChange={v => update({ [key]: v })}/>;
    const headings: [
        SortKey,
        string
    ][] = [['market', 'Protocol / market'], ['chain', 'Network'], ['suppliedUsd', 'Supplied'], ['debtUsd', 'Borrowed'], ['netUsd', 'Net value'], ['positionApr', 'Position APR'], ['monthlyNplUsd', 'Monthly NPL'], ['risk', 'Risk / HF']];
    return <section className="positions-workspace" aria-label="Positions workspace"><div className="section-label"><div><h2>Positions</h2><p>Checked lending, borrowing, deposits and liquidity pools · wallet totals above remain unfiltered</p></div><div className="view-toggle" role="group" aria-label="Position layout"><button type="button" aria-pressed={prefs.view === 'table'} onClick={() => setPrefs(v => ({ ...v, view: 'table' }))}>Table view</button><button type="button" aria-pressed={prefs.view === 'protocol'} onClick={() => setPrefs(v => ({ ...v, view: 'protocol' }))}>Protocol view</button></div></div>{prefs.view === 'protocol' ? renderProtocol() : <><div className="position-filters">{facets('networks', 'Network', [...new Set(rows.map(r => r.chain))].sort().map(x => [x, x]))}{facets('protocols', 'Protocol', protocolNames(rows))}{facets('risks', 'Risk', Object.entries(riskNames))}<label>Position type<select value={filters.type} onChange={e => update({ type: e.target.value })}><option value="all">All positions</option><option value="borrowing">Borrowing</option><option value="deposit">Deposit</option><option value="pool">Liquidity pool</option></select></label><label className="position-search">Search positions<input type="search" value={filters.search} onChange={e => update({ search: e.target.value })} placeholder="Market, asset or address"/></label><Facet label="Columns" values={optionalColumns.map(c => [c, c])} selected={prefs.columns} onChange={columns => setPrefs(v => ({ ...v, columns: columns as OptionalColumn[] }))}/><button type="button" className="text-button" onClick={() => { setFilters(emptyFilters()); setPage(0); }}>Clear filters</button></div><p className="position-count" aria-live="polite">Showing {filtered.length} of {rows.length} positions</p><div className="table-wrap consolidated-scroll" role="region" aria-label="Scrollable positions table" tabIndex={0}><table className="consolidated-positions"><caption className="sr-only">Checked lending, borrowing, deposit and liquidity pool positions. Expand for original balances, sources and liquidation controls.</caption><thead><tr><th scope="col"><span className="sr-only">Expand position</span></th>{headings.map(([key, label]) => <th key={key} scope="col" aria-sort={sort.key === key ? sort.ascending ? 'ascending' : 'descending' : undefined}><button type="button" onClick={() => setSort(v => ({ key, ascending: v.key === key ? !v.ascending : false }))}>{label}<span aria-hidden="true"> {sort.key === key ? sort.ascending ? '↑' : '↓' : '↕'}</span></button></th>)}{prefs.columns.map(c => <th key={c} scope="col">{c}</th>)}</tr></thead><tbody>{visible.map(r => <Fragment key={r.key}><tr className="position-data-row"><td><button className="row-expand" type="button" aria-label={`${expanded.includes(r.key) ? 'Collapse' : 'Expand'} ${r.position.label} on ${r.chain}`} aria-expanded={expanded.includes(r.key)} aria-controls={`detail-${r.key}`} onClick={() => setExpanded(keys => keys.includes(r.key) ? keys.filter(k => k !== r.key) : [...keys, r.key])}>{expanded.includes(r.key) ? '−' : '+'}</button></td><th scope="row"><strong className="logo-line"><ProtocolLogo id={r.protocol.id} name={r.protocol.name} small /><span>{r.protocol.name}</span></strong><span>{r.position.label}</span>{!(r.pool?.liquidity && !r.pool.position.name) && <small>{r.position.assets.filter(a => a.supplied > 0 || a.borrowed > 0).map(a => a.symbol).join(' / ')}</small>}{r.protocol.status === 'partial' && <small>Partial source</small>}</th><td>{r.chain}</td><td className="numeric">{usd(r.suppliedUsd)}</td><td className="numeric">{usd(r.debtUsd)}</td><td className="numeric emphasis">{usd(r.netUsd)}</td>{r.pool ? <td className="numeric" colSpan={2}>{r.pool.resultUsd === null ? '—' : <span className={r.pool.resultUsd < 0 ? 'negative' : 'positive'}>{usd(r.pool.resultUsd)}</span>}<small>{r.pool.resultUsd === null ? 'Not a rate. Expand for details' : `Last ${Math.round(r.pool.days!)} days, against keeping the ${r.position.assets.length > 1 ? 'coins' : 'coin'}`}</small></td> : <><td className="numeric">{percent(r.positionApr)}{r.interestPartial ? <small>Income unavailable</small> : r.positionApr === null && almostNoOwnMoney(r.position) && <small>Almost no own money</small>}</td><td className={`numeric ${r.monthlyNplUsd === null ? '' : r.monthlyNplUsd < 0 ? 'negative' : 'positive'}`}>{r.monthlyNplUsd === null ? 'Unavailable' : `≈ ${usd(r.monthlyNplUsd)}`}</td></>}<td><span className={`risk ${r.risk}`}>{r.pool ? 'No loan of your own' : riskNames[r.risk]}</span><small>{r.pool?.state}{r.healthFactor !== null ? `HF ${healthFactorText(r.healthFactor)}` : ['fluid', 'curve-llamalend'].includes(r.protocol.id) && r.borrowing ? 'Native liquidation model · expand' : ''}</small></td>{prefs.columns.map(c => <td key={c}><OptionalCell row={r} column={c}/></td>)}</tr>{expanded.includes(r.key) && <tr className="position-detail-row" id={`detail-${r.key}`}><td colSpan={9 + prefs.columns.length}>{renderDetail(r)}</td></tr>}</Fragment>)}</tbody></table></div>{!filtered.length && <div className="positions-empty">{rows.length ? 'No positions match these filters.' : 'No active positions available in the checked markets. Incomplete discovery remains unknown; see Coverage & markets.'}{rows.length > 0 && <button className="secondary" type="button" onClick={() => setFilters(emptyFilters())}>Clear filters</button>}</div>}{pages > 1 && <div className="position-pagination"><button className="secondary" type="button" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button><span>Page {currentPage + 1} of {pages}</span><button className="secondary" type="button" disabled={currentPage === pages - 1} onClick={() => setPage(currentPage + 1)}>Next</button></div>}<details className="coverage-markets"><summary>Coverage & markets · empty markets and zero-deposit vaults</summary>{coverage}</details></>}</section>;
}
