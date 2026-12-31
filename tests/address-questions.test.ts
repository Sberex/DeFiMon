import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../config/config.json' with { type: 'json' };
import { answersName, addAnswers, AnswerError, openQuestions, parseAnswers, type WalletAnswers } from '../server/address-answers.js';
import { draftName, newDraft, openDraft, parseDraft } from '../server/answer-draft.js';
import { createApp } from '../server/app.js';
import { bridgeOfTags, createExchangeTags, exchangeOfTags, type TagCache } from '../server/exchange-tags.js';
import { findDepositAddresses } from '../server/tx-history/deposit-addresses.js';
import { changedByAnswers, copies, questionLimit, sortMoney, type QuestionInput } from '../server/tx-history/questions.js';
import type { BridgePair } from '../server/tx-history/bridges.js';
import type { LedgerRow } from '../server/tx-history/rebuild.js';
import type { Rpc } from '../server/tx-history/rpc.js';
import { createWalletMonthsStore } from '../server/wallet-months-store.js';
import { publishHistory, savedAnswers } from '../scripts/history-publication.js';
import { explainedBy, fromDraft, partTitle, questionTitle, toDraft, toInput } from '../src/AddressQuestions.js';
import { ANSWERS, questionsName, type AnswerInput, type DraftInput, type QuestionsFile } from '../src/address-questions.js';
import { STATEMENT_LINES, statementTotals } from '../src/manifest.js';
import { MonthsReport } from '../src/WalletMonths.js';
import { WALLET_MONTHS_VERSION, walletMonthsName, type WalletMonthsReport } from '../src/wallet-months.js';
// Monthly questions: who is behind each address (docs/history/address-questions.md). Every address and amount here is made up.
const wallet = `0x5ca1ab1e${'0'.repeat(28)}beef`, at = (n: number) => `0x${String(n).repeat(40).slice(0, 40)}`;
const alice = at(11), bob = at(27), shop = at(39), hot = at(45), deposit = at(53);
const exchanges: Record<string, string> = { [hot]: 'Kraken', [deposit]: 'Kraken' };
let count = 0;
/** A payment on a day such as "10-05". Positive is money that came in. */
const paid = (day: string, usd: number, address: string | null, token = 'usdc', more: Partial<LedgerRow> = {}): LedgerRow => ({ network: 'ethereum', hash: `0x${(++count).toString(16)}`, time: Date.parse(`2026-${day}T12:00:00Z`) / 1000, category: usd > 0 ? 'Transfer in' : 'Transfer out', valueUsd: usd, principalUsd: usd, line: usd > 0 ? 'money-in' : 'money-out',
  changes: [{ location: 'wallet', token, amount: usd, usd }], notes: [], ...(address ? { party: { address, contract: false } } : {}), ...more }) as unknown as LedgerRow;
const sort = (rows: LedgerRow[], answers: WalletAnswers | null = null, more: Partial<QuestionInput> = {}) => sortMoney({ rows, pairs: [], answers, netValue: 100_000, exchangeOf: a => exchanges[a.toLowerCase()] ?? null, kindOf: (_, t) => ({ usdc: 'USD', eth: 'ETH' })[t] ?? null, symbol: (_, t) => t.toUpperCase(), placeName: n => n === 'base' ? 'Base' : n, address: wallet, generatedAt: '2026-12-02T02:00:00.000Z', ...more });
const answer = (file: QuestionsFile, given: AnswerInput, saved: WalletAnswers | null = null, when = '2026-12-02T09:00:00.000Z') => addAnswers(file, saved, given, new Date(when));
const asks = (file: QuestionsFile) => file.questions.map(q => `${q.kind} ${q.key}`);

describe('what is asked', () => {
  it('one question for all addresses of an exchange, largest first, with both ways apart', () => {
    const { file, summary, lines } = sort([paid('10-03', 5_000, hot), paid('10-09', -2_000, deposit), paid('10-12', 9_000, alice), paid('10-20', 40, bob)]);
    expect(asks(file)).toEqual(['who address:' + alice, 'who exchange:Kraken']); expect(file.now).toBe(2);
    expect(file.questions[1]).toMatchObject({ name: 'Kraken', addresses: [hot, deposit], usd: 7_000, parts: [{ direction: 'in', usd: 5_000 }, { direction: 'out', usd: 2_000, payments: [{ coins: '2,000 USDC', address: deposit }] }] });
    expect(file.left).toEqual([expect.objectContaining({ key: 'address:' + bob, usd: 40 })]);
    expect(summary).toEqual({ answersAt: null, now: 2, later: 0, notExplained: 16_040, months: { '2026-10': 2 } }); expect([...new Set(lines.values())]).toEqual(['unexplained-in', 'unexplained-out']);
  });
  it('from $500 or 1% of net value, whichever is smaller', () => {
    expect([1_000_000, 20_000, 10].map(questionLimit)).toEqual([500, 200, 1]);
    expect(asks(sort([paid('10-03', 300, alice)]).file)).toEqual([]); expect(asks(sort([paid('10-03', 300, alice)], null, { netValue: 20_000 }).file)).toHaveLength(1);
  });
  it('small amounts are added up, and asked about once they reach the limit', () => {
    const rows = [paid('09-03', 200, alice), paid('10-03', 200, alice)]; expect(sort(rows).file.questions).toEqual([]);
    expect(sort([...rows, paid('11-03', 200, alice)]).file.questions[0]).toMatchObject({ kind: 'who', usd: 600 });
  });
  it('three a month at most, and none once 95% is explained', () => {
    const five = [alice, bob, shop, at(61), at(73)].map((a, i) => paid('10-03', 1_000 + i, a)); expect(sort(five).file).toMatchObject({ now: 3, questions: { length: 5 } });
    expect(sort([paid('10-03', 98_000, alice), paid('10-03', 1_000, bob), paid('10-03', 1_000, shop)]).file).toMatchObject({ now: 1, questions: { length: 3 } });
  });
  it('a payment that stands out is a question of its own: twice the largest before, or the first in another kind of coin', () => {
    const rows = [paid('09-03', 1_000, hot), paid('09-20', 2_900, hot), paid('10-03', 5_000, hot), paid('10-20', 11_000, hot), paid('11-03', 900, hot, 'eth')], { file } = sort(rows);
    expect(asks(file)).toEqual(['who exchange:Kraken', 'stands-out exchange:Kraken']); expect(file.questions.map(q => q.parts[0]!.payments.map(p => p.usd))).toEqual([[1_000, 2_900, 5_000], [11_000, 900]]);
  });
  it('cents sent as a test say nothing about what is usual', () => {
    const list = [paid('10-02', -0.4, alice), paid('10-03', 900, alice), paid('11-03', -800, alice)]; expect(asks(sort(list).file)).toEqual(['who address:' + alice]);
    const saved = answer(sort([paid('10-02', 0.4, bob)]).file, { answers: [], rest: [{ direction: 'in', answer: 'person' }] }); expect(asks(sort([paid('10-02', 0.4, bob), paid('11-02', 7_000, bob)], saved).file)).toEqual(['stands-out address:' + bob]);
  });
  it('a bridge payment without a sender is asked about by its network, and one without any name never', () => {
    const { file } = sort([paid('10-03', 4_000, null, 'usdc', { otherNetwork: 'base' } as Partial<LedgerRow>), paid('10-04', 6_000, null)]);
    expect(file.questions.map(q => [q.key, questionTitle(q)])).toEqual([['bridge:base', 'Who sent this money from Base?']]); expect(file.left).toEqual([expect.objectContaining({ key: 'unnamed', usd: 6_000 })]);
  });
  it('transfers between the wallet’s own networks are not payments', () => {
    const out = paid('10-03', -4_000, alice), back = paid('10-03', 3_998, null); expect(sort([out, back], null, { pairs: [{ out, in: back, how: 'order' }] as BridgePair[] }).file.money).toEqual({ total: 0, notExplained: 0 });
  });
  it('the gas a payment cost is not among its coins', () => {
    const row = paid('10-03', -1_000, alice); row.changes = [{ location: 'wallet', token: 'usdc', amount: -1_000, usd: -1_000 }, { location: 'wallet', token: 'eth', amount: -0.001, usd: -2 }] as LedgerRow['changes'];
    const native = paid('10-04', -2_000, alice, 'native', { gasUsd: 4 }); native.changes = [{ location: 'wallet', token: 'native', amount: -1.002, usd: -2_004 }] as LedgerRow['changes'];
    expect(sort([native]).file.questions[0]!.parts[0]!.payments[0]!.coins).toBe('1 NATIVE'); expect(sort([row]).file.questions[0]!.parts[0]!.payments[0]!.coins).toBe('1,000 USDC and 0.001 ETH');
  });
});

describe('copied addresses', () => {
  const real = `0xabcd${'1'.repeat(32)}9876`, fake = `0xabcd${'7'.repeat(32)}9876`;
  it('have the same first and last characters', () => { expect(copies(real, fake)).toBe(true); expect(copies(real, real)).toBe(false); expect(copies(alice, bob)).toBe(false); expect(copies(`0xabc${'1'.repeat(34)}987`, `0xabc${'7'.repeat(34)}987`)).toBe(false); });
  it('are never offered, and money sent to one is a loss', () => {
    const lost = paid('10-09', -3_000, fake), dust = paid('10-08', 0.5, fake), { file, lines } = sort([paid('10-03', -2_000, real), dust, lost]);
    expect(asks(file)).toEqual(['who address:' + real]); expect(lines.get(lost)).toBe('copied-address'); expect(lines.get(dust)).toBe('unexplained-in'); expect(JSON.stringify(file)).not.toContain(fake);
    expect(STATEMENT_LINES['copied-address'].group).toBe('realized');
  });
});

describe('what an answer does', () => {
  const rows = () => [paid('10-03', 5_000, hot), paid('10-09', -2_000, hot), paid('10-12', 9_000, alice), paid('10-13', 100, bob)];
  it('puts earlier and later payments on its line, and nobody is asked again', () => {
    const list = rows(), first = sort(list).file, saved = answer(first, { answers: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'mine' }, { direction: 'out', answer: 'living' }] }] });
    const later = paid('11-20', 6_000, deposit), { lines, file, summary } = sort([...list, later], saved);
    expect([list[0], list[1], later, list[2]].map(r => lines.get(r!))).toEqual(['own-accounts', 'living-expenses', 'own-accounts', 'unexplained-in']);
    expect(asks(file)).toEqual(['who address:' + alice]); expect(summary).toMatchObject({ answersAt: saved.updatedAt, notExplained: 9_100, now: 1 });
  });
  it('a later payment that stands out, or money that flows the other way, is asked about once more', () => {
    const list = [paid('10-03', 5_000, alice)], saved = answer(sort(list).file, { answers: [{ question: `who|address:${alice}`, parts: [{ direction: 'in', answer: 'new-money' }] }] });
    const large = paid('11-05', 12_500, alice), back = paid('11-06', -4_000, alice), { file, lines } = sort([...list, paid('11-02', 6_000, alice), large, back], saved, { generatedAt: '2027-01-02T02:00:00.000Z' });
    expect(asks(file)).toEqual(['other-way address:' + alice, 'stands-out address:' + alice]); expect(lines.get(large)).toBe('unexplained-in');
    const next = answer(file, { answers: file.questions.map(q => ({ question: q.id, parts: q.parts.map(p => ({ direction: p.direction, answer: 'mine' as const })) })) }, saved, '2027-01-03T09:00:00.000Z');
    // The answer about one large payment is not the answer about the next ones.
    const small = paid('12-05', 7_000, alice), done = sort([...list, large, back, small], next, { generatedAt: '2027-02-02T02:00:00.000Z' }); expect([large, back, small].map(r => done.lines.get(r))).toEqual(['own-accounts', 'own-accounts', 'new-money']); expect(done.file.questions).toEqual([]);
  });
  it('an unticked payment has an answer of its own', () => {
    const list = [paid('10-03', 5_000, hot), paid('10-09', 7_000, hot)], file = sort(list).file, id = file.questions[0]!.parts[0]!.payments[1]!.id;
    const saved = answer(file, { answers: [{ question: file.questions[0]!.id, parts: [{ direction: 'in', answer: 'new-money', except: [{ payment: id, answer: 'mine' }] }] }] });
    expect(list.map(r => sort(list, saved).lines.get(r))).toEqual(['new-money', 'own-accounts']);
  });
  it('“I don’t know” is an answer: nothing is guessed and nobody is asked again', () => {
    const list = [paid('10-03', 5_000, alice)], saved = answer(sort(list).file, { answers: [{ question: `who|address:${alice}`, parts: [{ direction: 'in', answer: 'unknown' }] }] }), after = sort(list, saved);
    expect(after.file.questions).toEqual([]); expect(after.lines.get(list[0]!)).toBe('unexplained-in'); expect(after.summary.notExplained).toBe(5_000);
  });
  it('one answer for everyone who is left covers small payments and open questions', () => {
    const list = [...rows(), paid('10-15', 700, null)], saved = answer(sort(list).file, { answers: [], rest: [{ direction: 'in', answer: 'person' }] }), after = sort(list, saved);
    expect(list.map(r => after.lines.get(r))).toEqual(['money-in', 'unexplained-out', 'money-in', 'money-in', 'money-in']);
    // The money sent to the exchange is still open, and a new payment without a name is not covered.
    expect(asks(after.file)).toEqual(['other-way exchange:Kraken']); expect(sort([...list, paid('11-15', 900, null)], saved).file.left).toEqual([expect.objectContaining({ key: 'unnamed', usd: 900 })]);
  });
  it('small payments are one question with an answer for each, and an answer covers the sender’s later payments', () => {
    const list = [paid('10-03', 300, alice), paid('10-04', 40, hot), paid('10-05', 200, bob), paid('10-06', 30, bob), paid('10-07', -60, shop), paid('10-08', 9, null)], first = sort(list), reply = openQuestions(first.file, null), small = reply.questions[0]!;
    expect(first.file.questions).toEqual([]); expect(first.summary.small).toBe(6); expect(reply).toMatchObject({ now: 0, left: { in: { payments: 0 }, out: { payments: 0 } } }); expect(small).toMatchObject({ id: 'small', kind: 'small', usd: 639, parts: [{ direction: 'in', usd: 579 }, { direction: 'out', usd: 60 }] });
    expect(small.parts[0]!.payments[1]).toMatchObject({ usd: 40, name: 'Kraken', coins: '40 USDC' }); expect(small.parts.map(p => partTitle(small, p))).toEqual(['What were these small payments that came in?', 'What were these small payments that went out?']);
    // Every payment answered on its own needs no main answer. Bob's two payments differ, so nothing is said about his next one.
    const ids = small.parts[0]!.payments.map(p => p.id), picks = { small: { in: { except: { [ids[0]!]: 'person' as const, [ids[1]!]: 'mine' as const, [ids[2]!]: 'person' as const, [ids[3]!]: 'app' as const, [ids[4]!]: 'unknown' as const } }, out: { answer: 'living' as const, except: {} } } };
    const input = toInput(reply, picks, {}), saved = answer(first.file, input); expect(input.answers).toHaveLength(1); expect(toInput(reply, { small: { ...picks.small, in: { except: { [ids[0]!]: 'person' } } } }, {}).answers).toEqual([]);
    expect(saved.answers.map(a => [a.key, a.answer, a.covers])).toEqual([['address:' + alice, 'person', 'all'], ['exchange:Kraken', 'mine', 'all'], ['address:' + bob, 'person', 'these'], ['address:' + bob, 'app', 'these'], ['unnamed', 'unknown', 'these'], ['address:' + shop, 'living', 'all']]);
    const next = paid('11-04', 50, alice), other = paid('11-05', 20, bob), after = sort([...list, next, other], saved); expect(list.map(r => after.lines.get(r))).toEqual(['money-in', 'own-accounts', 'money-in', 'investment-back', 'living-expenses', 'unexplained-in']); expect([next, other].map(r => after.lines.get(r))).toEqual(['money-in', 'unexplained-in']);
    expect(openQuestions(first.file, saved).questions).toEqual([]); expect(() => answer(first.file, input, saved)).toThrow(AnswerError); expect(openQuestions(after.file, saved).questions[0]!.parts[0]!.payments.map(p => p.usd)).toEqual([20]);
  });
  it('small payments can wait in a draft, are covered by one answer for all, and are not listed from an older file', () => {
    const file = sort([paid('10-03', 300, alice), paid('10-05', 250, bob), paid('10-12', 9_000, shop)]).file, id = openQuestions(file, null).questions[1]!.parts[0]!.payments[0]!.id;
    const kept = newDraft(file, null, null, { basedOn: null, questions: [{ question: 'small', parts: [{ direction: 'in', except: [{ payment: id, answer: 'mine' }] }] }] }, new Date())!; expect(openDraft(file, null, kept)?.questions).toHaveLength(1);
    const all = answer(file, { answers: [], rest: [{ direction: 'in', answer: 'person' }] }); expect(openQuestions(file, all).questions).toEqual([]); expect(openDraft(file, all, kept)).toBeNull();
    const old = { ...file, left: file.left.map(({ list: _, ...l }) => l) }; expect(openQuestions(old, null)).toMatchObject({ questions: [{ kind: 'who' }], left: { in: { payments: 2 } } });
  });
  it('counts against the three of this month, and not against those of the next', () => {
    const list = [alice, bob, shop, at(61), at(73)].map((a, i) => paid('10-03', 1_000 + i, a)), file = sort(list).file, saved = answer(file, { answers: file.questions.slice(0, 2).map(q => ({ question: q.id, parts: [{ direction: 'in' as const, answer: 'person' as const }] })) });
    expect(sort(list, saved).file.now).toBe(1); expect(sort(list, saved, { generatedAt: '2027-01-02T02:00:00.000Z' }).file.now).toBe(3);
  });
  it('can never create income or a cost', () => {
    for (const choices of Object.values(ANSWERS)) for (const c of Object.values(choices)) expect(['external', 'unclassified']).toContain(STATEMENT_LINES[c!.line].group);
    expect(ANSWERS.out['new-money']).toBeUndefined();
  });
  it('names the months it changed, once', () => {
    const month = (m: string, lines: Record<string, number>) => ({ month: m, lines }), before = { answersAt: null, changed: [], statement: [month('2026-10', { 'unexplained-in': 500 }), month('2026-11', { price: 5 })] }, now = { answersAt: 'x', statement: [month('2026-10', { 'new-money': 500 }), month('2026-11', { price: 90 }), month('2026-12', { 'new-money': 3 })] };
    expect(changedByAnswers(now, before)).toEqual(['2026-10']); expect(changedByAnswers(now, { ...now, changed: ['2026-10'] })).toEqual(['2026-10']); expect(changedByAnswers({ ...now, answersAt: null }, before)).toEqual([]);
  });
});

describe('saving', () => {
  const file = () => sort([paid('10-03', 5_000, hot), paid('10-09', -2_000, hot), paid('10-12', 9_000, alice)]).file, whole: AnswerInput = { answers: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'mine' }, { direction: 'out', answer: 'living' }] }] };
  it('refuses what does not fit the open questions', () => {
    const wrong: unknown[] = [null, {}, { answers: [] }, { answers: [{ question: 'who|exchange:Binance', parts: [] }] }, { answers: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'mine' }] }] }, { answers: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'mine' }, { direction: 'out', answer: 'new-money' }] }] }, { ...whole, note: 'x' },
      { answers: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'toString' }, { direction: 'out', answer: 'mine' }] }] }, { answers: [...whole.answers, ...whole.answers] }, { answers: [], rest: [{ direction: 'in', answer: 'nobody' }] }, { answers: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'mine', except: [{ payment: 'x', answer: 'mine' }] }, { direction: 'out', answer: 'mine' }] }] }];
    for (const w of wrong) expect(() => addAnswers(file(), null, w, new Date())).toThrow(AnswerError);
  });
  it('an answer is given once', () => {
    const f = file(), saved = addAnswers(f, null, whole, new Date()); expect(() => addAnswers(f, saved, whole, new Date())).toThrow('One of these questions was answered already.');
    expect(openQuestions(f, saved)).toMatchObject({ waiting: true, now: 1, questions: [{ key: `address:${alice}` }] }); expect(parseAnswers(JSON.parse(JSON.stringify(saved)))).toEqual(saved); expect(() => parseAnswers({ version: 1 })).toThrow();
  });

  let server: Server | undefined; afterEach(() => new Promise<void>(done => server ? server.close(() => done()) : done()));
  async function api(files: Map<string, string>, change: { fail?: boolean; dispatch?: () => Promise<boolean> } = {}) {
    const down = () => { if (change.fail) throw new Error('private drive secret'); }, store = createWalletMonthsStore({ find: async n => { down(); return files.has(n) ? { id: n, version: String(files.get(n)!.length) } : null; }, download: async id => files.get(id)!, upload: async (n, text) => { files.set(n, text); return { id: n }; }, update: async (id, text) => { files.set(id, text); }, remove: async id => { files.delete(id); } });
    const none = undefined, dispatch = vi.fn(change.dispatch ?? (async () => true));
    server = createApp(none, none, none, none, none, none, none, none, none, none, none, none, none, null, null, store, none, dispatch as never).listen(0, '127.0.0.1'); await new Promise(done => server!.once('listening', done));
    const base = `http://127.0.0.1:${(server!.address() as AddressInfo).port}/api/wallet-history/${wallet}`;
    return { draft: () => fetch(`${base}/draft`), keep: (body: unknown) => fetch(`${base}/draft`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), dispatch, open: () => fetch(`${base}/questions`), save: (body: unknown) => fetch(`${base}/answers`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) };
  }
  it('goes to the private file, starts a rebuild, and no reply says what was answered', async () => {
    const files = new Map([[questionsName(wallet), JSON.stringify(file())]]), { dispatch, open, save } = await api(files);
    const before = await open(); expect(before.headers.get('cache-control')).toBe('no-store'); expect(await before.json()).toMatchObject({ waiting: false, now: 2, money: { notExplained: 16_000 } });
    const reply = await save(whole); expect(reply.status).toBe(200); expect(await reply.json()).toEqual({ saved: true, rebuild: 'started', requestedAt: expect.any(Number) }); expect(dispatch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(files.get(answersName(wallet))!).answers.map((a: { answer: string }) => a.answer)).toEqual(['mine', 'living']);
    const after = await (await open()).text(); expect(JSON.parse(after)).toMatchObject({ waiting: true, now: 1, questions: [{ key: `address:${alice}` }] }); for (const secret of ['mine', 'living', 'covers', 'savedAt', 'Kraken']) expect(after).not.toContain(secret);
    expect((await save(whole)).status).toBe(409); expect((await save({ answers: 'x' })).status).toBe(400);
    // The next answers of the same day start a rebuild too, although a manual one has to wait.
    expect((await save({ answers: [{ question: `who|address:${alice}`, parts: [{ direction: 'in', answer: 'person' }] }] })).status).toBe(200); expect(dispatch).toHaveBeenCalledTimes(2);
  });
  const half = (f: QuestionsFile, basedOn: string | null = null): DraftInput => ({ basedOn, questions: [{ question: 'who|exchange:Kraken', parts: [{ direction: 'in', answer: 'mine', except: [{ payment: f.questions.find(q => q.name === 'Kraken')!.parts[0]!.payments[0]!.id }] }] }, { question: `who|address:${alice}`, parts: [{ direction: 'in', answer: 'person' }] }] });
  it('a draft can be read again, starts no rebuild, and a newer one is not overwritten', async () => {
    const f = file(), files = new Map([[questionsName(wallet), JSON.stringify(f)]]), { dispatch, open, draft, keep } = await api(files);
    expect((await draft()).status).toBe(404); expect(await (await open()).json()).not.toHaveProperty('draft');
    const { savedAt } = await (await keep(half(f))).json() as { savedAt: string }; expect(files.has(draftName(wallet))).toBe(true); expect(files.has(answersName(wallet))).toBe(false); expect(dispatch).not.toHaveBeenCalled();
    // The questions say only that there is a draft. What it says is a request of its own.
    const asked = await (await open()).text(); expect(JSON.parse(asked)).toMatchObject({ draft: savedAt, now: 2, waiting: false }); expect(asked).not.toContain('"answer"');
    const read = await draft(); expect(read.headers.get('cache-control')).toBe('no-store'); expect(await read.json()).toEqual({ savedAt, questions: half(f).questions });
    expect((await keep(half(f))).status).toBe(409); expect((await keep(half(f, savedAt))).status).toBe(200);
  });
  it('while the owner goes on with more questions, an answer is saved without a rebuild', async () => {
    const f = file(), files = new Map([[questionsName(wallet), JSON.stringify(f)]]), { dispatch, keep, save } = await api(files), { savedAt } = await (await keep(half(f))).json() as { savedAt: string };
    const one = { answers: [{ question: `who|address:${alice}`, parts: [{ direction: 'in', answer: 'person' }] }], more: true };
    expect(await (await save(one)).json()).toEqual({ saved: true, rebuild: 'later', draft: savedAt }); expect(dispatch).not.toHaveBeenCalled(); expect(JSON.parse(files.get(answersName(wallet))!).answers).toHaveLength(1); expect((await save(one)).status).toBe(409);
    expect(await (await save(whole)).json()).toEqual({ saved: true, rebuild: 'started', requestedAt: expect.any(Number) }); expect(dispatch).toHaveBeenCalledTimes(1);
  });
  it('final answers leave the draft, the half-answered question stays in it, and deleting removes the file', async () => {
    const f = file(), files = new Map([[questionsName(wallet), JSON.stringify(f)]]), { open, draft, keep, save } = await api(files); await keep(half(f));
    expect((await save({ answers: [{ question: `who|address:${alice}`, parts: [{ direction: 'in', answer: 'person' }] }] })).status).toBe(200); expect(files.get(draftName(wallet))).not.toContain(alice);
    const left = await (await draft()).json() as { savedAt: string; questions: unknown[] }; expect(left.questions).toEqual([half(f).questions[0]]);
    expect(await (await keep({ questions: [], basedOn: left.savedAt })).json()).toEqual({ savedAt: null }); expect(files.has(draftName(wallet))).toBe(false); expect((await draft()).status).toBe(404);
    await keep({ basedOn: null, questions: [half(f).questions[0]!] }); expect((await save(whole)).status).toBe(200); expect(files.has(draftName(wallet))).toBe(false); expect(await (await open()).json()).not.toHaveProperty('draft');
  });
  it('a draft that does not fit is refused, and an answered question never comes back from one', () => {
    const f = file(), good = half(f), part = { direction: 'in', answer: 'mine' }, one = (...parts: unknown[]) => ({ basedOn: null, questions: [{ question: 'who|exchange:Kraken', parts }] });
    for (const w of [null, {}, { questions: [] }, { ...good, note: 'x' }, one(), one({ direction: 'in' }), one(part, part), one({ direction: 'out', answer: 'new-money' }), one({ direction: 'in', except: [{ payment: 'x' }] }), { ...good, questions: [...good.questions, ...good.questions] }, { basedOn: null, questions: [{ question: 'who|exchange:Binance', parts: [part] }] }]) expect(() => newDraft(f, null, null, w, new Date())).toThrow(AnswerError);
    const kept = newDraft(f, null, null, good, new Date())!, saved = addAnswers(f, null, whole, new Date()); expect(parseDraft(JSON.stringify(kept))).toEqual(kept); expect(parseDraft('{"version":1')).toBeNull();
    expect(openDraft(f, saved, kept)!.questions.map(q => q.question)).toEqual([`who|address:${alice}`]); expect(() => newDraft(f, saved, null, good, new Date())).toThrow('answered already');
    expect(openDraft({ ...f, questions: [] }, null, kept)).toBeNull();
  });
  it('a draft that can’t be saved says so', async () => { const { draft, keep } = await api(new Map(), { fail: true }), r = await keep(half(file())), text = await r.text(); expect(r.status).toBe(503); expect(text).toContain('Nothing was changed'); expect(text).not.toContain('secret'); expect((await draft()).status).toBe(503); });
  it('saves nothing when the storage does not answer, and says so', async () => {
    const { dispatch, open, save } = await api(new Map(), { fail: true }), r = await save(whole), text = await r.text();
    expect(r.status).toBe(503); expect(text).toContain('Nothing was changed'); expect(text).not.toContain('secret'); expect(dispatch).not.toHaveBeenCalled(); expect((await open()).status).toBe(503);
  });
  it('a rebuild that can’t start leaves the answers to the next daily one; a wallet without questions has none', async () => {
    const files = new Map([[questionsName(wallet), JSON.stringify(file())]]), { save } = await api(files, { dispatch: async () => { throw new Error('GitHub is down'); } });
    expect(await (await save(whole)).json()).toMatchObject({ saved: true, rebuild: 'next-daily' }); files.clear();
    expect((await save(whole)).status).toBe(409);
  });
  it('the rebuild stops when the answers can’t be read, and its public log does not say why', async () => {
    const drive = (text: string | null) => ({ find: async () => text === null ? null : { id: 'x', version: '1' }, download: async () => text! });
    expect(await savedAnswers(drive(null), wallet)).toBeNull(); await expect(savedAnswers(drive(`{"answers":["${alice}"`), wallet)).rejects.toThrow(/^The saved answers could not be read$/);
    const other = addAnswers(file(), null, whole, new Date()); other.address = alice; await expect(savedAnswers(drive(JSON.stringify(other)), wallet)).rejects.toThrow(/^The saved answers belong to a different wallet$/);
  });
});

describe('public name tags', () => {
  const tag = (name: string, slug: string, tagType = 'generic', meta?: object) => ({ name, slug, tagType, ...(meta ? { meta: JSON.stringify(meta) } : {}) });
  it('name an exchange only when the wallet is a company’s', () => {
    expect(exchangeOfTags([tag('Exchange', 'exchange'), tag('Binance 14', 'binance-14', 'name')])).toBe('Binance'); expect(exchangeOfTags([tag('Hot Wallet', 'hot-wallet'), tag('ByBit: Hot Wallet', 'bybit-hot', 'name')])).toBe('Bybit');
    expect(exchangeOfTags([tag('DEX', 'dex'), tag('Binance DEX Router', 'x', 'name')])).toBeNull(); expect(exchangeOfTags([tag('Binance 14', 'binance-14', 'name')])).toBeNull(); expect(exchangeOfTags([])).toBeNull();
  });
  it('name a bridge’s own wallet, which is nobody the owner could know', async () => {
    const relay = [tag('Relay: Solver', 'relay-solver', 'name'), tag('Bridge', 'bridge'), tag('Relay', 'relay', 'protocol')]; expect([bridgeOfTags(relay), exchangeOfTags(relay), bridgeOfTags([tag('Exchange', 'exchange'), tag('Kraken 4', 'kraken-4', 'name')])]).toEqual(['Relay', null, null]);
    const tags = createExchangeTags({ fetcher: (async () => Response.json({ addresses: { [shop]: { tags: relay } } })) as unknown as typeof fetch }); await tags.find([shop, alice]); expect([tags.bridgeOf(shop), tags.of(shop), tags.bridgeOf(alice)]).toEqual(['Relay', null, null]);
  });
  it('are looked up once and kept, and looked for again after a month when there was none', async () => {
    let saved: TagCache | null = null; const store = { read: async () => saved, write: async (c: TagCache) => { saved = structuredClone(c); } }, day = 86_400_000;
    const fetcher = vi.fn(async (_url: string) => Response.json({ addresses: { [hot]: { tags: [tag('Exchange', 'exchange'), tag('Kraken 4', 'kraken-4', 'name')] } } })), run = async (now: number, answered = true) => { const t = createExchangeTags({ fetcher: (answered ? fetcher : async () => { throw new Error('down'); }) as unknown as typeof fetch, store, now }); await t.find([hot, alice, 'not an address']); await t.save(); return t; };
    const t = await run(0); expect([t.of(hot), t.houseOf(hot), t.of(alice)]).toEqual(['Kraken', 'Kraken', null]); expect(fetcher.mock.calls[0]![0]).toContain(`addresses=${hot},${alice}&`);
    await run(5 * day); expect(fetcher).toHaveBeenCalledTimes(1); await run(40 * day); expect(fetcher).toHaveBeenCalledTimes(2); expect(fetcher.mock.calls[1]![0]).not.toContain(hot);
    saved = null; expect((await run(0, false)).of(hot)).toBeNull(); expect(saved).toBeNull();
  });
  it('a deposit address is recognized by where it sends its money', async () => {
    const sends: Record<string, string[]> = { [deposit]: [hot, hot], [alice]: [hot, bob], [shop]: [deposit] }, tags = createExchangeTags({ fetcher: (async () => Response.json({ addresses: { [hot]: { tags: [tag('Exchange', 'exchange'), tag('Kraken 4', 'kraken-4', 'name')] } } })) as unknown as typeof fetch });
    const rpc = { call: async (_: string, [q]: [{ fromAddress: string }]) => ({ transfers: (sends[q.fromAddress] ?? []).map(to => ({ to })) }) } as unknown as Rpc;
    expect(await findDepositAddresses([deposit, alice, shop, bob].map(address => ({ address, network: 'ethereum' as const })), tags, () => rpc)).toBe(1);
    expect([deposit, alice, shop].map(a => tags.of(a))).toEqual(['Kraken', null, null]); expect(tags.houseOf(deposit)).toBeNull();
  });
});

describe('on the History page', () => {
  const file = sort([paid('10-03', 5_000, hot), paid('10-09', -2_000, hot), paid('10-12', 9_000, alice), paid('10-13', 100, bob)]).file, reply = openQuestions(file, null), first = file.questions[1]!, one = file.questions[0]!;
  it('asks in one plain sentence', () => {
    expect([one, first].map(questionTitle)).toEqual(['Whose address is this?', 'What is the money from and to Kraken?']);
    expect(first.parts.map(p => partTitle(first, p))).toEqual(['What is the money from Kraken?', 'What is the money sent to Kraken?']); expect(partTitle(one, one.parts[0]!)).toBe('Whose address is this?');
    expect(questionTitle({ ...first, parts: [first.parts[1]!] })).toBe('What is the money sent to Kraken?'); expect(questionTitle({ ...one, kind: 'other-way' })).toBe(`Money now also comes from ${alice.slice(0, 6)}…${alice.slice(-4)}. What is it?`); expect(questionTitle({ ...first, kind: 'stands-out', parts: [first.parts[0]!] })).toBe('1 payment from Kraken stands out. What is it?');
  });
  it('says how much the answers explain before they are saved, and sends finished questions only', () => {
    const picks = { [first.id]: { in: { answer: 'mine' as const, except: {} }, out: { answer: 'unknown' as const, except: {} } }, [one.id]: { in: { except: {} } } };
    expect(explainedBy(reply, picks, {})).toBe(5_000); expect(explainedBy(reply, picks, { in: 'person' })).toBe(14_100);
    expect(toInput(reply, picks, {})).toEqual({ answers: [{ question: first.id, parts: [{ direction: 'in', answer: 'mine' }, { direction: 'out', answer: 'unknown' }] }] });
    const saved = addAnswers(file, null, toInput(reply, picks, { in: 'person' }), new Date()); expect(openQuestions(file, saved)).toMatchObject({ questions: [], left: { in: { payments: 0 } } });
  });
  it('a draft keeps unfinished choices as they were', () => {
    const id = first.parts[0]!.payments[0]!.id, picks = { [first.id]: { in: { answer: 'mine' as const, except: { [id]: undefined } } }, [one.id]: { in: { except: {} } } }, draft = toDraft(reply, picks);
    expect(draft).toEqual({ questions: [{ question: first.id, parts: [{ direction: 'in', answer: 'mine', except: [{ payment: id }] }] }] }); expect(toDraft(reply, fromDraft(draft))).toEqual(draft); expect(toInput(reply, fromDraft(draft), {}).answers).toEqual([]);
    expect(Object.keys(fromDraft(draft)[first.id]!.in!.except)).toEqual([id]);
  });
  it('the statement keeps unexplained money apart, and a month says that it waits', () => {
    const lines = { 'unexplained-in': 5_000, 'unexplained-out': -2_000, 'not-classified': 1 }, change = (l: Record<string, number>) => ({ version: WALLET_MONTHS_VERSION, address: wallet, generatedAt: '2026-11-01T02:00:00.000Z', from: '2026-10-01T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z', anchor: { savedAt: '2026-11-01T00:00:00.000Z', file: 'fresh wallet check' }, networks: ['ethereum'], columns: ['2026-10-01T00:00:00.000Z', '2026-11-01T00:00:00.000Z'], netValueByChain: [], holdings: [], positionRates: [],
      months: [{ month: '2026-10', days: 31, partial: false, netValueStart: 1_000, netValueEnd: 4_001, moneyInOut: 0, market: 0, income: { interestEarned: 0, interestPaid: 0, savingsYield: 0, rewards: 0, swapsAndGas: 0, bridgeCosts: 0, total: 0 }, unexplained: 0, aprPct: null, expected: null, earnedFromRates: 0, counts: {}, liquidations: 0 }], transactions: { total: 0, byCategory: {}, spamRemoved: 0, byNetwork: {} }, bridges: { pairs: 0, byMethod: {}, costUsd: 0, unmatched: [] }, coverage: { notRebuilt: [], priceGaps: [], rateSources: {}, unmodeledRates: [], unpricedTokens: [], nativeCheck: {}, notes: [] },
      rules: 'DM-1 0.4', statement: [{ month: '2026-10', opening: 1_000, closing: 4_001, lines: l, evidence: {}, totals: statementTotals(l), unclassifiedIn: 1, unclassifiedOut: 0, flowDays: 0 }], positionStatements: [], questions: { answersAt: null, now: 2, later: 0, notExplained: 7_000, months: { '2026-10': 2 }, changed: ['2026-10'] } }) as unknown as WalletMonthsReport;
    const html = renderToStaticMarkup(createElement(MonthsReport, { report: change(lines) })); for (const text of ['Not explained yet', 'Nobody has said yet who is behind these payments', 'Waiting for 2 answers', 'Changed by saved answers', 'Balances that don’t add up']) expect(html).toContain(text);
    const answered = renderToStaticMarkup(createElement(MonthsReport, { report: change({ 'new-money': 5_000, 'living-expenses': -2_000 }) })); for (const text of ['New money', 'Living expenses', '+$3,000.00']) expect(answered).toContain(text); expect(answered).not.toContain('Nobody has said yet');
  });
  it('a report is saved before its questions, with the months the answers changed', async () => {
    const order: string[] = [], base = { version: WALLET_MONTHS_VERSION, address: wallet, generatedAt: '2026-12-02T02:00:00.000Z', from: '', to: '', anchor: { savedAt: '2026-12-02T01:00:00.000Z', file: 'fresh wallet check' }, closing: { valuedAt: '2026-12-02T01:00:00.000Z', overviewUsd: 0, replayUsd: 0, differenceUsd: 0, fallback: false, partial: false, closingOnly: [], unavailable: [] }, columns: [], months: [], holdings: [], questions: { answersAt: 'x', now: 0, later: 0, notExplained: 0, months: {}, changed: [] } } as unknown as WalletMonthsReport;
    await publishHistory({ find: async () => null, download: async () => '', upload: async n => { order.push(n); return { id: n }; }, update: async () => {} }, base, { version: 1, address: wallet, generatedAt: base.generatedAt, rows: [] }, file).catch(e => { throw e; });
    expect(order.slice(-2)).toEqual([walletMonthsName(wallet), questionsName(wallet)]);
  });
  it('the numbers behind the questions stand in the configuration', () => { expect(config.manifest.questions).toMatchObject({ perMonth: 3, minimumUsd: 500, percentOfNetValue: 1, enoughPercent: 95, standsOutTimes: 2 }); });
});
