import { readFile } from 'node:fs/promises';
import { cents, money, monthName } from '../src/history-format.js';
import { FINISHED_FIGURES, compareFinishedMonths, reportProblems, type ProblemKind } from '../src/manifest-checks.js';
import { parseWalletMonths, type WalletMonthsReport } from '../src/wallet-months.js';
/**
 * Checks a rebuilt History on your own computer and, given an earlier one of the same wallet, lists every finished month
 * that no longer comes out the same (docs/accounting/defimon-manifest.md, "How the figures stay right"). It prints amounts, so it
 * is not for a public workflow. Usage: npm run check:history -- <new months.json> [earlier months.json]
 */
const [file, earlier] = process.argv.slice(2);
if (!file) throw new Error('Usage: npm run check:history -- <new months.json> [earlier months.json]');
const read = async (path: string): Promise<WalletMonthsReport> => parseWalletMonths(JSON.parse(await readFile(path, 'utf8')));
const SAYS: Record<ProblemKind, string> = {
  losses: 'the loss log does not add up to the statement',
  lines: 'the lines do not lead from the first value to the last', months: 'the month does not start where the one before ended', overview: 'the end is not Wallet overview’s net value',
  positions: 'the positions do not add up to the wallet', position: 'one position’s money in, result and value do not agree', unexplained: 'more is unexplained than allowed',
};
const report = await read(file), problems = reportProblems(report), before = earlier ? await read(earlier) : null;
if (before && before.address.toLowerCase() !== report.address.toLowerCase()) throw new Error('The two reports are of different wallets');
console.log(`${report.statement?.length ?? 0} months, ${report.positionStatements?.length ?? 0} position months, rules ${report.rules ?? 'from before the Manifest'}`);
for (const p of problems) console.log(`  ${monthName(p.month)}: ${SAYS[p.kind]} (${money(p.amount, true)})`);
if (!problems.length) console.log('  Everything adds up.');
if (before) {
  // Two files are compared whatever rules they follow: what a change of rules does is what one wants to see here.
  const { changedMonths } = compareFinishedMonths({ ...report, rules: undefined }, { ...before, rules: undefined, finishedMonths: undefined });
  for (const c of changedMonths) console.log(`  ${monthName(c.month)}: ${FINISHED_FIGURES[c.figure]} was ${money(c.before, true)}, is ${money(c.after, true)} (${money((cents(c.after) - cents(c.before)) / 100, true)})`);
  if (!changedMonths.length) console.log('  Finished months are the same as in the earlier report.');
}
if (problems.some(p => p.kind !== 'position')) process.exitCode = 1;
