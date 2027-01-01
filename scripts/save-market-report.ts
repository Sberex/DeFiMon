import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { isPdf, REPORTS_FOLDER } from '../server/market-report.js';
import { MARKET_REPORT } from '../src/market-report.js';
/**
 * Puts the report of /marketoutlook where the server can read it. DeFiMon sees only files it saved itself (drive.file), so a PDF that a
 * person uploaded to Google Drive is copied once: REPORT_FILE_ID names it, shared with "Anyone with the link" for as long as this runs.
 * The id is never printed: the log is public.
 */
const MOST = 30 * 1024 * 1024;
async function main() {
  const id = process.env.REPORT_FILE_ID?.trim() ?? ''; if (!/^[\w-]{20,80}$/.test(id)) throw new Error('REPORT_FILE_ID is not the id of a Google Drive file.');
  const credentials = driveCredentials(); if (!credentials) throw new Error('The GDRIVE_* secrets are missing.');
  const response = await fetch(`https://drive.usercontent.google.com/download?id=${id}&export=download`, { signal: AbortSignal.timeout(60_000) });
  const data = new Uint8Array(await response.arrayBuffer()); if (!response.ok || !isPdf(data) || data.length > MOST) throw new Error(`Google Drive gave no PDF (HTTP ${response.status}). Is the file shared with “Anyone with the link”?`);
  const drive = createDriveClient(credentials, fetch, REPORTS_FOLDER), old = await drive.find(MARKET_REPORT.file);
  if (old) await drive.replaceBytes(old.id, data, {}, 'application/pdf'); else await drive.uploadBytes(MARKET_REPORT.file, data, {}, 'application/pdf');
  const saved = await drive.find(MARKET_REPORT.file); if (!saved || Buffer.compare(Buffer.from(await drive.downloadBytes(saved.id)), Buffer.from(data))) throw new Error('The saved copy differs from the original.');
  console.log(`::notice title=Market report::${old ? 'Replaced' : 'Saved'} ${MARKET_REPORT.file} (${data.length} bytes) in the folder "${REPORTS_FOLDER}".`);
}
main().catch(error => { console.log(`::error title=Market report::${error instanceof Error ? error.message : 'Unknown error'}`); process.exitCode = 1; });
