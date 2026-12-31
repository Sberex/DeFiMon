import { useEffect, useRef, useState } from 'react';
import { ANSWERS, type AnswerId, type ChangeInput, type MyAnswer, type MyAnswers as Reply } from './address-questions';
import { Part, type Pick } from './AddressQuestions';
import { dateText, money } from './history-format';
import { placeExplorer } from './networks';
import { REBUILD_STARTED_EVENT } from './RebuildTracker';
import { walletFetch } from './sign-in';
import './styles/questions.css';
/**
 * "My answers" on History: what the wallet's owner answered about people and exchanges, for the signed-in owner only
 * (docs/history/address-questions.md). One answer can be changed at a time. History is corrected by one rebuild, when the owner is done.
 */
const FIRST = 10, short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`, whole = (n: number) => n < 10 ? money(n) : money(Math.round(n)).replace(/\.00$/, ''), many = (n: number, one: string) => `${n.toLocaleString('en-US')} ${n === 1 ? one : `${one}s`}`;
const idOf = (a: MyAnswer) => `${a.key}|${a.direction}`;
export const answerName = (a: MyAnswer) => a.name ?? (a.addresses[0] ? short(a.addresses[0]) : a.key.startsWith('bridge:') ? 'a bridge' : 'an unnamed address');
/** The answer most payments have, when no answer covers them all. */
const mainAnswer = (a: MyAnswer): AnswerId => { if (a.answer) return a.answer; const n = new Map<AnswerId, number>(); for (const p of a.payments) n.set(p.answer, (n.get(p.answer) ?? 0) + 1); return [...n].sort((x, y) => y[1] - x[1])[0]?.[0] ?? 'unknown'; };
export const pickOf = (a: MyAnswer): Pick => { const answer = mainAnswer(a); return { answer, except: Object.fromEntries(a.payments.filter(p => p.answer !== answer).map(p => [p.id, p.answer])) }; };
export const toChange = (a: MyAnswer, basedOn: string, pick: Pick): ChangeInput => { const except = Object.entries(pick.except).map(([payment, answer]) => ({ payment, answer: answer! })); return { basedOn, key: a.key, direction: a.direction, answer: pick.answer!, ...(except.length ? { except } : {}) }; };
/** "New money, such as salary. 1 payment: Another person or a shop." */
function said(a: MyAnswer) {
  const main = mainAnswer(a), others = new Map<AnswerId, number>(); for (const p of a.payments) if (p.answer !== main) others.set(p.answer, (others.get(p.answer) ?? 0) + 1);
  return <><strong>{ANSWERS[a.direction][main]!.name}</strong>{[...others].map(([id, n]) => <small key={id}>{many(n, 'payment')}: {ANSWERS[a.direction][id]!.name}</small>)}<small>{ANSWERS[a.direction][main]!.effect}</small></>;
}

export function MyAnswers({ address }: { address: string }) {
  const [reply, setReply] = useState<Reply | null>(null), [open, setOpen] = useState(false), [shown, setShown] = useState(FIRST), [problem, setProblem] = useState(''), [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ id: string; pick: Pick } | null>(null), [saved, setSaved] = useState<'waiting' | 'started' | 'next-daily' | null>(null), top = useRef<HTMLHeadingElement>(null), [moves, setMoves] = useState(0);
  useEffect(() => { if (moves) { top.current?.scrollIntoView({ block: 'nearest' }); top.current?.focus({ preventScroll: true }); } }, [moves]);
  async function load() {
    setProblem(''); setBusy(true);
    try { const r = await walletFetch(address, `/api/wallet-history/${address}/answers`, { cache: 'no-store' }), body = await r.json().catch(() => ({})) as Reply & { error?: string }; if (!r.ok || !Array.isArray(body.answers)) throw new Error(body.error); setReply(body); }
    catch (e) { setProblem(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : 'Your answers could not be read right now. Try again in a few minutes.'); }
    finally { setBusy(false); }
  }
  async function save(a: MyAnswer, pick: Pick) {
    if (busy || !reply?.updatedAt) return; setBusy(true); setProblem('');
    try {
      const r = await walletFetch(address, `/api/wallet-history/${address}/answers/change`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(toChange(a, reply.updatedAt, pick)) }), body = await r.json().catch(() => ({})) as { saved?: boolean; error?: string };
      if (!r.ok || !body.saved) throw new Error(body.error); setSaved('waiting'); setEditing(null); await load(); setMoves(n => n + 1);
    } catch (e) { setProblem(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : 'Nothing was changed. Check your connection and try again.'); }
    finally { setBusy(false); }
  }
  async function correct() {
    setBusy(true); const body = await walletFetch(address, `/api/wallet-history/${address}/rebuild`, { method: 'POST' }).then(async r => r.ok ? await r.json() as { requestedAt?: number } : null).catch(() => null);
    setBusy(false); setSaved(body ? 'started' : 'next-daily'); if (body) window.dispatchEvent(new CustomEvent(REBUILD_STARTED_EVENT, { detail: { address, requestedAt: body.requestedAt ?? Date.now() } }));
  }
  const alert = problem && <p className="error" role="alert">{problem}</p>, a = editing && reply?.answers.find(x => idOf(x) === editing.id);
  if (!open) return <section className="history-log questions my-answers" aria-label="My answers"><h2>My answers</h2><p>What you said about the money that came in and went out. Only you can see it.</p><div className="questions-buttons"><button type="button" className="secondary" onClick={() => { setOpen(true); void load(); }}>See my answers</button></div></section>;
  if (editing && a) {
    const { pick } = editing, done = !!pick.answer && Object.values(pick.except).every(Boolean), same = JSON.stringify(toChange(a, '', pick)) === JSON.stringify(toChange(a, '', pickOf(a)));
    return <section className="history-log questions my-answers" aria-label="My answers"><h2 ref={top} tabIndex={-1}>{a.direction === 'in' ? `What is the money from ${answerName(a)}?` : `What is the money sent to ${answerName(a)}?`}</h2>
      {a.payments.length ? <Part id="my-answer" part={{ direction: a.direction, usd: a.usd, payments: a.payments }} named={!!a.name} each={false} pick={pick} change={f => setEditing({ id: editing.id, pick: f(pick) })} /> : <p>The payments are listed here after the next rebuild of this history.</p>}
      {a.unlisted > 0 && a.payments.length > 0 && <p className="history-footnote">{many(a.unlisted, 'more payment')} with the same answer {a.unlisted === 1 ? 'changes' : 'change'} too. {a.unlisted === 1 ? 'It is' : 'They are'} listed after the next rebuild.</p>}
      <div className="questions-buttons"><button type="button" disabled={!done || same || busy || !a.payments.length} onClick={() => { void save(a, pick); }}>{busy ? 'Saving…' : 'Save the change'}</button><button type="button" className="secondary" disabled={busy} onClick={() => { setEditing(null); setProblem(''); setMoves(n => n + 1); }}>Keep the old answer</button></div>{alert}</section>;
  }
  return <section className="history-log questions my-answers" aria-label="My answers"><h2 ref={top} tabIndex={-1}>My answers</h2>
    {saved === 'waiting' ? <><p role="status" className="questions-waiting">The change is saved. The months on this page don’t use it yet.</p><div className="questions-buttons"><button type="button" disabled={busy} onClick={() => { void correct(); }}>Correct my history now</button></div></>
      : saved ? <p role="status">{saved === 'started' ? 'Your history is being corrected now. The months update by themselves when it is done.' : 'Your history will be corrected at the next daily rebuild, about 01:17 GMT.'}</p>
        : reply?.waiting && <p role="status" className="questions-waiting">Saved answers are waiting for the next rebuild. Until then the months on this page don’t show them.</p>}
    {!reply ? !problem && <p role="status">Reading your answers…</p> : !reply.answers.length ? <p>There are no saved answers for this wallet yet.</p> : <>
      <p>{many(reply.answers.length, 'answer')}, largest first. Only you can see {reply.answers.length === 1 ? 'it' : 'them'}. An answer also covers later payments of the same person or exchange.</p>
      <ul className="questions-answers my-answers-list">{reply.answers.slice(0, shown).map(x => { const times = x.payments.map(p => p.time).sort(), site = x.payments[0] && placeExplorer(x.payments[0].network), from = times[0] && dateText(times[0]), to = times.length ? dateText(times.at(-1)!) : ''; return <li key={idOf(x)}>
        <div><strong>{!x.name && x.addresses[0] && site ? <a href={`${site}/address/${x.addresses[0]}`} target="_blank" rel="noreferrer">{answerName(x)}</a> : answerName(x)}</strong><small>{x.direction === 'in' ? 'Came in' : 'Went out'}{x.payments.length > 0 && `: ${whole(x.usd)}, ${many(x.payments.length, 'payment')}, ${from === to ? to : `${from} to ${to}`}`}</small>{x.unlisted > 0 && <small>{x.payments.length ? 'And ' : ''}{many(x.unlisted, 'payment')} whose {x.unlisted === 1 ? 'amount appears' : 'amounts appear'} after the next rebuild</small>}</div>
        <div>{said(x)}{!x.signedIn && <small className="my-answers-note">Saved without signing in. Check that it is right.</small>}</div>
        <button type="button" className="secondary" disabled={busy} aria-label={`Change the answer about ${answerName(x)}, ${x.direction === 'in' ? 'came in' : 'went out'}`} onClick={() => { setEditing({ id: idOf(x), pick: pickOf(x) }); setProblem(''); setMoves(n => n + 1); }}>Change</button></li>; })}</ul>
      {reply.answers.length > shown && <button type="button" className="text-button" onClick={() => setShown(n => n + 50)}>Show {Math.min(50, reply.answers.length - shown)} more</button>}</>}
    {alert}{problem && !reply && <div className="questions-buttons"><button type="button" className="secondary" disabled={busy} onClick={() => { void load(); }}>Try again</button></div>}
    <div className="questions-buttons"><button type="button" className="text-button" onClick={() => { setOpen(false); setProblem(''); }}>Close my answers</button></div></section>;
}
