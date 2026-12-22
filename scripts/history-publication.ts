import type { createDriveClient } from '../server/google-drive.js';
import { BROKEN, compareFinishedMonths, reportProblems } from '../src/manifest-checks.js';
import { parseWalletMonths, walletMonthsName, walletLedgerName, type WalletMonthsReport, type WalletLedgerFile } from '../src/wallet-months.js';

type Store = Pick<ReturnType<typeof createDriveClient>, 'find' | 'download' | 'upload' | 'update'>;

export function valuationTime(report: WalletMonthsReport) {
  const time = Date.parse(report.closing?.valuedAt ?? report.anchor.savedAt);
  if (!Number.isFinite(time)) throw new Error('Invalid History valuation time');
  return time;
}

export async function savedReport(store: Store, address: string) {
  const file = await store.find(walletMonthsName(address));
  if (!file) return null;
  const report = parseWalletMonths(JSON.parse(await store.download(file.id)));
  if (report.address.toLowerCase() !== address.toLowerCase()) throw new Error('Saved History belongs to a different wallet');
  return { id: file.id, report };
}

// Scheduled runs share the latest 01:17 UTC deadline, even when GitHub starts a run late.
export function dailyDeadline(now: number) {
  const day = 86_400_000, offset = 77 * 60_000;
  return Math.floor((now - offset) / day) * day + offset;
}

export function needsRebuild(report: WalletMonthsReport | undefined, deadline: number, from: number) {
  return !report || report.anchor.file !== 'fresh wallet check' || report.closing?.fallback ||
    valuationTime(report) < deadline || !(Date.parse(report.from) <= from);
}

// The workflow serializes publishers. Read Drive again after the potentially long replay
// and check the valuation before touching either file, regardless of report generation time.
export async function publishHistory(store: Store, report: WalletMonthsReport, ledger: WalletLedgerFile) {
  const { address } = report;
  if (report.anchor.file !== 'fresh wallet check' || !report.closing || report.closing.fallback ||
      ledger.address !== address || ledger.generatedAt !== report.generatedAt) throw new Error('History requires a fresh, matching report and ledger');
  const time = valuationTime(report);
  const previous = await savedReport(store, address);
  if (previous && time < valuationTime(previous.report)) throw new Error('Refusing to replace a newer History valuation');
  // A statement that does not add up is a fault of the program: the last good report stays.
  const broken = reportProblems(report).filter(p => BROKEN.includes(p.kind));
  if (broken.length) throw new Error(`The statement does not add up (${[...new Set(broken.map(p => p.kind))].join(', ')}), so the last saved report stays`);
  if (report.statement) Object.assign(report, compareFinishedMonths(report, previous?.report));
  const ledgerName = walletLedgerName(address);
  const oldLedger = await store.find(ledgerName);
  const write = async (name: string, id: string | undefined, body: unknown) => {
    const text = JSON.stringify(body) + '\n';
    if (id) await store.update(id, text);
    else await store.upload(name, text);
  };
  await write(ledgerName, oldLedger?.id, ledger);
  await write(walletMonthsName(address), previous?.id, report);
}
