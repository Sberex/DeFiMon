import { createDriveClient, driveCredentials, type DriveCredentials } from './google-drive.js';
import { HISTORY_SUMMARY_FOLDER, historySummaryName, parseHistorySummary, type HistorySummaryFile } from '../src/history-summary.js';
/**
 * Per-wallet History summaries in the owner's Google Drive (folder "DeFiMon wallet history summaries").
 * Written only by the monitor workflow (scripts/summarize-wallet-history.ts), read by the API for the History page.
 */
export interface HistorySummaryStore {
  read(address: string): Promise<{ summary: HistorySummaryFile; version: string } | null>;
  /** `version: null` means the file must not exist yet. Returns 'conflict' when it changed since it was read. */
  write(summary: HistorySummaryFile, version: string | null): Promise<'ok' | 'conflict'>;
}
type Drive = Pick<ReturnType<typeof createDriveClient>, 'find' | 'download' | 'update' | 'upload'>;
export function createHistorySummaryStore(drive: Drive): HistorySummaryStore {
  return {
    async read(address) {
      const file = await drive.find(historySummaryName(address));
      if (!file) return null;
      return { summary: parseHistorySummary(JSON.parse(await drive.download(file.id))), version: file.version };
    },
    async write(summary, version) {
      const name = historySummaryName(summary.address), file = await drive.find(name);
      if ((file?.version ?? null) !== version) return 'conflict';
      const body = `${JSON.stringify(summary)}\n`;
      if (file) await drive.update(file.id, body); else await drive.upload(name, body);
      return 'ok';
    },
  };
}
export function historySummaryStoreFromEnv(credentials: DriveCredentials | null = driveCredentials()): HistorySummaryStore | null {
  return credentials ? createHistorySummaryStore(createDriveClient(credentials, fetch, HISTORY_SUMMARY_FOLDER)) : null;
}
