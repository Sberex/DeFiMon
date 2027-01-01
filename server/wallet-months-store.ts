import { createDriveClient, driveCredentials, type DriveCredentials } from './google-drive.js';
import { parseQuestions, questionsName, type DraftReply, type MyAnswers, type QuestionsReply } from '../src/address-questions.js';
import { AnswerError, addAnswers, answersName, changeAnswer, myAnswers, openQuestions, parseAnswers, type WalletAnswers } from './address-answers.js';
import { draftName, newDraft, openDraft, parseDraft, type DraftFile } from './answer-draft.js';
import { ACCESS_NAME, accessName, parseAccess, type AccessStore, type WalletAccess } from './wallet-access.js';
import { UNSUPPORTED_PROTOCOLS_FILE, parseUnsupportedProtocols, type UnsupportedProtocolsFile } from '../src/unsupported-protocols.js';
import { WALLET_MONTHS_FOLDER, parseRebuildProgress, parseWalletMonths, walletLedgerName, walletMonthsName, walletProgressName, type RebuildProgress, type WalletLedgerFile, type WalletMonthsReport } from '../src/wallet-months.js';
/**
 * History → Months: the per-wallet report rebuilt from transactions, in the owner's Google Drive
 * (folder "DeFiMon wallet history months"). Written only by scripts/rebuild-wallet-history.ts (GitHub Actions),
 * read by the API. The API writes only the wallet's private answers, the draft of unfinished ones (docs/history/address-questions.md)
 * and who may see the wallet's private parts (server/wallet-access.ts).
 */
export interface WalletMonthsStore extends AccessStore {
  months(address: string): Promise<WalletMonthsReport | null>;
  ledger(address: string): Promise<WalletLedgerFile | null>;
  /** Live progress of the wallet's latest rebuild (History's tracker). */
  progress?(address: string): Promise<RebuildProgress | null>;
  /** The open questions about addresses, or null when there are none yet. Never an answer. */
  questions?(address: string): Promise<QuestionsReply | null>;
  /** Saves the owner's answers. Throws an AnswerError when they don't fit, and any other error when nothing was saved. */
  answer?(address: string, input: unknown, signedIn?: boolean): Promise</** When the draft that is left was saved. */ string | null>;
  /** The saved answers, for the signed-in owner only. */
  myAnswers?(address: string): Promise<MyAnswers>;
  /** Replaces one saved answer. Throws like `answer`. */
  changeAnswer?(address: string, input: unknown): Promise<void>;
  /** The unfinished draft, or null. */
  draft?(address: string): Promise<DraftReply | null>;
  /** Saves or deletes the draft and returns the time it was saved, or null once there is none. Throws like `answer`. */
  keepDraft?(address: string, input: unknown): Promise<string | null>;
  /** Protocols DeFiMon does not support, from every rebuilt wallet (tab Protocols of the admin page). */
  unsupportedProtocols?(): Promise<UnsupportedProtocolsFile | null>;
}
type Drive = Pick<ReturnType<typeof createDriveClient>, 'find' | 'download'> & Partial<Pick<ReturnType<typeof createDriveClient>, 'upload' | 'update' | 'remove' | 'listContaining'>>;
export function createWalletMonthsStore(drive: Drive): WalletMonthsStore {
  const read = async (name: string) => { const file = await drive.find(name); return file ? JSON.parse(await drive.download(file.id)) as unknown : null; };
  const saved = async (address: string): Promise<{ id: string; version: string; answers: WalletAnswers } | null> => { const file = await drive.find(answersName(address)); return file && { ...file, answers: parseAnswers(JSON.parse(await drive.download(file.id))) }; };
  const questionsOf = async (address: string) => { const body = await read(questionsName(address)); return body ? parseQuestions(body) : null; };
  const draftOf = async (address: string): Promise<{ id: string; draft: DraftFile | null } | null> => { const file = await drive.find(draftName(address)); return file && { id: file.id, draft: parseDraft(await drive.download(file.id)) }; };
  /** Deleting for good also removes the versions Drive keeps of a file. */
  const writeDraft = async (address: string, id: string | undefined, draft: DraftFile | null) => {
    if (!drive.update || !drive.upload || !drive.remove) throw new Error('This store is read only');
    if (!draft) { if (id) await drive.remove(id); return; }
    const body = `${JSON.stringify(draft)}\n`; if (id) await drive.update(id, body); else await drive.upload(draftName(address), body);
  };
  /** What the admin page read before. A file is downloaded again only when Drive has a newer version of it. */ const choices = new Map<string, { version: string | undefined; file: WalletAccess }>();
  let saving: Promise<unknown> = Promise.resolve();
  /** One at a time, so that two people who save at once can't undo each other's answers. */
  const inTurn = <T>(run: () => Promise<T>): Promise<T> => { const turn = saving.then(run); saving = turn.catch(() => undefined); return turn; };
  return {
    async questions(address) { 
      const [file, answers, kept] = await Promise.all([questionsOf(address), saved(address), draftOf(address)]); if (!file) return null;
      const draft = openDraft(file, answers?.answers ?? null, kept?.draft ?? null); return { ...openQuestions(file, answers?.answers ?? null), ...(draft ? { draft: draft.savedAt } : {}) };
    },
    async draft(address) {
      const [file, answers, kept] = await Promise.all([questionsOf(address), saved(address), draftOf(address)]), draft = file && openDraft(file, answers?.answers ?? null, kept?.draft ?? null);
      return draft ? { savedAt: draft.savedAt, questions: draft.questions } : null;
    },
    keepDraft(address, input) {
      return inTurn(async () => {
        const [file, answers, kept] = await Promise.all([questionsOf(address), saved(address), draftOf(address)]); if (!file) throw new AnswerError('There are no open questions for this wallet.', 409);
        const next = newDraft(file, answers?.answers ?? null, openDraft(file, answers?.answers ?? null, kept?.draft ?? null), input, new Date());
        await writeDraft(address, kept?.id, next); return next?.savedAt ?? null;
      });
    },
    answer(address, input, signedIn) {
      return inTurn(async () => {
        const file = await questionsOf(address); if (!file) throw new AnswerError('There are no open questions for this wallet.', 409);
        const before = await saved(address), next = addAnswers(file, before?.answers ?? null, input, new Date(), signedIn), body = `${JSON.stringify(next)}\n`, now = await drive.find(answersName(address));
        if ((now?.version ?? null) !== (before?.version ?? null)) throw new AnswerError('Somebody answered at the same moment. Load the page again.', 409);
        if (!drive.update || !drive.upload) throw new Error('This store is read only');
        if (now) await drive.update(now.id, body); else await drive.upload(answersName(address), body);
        // What was answered now leaves the draft. The answers are saved, so a failure here is no error: an answered question is never shown again anyway.
        try { const kept = await draftOf(address); const open = openDraft(file, next, kept?.draft ?? null); if (kept) await writeDraft(address, kept.id, open).catch(() => undefined); return open?.savedAt ?? null; } catch { return null; }
      });
    },
    async myAnswers(address) { const [file, answers] = await Promise.all([questionsOf(address), saved(address)]); return myAnswers(address, file, answers?.answers ?? null); },
    changeAnswer(address, input) {
      return inTurn(async () => {
        const [file, before] = await Promise.all([questionsOf(address), saved(address)]), next = changeAnswer(file, before?.answers ?? null, input, new Date()), now = await drive.find(answersName(address));
        if (!now || now.version !== before?.version) throw new AnswerError('The answers were changed at the same moment. Load the page again.', 409);
        if (!drive.update) throw new Error('This store is read only');
        await drive.update(now.id, `${JSON.stringify(next)}\n`);
      });
    },
    async access(address) { const body = await read(accessName(address)); return body ? parseAccess(body) : null; },
    saveAccess(address, change) {
      return inTurn(async () => {
        if (!drive.update || !drive.upload) throw new Error('This store is read only');
        const file = await drive.find(accessName(address)), before = file && parseAccess(JSON.parse(await drive.download(file.id)));
        const next: WalletAccess = { version: 1, address, visibleTo: null, signedOutAt: null, ...before, ...change, updatedAt: new Date().toISOString() }, body = `${JSON.stringify(next)}\n`;
        if (file) await drive.update(file.id, body); else await drive.upload(accessName(address), body);
        return next;
      });
    },
    async allAccess() {
      if (!drive.listContaining) throw new Error('This store can’t list files');
      const files = (await drive.listContaining('.json')).filter(f => ACCESS_NAME.test(f.name));
      const one = async (f: typeof files[number]) => { let kept = choices.get(f.id); if (!kept || !f.version || kept.version !== f.version) choices.set(f.id, kept = { version: f.version, file: parseAccess(JSON.parse(await drive.download(f.id))) }); return kept.file; }, read: WalletAccess[] = [];
      // One that can't be read stops here: a missing choice must not look like no choice.
      for (let i = 0; i < files.length; i += 8) read.push(...await Promise.all(files.slice(i, i + 8).map(one)));
      return new Map(read.sort((a, b) => a.updatedAt.localeCompare(b.updatedAt)).map(f => [f.address.toLowerCase(), f]));
    },
    async months(address) { const body = await read(walletMonthsName(address)); return body ? parseWalletMonths(body) : null; },
    async ledger(address) { return await read(walletLedgerName(address)) as WalletLedgerFile | null; },
    async progress(address) { return parseRebuildProgress(await read(walletProgressName(address))); },
    async unsupportedProtocols() { return parseUnsupportedProtocols(await read(UNSUPPORTED_PROTOCOLS_FILE)); },
  };
}
export function walletMonthsStoreFromEnv(credentials: DriveCredentials | null = driveCredentials()): WalletMonthsStore | null {
  return credentials ? createWalletMonthsStore(createDriveClient(credentials, fetch, WALLET_MONTHS_FOLDER)) : null;
}
