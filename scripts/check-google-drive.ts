import { createDriveClient, driveCredentials, DRIVE_FOLDER_NAME } from '../server/google-drive.js';
/** Checks Google Drive access for wallet history: sign-in, folder, one small test upload, listing. Prints no secrets. */
const notice = (text: string) => console.log(process.env.GITHUB_ACTIONS ? `::notice title=Google Drive check::${text}` : text);
async function main() {
  const credentials = driveCredentials();
  if (!credentials) throw new Error(`Missing secrets: ${['GDRIVE_CLIENT_ID', 'GDRIVE_CLIENT_SECRET', 'GDRIVE_REFRESH_TOKEN'].filter(n => !process.env[n]?.trim()).join(', ')}`);
  const drive = createDriveClient(credentials);
  const folder = await drive.folder();
  notice(`Signed in and found or created the folder "${DRIVE_FOLDER_NAME}".`);
  const at = new Date().toISOString();
  const file = await drive.upload('connection-test.json', `${JSON.stringify({ test: 'DeFiMon Google Drive connection check', at }, null, 2)}\n`);
  notice(`Uploaded connection-test.json (${file.webViewLink ?? file.id}).`);
  const files = await drive.list(20);
  notice(`Folder https://drive.google.com/drive/folders/${folder} now lists ${files.length} file(s).`);
}
main().catch(error => { const text = error instanceof Error ? error.message : 'Unknown error'; console.log(process.env.GITHUB_ACTIONS ? `::error title=Google Drive check::${text}` : text); process.exitCode = 1; });
