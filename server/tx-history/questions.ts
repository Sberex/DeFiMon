import config from '../../config/config.json' with { type: 'json' };
import { answerLine, type AddressQuestion, type AnswerId, type AnsweredPayments, type Direction, type LeftOver, type QuestionPayment, type QuestionsFile, type QuestionsSummary } from '../../src/address-questions.js';
import type { StatementLine } from '../../src/manifest.js';
import type { HistoryPlace } from '../../src/networks.js';
import type { SavedAnswer, WalletAnswers } from '../address-answers.js';
import { principal, type BridgePair } from './bridges.js';
import { monthOf, type LedgerRow } from './rebuild.js';
/**
 * Who is behind each payment (docs/history/address-questions.md). Every payment from or to a person or an exchange gets the line its
 * owner's saved answer gives it, or stands under "not explained yet". From what is left come this month's questions.
 */
const LIMITS = config.manifest.questions, SMALLEST = 0.01, round = (v: number) => Math.round(v * 100) / 100;
export interface QuestionInput {
  rows: LedgerRow[]; pairs: BridgePair[]; answers: WalletAnswers | null;
  /** The largest net value of the period: an emptied wallet still gets sensible questions. */ netValue: number;
  /** The exchange an address belongs to, by its public name tag. */ exchangeOf: (address: string) => string | null;
  /** What the coin is worth the same as (USD, EUR, BTC, ETH), or null. */ kindOf: (network: HistoryPlace, token: string) => string | null;
  symbol: (network: HistoryPlace, token: string) => string; placeName: (network: string) => string;
  address: string; generatedAt: string;
}
export interface Sorted { /** The statement line of every payment. */ lines: Map<LedgerRow, StatementLine>; file: QuestionsFile; summary: Omit<QuestionsSummary, 'changed'> }
interface Payment { row: LedgerRow; id: string; key: string; address?: string; name: string | null; direction: Direction; usd: number; kind: string }

/** The smallest amount worth a question: $500 or 1% of net value, whichever is smaller. */
export const questionLimit = (netValue: number) => Math.max(1, Math.min(LIMITS.minimumUsd, netValue * LIMITS.percentOfNetValue / 100));
/** Payments from and to people and exchanges. Both legs of a transfer between the wallet's own networks are left out. */
export function moneyRows(rows: LedgerRow[], pairs: BridgePair[]) {
  const legs = new Set(pairs.flatMap(p => [p.out, p.in]));
  return rows.filter(r => (r.line === 'money-in' || r.line === 'money-out') && !r.incomplete && !legs.has(r));
}
function paymentsOf(input: QuestionInput): Payment[] {
  const seen = new Map<string, number>();
  return moneyRows(input.rows, input.pairs).sort((a, b) => a.time - b.time || a.hash.localeCompare(b.hash)).map(row => {
    const usd = principal(row), address = row.party?.address.toLowerCase(), exchange = address ? input.exchangeOf(address) : null, base = `${row.network}:${row.hash}`, n = seen.get(base) ?? 0; seen.set(base, n + 1);
    const main = [...row.changes].sort((a, b) => Math.abs(b.usd ?? 0) - Math.abs(a.usd ?? 0))[0];
    return { row, id: n ? `${base}:${n}` : base, usd: Math.abs(usd), direction: usd > 0 ? 'in' : 'out', kind: main ? input.kindOf(row.network, main.token) ?? 'other' : 'other', ...(address ? { address } : {}),
      key: exchange ? `exchange:${exchange}` : address ? `address:${address}` : row.otherNetwork ? `bridge:${row.otherNetwork}` : 'unnamed', name: exchange ?? (!address && row.otherNetwork ? input.placeName(row.otherNetwork) : null) };
  });
}
/** The first and last characters of an address, which is what a person compares. An attacker makes an address that has the same ones. */
export function copies(a: string, b: string): boolean {
  if (a === b) return false;
  let start = 0, end = 0; while (a[2 + start] === b[2 + start]) start++; while (a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  return start >= 3 && end >= 3 && start + end >= 7;
}
/** Addresses that copy one the wallet had dealt with before, or the wallet's own. */
function copiedAddresses(payments: Payment[], wallet: string) {
  const known = [wallet.toLowerCase()], copied = new Set<string>();
  for (const p of payments) { const a = p.address; if (!a || p.name || copied.has(a) || known.includes(a)) continue; if (known.some(k => copies(a, k))) copied.add(a); else known.push(a); }
  return copied;
}
/** Unlike what this person or exchange paid or got before: more than twice the largest payment, or the first in another kind of coin. */
class Usual {
  private most = 0; private kinds = new Set<string>();
  /** Cents sent as a test, or by a stranger, say nothing about what is usual. */
  add(p: Payment) { if (p.usd < 1) return; this.most = Math.max(this.most, p.usd); this.kinds.add(p.kind); }
  get empty() { return !this.kinds.size; }
  standsOut(p: Payment, limit: number) { return p.usd >= limit && (p.usd > LIMITS.standsOutTimes * this.most || !this.kinds.has(p.kind)); }
}
const sum = (list: { usd: number }[]) => list.reduce((s, p) => s + p.usd, 0);

export function sortMoney(input: QuestionInput): Sorted {
  const limit = questionLimit(input.netValue), lines = new Map<LedgerRow, StatementLine>(), all = paymentsOf(input), copied = copiedAddresses(all, input.address);
  const put = (p: Payment, answer: AnswerId) => lines.set(p.row, answerLine(p.direction, answer));
  // A copied address is a trick to make a person send money to a thief. It is never offered as an answer; what went there is lost.
  const payments = all.filter(p => { if (p.usd < SMALLEST) { put(p, 'unknown'); return false; } if (!p.address || !copied.has(p.address)) return true; if (p.direction === 'out') lines.set(p.row, 'copied-address'); else put(p, 'unknown'); return false; });
  const named = new Map<string, AnswerId>(), standing = new Map<string, SavedAnswer>();
  for (const a of input.answers?.answers ?? []) { for (const id of a.payments) if (!named.has(id)) named.set(id, a.answer); const k = `${a.key}|${a.direction}`; if (a.covers === 'all' && !standing.has(k)) standing.set(k, a); }
  // An address answered before its exchange had a name tag keeps its answer.
  const standingFor = (p: Payment) => standing.get(`${p.key}|${p.direction}`) ?? (p.address ? standing.get(`address:${p.address}|${p.direction}`) : undefined);
  const byKey = new Map<string, Payment[]>(); for (const p of payments) byKey.set(p.key, [...byKey.get(p.key) ?? [], p]);
  const open: { key: string; kind: AddressQuestion['kind']; payments: Payment[] }[] = [], left: LeftOver[] = [], waiting: Payment[] = [], known: Payment[] = [];
  for (const [key, list] of byKey) {
    const pending: Payment[] = [], odd: Payment[] = []; let answered = false;
    for (const direction of ['in', 'out'] as const) {
      const mine = list.filter(p => p.direction === direction), usual = new Usual();
      for (const p of mine) if (named.has(p.id)) usual.add(p);
      for (const p of mine) {
        const own = named.get(p.id), a = standingFor(p); if (own || a) answered = true;
        if (own) { put(p, own); known.push(p); } else if (!a) pending.push(p); else if (usual.standsOut(p, limit)) odd.push(p); else { put(p, a.answer); known.push(p); }
        if (own || a) usual.add(p);
      }
    }
    waiting.push(...pending, ...odd);
    pending.sort((a, b) => a.row.time - b.row.time);
    // The month in which the money first reached the limit makes up the first question. Later payments join it unless they stand out.
    let run = 0; const reached = pending.find(p => (run += p.usd) >= limit), month = reached ? monthOf(reached.row.time) : null;
    if (key === 'unnamed' || month === null) { for (const direction of ['in', 'out'] as const) { const l = pending.filter(p => p.direction === direction); if (l.length) left.push({ key, direction, usd: round(sum(l)), payments: l.map(p => p.id), list: l.map(p => ({ ...shown(input, p), ...(p.name ? { name: p.name } : {}) })) }); } }
    else {
      const usual = { in: new Usual(), out: new Usual() }, first: Payment[] = [];
      for (const p of pending) { if (monthOf(p.row.time) > month && !usual[p.direction].empty && usual[p.direction].standsOut(p, limit)) odd.push(p); else first.push(p); usual[p.direction].add(p); }
      open.push({ key, kind: answered ? 'other-way' : 'who', payments: first });
    }
    for (const direction of ['in', 'out'] as const) { const l = odd.filter(p => p.direction === direction); if (l.length) open.push({ key, kind: 'stands-out', payments: l }); }
  }
  for (const p of waiting) put(p, 'unknown');
  // Largest first, and who it is before what stands out about them.
  const size = new Map(open.map(q => [q, sum(q.payments)])), largest = new Map<string, number>(); for (const q of open) largest.set(q.key, Math.max(largest.get(q.key) ?? 0, size.get(q)!));
  const rank = (q: typeof open[number]) => q.kind === 'stands-out' ? size.get(q)! : largest.get(q.key)!;
  open.sort((a, b) => rank(b) - rank(a) || Number(a.kind === 'stands-out') - Number(b.kind === 'stands-out') || a.key.localeCompare(b.key));
  // Three a month at most, and no more once 95% of what was open this month is explained.
  const thisMonth = (input.answers?.answers ?? []).filter(a => a.savedAt.slice(0, 7) === input.generatedAt.slice(0, 7)), answeredNow = new Set(thisMonth.flatMap(a => a.payments));
  let room = LIMITS.perMonth - new Set(thisMonth.map(a => a.question)).size, now = 0, asked = sum(payments.filter(p => answeredNow.has(p.id))); const pool = asked + sum(waiting);
  while (now < open.length && room > 0 && asked < pool * LIMITS.enoughPercent / 100) { asked += size.get(open[now]!)!; now++; room--; }
  const questions = open.map(q => question(input, q.key, q.kind, q.payments)), months: Record<string, number> = {};
  for (const q of open.slice(0, now)) for (const m of new Set(q.payments.map(p => monthOf(p.row.time)))) months[m] = (months[m] ?? 0) + 1;
  const unclear = [...waiting, ...known.filter(p => lines.get(p.row)?.startsWith('unexplained'))], notExplained = round(sum(unclear)), answersAt = input.answers?.updatedAt ?? null;
  return { lines, file: { version: 1, address: input.address.toLowerCase(), generatedAt: input.generatedAt, answersAt, now, questions, left, money: { total: round(sum(payments)), notExplained }, answered: answeredOf(input, known) }, summary: { answersAt, now, later: open.length - now, notExplained, months, ...(sum(left) >= limit ? { small: left.reduce((n, l) => n + l.payments.length, 0) } : {}) } };
}
/** Every payment with an answer, by who sent or got it. Only the wallet's signed-in owner gets this list ("My answers"). */
function answeredOf(input: QuestionInput, known: Payment[]): AnsweredPayments[] {
  const groups = new Map<string, AnsweredPayments>();
  for (const p of known) { const id = `${p.key}|${p.direction}`, group = groups.get(id) ?? { key: p.key, direction: p.direction, name: p.name, payments: [] }; group.payments.push(shown(input, p)); groups.set(id, group); }
  return [...groups.values()];
}
const shown = (input: QuestionInput, p: Payment): QuestionPayment => ({ id: p.id, time: new Date(p.row.time * 1000).toISOString(), network: p.row.network, hash: p.row.hash, usd: round(p.usd), coins: coinsOf(input, p.row), ...(p.address ? { address: p.address } : {}) });
function question(input: QuestionInput, key: string, kind: AddressQuestion['kind'], list: Payment[]): AddressQuestion {
  const parts = (['in', 'out'] as const).flatMap(direction => { const l = list.filter(p => p.direction === direction); return l.length ? [{ direction, usd: round(sum(l)), payments: l.map(p => shown(input, p)) }] : []; });
  // Payments that stand out can be asked about more than once: the first of them tells the questions apart.
  const id = `${kind}|${key}${kind === 'stands-out' ? `|${parts[0]!.direction}|${list[0]!.id}` : ''}`;
  return { id, key, kind, name: list[0]!.name, addresses: [...new Set(list.flatMap(p => p.address ? [p.address] : []))], usd: round(sum(list)), parts };
}
/** "1,661 UNI" or "500 USDC and 0.1 ETH": the coins that moved. The gas a payment cost is in the native coin's change, so it is taken out. */
function coinsOf(input: QuestionInput, row: LedgerRow) {
  const sign = Math.sign(principal(row)), coins = row.changes.map(c => { const usd = (c.usd ?? 0) + (c.token === 'native' ? row.gasUsd ?? 0 : 0); return { token: c.token, usd: usd * sign, amount: c.usd ? c.amount * usd / c.usd : c.amount }; }).filter(c => c.usd >= SMALLEST).sort((a, b) => b.usd - a.usd).slice(0, 2);
  return coins.map(c => `${Math.abs(c.amount).toLocaleString('en-US', { maximumFractionDigits: Math.abs(c.amount) >= 100 ? 0 : 4 })} ${input.symbol(row.network, c.token)}`).join(' and ');
}
/** The months whose lines the newest answers changed, compared with the last saved report. */
export function changedByAnswers(now: { answersAt: string | null; statement: { month: string; lines: Partial<Record<StatementLine, number>> }[] }, before: { answersAt: string | null; changed: string[]; statement: { month: string; lines: Partial<Record<StatementLine, number>> }[] } | null): string[] {
  if (!now.answersAt) return []; if (before?.answersAt === now.answersAt) return before.changed;
  const old = new Map(before?.statement.map(m => [m.month, m.lines])), moved: StatementLine[] = ['new-money', 'living-expenses', 'own-accounts', 'money-in', 'money-out', 'invested', 'investment-back', 'unexplained-in', 'unexplained-out'];
  return now.statement.filter(m => { const o = old.get(m.month); return o && moved.some(l => Math.abs((m.lines[l] ?? 0) - (o[l] ?? 0)) >= 1); }).map(m => m.month);
}
