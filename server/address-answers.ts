import { isAnswer, SMALL, type AddressQuestion, type AnswerId, type AnswerInput, type ChangeInput, type Direction, type MyAnswer, type MyAnswers, type QuestionPayment, type QuestionsFile, type QuestionsReply } from '../src/address-questions.js';
/**
 * The answers of one wallet's owner, in one private file beside its saved history (docs/history/address-questions.md). The rebuild
 * reads what they say, and only the owner, signed in with the wallet, gets them back and can change them. Nothing here is ever
 * written to a log.
 */
export const answersName = (address: string) => `${address.toLowerCase()}-answers.json`;
/** `all` covers every earlier and later payment of this kind too; `these` covers only the payments named. */
export interface SavedAnswer { key: string; direction: Direction; answer: AnswerId; covers: 'all' | 'these'; payments: string[]; question: string; savedAt: string; /** Given or changed by the owner, signed in with the wallet. */ signedIn?: true }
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
  const { done, left: all } = remaining(file, saved), small = smallQuestion(file, saved), open = [...file.questions.filter(q => !done.has(q.id)), ...(small ? [small] : [])], left = small ? [] : all;
  const total = (direction: Direction) => { const l = left.filter(x => x.direction === direction); return { usd: cents(l.reduce((s, x) => s + x.usd, 0)), payments: l.reduce((s, x) => s + x.payments.length, 0) }; };
  return { address: file.address, waiting: !!saved && saved.updatedAt !== file.answersAt, now: file.questions.slice(0, file.now).filter(q => !done.has(q.id)).length, questions: open, left: { in: total('in'), out: total('out') }, money: file.money };
}
/** All payments too small for a question of their own, as one question with an answer for each. Null when none is left, or the file doesn't list them. */
function smallQuestion(file: QuestionsFile, saved: WalletAnswers | null): AddressQuestion | null {
  const { paid, left } = remaining(file, saved); if (!left.length || !left.every(l => l.list)) return null;
  const parts = (['in', 'out'] as const).flatMap(direction => { const payments = left.flatMap(l => l.direction === direction ? l.list!.filter(p => !paid.has(p.id)) : []).sort((a, b) => a.time.localeCompare(b.time)); return payments.length ? [{ direction, usd: cents(payments.reduce((s, p) => s + p.usd, 0)), payments }] : []; });
  return { id: SMALL, key: SMALL, kind: 'small', name: null, addresses: [], usd: cents(parts.reduce((s, p) => s + p.usd, 0)), parts };
}
/** Everything that can be answered: the questions of the file, and the small payments. */
export const findQuestion = (file: QuestionsFile, saved: WalletAnswers | null, id: unknown) => id === SMALL ? smallQuestion(file, saved) : file.questions.find(q => q.id === id);
/** Questions the saved answers cover already. */
export const answeredQuestions = (file: QuestionsFile, saved: WalletAnswers | null) => remaining(file, saved).done;
const cents = (v: number) => Math.round(v * 100) / 100;
function remaining(file: QuestionsFile, saved: WalletAnswers | null) {
  const paid = new Set(saved?.answers.flatMap(a => a.payments)), known = new Set(saved?.answers.filter(a => a.covers === 'all').map(a => `${a.key}|${a.direction}`));
  // A payment that arrived after the answer is covered by it, unless it stands out.
  const done = new Set(file.questions.filter(q => q.parts.every(p => (q.kind !== 'stands-out' && known.has(`${q.key}|${p.direction}`)) || p.payments.every(x => paid.has(x.id)))).map(q => q.id));
  return { paid, done, left: file.left.filter(l => !l.payments.every(id => paid.has(id))) };
}
/** Adds the answers to the wallet's file. Every question is answered once: only `changeAnswer` replaces an answer that is already saved. */
export function addAnswers(file: QuestionsFile, saved: WalletAnswers | null, input: unknown, now: Date, signedIn = false): WalletAnswers {
  const bad = () => new AnswerError('These answers do not fit the open questions. Load the page again.', 400), body = input as AnswerInput, savedAt = now.toISOString();
  if (!body || typeof body !== 'object' || !Array.isArray(body.answers) || (body.rest !== undefined && !Array.isArray(body.rest)) || Object.keys(body).some(k => k !== 'answers' && k !== 'rest') || (!body.answers.length && !body.rest?.length)) throw bad();
  const { paid, done, left } = remaining(file, saved), added: SavedAnswer[] = [], seen = new Set<string>();
  for (const given of body.answers) {
    const q = findQuestion(file, saved, given?.question); if (!q || seen.has(q.id) || !Array.isArray(given.parts)) throw bad();
    if (done.has(q.id)) throw new AnswerError('One of these questions was answered already. Its owner can change the answer under “My answers”, after signing in.', 409);
    seen.add(q.id); if (given.parts.length !== q.parts.length) throw bad();
    for (const part of q.parts) {
      const mine = given.parts.filter(p => p?.direction === part.direction), one = mine[0], except = one?.except ?? [];
      if (mine.length !== 1 || !one || !isAnswer(part.direction, one.answer) || !Array.isArray(except)) throw bad();
      const ids = new Set(part.payments.map(p => p.id)), apart = new Map<string, AnswerId>();
      for (const e of except) { if (!ids.has(e?.payment) || apart.has(e.payment) || !isAnswer(part.direction, e.answer)) throw bad(); apart.set(e.payment, e.answer); }
      if (q.kind === 'small') {
        // Each sender keeps its own key. The answer covers its later payments too, unless its payments got different ones.
        for (const l of left) if (l.direction === part.direction) {
          const by = new Map<AnswerId, string[]>(); for (const id of l.payments) if (!paid.has(id)) { const a = apart.get(id) ?? one.answer; by.set(a, [...by.get(a) ?? [], id]); }
          for (const [answer, payments] of by) added.push({ key: l.key, direction: l.direction, answer, covers: l.key === 'unnamed' || by.size > 1 ? 'these' : 'all', payments, question: q.id, savedAt });
        }
        continue;
      }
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
    if (!seen.has(SMALL)) for (const l of left) if (l.direction === r.direction) added.push({ key: l.key, direction: r.direction, answer: r.answer, covers: l.key === 'unnamed' ? 'these' : 'all', payments: l.payments.filter(id => !paid.has(id)), question: 'rest', savedAt });
  }
  return { version: 1, address: file.address, updatedAt: savedAt, answers: [...saved?.answers ?? [], ...added.map(a => signedIn ? { ...a, signedIn } as const : a)] };
}

interface Group { key: string; direction: Direction; name: string | null; saved: SavedAnswer[]; /** The answer for later payments. */ standing: SavedAnswer | null; payments: (QuestionPayment & { answer: AnswerId })[]; unlisted: string[] }
/** The saved answers by who sent or got the money, with every payment DeFiMon can show for them. */
function groupsOf(file: QuestionsFile | null, saved: WalletAnswers): Group[] {
  const named = new Map<string, AnswerId>(), listed = new Map<string, { key: string; direction: Direction; name: string | null; payment: QuestionPayment; /** Covered by an answer about its sender. */ covered: boolean }>(), keyOfAddress = new Map<string, string>();
  for (const a of saved.answers) for (const id of a.payments) if (!named.has(id)) named.set(id, a.answer);
  const add = (key: string, direction: Direction, name: string | null, payments: QuestionPayment[], covered: boolean) => { for (const { name: own, ...payment } of payments) { listed.set(`${payment.id}|${direction}`, { key, direction, name: name ?? own ?? null, payment, covered }); if (payment.address) keyOfAddress.set(payment.address, key); } };
  for (const l of file?.left ?? []) add(l.key, l.direction, null, l.list ?? [], true);
  for (const q of file?.questions ?? []) for (const p of q.parts) add(q.key, p.direction, q.name, p.payments, q.kind !== 'stands-out');
  for (const a of file?.answered ?? []) add(a.key, a.direction, a.name, a.payments, true);
  const groups = new Map<string, Group>();
  for (const a of saved.answers) {
    // An address answered before its exchange had a name belongs to that exchange now.
    const key = a.key.startsWith('address:') ? keyOfAddress.get(a.key.slice(8)) ?? a.key : a.key, id = `${key}|${a.direction}`, group = groups.get(id) ?? { key, direction: a.direction, name: key.startsWith('exchange:') ? key.slice(9) : null, saved: [], standing: null, payments: [], unlisted: [] };
    group.saved.push(a); if (a.covers === 'all') group.standing ??= a; for (const p of a.payments) if (!listed.has(`${p}|${a.direction}`)) group.unlisted.push(p); groups.set(id, group);
  }
  for (const { key, direction, name, payment, covered } of listed.values()) { const group = groups.get(`${key}|${direction}`), answer = named.get(payment.id) ?? (covered ? group?.standing?.answer : undefined); if (group && answer) { group.name ??= name; group.payments.push({ ...payment, answer }); } }
  return [...groups.values()];
}
/** What the signed-in owner sees: largest first. */
export function myAnswers(address: string, file: QuestionsFile | null, saved: WalletAnswers | null): MyAnswers {
  const answers = (saved ? groupsOf(file, saved) : []).map((g): MyAnswer => ({
    key: g.key, direction: g.direction, name: g.name, addresses: [...new Set([...(g.key.startsWith('address:') ? [g.key.slice(8)] : []), ...g.payments.flatMap(p => p.address ? [p.address] : [])])], usd: cents(g.payments.reduce((s, p) => s + p.usd, 0)),
    answer: g.standing?.answer ?? null, payments: g.payments.sort((a, b) => b.usd - a.usd), unlisted: g.unlisted.length, savedAt: g.saved.map(a => a.savedAt).sort().at(-1)!, signedIn: g.saved.every(a => a.signedIn === true),
  }));
  return { address, updatedAt: saved?.updatedAt ?? null, waiting: !!saved && saved.updatedAt !== file?.answersAt, answers: answers.sort((a, b) => b.usd - a.usd || a.key.localeCompare(b.key)) };
}
/** Replaces what was saved about one person or exchange in one direction. Payments DeFiMon can't list here keep an answer of their own. */
export function changeAnswer(file: QuestionsFile | null, saved: WalletAnswers | null, input: unknown, now: Date): WalletAnswers {
  const bad = () => new AnswerError('This change does not fit the saved answers. Load the page again.', 400), body = input as ChangeInput;
  if (!body || typeof body !== 'object' || Object.keys(body).some(k => !['basedOn', 'key', 'direction', 'answer', 'except'].includes(k)) || (body.direction !== 'in' && body.direction !== 'out') || !isAnswer(body.direction, body.answer) || !Array.isArray(body.except ?? [])) throw bad();
  if (!saved || body.basedOn !== saved.updatedAt) throw new AnswerError('The answers were changed in another window. Load the page again.', 409);
  const group = groupsOf(file, saved).find(g => g.key === body.key && g.direction === body.direction); if (!group) throw bad();
  const listed = new Set(group.payments.map(p => p.id)), apart = new Map<string, AnswerId>();
  for (const e of body.except ?? []) { if (!listed.has(e?.payment) || apart.has(e.payment) || !isAnswer(body.direction, e.answer)) throw bad(); apart.set(e.payment, e.answer); }
  const before = new Map<string, AnswerId>(); for (const a of group.saved) for (const id of a.payments) if (!before.has(id)) before.set(id, a.answer);
  const by = new Map<AnswerId, string[]>([[body.answer, []]]);
  for (const id of new Set([...listed, ...group.unlisted])) { const answer = listed.has(id) ? apart.get(id) ?? body.answer : before.get(id) === group.standing?.answer ? body.answer : before.get(id)!; by.set(answer, [...by.get(answer) ?? [], id]); }
  // The answer keeps its month, so that a change does not use up one of this month's questions.
  const { question, savedAt } = group.saved[0]!, all = body.key !== 'unnamed' && (!!group.standing || by.size === 1);
  const next = [...by].flatMap(([answer, payments]): SavedAnswer[] => { const covers = all && answer === body.answer ? 'all' : 'these'; return payments.length || covers === 'all' ? [{ key: group.key, direction: group.direction, answer, covers, payments, question, savedAt, signedIn: true }] : []; });
  const old = new Set(group.saved); return { ...saved, updatedAt: now.toISOString(), answers: [...saved.answers.filter(a => !old.has(a)), ...next] };
}
