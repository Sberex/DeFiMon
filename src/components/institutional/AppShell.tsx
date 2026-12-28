import { CookieSettingsButton } from '../../ConsentBanner';
import { useEffect, useRef, useState, type ReactNode } from 'react';
export type Section = 'simple' | 'overview' | 'history' | 'alerts' | 'net-position' | 'recommendations' | 'cookbook' | 'discovery' | 'savings' | 'pegged' | 'prediction-markets' | 'risk';
export const sectionNames: Record<Section, string> = { simple: 'Simple view', overview: 'Wallet overview', history: 'History', alerts: 'Alerts', 'net-position': 'Net position', recommendations: 'Recommendations', cookbook: 'Cookbook', discovery: 'Market discovery', savings: 'Savings stablecoins', pegged: 'Pegged assets', 'prediction-markets': 'Prediction markets', risk: 'Risk assessment' };
const panels: Record<Section, string> = { simple: 'simple-view-panel', overview: 'wallet-overview-panel', history: 'history-panel', alerts: 'alerts-panel', 'net-position': 'net-position-panel', recommendations: 'recommendations-panel', cookbook: 'cookbook-panel', discovery: 'market-discovery-panel', savings: 'savings-stablecoins-panel', pegged: 'pegged-assets-panel', 'prediction-markets': 'prediction-markets-panel', risk: 'risk-assessment-panel' };
const groups: [
    string,
    Section[]
][] = [['Portfolio', ['simple', 'overview', 'history', 'net-position', 'risk']], ['Research', ['recommendations', 'discovery', 'cookbook', 'savings', 'pegged', 'prediction-markets']], ['Monitoring', ['alerts']]];
const paths: Record<Section, string> = { 'prediction-markets': 'M3 5v15h18M5 13l5-3 4 1 7-6M5 13l5 2 4-1 7 3M5 13h16', simple: 'M5 6h14M5 12h14M5 18h8', overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z', history: 'M3 12a9 9 0 1 0 3-6.7M3 4v4h4M12 7v5l3 2', 'net-position': 'M4 12h16M12 4v16', risk: 'm12 3 9 17H3l9-17Zm0 6v5m0 3v1', recommendations: 'm4 17 6-6 4 3 6-10M15 4h5v5', discovery: 'm16 16 5 5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0', cookbook: 'M4 3h16v18H4zM9 3v18M13 8h3m-3 5h3', savings: 'M4 17h16M5 12h14M7 7h10', pegged: 'M9 15a4 4 0 1 1 0-8M15 9a4 4 0 1 1 0 8M8 12h8', alerts: 'M5 10a7 7 0 0 1 14 0v7l2 2H3l2-2v-7Zm5 12h4' };
function Icon({ section }: {
    section: Section;
}) { return <svg aria-hidden="true" width="19" height="19" viewBox="0 0 24 24" fill="none"><path d={paths[section]} stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round"/></svg>; }
export function AppShell({ active, onSection, toolbar, children }: {
    active: Section;
    onSection: (s: Section) => void;
    toolbar: ReactNode;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(false), dialog = useRef<HTMLDialogElement>(null), trigger = useRef<HTMLButtonElement>(null);
    useEffect(() => { if (open)
        dialog.current?.showModal();
    else
        dialog.current?.close(); }, [open]);
    const nav = (mobile = false) => <nav className="institutional-nav" aria-label={mobile ? 'Mobile dashboard sections' : 'Dashboard sections'}>{groups.map(([label, sections]) => <div key={label} role="group" aria-label={label}><p>{label}</p>{sections.filter(s => s !== 'prediction-markets' || import.meta.env.VITE_PREDICTION_MARKETS_ENABLED !== 'false').map(s => <button key={s} type="button" aria-pressed={s === active} aria-controls={panels[s]} onClick={() => { onSection(s); setOpen(false); }}><Icon section={s}/>{sectionNames[s]}</button>)}</div>)}</nav>;
    const brand = <a className="brand" href={import.meta.env.BASE_URL} aria-label="DeFiMon home"><img className="brand-mark" src={import.meta.env.BASE_URL + 'favicon.svg'} width="34" height="34" alt="" />DeFiMon</a>;
    return <div className="institutional"><a className="skip-link" href="#workspace-content">Skip to content</a><aside className="institutional-sidebar">{brand}{nav()}<div className="sidebar-note"><span className="workspace-dot"/> Institutional view<small>Read-only portfolio intelligence</small></div></aside><div className="institutional-workspace"><header className="institutional-topbar"><button className="secondary menu-trigger" type="button" aria-label="Open navigation" aria-haspopup="dialog" ref={trigger} onClick={() => setOpen(true)}>☰</button>{toolbar}</header><main id="workspace-content" tabIndex={-1}><div className="workspace-heading"><div><p className="workspace-kicker">{active === 'prediction-markets' ? 'RESEARCH' : 'PORTFOLIO INTELLIGENCE'}</p><h1>{sectionNames[active]}</h1></div><span className="institutional-label">Institutional view</span></div>{children}<footer><span>DeFiMon · On-chain portfolio intelligence</span><span>Estimates can change. This monitor does not prevent liquidation. <CookieSettingsButton/> <a className="text-button" href={`${import.meta.env.BASE_URL}privacy.html`}>Privacy policy</a></span></footer></main></div><dialog ref={dialog} className="navigation-drawer" aria-label="Dashboard navigation" onCancel={() => setOpen(false)} onClose={() => { setOpen(false); trigger.current?.focus(); }}><div className="drawer-heading">{brand}<button type="button" className="secondary" aria-label="Close navigation" onClick={() => setOpen(false)}>×</button></div>{nav(true)}</dialog></div>;
}
