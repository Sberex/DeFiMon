import type { NetworkId } from './types';

/**
 * Protocols DeFiMon does not support, found in wallets rebuilt from their transactions (History → Months). One file
 * for every wallet, kept in the Google Drive folder "DeFiMon wallet history months" and listed on the hidden page
 * /protocols. A protocol seen in several wallets is one entry, with one line per wallet. An entry whose contracts
 * DeFiMon now recognises (a reader was added and its name rule in server/tx-history/protocols.ts) is kept and marked
 * resolved, with the date support was first seen.
 */
export const UNSUPPORTED_PROTOCOLS_FILE = 'unsupported-protocols.json';
export const UNSUPPORTED_PROTOCOLS_VERSION = 1;

/** The protocol's use in one wallet, from that wallet's latest rebuild that listed it. */
export interface UnsupportedProtocolWallet {
  address: string;
  /** When that wallet's rebuild ran, and the window it read (ISO). */
  reportGeneratedAt: string; windowFrom: string; windowTo: string;
  networks: NetworkId[]; transactions: number; sentUsd: number; receivedUsd: number; unpricedFlows: number;
  firstTime: string; lastTime: string; exampleHash: string; exampleNetwork: NetworkId | null;
}
export interface UnsupportedProtocolEntry {
  /** Stable id: the first contract seen (network:address). */
  id: string;
  protocol: string; kind: string;
  status: 'unsupported' | 'resolved';
  /** When DeFiMon first recorded it, and when its support was first seen (resolved only). */
  firstRecordedAt: string; resolvedAt: string | null;
  /** What DeFiMon now reads it as, once resolved: the protocol name and how (rebuilt, Wallet overview only, route, plumbing). */
  supportedAs: { protocol: string; status: 'rebuilt' | 'overview' | 'route' | 'infrastructure' } | null;
  networks: NetworkId[];
  contracts: { network: NetworkId; address: string; name: string | null }[];
  /** Sums over the wallets below. */
  totals: { wallets: number; transactions: number; sentUsd: number; receivedUsd: number; unpricedFlows: number; firstTime: string; lastTime: string };
  wallets: UnsupportedProtocolWallet[];
}
export interface UnsupportedProtocolsFile {
  version: typeof UNSUPPORTED_PROTOCOLS_VERSION; generatedAt: string;
  /** Rebuilt wallets read for this file. */
  wallets: { address: string; reportGeneratedAt: string; windowFrom: string; windowTo: string }[];
  protocols: UnsupportedProtocolEntry[];
}

export function parseUnsupportedProtocols(value: unknown): UnsupportedProtocolsFile | null {
  if (!value || typeof value !== 'object') return null;
  const v = value as Partial<UnsupportedProtocolsFile>;
  if (v.version !== UNSUPPORTED_PROTOCOLS_VERSION || !Array.isArray(v.protocols) || !Array.isArray(v.wallets) || typeof v.generatedAt !== 'string') return null;
  return v as UnsupportedProtocolsFile;
}

/** The entry without the wallets that are left out, its sums included, or nothing when no other wallet used the protocol. */
function withoutHidden(p: UnsupportedProtocolEntry, shown: (w: { address: string }) => boolean): UnsupportedProtocolEntry[] {
  const wallets = p.wallets.filter(shown); if (wallets.length === p.wallets.length) return [p]; if (!wallets.length) return [];
  const sum = (key: 'transactions' | 'sentUsd' | 'receivedUsd' | 'unpricedFlows') => wallets.reduce((s, w) => s + w[key], 0), networks = p.networks.filter(n => wallets.some(w => w.networks.includes(n)));
  return [{ ...p, wallets, networks, contracts: p.contracts.filter(c => networks.includes(c.network)), totals: { wallets: wallets.length, transactions: sum('transactions'), sentUsd: sum('sentUsd'), receivedUsd: sum('receivedUsd'), unpricedFlows: sum('unpricedFlows'), firstTime: wallets.map(w => w.firstTime).sort()[0]!, lastTime: wallets.map(w => w.lastTime).sort().at(-1)! } }];
}
const short = (address: string) => `${address.slice(0, 6)}…${address.slice(-4)}`;
/**
 * The public copy served by the API for the /protocols page: wallet addresses shortened, so the page does not publish
 * the list of tracked wallets (the full addresses stay in the Drive file). `hidden`: private wallets, left out altogether.
 */
export function publicUnsupportedProtocols(file: UnsupportedProtocolsFile, hidden: ReadonlySet<string> = new Set()): UnsupportedProtocolsFile {
  const shown = (w: { address: string }) => !hidden.has(w.address.toLowerCase());
  return {
    ...file,
    wallets: file.wallets.filter(shown).map(w => ({ ...w, address: short(w.address) })),
    // No transaction hashes: one hash leads straight to the full wallet address on an explorer.
    protocols: file.protocols.flatMap(p => withoutHidden(p, shown)).map(p => ({ ...p, wallets: p.wallets.map(w => ({ ...w, address: short(w.address), exampleHash: '', exampleNetwork: null })) })),
  };
}
