import { useEffect, useRef, useState } from 'react';
import { ANSWERS, type AddressQuestion, type AnswerDraft, type AnswerId, type AnswerInput, type Direction, type DraftInput, type DraftReply, type QuestionPart, type QuestionsReply, type QuestionsSummary } from './address-questions';
import { apiUrl } from './api';
import { chain, dateText, dayFormat, money, monthName } from './history-format';
import { placeExplorer } from './networks';
import { REBUILD_STARTED_EVENT } from './RebuildTracker';
import './styles/questions.css';
/**
 * Monthly questions: who is behind each address (docs/history/address-questions.md). The answers live in this component's memory
 * until they are saved, and nowhere else on the person's device. They are sent once, to the wallet's private file; no
 * reply of the server ever holds them. Only a draft kept with "Save and finish later" comes back, and only when asked for.
 */
type Pick = { answer?: AnswerId; /** Unticked payments, each with its own answer once it is given. */ except: Record<string, AnswerId | undefined> };
type Picks = Record<string, Partial<Record<Direction, Pick>>>;
type Rest = Partial<Record<Direction, AnswerId>>;
type Step = 'ask' | 'no' | number | 'rest' | 'check' | 'saved' | 'drafted';
const DIRECTIONS: Direction[] = ['in', 'out'];
const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`, choices = (d: Direction) => Object.entries(ANSWERS[d]) as [AnswerId, NonNullable<typeof ANSWERS['in']['mine']>][];
const nameOf = (q: AddressQuestion) => q.name ?? (q.addresses[0] ? short(q.addresses[0]) : 'an unknown sender');
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** What is asked, in one sentence. */
export function questionTitle(q: AddressQuestion): string {
  const only = q.parts.length === 1 ? q.parts[0]!.direction : null, n = q.parts.reduce((s, p) => s + p.payments.length, 0);
  if (q.kind === 'stands-out') return `${many(n, 'payment')} ${only === 'in' ? 'from' : 'to'} ${nameOf(q)} ${n === 1 ? 'stands' : 'stand'} out. What ${n === 1 ? 'is it' : 'are they'}?`;
  if (q.kind === 'other-way') return only === 'in' ? `Money now also comes from ${nameOf(q)}. What is it?` : `Money now also goes to ${nameOf(q)}. What is it for?`;
  if (q.key.startsWith('bridge:')) return `Who sent this money from ${q.name}?`;
  if (!q.name) return 'Whose address is this?';
  return only === 'in' ? `What is the money from ${q.name}?` : only === 'out' ? `What is the money sent to ${q.name}?` : `What is the money from and to ${q.name}?`;
}
const ticked = (p: QuestionPart, pick?: Pick) => p.payments.filter(x => !(x.id in (pick?.except ?? {})));
const answered = (q: AddressQuestion, picks: Picks) => q.parts.every(p => { const pick = picks[q.id]?.[p.direction]; return !!pick?.answer && Object.values(pick.except).every(Boolean); });
/** How much of the money the given answers explain. */
export function explainedBy(reply: QuestionsReply, picks: Picks, rest: Rest): number {
  let usd = 0;
  for (const q of reply.questions) { const done = answered(q, picks); for (const p of q.parts) {
    const pick = picks[q.id]?.[p.direction];
    if (done && pick) for (const x of p.payments) { const a = x.id in pick.except ? pick.except[x.id] : pick.answer; if (a !== 'unknown') usd += x.usd; }
    else if (!done && rest[p.direction] && rest[p.direction] !== 'unknown') usd += p.usd;
  } }
  for (const d of DIRECTIONS) if (rest[d] && rest[d] !== 'unknown') usd += reply.left[d].usd;
  return usd;
}
export function toInput(reply: QuestionsReply, picks: Picks, rest: Rest): AnswerInput {
  const answers = reply.questions.filter(q => answered(q, picks)).map(q => ({ question: q.id, parts: q.parts.map(p => { const pick = picks[q.id]![p.direction]!, except = Object.entries(pick.except).map(([payment, answer]) => ({ payment, answer: answer! })); return { direction: p.direction, answer: pick.answer!, ...(except.length ? { except } : {}) }; }) }));
  const everyone = DIRECTIONS.flatMap(direction => rest[direction] ? [{ direction, answer: rest[direction]! }] : []);
  return { answers, ...(everyone.length ? { rest: everyone } : {}) };
}
/** Everything chosen so far, finished or not, in the order of the questions. */
export function toDraft(reply: QuestionsReply, picks: Picks): AnswerDraft {
  return { questions: reply.questions.flatMap(q => {
    const parts = q.parts.flatMap(p => { const pick = picks[q.id]?.[p.direction], except = Object.entries(pick?.except ?? {}).map(([payment, answer]) => ({ payment, ...(answer ? { answer } : {}) })); return pick?.answer || except.length ? [{ direction: p.direction, ...(pick?.answer ? { answer: pick.answer } : {}), ...(except.length ? { except } : {}) }] : []; });
    return parts.length ? [{ question: q.id, parts }] : [];
  }) };
}
export const fromDraft = (draft: AnswerDraft): Picks => Object.fromEntries(draft.questions.map(q => [q.question, Object.fromEntries(q.parts.map(p => [p.direction, { answer: p.answer, except: Object.fromEntries((p.except ?? []).map(e => [e.payment, e.answer])) }]))]));

export function AddressQuestions({ address, summary }: { address: string; summary: QuestionsSummary }) {
  const [reply, setReply] = useState<QuestionsReply | null>(null), [step, setStep] = useState<Step>('ask'), [picks, setPicks] = useState<Picks>({}), [rest, setRest] = useState<Rest>({});
  /** How many questions are asked in this visit: this month's, or all of them when the owner asks for more. */ const [asked, setAsked] = useState(0);
  const [problem, setProblem] = useState(''), [saving, setSaving] = useState(false), [when, setWhen] = useState<'started' | 'next-daily'>('started');
  /** The saved draft: when, and what it said when this page last read or wrote it. */ const [draftAt, setDraftAt] = useState<string | null>(null), [kept, setKept] = useState(''), [deleting, setDeleting] = useState(false);
  const top = useRef<HTMLHeadingElement>(null), open = summary.now + summary.later;
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    fetch(apiUrl(`/api/wallet-history/${address}/questions`), { signal: controller.signal, cache: 'no-store' }).then(async r => r.ok ? await r.json() as QuestionsReply : null).then(r => { if (!r || controller.signal.aborted) return; setReply(r); setAsked(r.now); setDraftAt(r.draft ?? null); }).catch(() => { /* The page works without the questions. */ });
    return () => controller.abort();
  }, [address, open]);
  /** After the new step is on the page, also when it follows a reply of the server. */ const [moves, setMoves] = useState(0);
  useEffect(() => { if (moves) { top.current?.scrollIntoView({ block: 'nearest' }); top.current?.focus({ preventScroll: true }); } }, [moves]);
  const go = (to: Step) => { setProblem(''); setStep(to); setMoves(n => n + 1); };
  const changed = summary.changed.length > 0 && <p className="history-footnote">Saved answers changed {list(summary.changed.map(m => monthName(m, true)))}.</p>;
  if (step === 'saved') return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Your answers are saved</h2>
    <p role="status">{when === 'started' ? 'Your history is being corrected now. You can follow it at the top of this page, and the months update by themselves when it is done.' : 'Your history will be corrected at the next daily rebuild, about 01:17 GMT.'}</p>
    <p>Months that change will say so. DeFiMon asks again only when something new appears.</p></section>;
  if (!reply || !open) return changed ? <section className="history-log questions" aria-label="Questions about your money">{changed}</section> : null;
  const { questions, left } = reply, later = questions.length - reply.now, waiting = reply.waiting && <p role="status" className="questions-waiting">Saved answers are waiting for the next rebuild. Until then the months below don’t show them.</p>;
  if (!questions.length) return waiting || changed ? <section className="history-log questions" aria-label="Questions about your money">{waiting}{changed}</section> : null;

  const pick = (q: AddressQuestion, d: Direction, change: (p: Pick) => Pick) => setPicks(all => ({ ...all, [q.id]: { ...all[q.id], [d]: change(all[q.id]?.[d] ?? { except: {} }) } }));
  async function save() {
    if (saving) return; setSaving(true); setProblem('');
    try {
      const r = await fetch(apiUrl(`/api/wallet-history/${address}/answers`), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(toInput(reply!, picks, rest)) }), body = await r.json().catch(() => ({})) as { saved?: boolean; rebuild?: string; requestedAt?: number; error?: string };
      if (!r.ok || !body.saved) throw new Error(body.error);
      // From here on nothing on this device knows the answers.
      setPicks({}); setRest({}); setWhen(body.rebuild === 'next-daily' ? 'next-daily' : 'started'); go('saved');
      if (body.rebuild !== 'next-daily') window.dispatchEvent(new CustomEvent(REBUILD_STARTED_EVENT, { detail: { address, requestedAt: body.requestedAt ?? Date.now() } }));
    } catch (e) { setProblem(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : 'Nothing was saved. Check your connection and try again.'); }
    finally { setSaving(false); }
  }
  const cancel = () => { setPicks({}); setRest({}); setKept(''); setAsked(reply.now); go('ask'); };
  const draft = toDraft(reply, picks), started = new Set(draft.questions.map(q => q.question)), unkept = started.size > 0 && JSON.stringify(draft) !== kept;
  /** One request about the draft at a time. What fails leaves the choices on the screen. */
  async function draftRequest(body: DraftInput | null, done: (r: DraftReply) => void) {
    if (saving) return; setSaving(true); setProblem('');
    try {
      const r = await fetch(apiUrl(`/api/wallet-history/${address}/draft`), body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }), json = await r.json().catch(() => ({})) as DraftReply & { error?: string };
      if (!r.ok || json.savedAt === undefined) throw new Error(json.error);
      done(json);
    } catch (e) { setProblem(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : `The draft was not ${body ? 'saved or changed' : 'read'}. Check your connection and try again.`); }
    finally { setSaving(false); }
  }
  /** To the question that was left half answered, else to the first open one, else to the check. */
  const resume = (chosen: Picks) => {
    const begun = new Set(toDraft(reply, chosen).questions.map(q => q.question)), last = questions.reduce((n, q, i) => begun.has(q.id) ? i + 1 : n, 0), count = Math.max(asked, last > reply.now ? questions.length : reply.now);
    const half = questions.findIndex(q => begun.has(q.id) && !answered(q, chosen)), next = questions.slice(0, count).findIndex(q => !answered(q, chosen));
    setAsked(count); go(half >= 0 ? half : next >= 0 ? next : 'check');
  };
  const continueDraft = () => draftRequest(null, r => { const chosen = fromDraft(r); setPicks(chosen); setRest({}); setDraftAt(r.savedAt); setKept(JSON.stringify(toDraft(reply, chosen))); resume(chosen); });
  const finishLater = () => draftRequest({ ...draft, basedOn: draftAt }, r => { setDraftAt(r.savedAt); setKept(JSON.stringify(draft)); go('drafted'); });
  const deleteDraft = () => draftRequest({ questions: [], basedOn: draftAt }, () => { setDraftAt(null); setDeleting(false); cancel(); });
  const later_ = unkept && <button type="button" className="secondary" onClick={() => { void finishLater(); }} disabled={saving}>Save and finish later</button>;
  const laterNote = unkept && <p className="history-footnote">“Save and finish later” keeps a draft. DeFiMon has no login, so anyone who enters this wallet address can open the draft until you finish or delete it.</p>;
  const alert = problem && <p className="error" role="alert">{problem}</p>;

  if (step === 'drafted') return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Your draft is saved</h2>
    <p role="status">Nothing is final yet, and your history has not changed. To go on later, open History for this wallet and press “Continue my answers”.</p>
    {DIRECTIONS.some(d => rest[d]) && <p>The one answer for everyone who is left is not part of a draft. Choose it again at the end.</p>}
    <div className="questions-buttons"><button type="button" onClick={() => { setRest({}); resume(picks); }}>Continue now</button></div></section>;

  if (step === 'ask') return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Who is behind this money?</h2>
    {waiting}
    <p>{whole(reply.money.notExplained)} came from or went to people, exchanges and other addresses, and nobody has said what it was. {reply.now ? <>The owner can explain most of it with <strong>{many(reply.now, 'short question')}</strong>.</> : `This month’s questions are answered. ${many(later, 'smaller one')} can wait until next month.`}</p>
    <p className="questions-ask"><strong>Is this your wallet?</strong></p>
    {draftAt ? <>
      <p>You saved a draft on {dateText(draftAt)}. Its answers are not final yet.</p>
      {deleting ? <><p><strong>Delete the draft?</strong> Its answers can’t be brought back.</p><div className="questions-buttons"><button type="button" onClick={() => { void deleteDraft(); }} disabled={saving}>{saving ? 'Deleting…' : 'Yes, delete it'}</button><button type="button" className="secondary" onClick={() => setDeleting(false)} disabled={saving}>Keep it</button></div></>
        : <div className="questions-buttons"><button type="button" onClick={() => { void continueDraft(); }} disabled={saving}>{saving ? 'Opening…' : 'Continue my answers'}</button><button type="button" className="secondary" onClick={() => go('no')}>No</button><button type="button" className="text-button" onClick={() => { setProblem(''); setDeleting(true); }} disabled={saving}>Delete the draft</button></div>}
      {alert}
    </> : <div className="questions-buttons"><button type="button" onClick={() => { if (!reply.now) setAsked(questions.length); go(0); }}>{reply.now ? 'Yes, ask me' : 'Yes, ask me now'}</button><button type="button" className="secondary" onClick={() => go('no')}>No</button></div>}
    {changed}
  </section>;
  if (step === 'no') return <section className="history-log questions" aria-label="Questions about your money"><p ref={top} tabIndex={-1}>This money stays under “not explained yet”. <button type="button" className="text-button" onClick={() => go('ask')}>It is my wallet</button></p>{changed}</section>;

  if (typeof step === 'number') {
    const q = questions[step]!, ready = answered(q, picks), next = () => go(step + 1 < asked ? step + 1 : 'check');
    return <section className="history-log questions" aria-label="Questions about your money">
      <p className="questions-count">Question {step + 1} of {asked}</p>
      <h2 ref={top} tabIndex={-1}>{questionTitle(q)}</h2>
      <Who q={q} />
      {q.kind === 'stands-out' && <p>{q.parts[0]!.payments.length === 1 ? 'It is' : 'They are'} much larger than any payment before, or in another kind of coin, so your earlier answer may not fit.</p>}
      {q.parts.map(p => <Part key={`${q.id}|${p.direction}`} id={`${step}-${p.direction}`} part={p} named={!!q.name} pick={picks[q.id]?.[p.direction]} change={f => pick(q, p.direction, f)} />)}
      <div className="questions-buttons"><button type="button" onClick={next} disabled={!ready}>{step + 1 < asked ? 'Next' : 'Check my answers'}</button>
        {!ready && <button type="button" className="secondary" onClick={next}>Skip for now</button>}
        {later_}
        <button type="button" className="text-button" onClick={() => step ? go(step - 1) : cancel()}>{step ? 'Back' : 'Cancel'}</button></div>
      {alert}{laterNote}
    </section>;
  }
  const open_ = questions.filter(q => !answered(q, picks)), small = DIRECTIONS.reduce((s, d) => s + left[d].payments, 0), restUsd = (d: Direction) => open_.reduce((s, q) => s + q.parts.reduce((t, p) => t + (p.direction === d ? p.usd : 0), 0), 0) + left[d].usd;
  if (step === 'rest') { const sides = DIRECTIONS.filter(d => restUsd(d) > 0); return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>One answer for everyone who is left</h2>
    <p>{open_.length > 0 ? `${many(open_.length, 'question')}${small ? ` and ${many(small, 'small payment')}` : ''}` : many(small, 'small payment')}. Choose this only when the same answer is true for all of them.</p>
    {sides.map(d => <fieldset key={d} className="questions-part"><legend>{d === 'in' ? 'Came in' : 'Went out'} <strong>{whole(restUsd(d))}</strong></legend><Choices id={`rest-${d}`} direction={d} chosen={rest[d]} choose={a => setRest(r => ({ ...r, [d]: a }))} /></fieldset>)}
    <div className="questions-buttons"><button type="button" disabled={!sides.some(d => rest[d])} onClick={() => go('check')}>Check my answers</button><button type="button" className="text-button" onClick={() => { setRest({}); go('check'); }}>Don’t do this</button></div>
  </section>; }

  const given = questions.map((q, i) => ({ q, i })).filter(({ q }) => answered(q, picks)), half = open_.filter(q => started.has(q.id)), some = given.length > 0 || DIRECTIONS.some(d => rest[d]), after = Math.max(0, reply.money.notExplained - explainedBy(reply, picks, rest));
  return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Check your answers</h2>
    {!some && <p>You have not answered anything. The money stays under “not explained yet”, and DeFiMon asks again next month.</p>}
    {some && <ul className="questions-answers">
      {given.flatMap(({ q, i }) => q.parts.map(p => { const x = picks[q.id]![p.direction]!, own = Object.entries(x.except); return <li key={`${q.id}|${p.direction}`}><div><small>{q.kind === 'stands-out' ? `Stands out, ${p.direction === 'in' ? 'from' : 'to'}` : p.direction === 'in' ? 'From' : 'To'} {nameOf(q)}, {whole(ticked(p, x).reduce((s, y) => s + y.usd, 0))}</small><strong>{ANSWERS[p.direction][x.answer!]!.name}</strong>
        {own.map(([id, a]) => { const y = p.payments.find(z => z.id === id)!; return <small key={id}>{dateText(y.time)}, {whole(y.usd)}: {ANSWERS[p.direction][a!]!.name}</small>; })}</div>
        <button type="button" className="text-button" onClick={() => go(i)} aria-label={`Change the answer about ${nameOf(q)}`}>Change</button></li>; }))}
      {DIRECTIONS.filter(d => rest[d]).map(d => <li key={d}><div><small>{d === 'in' ? 'From' : 'To'} everyone who is left, {whole(restUsd(d))}</small><strong>{ANSWERS[d][rest[d]!]!.name}</strong></div><button type="button" className="text-button" onClick={() => go('rest')} aria-label="Change the answer about everyone who is left">Change</button></li>)}
    </ul>}
    {some && <dl className="questions-money"><div><dt>Not explained now</dt><dd>{whole(reply.money.notExplained)}</dd></div><div><dt>After you save</dt><dd>{whole(after)}</dd></div></dl>}
    {!DIRECTIONS.some(d => rest[d]) && (questions.length > asked || open_.length > 0 || small > 0) && <div className="questions-more"><p>{open_.length > 0 ? `${many(open_.length, 'more question')}${small ? ` and ${many(small, 'small payment')}` : ''}` : many(small, 'small payment')} {open_.length + small === 1 ? 'is' : 'are'} left, {whole(DIRECTIONS.reduce((s, d) => s + restUsd(d), 0))} in all. They can wait until next month.</p>
      <div className="questions-buttons">{open_.length > 0 && <button type="button" className="secondary" onClick={() => { setAsked(questions.length); go(questions.indexOf(open_[0]!)); }}>Answer more now</button>}<button type="button" className="secondary" onClick={() => go('rest')}>One answer for all of them</button></div></div>}
    {half.length > 0 && !DIRECTIONS.some(d => rest[d]) && <p>{many(half.length, 'question')} {half.length === 1 ? 'is' : 'are'} only half answered. {unkept ? 'What you chose there is lost unless you press “Save and finish later” first.' : 'What you chose there stays in your draft.'}</p>}
    {some && <div className="questions-warning"><p><strong>Please check them carefully.</strong> After you save, nobody can see or change these answers, not even you.</p><p>DeFiMon keeps them in its private Google Drive and corrects your history with them. Your history’s totals stay public: anyone who enters this address sees them. <a href="privacy.html">Privacy policy</a></p></div>}
    {alert}
    <div className="questions-buttons">{some && <button type="button" onClick={() => { void save(); }} disabled={saving}>{saving ? 'Saving…' : 'Save my answers'}</button>}{later_}<button type="button" className="text-button" onClick={cancel} disabled={saving}>{some ? 'Cancel, save nothing' : 'Close'}</button></div>
    {laterNote}
  </section>;
}

/** The address in full, or the exchange with all its addresses. */
function Who({ q }: { q: AddressQuestion }) {
  const network = q.parts[0]!.payments[0]!.network, site = placeExplorer(network), link = (a: string) => site ? <a className="months-hash" href={`${site}/address/${a}`} target="_blank" rel="noreferrer">{a}</a> : <span className="months-hash">{a}</span>;
  if (q.key.startsWith('bridge:')) return <p>The bridge does not say who sent it.</p>;
  if (!q.name) return <p>{q.addresses.map(a => <span key={a}>{link(a)}</span>)}</p>;
  return <details><summary>{q.name}, {many(q.addresses.length, 'address', 'addresses')}. DeFiMon knows the exchange, not whose account it is</summary><ul className="questions-addresses">{q.addresses.map(a => <li key={a}>{link(a)}</li>)}</ul></details>;
}
function Choices({ id, direction, chosen, choose }: { id: string; direction: Direction; chosen?: AnswerId; choose: (a: AnswerId) => void }) {
  return <>
    <div className="questions-choices">{choices(direction).map(([a, c]) => <label key={a} className={chosen === a ? 'chosen' : undefined}><input type="radio" name={id} checked={chosen === a} onChange={() => choose(a)} />{c.name}</label>)}</div>
    <p className="questions-effect" aria-live="polite">{chosen ? ANSWERS[direction][chosen]!.effect : 'Pick an answer to see what it changes.'}</p>
  </>;
}
/** Payments shown when the list is opened. */ const FIRST = 20;
/** Money that came in, or money that went out: what it was, and the payments, each of which can be answered on its own. */
function Part({ id, part, named, pick, change }: { id: string; part: QuestionPart; named: boolean; pick?: Pick; change: (f: (p: Pick) => Pick) => void }) {
  const [shown, setShown] = useState(FIRST);
  const { payments, direction } = part, day = dayFormat([payments[0]!.time, payments.at(-1)!.time]), first = payments[0]!.time, last = payments.at(-1)!.time, on = ticked(part, pick), off = Object.keys(pick?.except ?? {}), missing = Object.values(pick?.except ?? {}).some(a => !a);
  // An answer can't be changed once saved, so the payments that matter most stand where nobody can miss them.
  const largest = [...payments].sort((a, b) => b.usd - a.usd);
  return <fieldset className="questions-part">
    <legend>{direction === 'in' ? 'Came in' : 'Went out'} <strong>{whole(part.usd)}</strong><small>{many(payments.length, 'payment')}, {dateText(first) === dateText(last) ? dateText(last) : `${day(first)} to ${dateText(last)}`}</small></legend>
    <Choices id={id} direction={direction} chosen={pick?.answer} choose={answer => change(p => ({ ...p, answer }))} />
    <details><summary>See {payments.length === 1 ? 'the payment' : `the ${payments.length.toLocaleString('en-US')} payments, largest first`}{off.length > 0 && `. ${off.length} answered on ${off.length === 1 ? 'its' : 'their'} own`}</summary>
      {payments.length > 1 && <p className="history-footnote">Was one of them for something else? Untick it and answer it on its own.</p>}
      <ul className="questions-payments">{largest.slice(0, shown).map(p => { const apart = !!pick && p.id in pick.except, site = placeExplorer(p.network), text = `${dateText(p.time)}, ${whole(p.usd)}`; return <li key={p.id}>
        <label>{payments.length > 1 && <input type="checkbox" checked={!apart} disabled={!apart && on.length === 1} onChange={() => change(x => { const { [p.id]: _, ...others } = x.except; return { ...x, except: apart ? others : { ...x.except, [p.id]: undefined } }; })} />}<span><strong>{text}</strong><small>{p.coins}{p.coins && ', '}{chain(p.network)}{named && p.address && `, ${short(p.address)}`}</small></span></label>
        {site && !p.hash.includes(' ') && <a href={`${site}/tx/${p.hash}`} target="_blank" rel="noreferrer" aria-label={`See the payment of ${text} on chain`}>See it</a>}
        {apart && <select aria-label={`What was the payment of ${text}?`} value={pick.except[p.id] ?? ''} onChange={e => { const a = e.target.value as AnswerId | ''; change(x => ({ ...x, except: { ...x.except, [p.id]: a || undefined } })); }}><option value="">What was it?</option>{choices(direction).map(([a, c]) => <option key={a} value={a}>{c.name}</option>)}</select>}
      </li>; })}</ul>
      {payments.length > shown && <button type="button" className="text-button" onClick={() => setShown(n => n + 100)}>Show {Math.min(100, payments.length - shown)} more</button>}
    </details>
    {missing && <p className="questions-effect">Say what the unticked payment{off.length === 1 ? '' : 's'} was, or tick {off.length === 1 ? 'it' : 'them'} again.</p>}
  </fieldset>;
}
