import { isAnswer, type AnswerDraft, type DraftReply, type QuestionsFile } from '../src/address-questions.js';
import { AnswerError, answeredQuestions, type WalletAnswers } from './address-answers.js';
/**
 * "Save and finish later": choices the owner has not finished, in a private file of their own beside the saved answers
 * (docs/history/address-questions.md). Only this file can be read back. The rebuild never opens it, so a draft changes nothing in
 * History. DeFiMon has no login, so anyone who enters the wallet address can open the draft; the page says so.
 */
export const draftName = (address: string) => `${address.toLowerCase()}-draft.json`;
export interface DraftFile extends DraftReply { version: 1; address: string }
/** Null for a file that holds no draft, so that a damaged one can't keep the questions from being shown. */
export function parseDraft(text: string): DraftFile | null {
  try { const v = JSON.parse(text) as DraftFile; return v?.version === 1 && typeof v.savedAt === 'string' && Array.isArray(v.questions) ? v : null; } catch { return null; }
}
/** What of the draft still fits the open questions. A question that was answered since is never shown again. */
export function openDraft(file: QuestionsFile, saved: WalletAnswers | null, draft: DraftFile | null): DraftFile | null {
  if (!draft) return null;
  const done = answeredQuestions(file, saved);
  const questions = draft.questions.flatMap(d => {
    const q = file.questions.find(x => x.id === d.question); if (!q || done.has(q.id)) return [];
    const parts = d.parts.flatMap(p => { const ids = new Set(q.parts.find(x => x.direction === p.direction)?.payments.map(x => x.id)), except = p.except?.filter(e => ids.has(e.payment)); return ids.size && (p.answer || except?.length) ? [{ direction: p.direction, ...(p.answer ? { answer: p.answer } : {}), ...(except?.length ? { except } : {}) }] : []; });
    return parts.length ? [{ question: d.question, parts }] : [];
  });
  return questions.length ? { ...draft, questions } : null;
}
/** Checks a draft the page sent. Null when it is empty, which deletes the saved one. `before` is the draft that is open now. */
export function newDraft(file: QuestionsFile, saved: WalletAnswers | null, before: DraftFile | null, input: unknown, now: Date): DraftFile | null {
  const bad = () => new AnswerError('This draft does not fit the open questions. Load the page again.', 400), body = input as AnswerDraft & { basedOn: string | null };
  if (!body || typeof body !== 'object' || !Array.isArray(body.questions) || (body.basedOn !== null && typeof body.basedOn !== 'string') || Object.keys(body).some(k => k !== 'questions' && k !== 'basedOn')) throw bad();
  if (body.basedOn !== (before?.savedAt ?? null)) throw new AnswerError('The draft was changed in another window, so this one was not saved. Load the page again to see the newer draft.', 409);
  const done = answeredQuestions(file, saved), seen = new Set<string>();
  const questions = body.questions.map(given => {
    const q = file.questions.find(x => x.id === given?.question); if (!q || seen.has(q.id) || !Array.isArray(given.parts) || !given.parts.length) throw bad();
    if (done.has(q.id)) throw new AnswerError('One of these questions was answered already. Load the page again.', 409);
    seen.add(q.id); const sides = new Set<string>();
    return { question: q.id, parts: given.parts.map(p => {
      const part = q.parts.find(x => x.direction === p?.direction); if (!part || sides.has(part.direction) || (p.answer !== undefined && !isAnswer(part.direction, p.answer)) || (p.except !== undefined && !Array.isArray(p.except))) throw bad();
      sides.add(part.direction); const ids = new Set(part.payments.map(x => x.id)), apart = new Set<string>();
      const except = (p.except ?? []).map(e => { if (!ids.has(e?.payment) || apart.has(e.payment) || (e.answer !== undefined && !isAnswer(part.direction, e.answer))) throw bad(); apart.add(e.payment); return { payment: e.payment, ...(e.answer ? { answer: e.answer } : {}) }; });
      if (!p.answer && !except.length) throw bad();
      return { direction: part.direction, ...(p.answer ? { answer: p.answer } : {}), ...(except.length ? { except } : {}) };
    }) };
  });
  return questions.length ? { version: 1, address: file.address, savedAt: now.toISOString(), questions } : null;
}
