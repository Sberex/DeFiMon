import { createDriveClient, driveCredentials, type DriveCredentials } from './google-drive.js';
import { parseQuestions, questionsName, type QuestionsReply } from '../src/address-questions.js';
import { AnswerError, addAnswers, answersName, openQuestions, parseAnswers, type WalletAnswers } from './address-answers.js';
import { UNSUPPORTED_PROTOCOLS_FILE, parseUnsupportedProtocols, type UnsupportedProtocolsFile } from '../src/unsupported-protocols.js';
import { WALLET_MONTHS_FOLDER, parseRebuildProgress, parseWalletMonths, walletLedgerName, walletMonthsName, walletProgressName, type RebuildProgress, type WalletLedgerFile, type WalletMonthsReport } from '../src/wallet-months.js';
/**
 * History → Months: the per-wallet report rebuilt from transactions, in the owner's Google Drive
 * (folder "DeFiMon wallet history months"). Written only by scripts/rebuild-wallet-history.ts (GitHub Actions),
 * read by the API. The one file the API writes is the wallet's private answers file (docs/history/address-questions.md).
 */
export interface WalletMonthsStore {
  months(address: string): Promise<WalletMonthsReport | null>;
  ledger(address: string): Promise<WalletLedgerFile | null>;
  /** Live progress of the wallet's latest rebuild (History's tracker). */
  progress?(address: string): Promise<RebuildProgress | null>;
  /** The open questions about addresses, or null when there are none yet. Never an answer. */
  questions?(address: string): Promise<QuestionsReply | null>;
  /** Saves the owner's answers. Throws an AnswerError when they don't fit, and any other error when nothing was saved. */
  answer?(address: string, input: unknown): Promise<void>;
  /** Protocols DeFiMon does not support, from every rebuilt wallet (hidden page /protocols). */
  unsupportedProtocols?(): Promise<UnsupportedProtocolsFile | null>;
}
type Drive = Pick<ReturnType<typeof createDriveClient>, 'find' | 'download'> & Partial<Pick<ReturnType<typeof createDriveClient>, 'upload' | 'update'>>;
export function createWalletMonthsStore(drive: Drive): WalletMonthsStore {
  const read = async (name: string) => { const file = await drive.find(name); return file ? JSON.parse(await drive.download(file.id)) as unknown : null; };
  const saved = async (address: string): Promise<{ id: string; version: string; answers: WalletAnswers } | null> => { const file = await drive.find(answersName(address)); return file && { ...file, answers: parseAnswers(JSON.parse(await drive.download(file.id))) }; };
  const questionsOf = async (address: string) => { const body = await read(questionsName(address)); return body ? parseQuestions(body) : null; };
  let saving: Promise<unknown> = Promise.resolve();
  return {
    async questions(address) { const [file, answers] = await Promise.all([questionsOf(address), saved(address)]); return file && openQuestions(file, answers?.answers ?? null); },
    answer(address, input) {
      // One at a time, so that two people who answer at once can't undo each other's answers.
      const run = saving.then(async () => {
        const file = await questionsOf(address); if (!file) throw new AnswerError('There are no open questions for this wallet.', 409);
        const before = await saved(address), next = addAnswers(file, before?.answers ?? null, input, new Date()), body = `${JSON.stringify(next)}\n`, now = await drive.find(answersName(address));
        if ((now?.version ?? null) !== (before?.version ?? null)) throw new AnswerError('Somebody answered at the same moment. Load the page again.', 409);
        if (!drive.update || !drive.upload) throw new Error('This store is read only');
        if (now) await drive.update(now.id, body); else await drive.upload(answersName(address), body);
      });
      saving = run.catch(() => undefined); return run;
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
