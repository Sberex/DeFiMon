import { readdirSync, readFileSync } from 'node:fs';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
/** One-off: uploads the transaction-rebuild results in analysis/wallet-rebuild to the Drive folder "DeFiMon wallet rebuild". CSV files are stored as text/csv. */
const FOLDER = 'DeFiMon wallet rebuild', DIR = 'analysis/wallet-rebuild';
const notice = (text: string) => console.log(process.env.GITHUB_ACTIONS ? `::notice title=Wallet rebuild upload::${text}` : text);
const csvAware: typeof fetch = (input, init) => {
  const body = init?.body;
  if (typeof body === 'string' && /"name":"[^"]+\.csv"/.test(body)) return fetch(input, { ...init, body: body.replaceAll('application/json', 'text/csv') });
  return fetch(input, init);
};
async function main() {
  const credentials = driveCredentials();
  if (!credentials) throw new Error('Missing GDRIVE_* secrets');
  const drive = createDriveClient(credentials, csvAware, FOLDER);
  const folder = await drive.folder();
  for (const name of readdirSync(DIR).sort()) {
    const existing = await drive.find(name);
    if (existing) {
      const content = readFileSync(`${DIR}/${name}`, 'utf8');
      if ((await drive.download(existing.id)).trim() === content.trim()) { notice(`${name} unchanged in Drive`); continue; }
      await drive.update(existing.id, content);
      notice(`Updated ${name} in Drive`);
      continue;
    }
    const file = await drive.upload(name, readFileSync(`${DIR}/${name}`, 'utf8'));
    notice(`Uploaded ${name}: ${file.webViewLink ?? file.id}`);
  }
  notice(`Folder: https://drive.google.com/drive/folders/${folder}`);
}
main().catch(error => { console.log(`::error title=Wallet rebuild upload::${error instanceof Error ? error.message : 'Unknown error'}`); process.exitCode = 1; });
