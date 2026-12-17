import { createDriveClient, driveCredentials, type DriveCredentials } from './google-drive.js';
import { UNSUPPORTED_PROTOCOLS_FILE, parseUnsupportedProtocols, type UnsupportedProtocolsFile } from '../src/unsupported-protocols.js';
import { WALLET_MONTHS_FOLDER, parseRebuildProgress, parseWalletMonths, walletLedgerName, walletMonthsName, walletProgressName, type RebuildProgress, type WalletLedgerFile, type WalletMonthsReport } from '../src/wallet-months.js';
/**
 * History → Months: the per-wallet report rebuilt from transactions, in the owner's Google Drive
 * (folder "DeFiMon wallet history months"). Written only by scripts/rebuild-wallet-history.ts (GitHub Actions),
 * read by the API.
 */
export interface WalletMonthsStore {
  months(address: string): Promise<WalletMonthsReport | null>;
  ledger(address: string): Promise<WalletLedgerFile | null>;
  /** Live progress of the wallet's latest rebuild (History's tracker). */
  progress?(address: string): Promise<RebuildProgress | null>;
  /** Protocols DeFiMon does not support, from every rebuilt wallet (hidden page /protocols). */
  unsupportedProtocols?(): Promise<UnsupportedProtocolsFile | null>;
}
type Drive = Pick<ReturnType<typeof createDriveClient>, 'find' | 'download'>;
export function createWalletMonthsStore(drive: Drive): WalletMonthsStore {
  const read = async (name: string) => { const file = await drive.find(name); return file ? JSON.parse(await drive.download(file.id)) as unknown : null; };
  return {
    async months(address) { const body = await read(walletMonthsName(address)); return body ? parseWalletMonths(body) : null; },
    async ledger(address) { return await read(walletLedgerName(address)) as WalletLedgerFile | null; },
    async progress(address) { return parseRebuildProgress(await read(walletProgressName(address))); },
    async unsupportedProtocols() { return parseUnsupportedProtocols(await read(UNSUPPORTED_PROTOCOLS_FILE)); },
  };
}
export function walletMonthsStoreFromEnv(credentials: DriveCredentials | null = driveCredentials()): WalletMonthsStore | null {
  return credentials ? createWalletMonthsStore(createDriveClient(credentials, fetch, WALLET_MONTHS_FOLDER)) : null;
}
