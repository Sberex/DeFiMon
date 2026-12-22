import 'dotenv/config';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { EnvHttpProxyAgent, setGlobalDispatcher } from 'undici';
import { createDriveClient, driveCredentials } from '../server/google-drive.js';
import { mergeUnsupportedProtocols, supportFromNames } from '../server/tx-history/unsupported-registry.js';
import type { NameCache } from '../server/tx-history/protocols.js';
import { WALLET_MONTHS_FOLDER, parseWalletMonths, type WalletMonthsReport } from '../src/wallet-months.js';
import { UNSUPPORTED_PROTOCOLS_FILE, parseUnsupportedProtocols } from '../src/unsupported-protocols.js';
if (process.env.HTTPS_PROXY || process.env.HTTP_PROXY) setGlobalDispatcher(new EnvHttpProxyAgent());
/**
 * Writes "unsupported-protocols.json": the protocols DeFiMon does not support, from every wallet rebuilt from its
 * transactions, one entry per protocol (several wallets share it), resolved entries kept and marked with the date
 * support was added. Reads every "<wallet>-months.json" and "contract-names.json" in the Google Drive folder
 * "DeFiMon wallet history months" and updates the file there (with --publish). Run after each daily rebuild.
 * Without Drive secrets, reads --reports <dir> (months files and contract-names.json) and writes to --out <dir>.
 * Usage: npm run refresh:unsupported-protocols -- [--publish] [--reports dir] [--out dir]
 */
const arg = (name: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : undefined; };
async function main() {
  const publish = process.argv.includes('--publish'), reportsDir = arg('reports'), out = arg('out');
  const credentials = driveCredentials(), drive = credentials && !reportsDir ? createDriveClient(credentials, fetch, WALLET_MONTHS_FOLDER) : null;
  if (!drive && !reportsDir) throw new Error('Google Drive secrets are not configured; pass --reports <dir> to read local files.');
  const files: { name: string; read: () => Promise<string> }[] = drive
    ? (await drive.listContaining('.json')).map(f => ({ name: f.name, read: () => drive.download(f.id) }))
    : (await readdir(reportsDir!)).map(name => ({ name, read: () => readFile(`${reportsDir}/${name}`, 'utf8') }));
  const reports: WalletMonthsReport[] = [];
  for (const f of files.filter(f => /^0x[0-9a-f]{40}-months\.json$/i.test(f.name))) {
    try { reports.push(parseWalletMonths(JSON.parse(await f.read()))); } catch { console.warn(drive ? 'One months report could not be read and was skipped' : `${f.name}: not a readable months report, skipped`); }
  }
  const namesFile = files.find(f => f.name === 'contract-names.json'), previousFile = files.find(f => f.name === UNSUPPORTED_PROTOCOLS_FILE);
  const names = namesFile ? JSON.parse(await namesFile.read()) as NameCache : {};
  const previous = previousFile ? parseUnsupportedProtocols(JSON.parse(await previousFile.read())) : null;
  const merged = mergeUnsupportedProtocols(previous, reports, supportFromNames(names));
  const open = merged.protocols.filter(p => p.status === 'unsupported'), resolved = merged.protocols.length - open.length;
  console.log(`${reports.length} rebuilt wallets: ${open.length} protocols not supported, ${resolved} resolved`);
  for (const p of open.slice(0, 15)) console.log(`  ${p.protocol} (${p.networks.join(', ')}): ${p.totals.wallets} wallet(s)${drive ? '' : `, ${p.totals.transactions} txs, sent $${p.totals.sentUsd.toFixed(0)}, received $${p.totals.receivedUsd.toFixed(0)}`}`);
  const text = `${JSON.stringify(merged, null, 1)}\n`;
  if (out) { await mkdir(out, { recursive: true }); await writeFile(`${out}/${UNSUPPORTED_PROTOCOLS_FILE}`, text); }
  if (publish && drive) {
    const existing = await drive.find(UNSUPPORTED_PROTOCOLS_FILE);
    if (existing) await drive.update(existing.id, text); else await drive.upload(UNSUPPORTED_PROTOCOLS_FILE, text);
    console.log(`saved ${UNSUPPORTED_PROTOCOLS_FILE} to Google Drive folder "${WALLET_MONTHS_FOLDER}"`);
  }
}
main().catch(error => { console.error(`Unsupported protocols not refreshed: ${error instanceof Error ? error.message : 'error'}`); process.exitCode = 1; });
