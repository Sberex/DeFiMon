import { POSITION_GAP, reportProblems, type ProblemKind } from '../src/manifest-checks.js';
import type { WalletMonthsReport } from '../src/wallet-months.js';
/**
 * The logs of GitHub workflows are public, because the repository is. A line written there names a wallet by its place in
 * the list, and shows no transaction and no block that would lead to one. Amounts are left out by the caller.
 */
export const publicText = (text: string, address: string, name: string) => text
  .replaceAll(new RegExp(address, 'gi'), name)
  .replace(/\s*\(0x[0-9a-f]{64}\)/gi, '')
  .replace(/0x[0-9a-f]{64}/gi, 'a transaction')
  .replace(/\bblock \d+/gi, 'a block')
  .replace(/\bblocks \d+[^\s);,]*/gi, 'blocks');

/** What a tracker prints in a public log: how many checks each network and protocol had and why some failed, never a wallet, a position or a figure. */
export function publicChecks(observations: { watch: { network: string; protocol: string }; status: string; message?: string }[]) {
  const checks: Record<string, number> = {};
  for (const { watch, status } of observations) { const key = `${watch.protocol} on ${watch.network}: ${status}`; checks[key] = (checks[key] ?? 0) + 1; }
  const errors = observations.filter(o => ['error', 'unsupported'].includes(o.status)).map(o => (o.message ?? 'error').replace(/0x[0-9a-f]{40,}/gi, '0x…'));
  return { checks, errors: [...new Set(errors)] };
}

/** What the checks of a saved History found, in counts only. */
export function checksLine(report: Pick<WalletMonthsReport, 'statement' | 'positionStatements' | 'closing' | 'changedMonths'>) {
  if (!report.statement) return 'Checks: no statement';
  const problems = reportProblems(report), count = (kind: ProblemKind) => problems.filter(p => p.kind === kind).length, changed = new Set(report.changedMonths?.map(c => c.month)).size;
  return `Checks: ${report.statement.length} months add up; ${count('unexplained')} with more unexplained than allowed, ${count('position')} of ${report.positionStatements?.length ?? 0} position months off by $${POSITION_GAP} or more; finished months that changed: ${changed}`;
}
