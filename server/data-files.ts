import { createDriveClient, driveCredentials, type DriveCredentials } from './google-drive.js';
/**
 * Storage for DeFiMon's shared JSON data files (wallet-history.json, cookbook.json, test-cases.json,
 * alert state/notifications and Telegram delivery receipts). With Google Drive secrets (GDRIVE_*) they
 * live in the "DeFiMon data" folder of the owner's Drive; otherwise each store keeps using GitHub.
 *
 * Writes are optimistic: a write names the version it read, and is refused as a conflict when the file
 * changed since (callers re-read, merge and retry, as they do with GitHub SHAs). Unlike GitHub, Drive has no
 * atomic compare-and-swap, so two writers in the same instant can still overwrite each other; the window is
 * the time between the version check and the upload (well under a second).
 */
export const DATA_FOLDER_NAME = 'DeFiMon data';
/** DeFiMon's shared data files, kept in Drive (private). Only GITHUB_DATA_FILES are served by GET /api/data/:name. */
export const DATA_FILES = ['wallet-history.json', 'cookbook.json', 'test-cases.json', 'liquidity-alert-state.json', 'liquidity-alert-notifications.json', 'utilization-alert-state.json', 'utilization-alert-notifications.json', 'position-alert-state.json', 'position-alert-notifications.json', 'telegram-deliveries.json', 'rysk-alerts.json', 'limit-alerts.json', 'wallet-guard.json'] as const;
export type DataFileName = typeof DATA_FILES[number];
/**
 * Data files kept on GitHub even when Drive is configured. cookbook.json (~1.3 MB) moved back on 2026-12-15:
 * the website downloads it from GitHub directly, so page views do not count against the Render API's bandwidth.
 * The last Drive copy stays in Drive as a backup and seeds GitHub if the GitHub file is missing.
 */
export const GITHUB_DATA_FILES: readonly DataFileName[] = ['cookbook.json'];
export const githubDataFileUrl = (name: DataFileName, repository = 'Sberex/DeFiMon', branch = 'main') => `https://raw.githubusercontent.com/${repository}/${branch}/analysis/${name}`;
export interface DataFiles {
  /** null when the file does not exist yet. */
  read(path: string): Promise<{ data: unknown; version: string } | null>;
  /** `version: null` means the file must not exist yet. */
  write(path: string, data: unknown, version: string | null): Promise<'ok' | 'conflict'>;
}
export const dataFileName = (path: string) => {
  const name = path.split('/').at(-1)!;
  if (!(DATA_FILES as readonly string[]).includes(name)) throw new Error(`Not a DeFiMon data file: ${name}`);
  return name as DataFileName;
};
/** Compact JSON: uploads from the Render API count against its monthly bandwidth, and indentation adds ~60% to cookbook.json. */
export const serializeDataFile = (data: unknown) => `${JSON.stringify(data)}\n`;
export function createDriveDataFiles(credentials: DriveCredentials, fetcher: typeof fetch = fetch): DataFiles {
  const drive = createDriveClient(credentials, fetcher, DATA_FOLDER_NAME);
  const ids = new Map<string, string>();
  async function find(name: string) {
    const file = await drive.find(name);
    if (file) ids.set(name, file.id); else ids.delete(name);
    return file;
  }
  return {
    async read(path) {
      const name = dataFileName(path), file = await find(name);
      if (!file) return null;
      const text = await drive.download(file.id);
      return { data: JSON.parse(text), version: file.version };
    },
    async write(path, data, version) {
      const name = dataFileName(path), file = await find(name);
      if ((file?.version ?? null) !== version) return 'conflict';
      if (file) await drive.update(file.id, serializeDataFile(data));
      else await drive.upload(name, serializeDataFile(data));
      return 'ok';
    },
  };
}
let shared: DataFiles | null | undefined;
/** Drive-backed data files when GDRIVE_* secrets are set, otherwise null (stores use GitHub). */
export function dataFilesFromEnv(): DataFiles | null {
  if (shared !== undefined) return shared;
  const credentials = driveCredentials();
  return shared = credentials ? createDriveDataFiles(credentials) : null;
}
