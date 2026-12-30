import { isAnswer, type AnswerId, type AnswerInput, type Direction, type QuestionsFile, type QuestionsReply } from '../src/address-questions.js';
/**
 * The answers of one wallet's owner, in one private file beside its saved history (docs/history/address-questions.md). Only the
 * rebuild reads what they say. The server reads the file to know what was answered already; it never sends an answer back,
 * and nothing here is ever written to a log.
 */
export const answersName = (address: string) => `${address.toLowerCase()}-answers.json`;
/** `all` covers every earlier and later payment of this kind too; `these` covers only the payments named. */
export interface SavedAnswer { key: string; direction: Direction; answer: AnswerId; covers: 'all' | 'these'; payments: string[]; question: string; savedAt: string }
export interface WalletAnswers { version: 1; address: string; updatedAt: string; answers: SavedAnswer[] }
export function parseAnswers(value: unknown): WalletAnswers {
  const v = value as WalletAnswers;
  if (!v || v.version !== 1 || typeof v.address !== 'string' || typeof v.updatedAt !== 'string' || !Array.isArray(v.answers) || !v.answers.every(a => a && typeof a.key === 'string' && (a.direction === 'in' || a.direction === 'out') && isAnswer(a.direction, a.answer) && (a.covers === 'all' || a.covers === 'these') && Array.isArray(a.payments) && typeof a.savedAt === 'string'))
    throw new Error('Not an answers file.');
  return v;
}
/** What the person sent does not fit the open questions. The message is safe to show. */
export class AnswerError extends Error { constructor(message: string, readonly status: 400 | 409) { super(message); } }

/** The questions still open once the saved answers are counted, without a word about the answers. */
export function openQuestions(file: QuestionsFile, saved: WalletAnswers | null): QuestionsReply {
  const { done, left } = remaining(file, saved), open = file.questions.filter(q => !done.has(q.id));
  const total = (direction: Direction) => { const l = left.filter(x => x.direction === direction); return { usd: cents(l.reduce((s, x) => s + x.usd, 0)), payments: l.reduce((s, x) => s + x.payments.length, 0) }; };
  return { address: file.address, waiting: !!saved && saved.updatedAt !== file.answersAt, now: file.questions.slice(0, file.now).filter(q => !done.has(q.id)).length, questions: open, left: { in: total('in'), out: total('out') }, money: file.money };
}
/** Questions the saved answers cover already. */
export const answeredQuestions = (file: QuestionsFile, saved: WalletAnswers | null) => remaining(file, saved).done;
const cents = (v: number) => Math.round(v * 100) / 100;
function remaining(file: QuestionsFile, saved: WalletAnswers | null) {
  const paid = new Set(saved?.answers.flatMap(a => a.payments)), known = new Set(saved?.answers.filter(a => a.covers === 'all').map(a => `${a.key}|${a.direction}`));
  // A payment that arrived after the answer is covered by it, unless it stands out.
  const done = new Set(file.questions.filter(q => q.parts.every(p => (q.kind !== 'stands-out' && known.has(`${q.key}|${p.direction}`)) || p.payments.every(x => paid.has(x.id)))).map(q => q.id));
  return { paid, done, left: file.left.filter(l => !l.payments.every(id => paid.has(id))) };
}
/** Adds the answers to the wallet's file. Every question is answered once: an answer that is already saved is never replaced. */
export function addAnswers(file: QuestionsFile, saved: WalletAnswers | null, input: unknown, now: Date): WalletAnswers {
  const bad = () => new AnswerError('These answers do not fit the open questions. Load the page again.', 400), body = input as AnswerInput, savedAt = now.toISOString();
  if (!body || typeof body !== 'object' || !Array.isArray(body.answers) || (body.rest !== undefined && !Array.isArray(body.rest)) || Object.keys(body).some(k => k !== 'answers' && k !== 'rest') || (!body.answers.length && !body.rest?.length)) throw bad();
  const { paid, done, left } = remaining(file, saved), added: SavedAnswer[] = [], seen = new Set<string>();
  for (const given of body.answers) {
    const q = file.questions.find(x => x.id === given?.question); if (!q || seen.has(q.id) || !Array.isArray(given.parts)) throw bad();
    if (done.has(q.id)) throw new AnswerError('One of these questions was answered already. A saved answer can’t be changed.', 409);
    seen.add(q.id); if (given.parts.length !== q.parts.length) throw bad();
    for (const part of q.parts) {
      const mine = given.parts.filter(p => p?.direction === part.direction), one = mine[0], except = one?.except ?? [];
      if (mine.length !== 1 || !one || !isAnswer(part.direction, one.answer) || !Array.isArray(except)) throw bad();
      const ids = new Set(part.payments.map(p => p.id)), apart = new Map<string, AnswerId>();
      for (const e of except) { if (!ids.has(e?.payment) || apart.has(e.payment) || !isAnswer(part.direction, e.answer)) throw bad(); apart.set(e.payment, e.answer); }
      const base = { key: q.key, direction: part.direction, question: q.id, savedAt };
      added.push({ ...base, answer: one.answer, covers: q.kind === 'stands-out' ? 'these' : 'all', payments: part.payments.map(p => p.id).filter(id => !apart.has(id)) });
      for (const answer of new Set(apart.values())) added.push({ ...base, answer, covers: 'these', payments: [...apart].filter(([, a]) => a === answer).map(([id]) => id) });
    }
  }
  const everyone = new Set<Direction>();
  for (const r of body.rest ?? []) {
    if ((r?.direction !== 'in' && r?.direction !== 'out') || everyone.has(r.direction) || !isAnswer(r.direction, r.answer)) throw bad();
    everyone.add(r.direction);
    for (const q of file.questions) if (!done.has(q.id) && !seen.has(q.id)) for (const p of q.parts) if (p.direction === r.direction) added.push({ key: q.key, direction: r.direction, answer: r.answer, covers: q.kind === 'stands-out' ? 'these' : 'all', payments: p.payments.map(x => x.id), question: q.id, savedAt });
    for (const l of left) if (l.direction === r.direction) added.push({ key: l.key, direction: r.direction, answer: r.answer, covers: l.key === 'unnamed' ? 'these' : 'all', payments: l.payments.filter(id => !paid.has(id)), question: 'rest', savedAt });
  }
  return { version: 1, address: file.address, updatedAt: savedAt, answers: [...saved?.answers ?? [], ...added] };
}
