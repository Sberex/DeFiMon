import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import parameters from '../config/config.json' with { type: 'json' };
import { parseSetting, sameSetting, settingGroups, settingText, type AdminService, type AdminSettings, type AdminUsage, type AdminWallet, type AdminWallets, type SettingChange, type SettingRow, type SettingValue } from './admin';
import { wayName } from './arrival';
import { broughtBy, moreAbout, featureRows, figures, lastByPeople, ranked, standsOut, walletLists, type Figures, type Row } from './admin-figures';
import { NOT_COUNTED } from './count-page';
import { PostLink } from './PostLink';
import { SignInButton } from './SignIn';
import { signOut, useOwner, walletFetch } from './sign-in';
import type { UnsupportedProtocolsFile } from './unsupported-protocols';
import { UnsupportedProtocols } from './UnsupportedProtocols';
import { sourceNames } from './usage';
import './styles/institutional.css';
import './styles/admin.css';
/**
 * app.sberex.com/admin (docs/website/admin.md): how DeFiMon is used, who comes, what fails, and its settings. The server answers only the
 * wallets it knows (server/admin.ts). For everybody else this page is a sign-in button and nothing more.
 */
const BASE = import.meta.env.BASE_URL, short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`, count = (n: number) => n.toLocaleString('en-US');
const date = (iso: string) => new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const dateTime = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
const time = (iso: string) => `${new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })} GMT`;
const AWAY = 'DeFiMon could not be reached. Try again in a minute.';
class Refused extends Error { constructor(message: string, readonly status: number) { super(message); } }
async function ask<T>(wallet: string, path: string, body?: unknown): Promise<T> {
  let r: Response; try { r = await walletFetch(wallet, `/api/admin/${path}`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }); } catch { throw new Refused(AWAY, 0); }
  const json = await r.json().catch(() => null) as T & { error?: string } | null; if (!r.ok || !json) throw new Refused(json?.error ?? AWAY, r.status); return json;
}
const said = (e: unknown) => e instanceof Error ? e.message : AWAY;
/** Reads one part of the page, and again when `round` changes. What was read before stays on the screen meanwhile. */
function usePart<T>(wallet: string, path: string, round: number) {
  const [data, setData] = useState<T | null>(null), [problem, setProblem] = useState('');
  useEffect(() => { let here = true; setProblem(''); ask<T>(wallet, path).then(d => { if (here) setData(d); }, e => { if (here) setProblem(said(e)); }); return () => { here = false; }; }, [wallet, path, round]);
  return { data, setData, problem };
}
const Problem = ({ text }: { text: string }) => text ? <p role="alert" className="error">{text}</p> : null;
const Waiting = ({ part, name }: { part: { data: unknown; problem: string }; name: string }) => part.problem ? <Problem text={part.problem} /> : part.data ? null : <p role="status">Loading {name}…</p>;

const TABS = { usage: 'Usage', sources: 'Sources', wallets: 'Wallets', improve: 'What to improve', protocols: 'Protocols', settings: 'Settings', server: 'Server' } as const;
type Tab = keyof typeof TABS;
const tabNow = (): Tab => { const t = window.location.hash.slice(1); return Object.hasOwn(TABS, t) ? t as Tab : 'usage'; };

export function AdminPage() {
  const { ready, others } = useOwner(null), [wallet, setWallet] = useState<string | null>(null), [refused, setRefused] = useState<string[]>([]), [problem, setProblem] = useState(''), [round, setRound] = useState(0), list = others.join();
  useEffect(() => { const before = document.title; document.title = 'Admin · DeFiMon'; return () => { document.title = before; }; }, []);
  // Only the server knows which wallet opens the page, so each one signed in here is tried, the newest first.
  useEffect(() => {
    if (!ready) return; let here = true; const wallets = list ? list.split(',').reverse() : []; setProblem('');
    if (wallet && wallets.includes(wallet)) return; setWallet(null);
    void (async () => {
      const no: string[] = [];
      for (const w of wallets) { try { await ask(w, 'open'); if (here) { setWallet(w); try { localStorage.setItem(NOT_COUNTED, '1'); } catch { /* Visits of this browser are counted then. */ } } return; } catch (e) { const status = e instanceof Refused ? e.status : 0; if (!here) return; if (status === 403) no.push(w); else if (status !== 401) { setProblem(said(e)); return; } } }
      if (here) setRefused(no);
    })();
    return () => { here = false; };
  }, [ready, list, round, wallet]);
  return <div className="institutional admin-page"><header><a className="brand" href={BASE} aria-label="DeFiMon home"><img className="brand-mark" src={`${BASE}favicon.svg`} width="34" height="34" alt="" />DeFiMon</a>
    {wallet && <span className="admin-who">Signed in with {short(wallet)} <button type="button" className="text-button" onClick={() => { void signOut(wallet); }}>Sign out</button></span>}</header>
    <main>{wallet ? <Admin wallet={wallet} /> : <section className="owner-bar closed-page" aria-label="Sign in"><h1>Admin</h1>
      {problem ? <><Problem text={problem} /><button type="button" className="secondary" onClick={() => setRound(n => n + 1)}>Try again</button></>
        : !ready || (list && refused.join() !== list.split(',').reverse().join()) ? <p role="status">Loading…</p>
          : <><p className="sign-in-first">{refused.length ? `You are signed in with ${refused.map(short).join(', ')}. This page is not for this wallet.` : 'Sign in to see this page.'}</p><SignInButton key="sign-in" address={null} label={refused.length ? 'Use another wallet' : undefined} page={{ path: '/admin', name: 'admin', onSignedIn: () => setRound(n => n + 1) }} /></>}</section>}</main></div>;
}

function Admin({ wallet }: { wallet: string }) {
  const [tab, setTab] = useState<Tab>(tabNow), [round, setRound] = useState(0), [period, setPeriod] = useState(30), [withOurs, setWithOurs] = useState(false), buttons = useRef<Partial<Record<Tab, HTMLButtonElement | null>>>({});
  const usage = usePart<AdminUsage>(wallet, 'usage', round), wallets = usePart<AdminWallets>(wallet, 'wallets', round);
  useEffect(() => { const change = () => setTab(tabNow()); window.addEventListener('hashchange', change); return () => window.removeEventListener('hashchange', change); }, []);
  const open = (t: Tab) => { setTab(t); window.history.replaceState(null, '', `#${t}`); };
  const keys = (e: KeyboardEvent) => { const all = Object.keys(TABS) as Tab[], step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!step) return; e.preventDefault(); const next = all[(all.indexOf(tab) + step + all.length) % all.length]!; open(next); buttons.current[next]?.focus(); };
  const f = useMemo(() => usage.data && wallets.data ? figures(usage.data, wallets.data.wallets, period, withOurs) : null, [usage.data, wallets.data, period, withOurs]);
  return <><div className="admin-heading"><h1>Admin</h1><button type="button" className="secondary" onClick={() => setRound(n => n + 1)}>Refresh</button></div>
    <div className="admin-tabs" role="tablist" aria-label="Admin" onKeyDown={keys}>{(Object.keys(TABS) as Tab[]).map(t => <button key={t} ref={b => { buttons.current[t] = b; }} type="button" role="tab" id={`tab-${t}`} aria-selected={tab === t} aria-controls="admin-panel" tabIndex={tab === t ? 0 : -1} onClick={() => open(t)}>{TABS[t]}</button>)}</div>
    <div id="admin-panel" role="tabpanel" aria-labelledby={`tab-${tab}`}>
      {(tab === 'usage' || tab === 'sources' || tab === 'improve') && <div className="admin-filters"><label>Period<select value={period} onChange={e => setPeriod(Number(e.target.value))}>{[7, 30, 90].map(n => <option key={n} value={n}>Last {n} days</option>)}</select></label>
        {tab === 'usage' && <label className="admin-check"><input type="checkbox" checked={withOurs} onChange={e => setWithOurs(e.target.checked)} />Count wallets from our own tests too</label>}</div>}
      {tab === 'usage' && (f ? <Usage f={f} period={period} saved={usage.data!.saved} /> : <><Waiting part={usage} name="the counts" /><Waiting part={wallets} name="the wallets" /></>)}
      {tab === 'sources' && (f ? <Sources f={f} /> : <><Waiting part={usage} name="the counts" /><Waiting part={wallets} name="the wallets" /></>)}
      {tab === 'wallets' && (wallets.data ? <Wallets data={wallets.data} /> : <Waiting part={wallets} name="the wallets" />)}
      {tab === 'improve' && (f ? <Improve f={f} wallet={wallet} round={round} onProtocols={() => open('protocols')} /> : <><Waiting part={usage} name="the counts" /><Waiting part={wallets} name="the wallets" /></>)}
      {tab === 'protocols' && <Protocols wallet={wallet} round={round} />}
      {tab === 'settings' && <Settings wallet={wallet} round={round} />}
      {tab === 'server' && <Server wallet={wallet} round={round} storage={wallets.data?.storage} />}
    </div></>;
}

function Tile({ name, n, before = null, period, note }: { name: string; /** Null when it is not known. */ n: number | null; before?: number | null; period?: number; note: string }) {
  const change = before === null || n === null ? null : n - before;
  return <div className="admin-tile"><span>{name}</span><strong>{n === null ? '—' : count(n)}</strong>{change !== null && <b>{change > 0 ? '+' : change < 0 ? '−' : '±'}{count(Math.abs(change))} against the {period} days before</b>}<small>{note}</small></div>;
}
const Card = ({ title, note, children }: { title: string; note?: string; children: ReactNode }) => <section className="admin-card" aria-label={title}><h2>{title}</h2>{note && <p>{note}</p>}{children}</section>;
/** Parts of a whole, largest first, each with its number beside the bar, so no number hides behind a pointer. */
function Bars({ rows, empty, most = 10 }: { rows: Row[]; empty: string; most?: number }) {
  const [all, setAll] = useState(false), top = rows[0]?.n ?? 0, shown = all ? rows : rows.slice(0, most);
  if (!rows.length) return <p className="admin-empty">{empty}</p>;
  return <><ul className="admin-bars">{shown.map(r => <li key={r.name}><span>{r.name}</span><i aria-hidden="true"><em style={{ width: `${Math.max(1, r.n / top * 100)}%` }} /></i><b>{count(r.n)}</b></li>)}</ul>{rows.length > most && <button type="button" className="text-button" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${rows.length}`}</button>}</>;
}
/** One column for each day. The day and its number stand under the chart for the column that is pointed at or chosen with the keyboard. */
function Columns({ rows, what }: { rows: Figures['perDay']; what: string }) {
  const [at, setAt] = useState<number | null>(null), most = Math.max(...rows.map(r => r.n)), step = most <= 4 ? 1 : [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000].find(s => most / s <= 4) ?? Math.ceil(most / 4), top = Math.max(step, Math.ceil(most / step) * step), ticks = Array.from({ length: top / step + 1 }, (_, i) => i * step);
  // A narrow screen gets a narrower drawing, so that its words stay large enough to read.
  const W = window.matchMedia('(max-width: 640px)').matches ? 340 : 640, H = W === 340 ? 170 : 200, left = 38, slot = (W - left) / rows.length, wide = Math.min(24, Math.max(2, slot - 2)), y = (n: number) => H - n / top * (H - 12), said = at === null ? null : rows[at];
  const column = (n: number, i: number) => { const x = left + i * slot + (slot - wide) / 2, r = Math.min(4, wide / 2, H - y(n)); return `M${x} ${H}V${y(n) + r}q0 ${-r} ${r} ${-r}h${wide - 2 * r}q${r} 0 ${r} ${r}V${H}z`; };
  const label = [0, Math.floor((rows.length - 1) / 2), rows.length - 1], day = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return <figure className="admin-columns"><svg viewBox={`0 0 ${W} ${H + 24}`} role="img" tabIndex={0} aria-label={`${what} each day, ${count(rows.reduce((n, r) => n + r.n, 0))} together. Use the arrow keys to read one day.`}
    onKeyDown={e => { const go = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (go) { e.preventDefault(); setAt(Math.min(rows.length - 1, Math.max(0, (at ?? (go > 0 ? -1 : rows.length)) + go))); } }} onPointerLeave={() => setAt(null)} onBlur={() => setAt(null)}>
    {ticks.map(t => <g key={t}><line x1={left} x2={W} y1={y(t)} y2={y(t)} className="grid" /><text x={left - 8} y={y(t) + 4} textAnchor="end">{count(t)}</text></g>)}
    {rows.map((r, i) => <g key={r.day}>{r.n > 0 && <path d={column(r.n, i)} className={at === i ? 'column on' : 'column'} />}<rect x={left + i * slot} y={0} width={slot} height={H} fill="transparent" onPointerEnter={() => setAt(i)} onPointerDown={() => setAt(i)} /></g>)}
    {label.map((i, k) => <text key={i} x={left + (i + 0.5) * slot} y={H + 18} textAnchor={k === 0 ? 'start' : k === 2 ? 'end' : 'middle'}>{day(rows[i]!.day)}</text>)}</svg>
    <figcaption aria-live="polite">{said ? <><strong>{count(said.n)}</strong> on {date(said.day)}</> : 'Point at a column to read its day.'}</figcaption>
    <details><summary>As a table</summary><div className="table-wrap"><table><thead><tr><th scope="col">Day</th><th scope="col">{what}</th></tr></thead><tbody>{[...rows].reverse().filter(r => r.n).map(r => <tr key={r.day}><td>{date(r.day)}</td><td>{count(r.n)}</td></tr>)}</tbody></table></div></details></figure>;
}
function Usage({ f, period, saved }: { f: Figures; period: number; saved: boolean }) {
  return <>{!saved && <p className="notice" role="status">New counts could not be saved to Google Drive yet. They are lost if the server restarts now.</p>}
    {f.countedFrom ? <p className="notice" role="status">Visits, pages and returns are counted since {date(f.countedFrom)}. New wallets are known since 29 December 2026.</p> : !f.visits && !f.pages.length && <p className="notice" role="status">Visits, pages and returns have no counts in this period yet. New wallets are known since 29 December 2026.</p>}
    <div className="admin-tiles"><Tile name="Visits" n={f.visits} before={f.visitsBefore} period={period} note="Times the website was opened, without this browser" />
      <Tile name="New wallets" n={f.newWallets} before={f.newBefore} period={period} note="Reached DeFiMon for the first time" />
      <Tile name="Wallets checked" n={f.checked} before={null} period={period} note="Different wallets, old and new" />
      <Tile name="Came back" n={f.back} before={f.backBefore} period={period} note="Checked again on a later day, once a day for each wallet" /></div>
    <div className="admin-grid"><Card title="New wallets each day">{f.newWallets ? <Columns rows={f.perDay} what="New wallets" /> : <p className="admin-empty">No new wallets in this period.</p>}</Card>
      <Card title="Where new wallets came from" note="Your own checks are left out in each browser in which you have opened this page."><Bars rows={f.bySource} empty="No new wallets in this period." /></Card>
      <Card title="Pages people opened"><Bars rows={f.pages} empty="Nothing counted in this period yet." /></Card>
      <Card title="What led people here" note="Visits. The tab Sources shows which of them brought wallets."><Bars rows={f.from} empty="Nothing counted in this period yet." /></Card></div></>;
}

const share = (n: number, of: number) => <>{count(n)}{of > 0 && n > 0 && <small> {Math.round(n / of * 100)}%</small>}</>;
function Sources({ f }: { f: Figures }) {
  const known = f.ways.length > 0;
  return <><Card title="What brings people" note="Visits are counted when the website opens. A new wallet counts for what led its first visitor here, and “Came back” means that people checked it again on a later day.">{known ? <div className="table-wrap admin-table admin-brought"><table><caption className="sr-only">What brings people</caption><thead><tr><th scope="col">What led here</th><th scope="col" className="n">Visits</th><th scope="col" className="n">New wallets</th><th scope="col" className="n">Came back</th><th scope="col" className="n">Use alerts or History</th></tr></thead>
      <tbody>{f.ways.map(r => <tr key={r.name}><td>{r.name}</td><td className="n">{r.visits === null ? '—' : count(r.visits)}</td><td className="n">{count(r.wallets)}</td><td className="n">{share(r.back, r.wallets)}</td><td className="n">{share(r.on, r.wallets)}</td></tr>)}</tbody></table></div> : <p className="admin-empty">Nothing counted in this period yet.</p>}</Card>
    <div className="admin-grid"><Card title="First page they opened" note="Of the visitors who brought a new wallet."><Bars rows={f.landings} empty="Not known for any new wallet in this period yet." /></Card>
      <Card title="How they gave the address" note="A link with the address in it was often sent by somebody who uses DeFiMon."><Bars rows={f.hows} empty="Not known for any new wallet in this period yet." /></Card></div>
    <Card title="Make a link for a post" note="Most apps don’t say that they led somebody here. A link made here does: its visits and wallets get a row of their own above."><PostLink /></Card></>;
}

type WalletSort = 'first' | 'last';
function Wallets({ data }: { data: AdminWallets }) {
  const [source, setSource] = useState('people'), [query, setQuery] = useState(''), [sort, setSort] = useState<WalletSort>('last'), [most, setMost] = useState(50);
  const n = useMemo(() => Object.fromEntries(Object.entries(walletLists).map(([name, has]) => [name, data.wallets.filter(has).length])) as Record<keyof typeof walletLists, number>, [data]), unknown = useMemo(() => data.wallets.filter(w => !w.firstSeen && !w.checkedFrom).length, [data]);
  const rows = useMemo(() => {
    const q = query.trim().toLowerCase(), when = (w: AdminWallet) => sort === 'first' ? w.firstSeen?.at ?? '' : (source === 'people' ? lastByPeople(w) : null) ?? w.lastCheckedAt;
    return data.wallets.filter(w => (source in walletLists ? walletLists[source as 'all'](w) : w.firstSeen?.from === source || w.checkedFrom?.[source as 'web']) && (!q || w.address.includes(q))).sort((a, b) => when(b).localeCompare(when(a)) || a.address.localeCompare(b.address));
  }, [data, source, query, sort]);
  const head = (id: WalletSort, name: string) => <th scope="col" aria-sort={sort === id ? 'descending' : undefined}><button type="button" className="admin-sort" onClick={() => setSort(id)}>{name}{sort === id && <span aria-hidden="true"> ↓</span>}</button></th>;
  return <><section className="admin-tiles admin-six" aria-label="Saved wallets"><Tile name="Saved wallets" n={n.all} note={`${count(unknown)} from the time before sources were noted`} />
      <Tile name="Only our tests and your checks" n={n.ours} note="Nobody else has checked these" />
      <Tile name="With History rebuild" n={n.history} note="History is rebuilt every day" />
      <Tile name="Signed in" n={n.signed} note={data.choicesRead ? 'At least once. Sign-ins before 2 January 2027 are only partly known' : 'Some may be missing: a part of the sign-ins could not be read right now'} />
      <Tile name="Signed in, History and Alerts closed" n={data.choicesRead ? n.closed : null} note={data.choicesRead ? 'The owner chose “Only me”' : 'Could not be read right now'} />
      <Tile name="With alerts" n={n.alerts} note="At least one Telegram alert is on" /></section>
    <div className="admin-filters"><label>Show<select value={source} onChange={e => { setSource(e.target.value); setMost(50); }}><option value="people">Checked by people</option>{(['web', 'marketoutlook', 'claude', 'chatgpt', 'other'] as const).map(s => <option key={s} value={s}>{sourceNames[s]}</option>)}<option value="history">With History rebuild</option><option value="signed">Signed in</option><option value="closed">History and Alerts closed</option><option value="alerts">With alerts</option><option value="ours">Only our tests and your checks</option><option value="all">All</option></select></label>
      <label>Address<input value={query} onChange={e => setQuery(e.target.value)} placeholder="0x…" autoCapitalize="none" spellCheck={false} /></label></div>
    <p role="status">{count(rows.length)} {rows.length === 1 ? 'wallet' : 'wallets'}{rows.length > 0 && '. Times are in GMT.'}</p>
    {rows.length > 0 && <div className="table-wrap admin-table"><table><caption className="sr-only">Saved wallets</caption><thead><tr><th scope="col">Wallet</th>{head('first', 'First seen')}<th scope="col">Came from</th>{head('last', 'Last check')}<th scope="col">Checked from</th><th scope="col">Turned on</th></tr></thead>
      <tbody>{rows.slice(0, most).map(w => <tr key={w.address}><td><a href={`${BASE}?wallet=${w.address}`} target="_blank" rel="noreferrer" title={w.address}><code>{short(w.address)}</code></a>{w.signedInAt && <small>Signed in {dateTime(w.signedInAt)}</small>}</td><td className="when">{w.firstSeen ? dateTime(w.firstSeen.at) : 'Not noted'}</td><td>{w.firstSeen ? <>{broughtBy(w.firstSeen)}{w.firstSeen.came && <small>{moreAbout(w.firstSeen)}</small>}</> : 'Not noted'}</td><td className="when">{dateTime((source === 'people' ? lastByPeople(w) : null) ?? w.lastCheckedAt)}</td>
        <td>{w.checkedFrom ? Object.entries(w.checkedFrom).sort((a, b) => b[1].localeCompare(a[1])).map(([s, at]) => <span key={s} className="admin-source" title={time(at)}>{sourceNames[s as 'web']}</span>) : 'Not noted'}{w.ways && (w.ways.length > 1 || w.ways[0]!.days > 1) && <small>{w.ways.map(x => `${x.from === 'web' || x.from === 'marketoutlook' ? wayName(x.came) : sourceNames[x.from as 'web']}: ${x.days} ${x.days === 1 ? 'day' : 'days'}`).join(' · ')}</small>}</td><td>{[w.history && 'History', w.alerts && 'Alerts', w.closed && 'Only me'].filter(Boolean).join(', ') || '—'}</td></tr>)}</tbody></table></div>}
    {rows.length > most && <button type="button" className="secondary" onClick={() => setMost(most + 100)}>Show 100 more</button>}</>;
}

const usd = (v: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(v), seconds = (n: number | null) => n === null ? '—' : `${n < 10 ? n.toFixed(1) : Math.round(n)} s`;
const useProtocols = (wallet: string, round: number) => usePart<UnsupportedProtocolsFile>(wallet, 'protocols', round);
function Protocols({ wallet, round }: { wallet: string; round: number }) { const part = useProtocols(wallet, round); return <><Problem text={part.data ? part.problem : ''} />{part.data ? <UnsupportedProtocols file={part.data} /> : <Waiting part={part} name="the list" />}</>; }
function Improve({ f, wallet, round, onProtocols }: { f: Figures; wallet: string; round: number; onProtocols: () => void }) {
  const rows = useMemo(() => featureRows(f.all), [f]), notes = useMemo(() => standsOut(f.all), [f]), part = useProtocols(wallet, round);
  const missing = useMemo(() => part.data?.protocols.filter(p => p.status === 'unsupported').map(p => ({ name: p.protocol, id: p.id, wallets: p.totals.wallets, usd: p.totals.sentUsd + p.totals.receivedUsd })).sort((a, b) => b.usd - a.usd).slice(0, 5), [part.data]);
  return <><Card title="What stands out">{notes.length ? <ul className="admin-notes">{notes.map(n => <li key={n}>{n}</li>)}</ul> : <p className="admin-empty">{rows.length ? 'Nothing failed often, and nothing was slow in this period.' : 'Nothing counted in this period yet. Counting starts with the first visit after this page was published.'}</p>}</Card>
    <Card title="What people asked for, and what they got" note="People on the website and in the plugins. Our own tests and jobs are left out.">{rows.length ? <div className="table-wrap admin-table"><table><caption className="sr-only">Features by use</caption><thead><tr><th scope="col">Feature</th><th scope="col" className="n">Asked</th><th scope="col" className="n">Answered</th><th scope="col" className="n">Busy</th><th scope="col" className="n">No answer</th><th scope="col" className="n">Left before the answer</th><th scope="col" className="n">Average wait</th><th scope="col" className="n">Longest wait</th></tr></thead>
      <tbody>{rows.map(r => <tr key={r.name}><td>{r.name}</td>{[r.asked, r.used, r.busy, r.failed, r.left].map((n, i) => <td key={i} className="n">{count(n)}</td>)}<td className="n">{seconds(r.average)}</td><td className="n">{seconds(r.slowest)}</td></tr>)}</tbody></table></div> : <p className="admin-empty">Nothing counted in this period yet.</p>}</Card>
    <div className="admin-grid"><Card title="Could not be read in full" note="Wallet checks in which a protocol gave no answer, or only a part of it."><Bars rows={ranked(f.all.gaps)} empty="Nothing counted in this period yet." /></Card>
      <Card title="Protocols people use" note="Wallets with a deposit or a loan there, once a day for each wallet."><Bars rows={ranked(f.all.found)} empty="Nothing counted in this period yet." /></Card></div>
    <Card title="Protocols DeFiMon can’t read yet" note="The five with the most money, found in wallets with History. All times, not only this period."><Waiting part={part} name="the list" />{missing && (missing.length ? <div className="table-wrap admin-table"><table><caption className="sr-only">Unsupported protocols</caption><thead><tr><th scope="col">Protocol</th><th scope="col" className="n">Wallets</th><th scope="col" className="n">Money in and out</th></tr></thead><tbody>{missing.map(p => <tr key={p.id}><td>{p.name}</td><td className="n">{count(p.wallets)}</td><td className="n">{usd(p.usd)}</td></tr>)}</tbody></table></div> : <p className="admin-empty">None.</p>)}<p><button type="button" className="text-button" onClick={onProtocols}>The whole list</button></p></Card></>;
}

const keyOf = (path: readonly string[]) => path.join('.');
function Setting({ row, text, onText }: { row: SettingRow; text: string | undefined; onText: (text: string | null) => void }) {
  const id = `setting-${keyOf(row.path)}`, now = settingText(row.value), changed = text !== undefined, wrong = changed && typeof row.value !== 'boolean' && parseSetting(text, row.value) === null;
  return <div className={changed ? 'admin-setting changed' : 'admin-setting'}><div><label htmlFor={id}>{row.name}</label><p id={`${id}-about`}>{row.about}</p>{changed && <small>{wrong ? <span className="error">{typeof row.value === 'number' ? 'Write a number, with a dot for decimals.' : 'Write values with commas between them, like now.'} </span> : null}Now: {now} <button type="button" className="text-button" onClick={() => onText(null)}>Undo</button></small>}</div>
    {typeof row.value === 'boolean' ? <input id={id} type="checkbox" role="switch" aria-describedby={`${id}-about`} checked={changed ? text === 'on' : row.value} onChange={e => onText((e.target.checked ? 'on' : 'off') === now ? null : e.target.checked ? 'on' : 'off')} />
      : <input id={id} type="text" inputMode={typeof row.value === 'number' ? 'decimal' : 'text'} aria-describedby={`${id}-about`} aria-invalid={wrong || undefined} className={Array.isArray(row.value) ? 'wide' : undefined} value={changed ? text : now} onChange={e => onText(e.target.value === now ? null : e.target.value)} />}</div>;
}
function Settings({ wallet, round }: { wallet: string; round: number }) {
  const part = usePart<AdminSettings>(wallet, 'settings', round), [edits, setEdits] = useState<Record<string, string>>({}), [query, setQuery] = useState(''), [review, setReview] = useState(false), [saving, setSaving] = useState(false), [problem, setProblem] = useState(''), [done, setDone] = useState(0), dialog = useRef<HTMLDialogElement>(null);
  const groups = useMemo(() => part.data ? settingGroups(part.data.settings) : [], [part.data]), byKey = useMemo(() => new Map(groups.flatMap(g => g.rows.map(r => [keyOf(r.path), r] as const))), [groups]);
  useEffect(() => { if (review) dialog.current?.showModal(); else dialog.current?.close(); }, [review]);
  const valueOf = (row: SettingRow, text: string): SettingValue | null => typeof row.value === 'boolean' ? text === 'on' : parseSetting(text, row.value);
  const changes = Object.entries(edits).flatMap(([k, text]) => { const row = byKey.get(k), value = row ? valueOf(row, text) : null; return row ? [{ row, value }] : []; }), wrong = changes.some(c => c.value === null), real = changes.filter(c => c.value !== null && !sameSetting(c.value, c.row.value));
  const edit = useCallback((row: SettingRow, text: string | null) => { setDone(0); setEdits(({ [keyOf(row.path)]: _old, ...rest }) => text === null ? rest : { ...rest, [keyOf(row.path)]: text }); }, []);
  async function save() {
    setSaving(true); setProblem('');
    try { part.setData(await ask<AdminSettings>(wallet, 'settings', { version: part.data!.version, changes: real.map(c => ({ path: c.row.path, value: c.value! })) satisfies SettingChange[] })); setDone(real.length); setEdits({}); setReview(false); }
    catch (e) { setProblem(said(e)); } finally { setSaving(false); }
  }
  if (!part.data) return <Waiting part={part} name="the settings" />;
  const q = query.trim().toLowerCase(), fits = (g: typeof groups[number], r: SettingRow) => !q || `${g.category} ${g.group} ${g.about} ${keyOf(r.path)} ${r.about}`.toLowerCase().includes(q), shown = groups.map(g => ({ ...g, rows: g.rows.filter(r => fits(g, r)) })).filter(g => g.rows.length), categories = [...new Set(shown.map(g => g.category))];
  const { waiting, log, canSave } = part.data;
  return <><p>These are the values of <code>config/config.json</code> on GitHub. The file is public. A change is published about 15 minutes after you save it, and only when all tests pass.</p>
    <Problem text={part.problem} />{done > 0 && <p className="notice" role="status">Saved {done} {done === 1 ? 'setting' : 'settings'}. The tests are running now.</p>}{!canSave && <p className="notice" role="status">This server can show the settings but can’t save them: its GitHub key is not set.</p>}
    {waiting.length > 0 && <Card title="Saved, but not on this server yet" note="If a change stays here for more than half an hour, a test has stopped it: look at “Publish the website” under Server."><div className="table-wrap admin-table"><table><thead><tr><th scope="col">Setting</th><th scope="col">The server uses</th><th scope="col">Saved</th></tr></thead><tbody>{waiting.map(w => <tr key={keyOf(w.path)}><td><code>{keyOf(w.path)}</code></td><td>{settingText(w.running)}</td><td>{settingText(w.saved)}</td></tr>)}</tbody></table></div></Card>}
    <div className="admin-filters"><label className="admin-search">Find a setting<input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Cookbook, liquidity, minutes…" /></label></div>
    {!shown.length && <p className="admin-empty">No setting fits these words.</p>}
    {categories.map(c => <section key={c} className="admin-category" aria-label={c}><h2>{c}</h2>{shown.filter(g => g.category === c).map(g => <details key={g.group} className="admin-group" open={q ? true : undefined}><summary><strong>{g.group}</strong><span>{g.about}</span>{g.rows.some(r => keyOf(r.path) in edits) && <b>Changed</b>}</summary>{g.rows.map(r => <Setting key={keyOf(r.path)} row={r} text={edits[keyOf(r.path)]} onText={text => edit(r, text)} />)}</details>)}</section>)}
    {log.length > 0 && <Card title="Last changes of the file"><ul className="admin-log">{log.map(l => <li key={l.url}><span>{time(l.at)}</span><a href={l.url} target="_blank" rel="noreferrer">{l.text}</a></li>)}</ul></Card>}
    {changes.length > 0 && <div className="admin-save" role="region" aria-label="Changed settings"><span>{wrong ? 'One value does not fit yet.' : `${real.length} ${real.length === 1 ? 'setting' : 'settings'} changed, not saved`}</span><button type="button" className="secondary" onClick={() => setEdits({})}>Undo all</button><button type="button" className="admin-go" disabled={wrong || !real.length || !canSave} onClick={() => { setProblem(''); setReview(true); }}>Review and save</button></div>}
    <dialog ref={dialog} className="admin-dialog" aria-labelledby="admin-review" onCancel={e => { e.preventDefault(); if (!saving) setReview(false); }}>{review && <><h2 id="admin-review">Save {real.length === 1 ? 'this change' : `these ${real.length} changes`}?</h2>
      <div className="table-wrap admin-table"><table><thead><tr><th scope="col">Setting</th><th scope="col">Now</th><th scope="col">New</th></tr></thead><tbody>{real.map(c => <tr key={keyOf(c.row.path)}><td><code>{keyOf(c.row.path)}</code></td><td>{settingText(c.row.value)}</td><td><strong>{settingText(c.value)}</strong></td></tr>)}</tbody></table></div>
      <p>DeFiMon writes {real.length === 1 ? 'it' : 'them'} into the public file on GitHub, where everybody can read {real.length === 1 ? 'it' : 'them'}. Then the tests run, and the website and the server are published anew.</p><Problem text={problem} />
      <div className="admin-actions"><button type="button" className="secondary" disabled={saving} onClick={() => setReview(false)}>Back</button><button type="button" className="admin-go" disabled={saving} onClick={() => { void save(); }}>{saving ? 'Saving…' : 'Save and publish'}</button></div></>}</dialog></>;
}

const states = { ok: 'Worked', failed: 'Failed', running: 'Running', late: 'Late', unknown: 'Not known' } as const, nodes = { main: 'Main Alchemy key', backup: 'Backup Alchemy key', public: 'Free public nodes' } as const;
function Server({ wallet, round, storage }: { wallet: string; round: number; storage?: AdminWallets['storage'] }) {
  const part = usePart<AdminService>(wallet, 'service', round), s = part.data; if (!s) return <Waiting part={part} name="the server" />;
  const facts: [string, string, boolean?][] = [
    ['Running since', time(s.startedAt)], ['Version', s.version ?? 'Not known'], ['Memory used', `${s.memoryMb} MB`], ['Blockchain data from', nodes[s.nodes], s.nodes !== 'main'],
    ['Google Drive', !s.storage ? 'Not set up' : storage && !storage.synced ? 'The last save failed' : 'Works', !s.storage || (!!storage && !storage.synced)], ['Saving to GitHub', s.canSaveSettings ? 'Set up' : 'Not set up', !s.canSaveSettings],
    ['Telegram alerts last ran', s.alerts?.lastRunAt ? time(s.alerts.lastRunAt) : 'Not known'], ['Telegram messages, 30 days', s.alerts ? `${count(s.alerts.sent)} sent, ${count(s.alerts.failed)} failed` : 'Not known', !!s.alerts?.failed],
  ];
  return <><Problem text={part.problem} /><Card title="The server"><dl className="admin-facts">{facts.map(([name, value, warn]) => <div key={name} className={warn ? 'warn' : undefined}><dt>{name}</dt><dd>{warn && <span aria-hidden="true">⚠ </span>}{value}</dd></div>)}</dl></Card>
    <Card title="Automatic jobs" note="They run on GitHub. The name opens the last run there."><div className="table-wrap admin-table"><table><caption className="sr-only">Automatic jobs</caption><thead><tr><th scope="col">Job</th><th scope="col">Result</th><th scope="col">Last run</th><th scope="col">When</th></tr></thead>
      <tbody>{s.jobs.map(j => <tr key={j.name}><td><a href={j.url} target="_blank" rel="noreferrer">{j.name}</a></td><td><span className={`admin-state ${j.state}`}>{states[j.state]}</span></td><td className="when">{j.at ? time(j.at) : '—'}</td><td>{j.about}</td></tr>)}</tbody></table></div></Card>
    <p>More figures: <a href="https://analytics.google.com/" target="_blank" rel="noreferrer">Google Analytics</a> · <a href="https://dashboard.render.com/" target="_blank" rel="noreferrer">Render</a>. The sign-in lasts {parameters.signIn.sessionDays} days in this browser.</p></>;
}
