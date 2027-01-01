import { useEffect, useRef, useState } from 'react';
import { apiUrl } from './api';
import { CookieSettingsButton } from './ConsentBanner';
import { tellArrival } from './count-page';
import { MARKET_OUTLOOK, MARKET_REPORT, type ReportLink } from './market-report';
import { SignInButton } from './SignIn';
import { rememberOffer } from './report-offer';
import { useOwner, walletFetch } from './sign-in';
import './styles/institutional.css';
import './styles/market-outlook.css';
/**
 * app.sberex.com/marketoutlook (docs/website/market-outlook.md): the yearly report in exchange for a sign-in with a wallet. After that
 * the download starts and `onDone` opens the Simple view of the wallet.
 */
const BASE = import.meta.env.BASE_URL, short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;
const inside = ['Price ranges for the end of each quarter of 2027', 'What it would take for Bitcoin to reach $100,000', 'Why Ethereum got busier while Ether fell', 'How the method did in nine past years, and where it was wrong'];

export function MarketOutlookPage({ onDone }: { onDone: (address: string, link: string) => void }) {
  const { ready, others } = useOwner(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState(''), gone = useRef(false);
  useEffect(() => { gone.current = false; rememberOffer(); const before = document.title; document.title = `${MARKET_REPORT.title} · DeFiMon`; return () => { gone.current = true; document.title = before; }; }, []);
  async function get(address: string) {
    setBusy(true); setProblem(''); tellArrival(address, 'wallet');
    try {
      const r = await walletFetch(address, `/api/market-report/${address}`, { cache: 'no-store' }), body = await r.json().catch(() => ({})) as Partial<ReportLink> & { error?: string };
      if (gone.current) return; if (!r.ok || !body.path) throw new Error(r.status === 401 ? 'Your sign-in has ended. Sign in again to get the report.' : body.error);
      const link = apiUrl(body.path), a = document.createElement('a'); a.href = link; a.download = MARKET_REPORT.file; document.body.append(a); a.click(); a.remove();
      onDone(address, link);
    } catch (e) { if (!gone.current) { setBusy(false); setProblem(e instanceof Error && e.message && !/fetch/i.test(e.message) ? e.message : 'The report can’t be downloaded right now. Try again in a few minutes.'); } }
  }
  // The newest sign-in stands last.
  const last = others.at(-1);
  return <div className="institutional market-outlook"><header><a className="brand" href={BASE} aria-label="DeFiMon home"><img className="brand-mark" src={`${BASE}favicon.svg`} width="34" height="34" alt="" />DeFiMon</a></header>
    <main><div className="market-outlook-offer">
      <img className="market-outlook-cover" src={`${BASE}market-report/cover.webp`} width={720} height={1018} alt="Cover of the report: a Bitcoin sun sets over the sea beside a sailing boat shaped like the Ether logo" />
      <div className="market-outlook-text"><p className="workspace-kicker">MARKET RESEARCH · 1 JANUARY 2027</p><h1>{MARKET_REPORT.title}</h1>
        <p className="market-outlook-lead">Can a rebound erase the losses of 2026? A free {MARKET_REPORT.pages}-page report (PDF).</p>
        <ul>{inside.map(line => <li key={line}>{line}</li>)}</ul>
        <div className="market-outlook-action">{busy ? <p role="status">Preparing your report…</p> : ready && <>{last && <button type="button" className="sign-in-button" onClick={() => { void get(last); }}>Get the report with {short(last)}</button>}
          {/* One and the same button before and after a sign-in: its window is still open when `last` changes, and must not be closed by that. */}
          <SignInButton key="sign-in" address={null} label={last ? 'Use another wallet' : 'Sign in with wallet to get the report'} page={{ path: `/${MARKET_OUTLOOK}`, name: MARKET_OUTLOOK, onSignedIn: address => { void get(address); } }} /></>}</div>
        {problem && <p role="alert" className="error">{problem}</p>}
        <p>You sign a short text to show that the wallet is yours. It is not a transaction, costs nothing and moves no coins. Then the download starts, and DeFiMon shows you your wallet in plain words.</p>
        <p className="market-outlook-small">DeFiMon saves the address of your wallet, that it came from this page and what led you here. Lending positions with a high return may appear in the public Cookbook with the address. <a href={`${BASE}privacy.html`}>Privacy policy</a></p>
        <p className="market-outlook-small">The forecasts are estimates of a model and can be wrong. Not financial advice. <CookieSettingsButton /></p></div>
    </div></main></div>;
}
