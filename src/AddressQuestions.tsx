import { useEffect, useRef, useState } from 'react';
import { ANSWERS, type AddressQuestion, type AnswerDraft, type AnswerId, type AnswerInput, type Direction, type DraftInput, type DraftReply, type QuestionPart, type QuestionsReply, type QuestionsSummary } from './address-questions';
import { chain, dateText, dayFormat, money, monthName } from './history-format';
import { placeExplorer } from './networks';
import { REBUILD_STARTED_EVENT } from './RebuildTracker';
import { useOwner, walletFetch } from './sign-in';
import './styles/questions.css';
/**
 * Monthly questions: who is behind each address (docs/history/address-questions.md). The answers live in this component's memory
 * until they are saved, and nowhere else on the person's device. They go to the wallet's private file, which only its signed-in
 * owner sees again (src/MyAnswers.tsx). A draft kept with "Save and finish later" comes back when asked for.
 */
export type Pick = { answer?: AnswerId; /** Unticked payments, each with its own answer once it is given. */ except: Record<string, AnswerId | undefined> };
type Picks = Record<string, Partial<Record<Direction, Pick>>>;
type Rest = Partial<Record<Direction, AnswerId>>;
type Step = 'ask' | 'no' | 'question' | 'check' | /** Between two questions. */ 'next' | 'rest' | 'saved' | 'drafted';
const DIRECTIONS: Direction[] = ['in', 'out'];
const whole = (n: number) => money(Math.round(n)).replace(/\.00$/, ''), many = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString('en-US')} ${n === 1 ? one : more}`;
/** Cents matter for the smallest payments. */ const amount = (n: number) => n < 10 ? money(n) : whole(n);
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`, choices = (d: Direction) => Object.entries(ANSWERS[d]) as [AnswerId, NonNullable<typeof ANSWERS['in']['mine']>][];
const nameOf = (q: AddressQuestion) => q.kind === 'small' ? 'small payments' : q.name ?? (q.addresses[0] ? short(q.addresses[0]) : 'an unknown sender');
const list = (names: string[]) => names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;

/** What is asked, in one sentence. */
export function questionTitle(q: AddressQuestion): string {
  if (q.kind === 'small') return q.parts.length > 1 ? 'What were these small payments?' : q.parts[0]!.direction === 'in' ? 'What were these small payments that came in?' : 'What were these small payments that went out?';
  const only = q.parts.length === 1 ? q.parts[0]!.direction : null, n = q.parts.reduce((s, p) => s + p.payments.length, 0);
  if (q.kind === 'stands-out') return `${many(n, 'payment')} ${only === 'in' ? 'from' : 'to'} ${nameOf(q)} ${n === 1 ? 'stands' : 'stand'} out. What ${n === 1 ? 'is it' : 'are they'}?`;
  if (q.kind === 'other-way') return only === 'in' ? `Money now also comes from ${nameOf(q)}. What is it?` : `Money now also goes to ${nameOf(q)}. What is it for?`;
  if (q.key.startsWith('bridge:')) return `Who sent this money from ${q.name}?`;
  if (!q.name) return 'Whose address is this?';
  return only === 'in' ? `What is the money from ${q.name}?` : only === 'out' ? `What is the money sent to ${q.name}?` : `What is the money from and to ${q.name}?`;
}
/** Money that came in and money that went out are asked about on screens of their own. */
export const partTitle = (q: AddressQuestion, p: QuestionPart) => q.parts.length > 1 && !q.name && q.addresses[0] ? p.direction === 'in' ? `What is the money from ${nameOf(q)}?` : `What is the money sent to ${nameOf(q)}?` : questionTitle({ ...q, parts: [p] });
const partsOf = (qs: AddressQuestion[]) => qs.reduce((n, q) => n + q.parts.length, 0);
const ticked = (p: QuestionPart, pick?: Pick) => p.payments.filter(x => !(x.id in (pick?.except ?? {})));
const partDone = (q: AddressQuestion, p: QuestionPart, picks: Picks) => { const pick = picks[q.id]?.[p.direction]; return !!pick && (!!pick.answer || (q.kind === 'small' && p.payments.every(x => pick.except[x.id]))) && Object.values(pick.except).every(Boolean); };
const answered = (q: AddressQuestion, picks: Picks) => q.parts.every(p => partDone(q, p, picks));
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
  const answers = reply.questions.filter(q => answered(q, picks)).map(q => ({ question: q.id, parts: q.parts.map(p => { const pick = picks[q.id]![p.direction]!, except = Object.entries(pick.except).map(([payment, answer]) => ({ payment, answer: answer! })); return { direction: p.direction, answer: pick.answer ?? except[0]!.answer, ...(except.length ? { except } : {}) }; }) }));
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

/** One question on the screen at a time. Money from and to the same name is two of them, checked and saved together. History is corrected once, at the end. */
export function AddressQuestions({ address, summary }: { address: string; summary: QuestionsSummary }) {
  const { signedIn, visibleTo } = useOwner(address);
  const [reply, setReply] = useState<QuestionsReply | null>(null), [step, setStep] = useState<Step>('ask'), [current, setCurrent] = useState(''), [side, setSide] = useState<Direction | null>(null), [picks, setPicks] = useState<Picks>({}), [rest, setRest] = useState<Rest>({});
  /** Answers saved in this visit, so that the numbering goes on, and whether the rebuild that uses them was not started yet. */ const [count, setCount] = useState(0), [uncorrected, setUncorrected] = useState(false);
  const [problem, setProblem] = useState(''), [saving, setSaving] = useState(false), [when, setWhen] = useState<'started' | 'next-daily'>('started');
  /** The saved draft: when, and what it said when this page last read or wrote it. */ const [draftAt, setDraftAt] = useState<string | null>(null), [kept, setKept] = useState<AnswerDraft>({ questions: [] }), [deleting, setDeleting] = useState(false);
  const top = useRef<HTMLHeadingElement>(null), open = summary.now + summary.later + (summary.small ?? 0);
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    walletFetch(address, `/api/wallet-history/${address}/questions`, { signal: controller.signal, cache: 'no-store' }).then(async r => r.ok ? await r.json() as QuestionsReply : null).then(r => { if (!r || controller.signal.aborted) return; setReply(r); setDraftAt(r.draft ?? null); }).catch(() => { /* The page works without the questions. */ });
    return () => controller.abort();
  }, [address, open]);
  /** After the new step is on the page, also when it follows a reply of the server. */ const [moves, setMoves] = useState(0);
  useEffect(() => { if (moves) { top.current?.scrollIntoView({ block: 'nearest' }); top.current?.focus({ preventScroll: true }); } }, [moves]);
  const go = (to: Step) => { setProblem(''); setStep(to); setMoves(n => n + 1); }, show = (id: string, d: Direction | null = null) => { setCurrent(id); setSide(d); go('question'); };
  const changed = summary.changed.length > 0 && <p className="history-footnote">Saved answers changed {list(summary.changed.map(m => monthName(m, true)))}.</p>;
  const corrected = when === 'started' ? 'Your history is being corrected now. You can follow it at the top of this page, and the months update by themselves when it is done.' : 'Your history will be corrected at the next daily rebuild, about 01:17 GMT.';
  if (step === 'saved') return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Your answers are saved</h2>
    <p role="status">{corrected}</p>
    <p>Months that change will say so. {reply?.questions.length ? `${many(partsOf(reply.questions), 'question')} ${partsOf(reply.questions) === 1 ? 'is' : 'are'} left. You find ${partsOf(reply.questions) === 1 ? 'it' : 'them'} here the next time you open History.` : 'DeFiMon asks again only when something new appears.'}</p></section>;
  if (!reply || !open) return changed ? <section className="history-log questions" aria-label="Questions about your money">{changed}</section> : null;
  const { questions, left } = reply, total = partsOf(questions), most = partsOf(questions.slice(0, reply.now)), small = DIRECTIONS.reduce((s, d) => s + left[d].payments, 0), waiting = reply.waiting && <p role="status" className="questions-waiting">Saved answers are waiting for the next rebuild. Until then the months below don’t show them.</p>;
  if (!total && step === 'ask') return waiting || changed ? <section className="history-log questions" aria-label="Questions about your money">{waiting}{changed}</section> : null;

  const pick = (q: AddressQuestion, d: Direction, change: (p: Pick) => Pick) => setPicks(all => ({ ...all, [q.id]: { ...all[q.id], [d]: change(all[q.id]?.[d] ?? { except: {} }) } }));
  const begin = (requestedAt?: number) => window.dispatchEvent(new CustomEvent(REBUILD_STARTED_EVENT, { detail: { address, requestedAt: requestedAt ?? Date.now() } }));
  /** Saves one question, or one answer for everyone who is left. `input` is what the check screen showed. */
  async function save(input: AnswerInput, q: AddressQuestion | null, explained: number) {
    if (saving) return; setSaving(true); setProblem('');
    const others = q ? questions.filter(x => x.id !== q.id) : questions.filter(x => !answered(x, picks) && !x.parts.every(p => rest[p.direction])), more = !!q && others.length + small > 0;
    try {
      const r = await walletFetch(address, `/api/wallet-history/${address}/answers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...input, ...(more ? { more } : {}) }) }), body = await r.json().catch(() => ({})) as { saved?: boolean; rebuild?: string; requestedAt?: number; draft?: string; error?: string };
      if (!r.ok || !body.saved) throw new Error(body.error);
      // From here on nothing on this device knows the saved answers.
      setRest({}); setPicks(all => q ? Object.fromEntries(Object.entries(all).filter(([id]) => id !== q.id)) : {}); setKept(k => ({ questions: q ? k.questions.filter(x => x.question !== q.id) : [] })); setDraftAt(body.draft ?? null);
      const at = q ? questions.indexOf(q) : 0; setReply({ ...reply!, waiting: true, now: at < reply!.now ? Math.max(0, reply!.now - 1) : reply!.now, questions: others, money: { ...reply!.money, notExplained: explained } });
      if (more) { setCount(n => n + q.parts.length); setUncorrected(true); setCurrent((others[at] ?? others[0])?.id ?? ''); setSide(null); go('next'); return; }
      setUncorrected(false); setWhen(body.rebuild === 'next-daily' ? 'next-daily' : 'started'); go('saved'); if (body.rebuild !== 'next-daily') begin(body.requestedAt);
    } catch (e) { setProblem(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : 'Nothing was saved. Check your connection and try again.'); }
    finally { setSaving(false); }
  }
  /** One rebuild for all answers of this visit. When it can't start, the next daily one uses them. */
  async function correct() {
    const body = await walletFetch(address, `/api/wallet-history/${address}/rebuild`, { method: 'POST' }).then(async r => r.ok ? await r.json() as { requestedAt?: number } : null).catch(() => null);
    setUncorrected(false); setWhen(body ? 'started' : 'next-daily'); if (body) begin(body.requestedAt);
  }
  const stop = async () => { if (!uncorrected) { cancel(); return; } if (saving) return; setSaving(true); await correct(); setPicks({}); setSaving(false); go('saved'); };
  const cancel = () => { setPicks({}); setRest({}); setKept({ questions: [] }); go(uncorrected ? 'next' : 'ask'); };
  const draft = toDraft(reply, picks), started = new Set(draft.questions.map(q => q.question)), unkept = started.size > 0 && JSON.stringify(draft) !== JSON.stringify(kept);
  /** One request about the draft at a time. What fails leaves the choices on the screen. */
  async function draftRequest(body: DraftInput | null, done: (r: DraftReply) => void | Promise<void>) {
    if (saving) return; setSaving(true); setProblem('');
    try {
      const r = await walletFetch(address, `/api/wallet-history/${address}/draft`, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { cache: 'no-store' }), json = await r.json().catch(() => ({})) as DraftReply & { error?: string };
      if (!r.ok || json.savedAt === undefined) throw new Error(json.error);
      await done(json);
    } catch (e) { setProblem(e instanceof Error && e.message && !/fetch|network/i.test(e.message) ? e.message : `The draft was not ${body ? 'saved or changed' : 'read'}. Check your connection and try again.`); }
    finally { setSaving(false); }
  }
  /** To the question that was left half answered, else to one that is answered but not saved, else to the first. */
  const resume = (chosen: Picks) => { const begun = questions.filter(q => toDraft(reply, { [q.id]: chosen[q.id] ?? {} }).questions.length); show((begun.find(q => !answered(q, chosen)) ?? begun[0] ?? questions[0]!).id); };
  const continueDraft = () => draftRequest(null, r => { const chosen = fromDraft(r); setPicks(chosen); setRest({}); setDraftAt(r.savedAt); setKept(toDraft(reply, chosen)); resume(chosen); });
  const finishLater = () => draftRequest({ ...draft, basedOn: draftAt }, async r => { setDraftAt(r.savedAt); setKept(draft); setRest({}); if (uncorrected) await correct(); go('drafted'); });
  const deleteDraft = () => draftRequest({ questions: [], basedOn: draftAt }, () => { setDraftAt(null); setDeleting(false); cancel(); });
  const later = unkept && <button type="button" className="secondary" onClick={() => { void finishLater(); }} disabled={saving}>Save and finish later</button>;
  const laterNote = unkept && <p className="history-footnote">“Save and finish later” keeps a draft. {signedIn && visibleTo === 'owner' ? 'Only you can open it.' : 'Anyone who enters this wallet address can open the draft until you finish or delete it, unless you sign in and choose “Only me” at the top of this page.'}</p>;
  const alert = problem && <p className="error" role="alert">{problem}</p>;

  if (step === 'drafted') return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Your draft is saved</h2>
    <p role="status">The answers in it are not final yet. To go on later, open History for this wallet and press “Continue my answers”.</p>
    {count > 0 && <p>The {many(count, 'answer')} you saved before {count === 1 ? 'is' : 'are'} final. {corrected}</p>}
    <div className="questions-buttons"><button type="button" onClick={() => resume(picks)}>Continue now</button></div></section>;
  if (step === 'ask') return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>Who is behind this money?</h2>
    {waiting}
    {questions.every(x => x.kind === 'small') ? <p>Only small payments are left: {many(questions[0]!.parts.reduce((n, p) => n + p.payments.length, 0), 'payment')}, {whole(questions[0]!.usd)} in all. You can say for each of them what it was, or leave them as “not explained yet”.</p> : <><p>{whole(reply.money.notExplained)} came from or went to people, exchanges and other addresses, and nobody has said what it was. The owner can explain it: DeFiMon has <strong>{many(total, 'question')}</strong>{total > 1 && ', largest first'}. {reply.now === 0 ? `This month’s questions are answered, so ${total === 1 ? 'it' : 'they'} can wait until next month.` : most < total ? `The first ${most === 1 ? 'one explains' : `${most} explain`} most of it.` : ''}</p>
    {total > 1 && <p>They come one at a time. Your answers are saved as you go, so you can stop at any time.</p>}</>}
    <p className="questions-ask"><strong>Is this your wallet?</strong></p>
    {draftAt ? <>
      <p>You saved a draft on {dateText(draftAt)}. Its answers are not final yet.</p>
      {deleting ? <><p><strong>Delete the draft?</strong> Its answers can’t be brought back.</p><div className="questions-buttons"><button type="button" onClick={() => { void deleteDraft(); }} disabled={saving}>{saving ? 'Deleting…' : 'Yes, delete it'}</button><button type="button" className="secondary" onClick={() => setDeleting(false)} disabled={saving}>Keep it</button></div></>
        : <div className="questions-buttons"><button type="button" onClick={() => { void continueDraft(); }} disabled={saving}>{saving ? 'Opening…' : 'Continue my answers'}</button><button type="button" className="secondary" onClick={() => go('no')}>No</button><button type="button" className="text-button" onClick={() => { setProblem(''); setDeleting(true); }} disabled={saving}>Delete the draft</button></div>}
      {alert}
    </> : <div className="questions-buttons"><button type="button" onClick={() => show(questions[0]!.id)}>{reply.now ? 'Yes, ask me' : 'Yes, ask me now'}</button><button type="button" className="secondary" onClick={() => go('no')}>No</button></div>}
    {changed}
  </section>;
  if (step === 'no') return <section className="history-log questions" aria-label="Questions about your money"><p ref={top} tabIndex={-1}>This money stays under “not explained yet”. <button type="button" className="text-button" onClick={() => go('ask')}>It is my wallet</button></p>{changed}</section>;

  const q = questions.find(x => x.id === current) ?? questions[0], screens = questions.flatMap(x => x.parts.map(p => ({ q: x, p }))), begins = screens.findIndex(s => s.q === q);
  if (step === 'question' && q) {
    // Without a side: to the one that has no answer yet.
    const p = q.parts.find(x => x.direction === side) ?? q.parts.find(x => !partDone(q, x, picks)) ?? q.parts[0]!, at = begins + q.parts.indexOf(p), previous = screens[at - 1], open = q.parts.find(x => x !== p && !partDone(q, x, picks));
    return <section className="history-log questions" aria-label="Questions about your money">
      <p className="questions-count">Question {count + at + 1} of {count + total}</p>
      <h2 ref={top} tabIndex={-1}>{partTitle(q, p)}</h2>
      <Who q={q} />
      {q.kind === 'stands-out' && <p>{p.payments.length === 1 ? 'It is' : 'They are'} much larger than any payment before, or in another kind of coin, so your earlier answer may not fit.</p>}
      <Part key={`${q.id}|${p.direction}`} id={`${at}-${p.direction}`} part={p} named={!!q.name} each={q.kind === 'small'} pick={picks[q.id]?.[p.direction]} change={f => { setSide(p.direction); pick(q, p.direction, f); }} />
      <div className="questions-buttons"><button type="button" onClick={() => open ? show(q.id, open.direction) : go('check')} disabled={!partDone(q, p, picks)}>{open ? 'Next' : q.parts.length > 1 ? 'Check my answers' : 'Check my answer'}</button>
        <button type="button" className="secondary" onClick={() => { const next = screens[at + 1]; if (next) show(next.q.id, next.p.direction); else { setCurrent(questions[0]!.id); setSide(null); go('next'); } }}>Skip for now</button>
        {later}
        <button type="button" className="text-button" onClick={() => previous ? show(previous.q.id, previous.p.direction) : cancel()}>{previous ? 'Back' : 'Cancel'}</button></div>
      {alert}{laterNote}
    </section>;
  }
  const open_ = questions.filter(x => !answered(x, picks)), restUsd = (d: Direction) => open_.reduce((s, x) => s + x.parts.reduce((t, p) => t + (p.direction === d ? p.usd : 0), 0), 0) + left[d].usd;
  if (step === 'rest') { const sides = DIRECTIONS.filter(d => restUsd(d) > 0); return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>One answer for everyone who is left</h2>
    <p>{open_.length > 0 ? `${many(partsOf(open_), 'question')}${small ? ` and ${many(small, 'small payment')}` : ''}` : many(small, 'small payment')}. Choose this only when the same answer is true for all of them.</p>
    {sides.map(d => <fieldset key={d} className="questions-part"><legend>{d === 'in' ? 'Came in' : 'Went out'} <strong>{whole(restUsd(d))}</strong></legend><Choices id={`rest-${d}`} direction={d} chosen={rest[d]} choose={a => setRest(r => ({ ...r, [d]: a }))} /></fieldset>)}
    <div className="questions-buttons"><button type="button" disabled={!sides.some(d => rest[d])} onClick={() => go('check')}>Check my answers</button><button type="button" className="text-button" onClick={() => { setRest({}); go('next'); }}>Don’t do this</button></div>
  </section>; }
  const everyone = DIRECTIONS.some(d => rest[d]);
  if (step !== 'check' || (!everyone && !q)) { const half = draft.questions.reduce((n, x) => n + x.parts.length, 0), money = questions.reduce((s, x) => s + x.usd, 0) + left.in.usd + left.out.usd; return <section className="history-log questions" aria-label="Questions about your money">
    <h2 ref={top} tabIndex={-1}>{uncorrected ? 'Your answer is saved' : `${many(total, 'question')} ${total === 1 ? 'is' : 'are'} left`}</h2>
    <p role="status">{total ? `${many(total, 'question')}${small ? ` and ${many(small, 'small payment')}` : ''}` : many(small, 'small payment')} {total + small === 1 ? 'is' : 'are'} left, {whole(money)} in all. They can wait until you have time.{uncorrected && ' Your history is corrected when you stop, or at the next daily rebuild.'}</p>
    {half > 0 && <p>{many(half, 'question')} {half === 1 ? 'has' : 'have'} choices that are not final. {unkept ? 'They are lost when you stop, unless you press “Save and finish later”.' : 'They stay in your draft.'}</p>}
    <div className="questions-buttons">{q && <button type="button" onClick={() => show(q.id)} disabled={saving}>Next question</button>}{later}<button type="button" className={q ? 'secondary' : undefined} onClick={() => { void stop(); }} disabled={saving}>{uncorrected ? 'Stop and correct my history' : 'Stop here'}</button>{(small > 0 || questions.some(x => x.kind !== 'small')) && <button type="button" className="text-button" onClick={() => go('rest')} disabled={saving}>One answer for everyone who is left</button>}</div>
    {alert}{laterNote}
  </section>; }

  // One question, or, with one answer for everyone who is left, that answer and every question that has its own.
  const one = everyone ? null : q!, given = one ? [one] : questions.filter(x => answered(x, picks)), mine: Picks = one ? { [one.id]: picks[one.id]! } : picks, after = Math.max(0, reply.money.notExplained - explainedBy(reply, mine, rest)), single = one?.parts.length === 1, word = single ? 'answer' : 'answers';
  return <section className="history-log questions" aria-label="Questions about your money">
    {one && <p className="questions-count">{single ? 'Question' : 'Questions'} {count + begins + 1}{!single && ` and ${count + begins + 2}`} of {count + total}</p>}
    <h2 ref={top} tabIndex={-1}>Check your {word}</h2>
    <ul className="questions-answers">
      {given.flatMap(x => x.parts.map(p => { const y = picks[x.id]![p.direction]!, own = Object.entries(y.except); return <li key={`${x.id}|${p.direction}`}><div><small>{x.kind === 'small' ? `Small payments that ${p.direction === 'in' ? 'came in' : 'went out'}` : x.kind === 'stands-out' ? `Stands out, ${p.direction === 'in' ? 'from' : 'to'}` : p.direction === 'in' ? 'From' : 'To'}{x.kind !== 'small' && ` ${nameOf(x)}`}, {whole(ticked(p, y).reduce((s, z) => s + z.usd, 0))}</small><strong>{y.answer ? ANSWERS[p.direction][y.answer]!.name : 'Each payment has its own answer'}</strong>
        {own.map(([id, a]) => { const z = p.payments.find(v => v.id === id)!; return <small key={id}>{dateText(z.time)}, {amount(z.usd)}: {ANSWERS[p.direction][a!]!.name}</small>; })}</div>
        <button type="button" className="text-button" onClick={() => { setRest({}); show(x.id, p.direction); }} aria-label={`Change the answer about ${nameOf(x)}`}>Change</button></li>; }))}
      {DIRECTIONS.filter(d => rest[d]).map(d => <li key={d}><div><small>{d === 'in' ? 'From' : 'To'} everyone who is left, {whole(restUsd(d))}</small><strong>{ANSWERS[d][rest[d]!]!.name}</strong></div><button type="button" className="text-button" onClick={() => go('rest')} aria-label="Change the answer about everyone who is left">Change</button></li>)}
    </ul>
    <dl className="questions-money"><div><dt>Not explained now</dt><dd>{whole(reply.money.notExplained)}</dd></div><div><dt>After you save</dt><dd>{whole(after)}</dd></div></dl>
    <div className="questions-warning"><p><strong>Please check {single ? 'it' : 'them'} carefully.</strong> {signedIn ? `Only you can see and change ${single ? 'it' : 'them'} later, under “My answers”.` : `Only the owner can see and change ${single ? 'it' : 'them'} later, after signing in with this wallet.`}</p><p>DeFiMon keeps {single ? 'it' : 'them'} in its private Google Drive and corrects your history with {single ? 'it' : 'them'}. {signedIn && visibleTo === 'owner' ? 'Only you see this history.' : 'Your history’s totals stay public: anyone who enters this address sees them, unless you choose “Only me”.'} <a href="privacy.html">Privacy policy</a></p></div>
    {alert}
    <div className="questions-buttons"><button type="button" onClick={() => { void save(toInput(reply, mine, rest), one, after); }} disabled={saving}>{saving ? 'Saving…' : `Save my ${word}`}</button>{later}<button type="button" className="text-button" onClick={() => { if (one) show(one.id, one.parts.at(-1)!.direction); else { setRest({}); go('next'); } }} disabled={saving}>Back</button></div>
    {laterNote}
  </section>;
}

/** The address in full, or the exchange with all its addresses. */
function Who({ q }: { q: AddressQuestion }) {
  if (q.kind === 'small') return <p>Each was too small for a question of its own. They come from and went to different people and places.</p>;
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
export function Part({ id, part, named, each, pick, change }: { id: string; part: QuestionPart; named: boolean; /** Every payment shows its own choice at once. */ each: boolean; pick?: Pick; change: (f: (p: Pick) => Pick) => void }) {
  const [shown, setShown] = useState(FIRST);
  const { payments, direction } = part, day = dayFormat([payments[0]!.time, payments.at(-1)!.time]), first = payments[0]!.time, last = payments.at(-1)!.time, on = ticked(part, pick), off = Object.keys(pick?.except ?? {}), missing = Object.values(pick?.except ?? {}).some(a => !a);
  // The payments that matter most stand where nobody can miss them.
  const largest = [...payments].sort((a, b) => b.usd - a.usd);
  return <fieldset className="questions-part">
    <legend>{direction === 'in' ? 'Came in' : 'Went out'} <strong>{whole(part.usd)}</strong><small>{many(payments.length, 'payment')}, {dateText(first) === dateText(last) ? dateText(last) : `${day(first)} to ${dateText(last)}`}</small></legend>
    {each && <p>One answer for all of them, or a different one for each payment below:</p>}
    <Choices id={id} direction={direction} chosen={pick?.answer} choose={answer => change(p => ({ ...p, answer }))} />
    <details open={each || undefined}><summary>See {payments.length === 1 ? 'the payment' : `the ${payments.length.toLocaleString('en-US')} payments, largest first`}{off.length > 0 && `. ${off.length} answered on ${off.length === 1 ? 'its' : 'their'} own`}</summary>
      {payments.length > 1 && !each && <p className="history-footnote">Was one of them for something else? Untick it and answer it on its own.</p>}
      <ul className="questions-payments">{largest.slice(0, shown).map(p => { const apart = !!pick && p.id in pick.except, site = placeExplorer(p.network), text = `${dateText(p.time)}, ${amount(p.usd)}`, who = each ? p.name ?? (p.address ? short(p.address) : 'no name on the chain') : named && p.address && short(p.address); return <li key={p.id}>
        <label>{payments.length > 1 && !each && <input type="checkbox" checked={!apart} disabled={!apart && on.length === 1} onChange={() => change(x => { const { [p.id]: _, ...others } = x.except; return { ...x, except: apart ? others : { ...x.except, [p.id]: undefined } }; })} />}<span><strong>{text}</strong><small>{p.coins}{p.coins && ', '}{chain(p.network)}{who && `, ${each && (p.name || p.address) ? direction === 'in' ? 'from ' : 'to ' : ''}${who}`}</small></span></label>
        {site && !p.hash.includes(' ') && <a href={`${site}/tx/${p.hash}`} target="_blank" rel="noreferrer" aria-label={`See the payment of ${text} on chain`}>See it</a>}
        {(apart || each) && <select aria-label={`What was the payment of ${text}?`} value={pick?.except[p.id] ?? ''} onChange={e => { const a = e.target.value as AnswerId | ''; change(x => { const { [p.id]: _, ...others } = x.except; return { ...x, except: a ? { ...others, [p.id]: a } : each ? others : { ...others, [p.id]: undefined } }; }); }}><option value="">{each && pick?.answer ? `As above: ${ANSWERS[direction][pick.answer]!.name}` : 'What was it?'}</option>{choices(direction).map(([a, c]) => <option key={a} value={a}>{c.name}</option>)}</select>}
      </li>; })}</ul>
      {payments.length > shown && <button type="button" className="text-button" onClick={() => setShown(n => n + 100)}>Show {Math.min(100, payments.length - shown)} more</button>}
    </details>
    {each && !pick?.answer && off.length > 0 && off.length < payments.length && <p className="questions-effect">{many(payments.length - off.length, 'payment')} still {payments.length - off.length === 1 ? 'needs' : 'need'} an answer.</p>}
    {missing && <p className="questions-effect">Say what the unticked payment{off.length === 1 ? '' : 's'} was, or tick {off.length === 1 ? 'it' : 'them'} again.</p>}
  </fieldset>;
}
