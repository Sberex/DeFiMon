import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { Section } from './components/institutional/AppShell';
import { useExits } from './ExitCheck';
import { loadWalletMonths } from './load-wallet-months';
import { lossSummary } from './losses';
import type { MonthlyInterest } from './monthly-interest';
import { about, change, dangers, leftOut, missing, past, places, roughStart, share, signed, whatIfs, whole, worth, type Line, type Past } from './simple-view';
import { ProtocolIcons, sberexViewNote } from './SupportedProtocols';
import type { Portfolio } from './types';
import { usePendleBases } from './use-pendle-bases';
import './styles/simple.css';

type History = { state: 'loading' | 'none' | 'error' } | { state: 'ready'; past: Past };
/** The saved history of this wallet. A wallet without one still gets an answer, from today's rates. */
function useHistory(address: string | null): History {
  const [history, setHistory] = useState<History>({ state: 'loading' });
  useEffect(() => {
    if (!address) { setHistory({ state: 'none' }); return; }
    const c = new AbortController(); setHistory({ state: 'loading' });
    loadWalletMonths(address, c.signal).then(report => { const p = report && past(report); setHistory(p ? { state: 'ready', past: p } : { state: 'none' }); }).catch(() => { if (!c.signal.aborted) setHistory({ state: 'error' }); });
    return () => c.abort();
  }, [address]);
  return history;
}
const tone = (n: number) => n < 0 ? 'simple-down' : undefined;

export interface SimpleViewProps { /** Without Bad debt, as in net value. */ portfolio: Portfolio; netValue: number | null; interest: MonthlyInterest | null; demo: boolean; /** Rewards change the portfolio once more, so the ways out are tested after them. */ settled: boolean; onSection: (section: Section) => void }
/** Four questions on one page (Manifest, "What people see"). The detailed pages are one click away. */
export function SimpleView({ portfolio, netValue, interest, demo, settled, onSection }: SimpleViewProps) {
  /** Its income is not read, so nothing is said about whether the income pays for the risk. */
  const exchange = !!portfolio.hyperliquid?.accounts.length;
  const [expert, setExpert] = useState(false), [picked, setPicked] = useState(0);
  const bases = usePendleBases(portfolio), history = useHistory(demo ? null : portfolio.address), exits = useExits(portfolio, !demo && settled);
  const s = useMemo(() => netValue !== null && netValue > 0 ? lossSummary(portfolio, netValue, bases) : null, [portfolio, netValue, bases]);
  const found = useMemo(() => s ? dangers(s, exits.summary) : [], [s, exits.summary]), ask = useMemo(() => s ? whatIfs(s) : null, [s]), rows = useMemo(() => s ? places(portfolio, s) : [], [portfolio, s]);
  const left = missing(portfolio), term = (text: string) => expert && text ? <small className="simple-term">{text}</small> : null, go = (section: Section, text: string) => <button type="button" className="text-button" onClick={() => onSection(section)}>{text}</button>;
  const p = history.state === 'ready' ? history.past : null, now = ask?.cases[Math.min(picked, ask.cases.length - 1)], moved = p && netValue !== null && Math.abs(netValue - p.closing) > Math.max(100, netValue / 100);
  const line = (l: Line) => <li key={l.name}><span>{l.name}{term(l.term)}{l.note && <small>{l.note}</small>}</span><strong>{signed(l.usd)}</strong></li>;
  const figure = (name: string, exact: string, value: ReactNode, tone?: string) => <div><span>{name}{term(exact)}</span><strong className={tone}>{value}</strong></div>;
  const testing = !demo && !exits.summary && (exits.busy || !settled), untested = !demo && !testing && exits.coins > 0 && !exits.summary;
  return <section className="simple-view" aria-label="Sberex view">
    <div className="simple-head"><h2>Your money in short</h2><button type="button" role="switch" aria-checked={expert} className="simple-switch" onClick={() => setExpert(!expert)}><i aria-hidden="true" />Expert words</button></div>
    <p className="simple-quiet">{sberexViewNote}</p>
    <section className="simple-have" aria-label="You have">
      <div><h3>You have{term('Net value')}</h3><strong className="simple-large">{netValue === null ? 'Not known' : whole(netValue)}</strong>
        {p && <p>{change(p)}</p>}{p?.apart && <p>{leftOut(p)}</p>}{p?.rough && <p>{roughStart(p)}</p>}{moved && <p>At the last history update it was {whole(p.closing)}.</p>}{left && <p>{left}</p>}</div>
      <div><h3>Why it changed</h3>{p ? <><ul>{p.why.map(line)}</ul>{go('history', 'See every line')}</> : <p role="status">{history.state === 'loading' ? 'Reading the history…' : history.state === 'error' ? 'The history could not be read right now.' : demo ? 'An example has no history.' : <>There is no history of this wallet yet. {go('history', 'Start one')}</>}</p>}</div>
    </section>
    <section className="simple-card" aria-label="Is it earning?"><h3>Is it earning?</h3>
      {p ? <><div className="simple-figures">{figure('Earned', 'Operating income', whole(p.earned))}{figure('Paid in costs', 'Operating expenses', whole(p.costs))}{figure('You keep', 'Net operating income', whole(p.keep), p.keep < 0 ? 'simple-down' : 'simple-up')}</div>
        <p>{p.aYear !== null && p.aYear > 0 && `At this pace you keep about ${about(p.aYear)} a year${p.rewards >= 1 && p.keep > 0 ? `, and ${p.keep - p.rewards > 0 ? about((p.keep - p.rewards) * 365 / p.days) : 'nothing'} without rewards` : ''}. `}{p.aYear !== null && s && !exchange && worth(p.aYear, s.usual.value)}</p><p className="simple-quiet">{exchange && !p.exchange && 'Hyperliquid is not in the history yet. '}{p.exchange ? 'What Hyperliquid made or lost and price changes' : 'Price changes'} are not in here. They are under “Why it changed”.</p></>
        : history.state === 'loading' ? <p role="status">Reading the history…</p>
        : interest && interest.nplUsd !== null ? <><div className="simple-figures">{figure('Earns a month', 'Operating income', interest.earnedUsd === null ? 'Not known' : whole(interest.earnedUsd))}{figure('Costs a month', 'Operating expenses', interest.paidUsd === null ? 'Not known' : whole(interest.paidUsd))}{figure('You keep a month', 'Net operating income', whole(interest.nplUsd), interest.nplUsd < 0 ? 'simple-down' : 'simple-up')}</div>
          <p>This is what today’s rates bring, not what you have earned. {exchange ? 'What Hyperliquid pays or costs is not in here.' : s && worth(interest.nplUsd * 12, s.usual.value)}</p></> : <p>The rates could not be read, so this is not known.</p>}
    </section>
    <section className="simple-card" aria-label="What could go wrong?"><h3>What could go wrong?</h3>
      {!s ? <p>Without a net value this can’t be calculated.</p> : <><p className="simple-quiet">{found.length > 1 ? `The ${found.length === 2 ? 'two' : 'three'} biggest dangers now, largest first. They can overlap, so don’t add them up.` : found.length ? 'The biggest danger now.' : `No danger that costs ${whole(Math.max(1000, s.netValue / 100))} or more was found. That doesn’t mean there is none.`}</p>
        {found.map(d => <article key={d.id}><div className="simple-row"><h4>{d.title}</h4><strong className="simple-down">{whole(d.usd)}</strong></div>{term(d.term)}<p className="simple-quiet">{d.lead}</p><p>{d.text}</p><details><summary>What would help</summary><p>{d.help}</p></details></article>)}
        {testing && <p role="status" className="simple-quiet">Testing how fast your coins can be sold…</p>}{untested && <p role="status" className="simple-quiet">How fast your coins can be sold could not be tested right now.</p>}
        {s.unknown > 0 && <p className="simple-quiet">{s.unknown === 1 ? 'One position or coin has' : `${s.unknown} positions or coins have`} no readable price or debt. Nothing here covers {s.unknown === 1 ? 'it' : 'them'}.</p>}{go('risk', 'See all risks')}</>}
    </section>
    {s && ask && now && <section className="simple-card" aria-label="What if prices fall?"><h3>{ask.question}{term('Stress test')}</h3>
      <div className="simple-picks" role="group" aria-label={ask.question}>{ask.cases.map((c, i) => <button type="button" key={c.name} aria-pressed={c === now} onClick={() => setPicked(i)}>{c.name}</button>)}</div>
      <div aria-live="polite"><div className="simple-row"><strong className="simple-left">You would have {whole(s.netValue - now.loss)}</strong><span className={tone(-now.loss)}>{whole(now.loss)} less, or {share(now.loss / s.netValue)}</span></div>
        <div className="simple-bar" aria-hidden="true"><i style={{ width: `${Math.max(1, (1 - now.loss / s.netValue) * 100)}%` }} /></div><p>{now.note}</p></div>
      <p className="simple-quiet">If you did nothing, and the lender’s price fell too.</p></section>}
    {rows.length > 0 && <details className="simple-card simple-places"><summary><h3>Where is the money?</h3></summary><ul>{rows.map(r => <li key={r.key}><span><b>{r.name}</b><small>{r.where}</small></span><span><b>{whole(r.own)} is yours</b>{r.room && <small>{r.room}</small>}{term(r.term)}</span></li>)}</ul>{go('overview', 'See every position in detail')}</details>}
    <ProtocolIcons />
    <p className="simple-quiet">{demo ? 'An example with made-up amounts.' : `Checked on ${new Date(portfolio.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}.`} Possible losses are estimates, not forecasts. “Forced sale” means the lender sells your coins to get its loan back.</p>
  </section>;
}
