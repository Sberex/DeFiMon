import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { NetworkId } from '../../src/types.js';
import type { RawLog } from './types.js';
/**
 * What a rebuild has already scanned for one wallet on one network: every wallet log in [fromBlock, toBlock], where
 * toBlock is a finalized block. The next run reuses these logs and scans only newer blocks.
 */
export const SCAN_STATE_VERSION = 1;
export interface ScanState { version: typeof SCAN_STATE_VERSION; wallet: string; network: NetworkId; fromBlock: number; toBlock: number; scannedAt: string; logs: RawLog[] }
export interface ScanStore { read(network: NetworkId): Promise<ScanState | null>; write(network: NetworkId, state: ScanState): Promise<void> }
export const scanStateName = (wallet: string, network: NetworkId) => `${wallet.toLowerCase()}-scan-${network}.json`;
export function parseScanState(value: unknown): ScanState | null {
  const v = value as ScanState;
  if (!v || v.version !== SCAN_STATE_VERSION || typeof v.wallet !== 'string' || !Number.isInteger(v.fromBlock) || !Number.isInteger(v.toBlock) || v.toBlock < v.fromBlock - 1 || !Array.isArray(v.logs)) return null;
  return v;
}
/** Scan state in a local folder (`--cache`). */
export function fileScanStore(dir: string, wallet: string): ScanStore {
  return {
    async read(network) { try { return parseScanState(JSON.parse(await readFile(join(dir, scanStateName(wallet, network)), 'utf8'))); } catch { return null; } },
    async write(network, state) { await mkdir(dir, { recursive: true }); await writeFile(join(dir, scanStateName(wallet, network)), JSON.stringify(state)); },
  };
}
/** Scan state as files in a Google Drive folder (the daily job), with a local copy when `local` is given. */
export function driveScanStore(drive: { find(name: string): Promise<{ id: string } | null>; download(id: string): Promise<string>; update(id: string, body: string): Promise<unknown>; upload(name: string, body: string): Promise<unknown> }, wallet: string, local?: ScanStore): ScanStore {
  return {
    async read(network) {
      const file = await drive.find(scanStateName(wallet, network));
      const remote = file ? parseScanState(JSON.parse(await drive.download(file.id))) : null;
      const near = local ? await local.read(network) : null;
      // Prefer whichever copy reaches further (a local copy can be newer if a Drive write failed).
      return [remote, near].filter((s): s is ScanState => !!s).sort((a, b) => b.toBlock - a.toBlock)[0] ?? null;
    },
    async write(network, state) {
      if (local) await local.write(network, state);
      const name = scanStateName(wallet, network), file = await drive.find(name), body = JSON.stringify(state);
      if (file) await drive.update(file.id, body); else await drive.upload(name, body);
    },
  };
}
/** Which saved logs a run can reuse and where its own scan must start. */
/**
 * What to scan given the saved state: blocks after it, and blocks before it when the window now starts earlier
 * ("Add one more month" on History). `gaps` are the block ranges still to scan, oldest first.
 */
export function planScan(saved: ScanState | null, wallet: string, fromBlock: number, toBlock: number): { reuse: ScanState | null; kept: RawLog[]; startAt: number; gaps: [number, number][] } {
  const reuse = saved && saved.wallet === wallet.toLowerCase() && saved.toBlock >= Math.max(fromBlock, saved.fromBlock) - 1 && saved.fromBlock <= toBlock ? saved : null;
  if (!reuse) return { reuse: null, kept: [], startAt: fromBlock, gaps: [[fromBlock, toBlock]] };
  const kept = reuse.logs.filter(l => { const b = parseInt(l.blockNumber, 16); return b >= fromBlock && b <= toBlock; });
  const gaps: [number, number][] = [];
  if (fromBlock < reuse.fromBlock) gaps.push([fromBlock, reuse.fromBlock - 1]);
  const startAt = Math.max(fromBlock, reuse.toBlock + 1);
  if (startAt <= toBlock) gaps.push([startAt, toBlock]);
  return { reuse, kept, startAt, gaps };
}
