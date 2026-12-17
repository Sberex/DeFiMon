import { protocolDeployment } from './protocol-deployments.js';
import type { NetworkId } from '../../src/types.js';
import type { ProtocolUseRow, WalletMonthsReport } from '../../src/wallet-months.js';
import { UNSUPPORTED_PROTOCOLS_VERSION, type UnsupportedProtocolEntry, type UnsupportedProtocolsFile, type UnsupportedProtocolWallet } from '../../src/unsupported-protocols.js';
import { classifyContract, type NameCache } from './protocols.js';

/** How DeFiMon reads a contract today, or null when it is not supported (or its identity is unknown). */
export type SupportCheck = (network: NetworkId, address: string) => UnsupportedProtocolEntry['supportedAs'];

/** Support check from the contract names saved by the rebuild (contract-names.json) and today's name rules. */
export function supportFromNames(names: NameCache): SupportCheck {
  return (network, address) => {
    const deployment = protocolDeployment(network, address);
    if (deployment) return { protocol: deployment.protocol, status: deployment.status };
    const id = names[`${network}:${address.toLowerCase()}`];
    if (!id?.contract) return null;
    const c = classifyContract(id, address);
    return c.status === 'unsupported' ? null : { protocol: c.protocol, status: c.status };
  };
}

const ckey = (c: { network: NetworkId; address: string }) => `${c.network}:${c.address.toLowerCase()}`;
const round = (n: number) => Math.round(n * 100) / 100;
const minIso = (a: string, b: string) => !a ? b : !b ? a : a < b ? a : b;
const maxIso = (a: string, b: string) => !a ? b : !b ? a : a > b ? a : b;

function walletLine(report: WalletMonthsReport, row: ProtocolUseRow): UnsupportedProtocolWallet {
  return {
    address: report.address.toLowerCase(), reportGeneratedAt: report.generatedAt, windowFrom: report.from, windowTo: report.to,
    networks: [...row.networks], transactions: row.transactions, sentUsd: row.sentUsd, receivedUsd: row.receivedUsd, unpricedFlows: row.unpricedFlows,
    firstTime: row.firstTime, lastTime: row.lastTime, exampleHash: row.exampleHash,
    exampleNetwork: row.exampleNetwork ?? (row.networks.length === 1 ? row.networks[0]! : null),
  };
}

/**
 * Merges the "Not supported" protocols of every rebuilt wallet into the one list kept on Google Drive.
 * - One entry per protocol: rows from different wallets join the same entry when they share a contract or the same
 *   protocol name; each wallet has one line, replaced by its newest rebuild (so a re-run never counts twice).
 * - Entries are never dropped. When DeFiMon now recognises an entry's contract (a wallet's newer rebuild lists it as
 *   supported, or today's name rules match its saved contract name), the entry is marked resolved with the date; it
 *   reopens only if a current rebuild lists it as not supported again.
 */
export function mergeUnsupportedProtocols(previous: UnsupportedProtocolsFile | null, reports: WalletMonthsReport[], supportOf: SupportCheck, now = new Date().toISOString()): UnsupportedProtocolsFile {
  const entries: UnsupportedProtocolEntry[] = structuredClone(previous?.protocols ?? []);
  const wallets = new Map((previous?.wallets ?? []).map(w => [w.address.toLowerCase(), { ...w }]));
  const byContract = new Map<string, UnsupportedProtocolEntry>(), byName = new Map<string, UnsupportedProtocolEntry>();
  const index = (e: UnsupportedProtocolEntry) => { for (const c of e.contracts) byContract.set(ckey(c), e); byName.set(e.protocol.toLowerCase(), e); };
  entries.forEach(index);
  // Contracts a newer rebuild already files under a supported protocol.
  // Entry + wallet + rebuild already merged in this run.
  const seen = new Set<string>(), unsupportedNow = new Set<string>();
  const supportedNow = new Map<string, NonNullable<UnsupportedProtocolEntry['supportedAs']>>();
  for (const report of [...reports].sort((a, b) => a.generatedAt.localeCompare(b.generatedAt))) {
    const address = report.address.toLowerCase();
    wallets.set(address, { address, reportGeneratedAt: report.generatedAt, windowFrom: report.from, windowTo: report.to });
    for (const row of report.protocols ?? []) {
      if (row.status !== 'unsupported') {
        for (const c of row.contracts) supportedNow.set(ckey(c), { protocol: row.protocol, status: row.status });
        continue;
      }
      for (const c of row.contracts) unsupportedNow.add(ckey(c));
      let entry = row.contracts.map(c => byContract.get(ckey(c))).find(Boolean) ?? byName.get(row.protocol.toLowerCase());
      if (!entry) {
        entry = {
          id: row.contracts[0] ? ckey(row.contracts[0]) : `name:${row.protocol.toLowerCase()}`, protocol: row.protocol, kind: row.kind, status: 'unsupported',
          firstRecordedAt: now, resolvedAt: null, supportedAs: null, networks: [], contracts: [],
          totals: { wallets: 0, transactions: 0, sentUsd: 0, receivedUsd: 0, unpricedFlows: 0, firstTime: '', lastTime: '' }, wallets: [],
        };
        entries.push(entry);
      }
      // A newer name (an unknown contract that got a verified name) replaces the older one.
      if (entry.protocol.startsWith('Unknown contract') && !row.protocol.startsWith('Unknown contract')) entry.protocol = row.protocol;
      if (entry.kind === 'Unknown' && row.kind !== 'Unknown') entry.kind = row.kind;
      for (const c of row.contracts) {
        const known = entry.contracts.find(x => ckey(x) === ckey(c));
        if (!known) entry.contracts.push({ network: c.network, address: c.address.toLowerCase(), name: c.name });
        else if (!known.name && c.name) known.name = c.name;
      }
      const line = walletLine(report, row), at = entry.wallets.findIndex(w => w.address === address);
      if (at < 0) entry.wallets.push(line);
      // Several rows of one rebuild can land in one entry (same name): add them up.
      else if (seen.has(`${entry.id}|${address}|${report.generatedAt}`)) {
        const w = entry.wallets[at]!;
        w.transactions += line.transactions; w.sentUsd = round(w.sentUsd + line.sentUsd); w.receivedUsd = round(w.receivedUsd + line.receivedUsd); w.unpricedFlows += line.unpricedFlows;
        w.firstTime = minIso(w.firstTime, line.firstTime); w.networks = [...new Set([...w.networks, ...line.networks])];
        if (line.lastTime > w.lastTime) { w.lastTime = line.lastTime; w.exampleHash = line.exampleHash; w.exampleNetwork = line.exampleNetwork; }
      } else entry.wallets[at] = line;
      seen.add(`${entry.id}|${address}|${report.generatedAt}`);
      index(entry);
    }
  }
  for (const e of entries) {
    // A generic source name can group unrelated deployments. Never clear an unknown sibling.
    const matches = e.contracts.map(c => supportOf(c.network, c.address) ?? supportedNow.get(ckey(c)));
    const first = matches[0];
    if (first && matches.every(m => m?.status === first.status)) {
      if (e.status !== 'resolved') { e.status = 'resolved'; e.resolvedAt = now; }
      e.supportedAs = { protocol: [...new Set(matches.map(m => m!.protocol))].join(' / '), status: first.status };
    } else if (e.status === 'resolved' && e.contracts.some(c => unsupportedNow.has(ckey(c)))) {
      // A current rebuild lists it as not supported again (its name rule was removed): reopen it.
      e.status = 'unsupported'; e.resolvedAt = null; e.supportedAs = null;
    }
    e.networks = [...new Set([...e.contracts.map(c => c.network), ...e.wallets.flatMap(w => w.networks)])];
    e.wallets.sort((a, b) => (b.sentUsd + b.receivedUsd) - (a.sentUsd + a.receivedUsd));
    e.totals = e.wallets.reduce((t, w) => ({
      wallets: t.wallets + 1, transactions: t.transactions + w.transactions, sentUsd: round(t.sentUsd + w.sentUsd), receivedUsd: round(t.receivedUsd + w.receivedUsd),
      unpricedFlows: t.unpricedFlows + w.unpricedFlows, firstTime: minIso(t.firstTime, w.firstTime), lastTime: maxIso(t.lastTime, w.lastTime),
    }), { wallets: 0, transactions: 0, sentUsd: 0, receivedUsd: 0, unpricedFlows: 0, firstTime: '', lastTime: '' });
  }
  const moved = (e: UnsupportedProtocolEntry) => e.totals.sentUsd + e.totals.receivedUsd;
  entries.sort((a, b) => (a.status === b.status ? 0 : a.status === 'unsupported' ? -1 : 1) || moved(b) - moved(a) || a.protocol.localeCompare(b.protocol));
  return { version: UNSUPPORTED_PROTOCOLS_VERSION, generatedAt: now, wallets: [...wallets.values()].sort((a, b) => a.address.localeCompare(b.address)), protocols: entries };
}
