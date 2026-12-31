import type { StatementLine } from './manifest';
import type { HistoryPlace } from './networks';
/**
 * Monthly questions: who is behind each address (docs/history/address-questions.md). The rebuild finds them, the History page asks
 * them, and the answers go to the wallet's private file, which only its signed-in owner sees again, under "My answers". An
 * answer only chooses the line a payment stands on. All these lines are External capital or Not classified, so no answer
 * can create income.
 */
export type Direction = 'in' | 'out';
export type AnswerId = 'mine' | 'new-money' | 'living' | 'person' | 'app' | 'unknown';
interface Choice { name: string; line: StatementLine; effect: string }
export const ANSWERS: Record<Direction, Partial<Record<AnswerId, Choice>>> = {
  in: {
    mine: { name: 'Mine, another wallet or account', line: 'own-accounts', effect: 'It is shown as “Moved between your own accounts”. It is neither a gain nor a loss.' },
    'new-money': { name: 'New money, such as salary', line: 'new-money', effect: 'It is shown as “New money”. It never counts as earnings.' },
    living: { name: 'A refund of living expenses', line: 'living-expenses', effect: 'It is taken off your living expenses.' },
    person: { name: 'Another person or a shop', line: 'money-in', effect: 'It is shown as “Money in”. It never counts as earnings.' },
    app: { name: 'An app or an investment', line: 'investment-back', effect: 'It is shown as “Investments paid back”. DeFiMon can’t see what the investment earned.' },
    unknown: { name: 'I don’t know', line: 'unexplained-in', effect: 'It stays under “not explained yet”. Nothing is guessed.' },
  },
  out: {
    mine: { name: 'Mine, another wallet or account', line: 'own-accounts', effect: 'It is shown as “Moved between your own accounts”. It is neither a gain nor a loss.' },
    living: { name: 'My living expenses', line: 'living-expenses', effect: 'It is shown as “Living expenses”. It never counts as a loss of your investments.' },
    person: { name: 'Another person or a shop', line: 'money-out', effect: 'It is shown as “Money out”. It never counts as a loss of your investments.' },
    app: { name: 'An app or an investment', line: 'invested', effect: 'It is shown as “Invested where DeFiMon can’t look”, at what you paid. DeFiMon can’t see what it is worth now.' },
    unknown: { name: 'I don’t know', line: 'unexplained-out', effect: 'It stays under “not explained yet”. Nothing is guessed.' },
  },
};
export const answerLine = (direction: Direction, answer: AnswerId): StatementLine => (ANSWERS[direction][answer] ?? ANSWERS[direction].unknown!).line;
export const isAnswer = (direction: Direction, value: unknown): value is AnswerId => typeof value === 'string' && Object.hasOwn(ANSWERS[direction], value);

export const questionsName = (address: string) => `${address.toLowerCase()}-questions.json`;
/** `usd` is the size of the payment at the day's price; the part it stands in says which way it went. */
export interface QuestionPayment { id: string; time: string; network: HistoryPlace; hash: string; usd: number; /** Such as "1,661 UNI". */ coins: string; address?: string; /** The exchange, for a small payment: its question has no name of its own. */ name?: string }
export interface QuestionPart { direction: Direction; usd: number; payments: QuestionPayment[] }
/** `who`: nobody has said yet who this is. `other-way`: known, but money now flows the other way. `stands-out`: known, but these payments are unlike the earlier ones. `small`: all payments too small for a question of their own, each with its own answer. */
export type QuestionKind = 'who' | 'other-way' | 'stands-out' | 'small';
export const SMALL = 'small';
export interface AddressQuestion { id: string; key: string; kind: QuestionKind; /** The exchange, by its public name tag, or the network a bridge payment came from. Null for an address without a name. */ name: string | null; addresses: string[]; usd: number; parts: QuestionPart[] }
/** Payments too small to ask about, or whose sender the chain doesn't name. `list` shows them one by one; a file saved before 30 December 2026 has none. */
export interface LeftOver { key: string; direction: Direction; usd: number; payments: string[]; list?: QuestionPayment[] }
export interface QuestionsFile {
  version: 1; address: string; generatedAt: string; /** The time of the answers this rebuild used. */ answersAt: string | null;
  /** How many of `questions`, from the first, are asked this month. */ now: number;
  questions: AddressQuestion[]; left: LeftOver[]; money: QuestionMoney;
  /** Payments that have an answer already, so that their owner can see and change it. Without the answers themselves. */ answered?: AnsweredPayments[];
}
export interface AnsweredPayments { key: string; direction: Direction; name: string | null; payments: QuestionPayment[] }
/** All money from and to people and exchanges in the history, both ways added up, and what of it nobody has explained. */
export interface QuestionMoney { total: number; notExplained: number }
/** What the page gets: open questions only, and never an answer. */
export interface QuestionsReply { address: string; /** Answers are saved and the shown History does not use them yet. */ waiting: boolean; now: number; questions: AddressQuestion[]; left: { in: LeftTotal; out: LeftTotal }; money: QuestionMoney; /** When an unfinished draft was saved, if there is one. What it says is a request of its own. */ draft?: string }
export interface LeftTotal { usd: number; payments: number }
/** What the page sends. Payments not named under `except` get the part's own answer. */
export interface AnswerInput {
  answers: { question: string; parts: { direction: Direction; answer: AnswerId; except?: { payment: string; answer: AnswerId }[] }[] }[];
  /** One answer for everyone who is left: every open question that is not in `answers`, and the payments too small to ask about. */
  rest?: { direction: Direction; answer: AnswerId }[];
}
/** Choices kept with "Save and finish later". A part or an unticked payment without an answer is not finished yet. */
export interface AnswerDraft { questions: { question: string; parts: { direction: Direction; answer?: AnswerId; except?: { payment: string; answer?: AnswerId }[] }[] }[] }
export interface DraftReply extends AnswerDraft { savedAt: string }
/** What the page sends: the draft, and the time of the one it began with, so that a newer one is not overwritten. No questions deletes it. */
export interface DraftInput extends AnswerDraft { basedOn: string | null }
/** What the signed-in owner sees under "My answers": one entry for each person or exchange and direction. */
export interface MyAnswer {
  key: string; direction: Direction; name: string | null; addresses: string[]; usd: number;
  /** The answer that later payments get too, or null when each payment has only its own. */ answer: AnswerId | null;
  payments: (QuestionPayment & { answer: AnswerId })[];
  /** Answered payments whose amounts are not known here before the next rebuild. */ unlisted: number;
  savedAt: string; /** False when somebody who had not signed in gave one of these answers. */ signedIn: boolean;
}
export interface MyAnswers { address: string; /** The time of the newest answer or change. */ updatedAt: string | null; /** History does not use them all yet. */ waiting: boolean; answers: MyAnswer[] }
/** One changed answer. `basedOn` is the `updatedAt` the page began with, so that a newer change is not overwritten. */
export interface ChangeInput { basedOn: string; key: string; direction: Direction; answer: AnswerId; except?: { payment: string; answer: AnswerId }[] }
/** What the saved report says about the questions: counts by month, never who or what. */
export interface QuestionsSummary {
  answersAt: string | null; now: number; later: number; notExplained: number; /** Payments too small for a question of their own, when together they are worth one. */ small?: number;
  /** Open questions of this month that have a payment in each month. */ months: Record<string, number>;
  /** Months whose lines the latest saved answers changed. */ changed: string[];
}
export function parseQuestions(value: unknown): QuestionsFile {
  const v = value as QuestionsFile;
  if (!v || v.version !== 1 || typeof v.address !== 'string' || typeof v.now !== 'number' || !Array.isArray(v.questions) || !Array.isArray(v.left) || typeof v.money?.total !== 'number') throw new Error('Not a questions file.');
  return v;
}
